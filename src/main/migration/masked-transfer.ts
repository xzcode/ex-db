import {BSON} from 'mongodb'
import type {MaskTransferKind,MaskTransferRequest} from '../../shared/masked-transfer'
import {maskTransferError} from '../../shared/masked-transfer'
import {mappedCell,mappingFields} from './mapping'
import type {SchemaObject} from './mysql-schema'
import {mongoDocumentCollection} from './mongo-endpoint'
import {validateReadDocument} from '../operations/mongodb'
import {sqlFileValue} from '../file-transfer/sql-values'
import {sqlBinarySpec,validateSqlBinary} from '../../shared/sql-binary'
import {validateSqlGenerated} from '../../shared/data-generation'
import {sqlChoiceSpec,validateSqlChoice} from '../../shared/sql-choice'
import {sqlTemporalKind,validateSqlTemporal} from '../../shared/sql-temporal'

export function rejectMaskSameTarget(sourceKind:MaskTransferKind,targetKind:MaskTransferKind,sourceIdentity:string,targetIdentity:string,sourceDb:string,targetDb:string,source?:SchemaObject,target?:SchemaObject){
 const sameFamily=sourceKind===targetKind||sourceKind!=='mongodb'&&targetKind!=='mongodb'
 const a=(source?.details as {uuid?:string}|undefined)?.uuid,b=(target?.details as {uuid?:string}|undefined)?.uuid
 if(sameFamily&&sourceIdentity===targetIdentity&&sourceDb.toLowerCase()===targetDb.toLowerCase()||sourceKind==='mongodb'&&targetKind==='mongodb'&&a&&a===b)throw maskTransferError('源与目标不能是同一数据库')
}
export function prepareMaskedTransfer(sourceKind:MaskTransferKind,targetKind:MaskTransferKind,request:MaskTransferRequest,target:SchemaObject|undefined){
 const mongo=targetKind==='mongodb'
 if(!target||!(mongo?mongoDocumentCollection(target):target.type==='BASE TABLE'&&target.engine?.toUpperCase()==='INNODB'&&target.shape?.safe&&!target.triggerNames.length))throw maskTransferError('目标对象不存在或需要人工审核')
 if(mongo){
  // A capped collection can evict existing rows; only ordinary collections are valid.
  try{const options=BSON.EJSON.parse(target.definition,{relaxed:false}).options||{};if(options.capped||options.timeseries||options.clusteredIndex||options.encryptedFields)throw maskTransferError('目标对象不存在或需要人工审核')}
  catch{throw maskTransferError('目标对象不存在或需要人工审核')}
 }
 const fields=mongo?[]:mappingFields(targetKind,target).map(f=>{
  // An auto-increment identity can be omitted, but not a required manual key.
  const column=target.shape?.columns.find(c=>c.name===f.name)
  let auto=false
  try{auto=/\bauto_increment\b/i.test(String(JSON.parse(column?.semantic||'[]')[3]||''))}catch{}
  return {...f,required:f.required&&!auto}
 })
 const mappedNames=new Set(request.fields.map(f=>f.target))
 if(!mongo&&(fields.some(f=>f.required&&!mappedNames.has(f.name))||request.fields.some(f=>!fields.some(c=>c.name===f.target))))throw maskTransferError('目标必填字段缺少映射或字段不存在')
 const out:Record<string,unknown>[]=[]
 for(const [i,row] of request.rows.entries()){
  const next:Record<string,unknown>=Object.create(null)
  try{
   for(const f of request.fields){
    if(!Object.hasOwn(row,f.source)){
     if(mongo)continue
     throw maskTransferError()
    }
    const field=fields.find(c=>c.name===f.target)||{name:f.target,type:'BSON',nullable:true}
    const v=mappedCell(row[f.source],sourceKind,f.sourceType,targetKind,field,f.conversion)
    if(!mongo&&v!==null){
     const scalar=sqlFileValue(v),type=field.type
     if(Buffer.isBuffer(scalar)){if(!sqlBinarySpec(type))throw maskTransferError();validateSqlBinary(type,scalar.toString('base64'))}
     else{const text=String(scalar);validateSqlGenerated(type,text);if(sqlChoiceSpec(type))validateSqlChoice(type,text);if(sqlTemporalKind(type))validateSqlTemporal(type,text)}
    }
    next[f.target]=v
   }
   if(!Object.keys(next).length)throw maskTransferError()
   if(mongo){const doc=BSON.EJSON.parse(JSON.stringify(next),{relaxed:false});validateReadDocument(doc);if(BSON.serialize(doc).length>512*1024)throw maskTransferError()}
  }catch{throw maskTransferError('第 '+(i+1)+' 条记录转换失败，请检查映射与目标字段类型')}
  out.push(next)
 }
 if(Buffer.byteLength(JSON.stringify(out))>2*1024*1024)throw maskTransferError('转换后的脱敏批次超过 2 MiB')
 return out
}
