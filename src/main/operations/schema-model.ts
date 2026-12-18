import {modelFromSnapshots,schemaModelError,SCHEMA_MODEL_MAX_BYTES,SCHEMA_MODEL_MAX_COLUMNS,SCHEMA_MODEL_MAX_TABLES,type SchemaModelKind,type SchemaModelForeignKey,type SchemaModelDocument} from '../../shared/schema-model'
import type {SchemaModelOperation,SchemaModelCatalog} from '../../shared/schema-model-operations'
import type {TableDesignSnapshot} from '../../shared/object-design'
import {checkAborted,emptyResult,integer,resourceName,type OperationContext} from './common'
import type {OperationResult,SqlValue} from '../../shared/types'

export function schemaModelScope(kind:SchemaModelKind,database:unknown){
 const scope=resourceName(database,'数据库')
 if(kind==='sqlite'&&scope!=='main')throw schemaModelError('SQLite 模型只支持 main 数据库')
 return scope
}
export function schemaModelCatalogInput(kind:SchemaModelKind,op:Extract<SchemaModelOperation,{action:'schemaModel.catalog'}>){
 const database=schemaModelScope(kind,op.database),limit=integer(op.limit,50,1,200,'每页表数量'),offset=integer(op.offset,0,0,1_000_000,'表列表偏移量')
 const search=op.search??''
 if(typeof search!=='string'||search.length>200||search.includes('\0'))throw schemaModelError('表名称筛选无效')
 return {database,limit,offset,search}
}
export function schemaModelReadInput(kind:SchemaModelKind,op:Extract<SchemaModelOperation,{action:'schemaModel.read'}>){
 const database=schemaModelScope(kind,op.database)
 if(!Array.isArray(op.entities)||!op.entities.length||op.entities.length>SCHEMA_MODEL_MAX_TABLES)throw schemaModelError('请选择 1 至 '+SCHEMA_MODEL_MAX_TABLES+' 张表')
 const entities=op.entities.map(value=>resourceName(value,'表'))
 if(new Set(entities).size!==entities.length)throw schemaModelError('选择的表不能重复')
 const name=op.name??database
 if(typeof name!=='string'||!name.trim()||name.length>200||/[\u0000-\u001f\u007f]/.test(name))throw schemaModelError('模型名称无效')
 return {database,entities,name}
}
export function schemaModelEnsureIdle(transactionActive:boolean){if(transactionActive)throw Error('TRANSACTION_ACTIVE: 请先提交或回滚当前事务')}
/** Keep native definitions intact and reject a partial model before returning it. */
export function finishSchemaModelRead(kind:SchemaModelKind,database:string,snapshots:TableDesignSnapshot[],name:string,foreignKeys?:Record<string,SchemaModelForeignKey[]>):SchemaModelDocument{
 if(snapshots.reduce((count,table)=>count+table.columns.length,0)>SCHEMA_MODEL_MAX_COLUMNS)throw schemaModelError('模型字段超过 '+SCHEMA_MODEL_MAX_COLUMNS+' 个，请减少选择的表')
 const document=modelFromSnapshots(kind,database,snapshots,name,foreignKeys)
 if(Buffer.byteLength(JSON.stringify(document))>SCHEMA_MODEL_MAX_BYTES)throw schemaModelError('完整模型超过文件大小上限，请减少选择的表')
 return document
}
interface MysqlSchemaModelIO {
 transactionActive:boolean
 query(sql:string,parameters:SqlValue[],limit:number):Promise<{rows:Record<string,unknown>[];truncated:boolean}>
 table(database:string,entity:string):Promise<TableDesignSnapshot>
}
export async function executeMysqlSchemaModel(kind:'mysql'|'mariadb',op:SchemaModelOperation,context:OperationContext,io:MysqlSchemaModelIO):Promise<OperationResult>{
 schemaModelEnsureIdle(io.transactionActive);checkAborted(context.signal)
 if(op.action==='schemaModel.catalog'){
  const {database,limit,offset,search}=schemaModelCatalogInput(kind,op)
  // LOCATE with binary operands is a literal, case-sensitive substring match;
  // '%' and '_' in the user's filter are never SQL wildcards.
  const page=await io.query("SELECT TABLE_NAME,ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE IN ('BASE TABLE','SYSTEM VERSIONED') AND LOCATE(BINARY ?,BINARY TABLE_NAME)>0 ORDER BY BINARY TABLE_NAME LIMIT "+(limit+1)+' OFFSET '+offset,[database,search],limit+1)
  if(page.truncated)throw schemaModelError('表列表元数据无法完整读取')
  const catalog:SchemaModelCatalog={tables:page.rows.slice(0,limit).map(row=>({name:String(row.TABLE_NAME),engine:String(row.ENGINE||'')})),offset,limit,hasMore:page.rows.length>limit}
  return {...emptyResult(''),schemaModelCatalog:catalog}
 }
 const {database,entities,name}=schemaModelReadInput(kind,op),snapshots:TableDesignSnapshot[]=[]
 let bytes=0,columns=0
 for(const entity of entities){
  checkAborted(context.signal)
  // Require the exact catalog name. A case-insensitive server lookup must not
  // accidentally model a different object or create duplicate graph nodes.
  const found=await io.query("SELECT TABLE_NAME,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND BINARY TABLE_NAME=BINARY ? LIMIT 2",[database,entity],2)
  if(found.truncated||found.rows.length!==1||!['BASE TABLE','SYSTEM VERSIONED'].includes(String(found.rows[0]!.TABLE_TYPE)))throw schemaModelError('选择的表不存在或不支持逆向建模')
  const snapshot=await io.table(database,entity)
  bytes+=Buffer.byteLength(JSON.stringify(snapshot));columns+=snapshot.columns.length
  if(bytes>SCHEMA_MODEL_MAX_BYTES||columns>SCHEMA_MODEL_MAX_COLUMNS)throw schemaModelError('完整模型超过读取上限，请减少选择的表')
  snapshots.push(snapshot)
 }
 checkAborted(context.signal)
 return {...emptyResult(''),schemaModel:finishSchemaModelRead(kind,database,snapshots,name)}
}

type SqliteForeignRow={id:unknown;seq:unknown;table:unknown;from:unknown;to:unknown;on_update:unknown;on_delete:unknown}
interface SqliteParent {name:string;columns:string[];primaryKeys:string[]}
const asciiFold=(value:string)=>value.replace(/[A-Z]/g,ch=>ch.toLowerCase())
const canonical=(names:string[],name:string)=>names.find(value=>asciiFold(value)===asciiFold(name))??name
/** PRAGMA exposes the actual relationship order even for inline or unnamed
 * clauses. Native SET DEFAULT and implicit parent keys stay inspection-only.
 * Constraint names are display identities, never guessed executable names. */
export function sqliteModelForeignKeys(rows:SqliteForeignRow[],childColumns:string[],parent:(name:string)=>SqliteParent|undefined):SchemaModelForeignKey[]{
 if(rows.length>500)throw schemaModelError('外键元数据超过完整读取上限')
 const groups=new Map<string,SqliteForeignRow[]>()
 for(const row of rows){
  const id=String(row.id),list=groups.get(id)||[];list.push(row);groups.set(id,list)
 }
 return [...groups].map(([id,group])=>{
  group.sort((a,b)=>Number(a.seq)-Number(b.seq))
  const first=group[0]!,target=typeof first.table==='string'?parent(first.table):undefined
  if(typeof first.table!=='string'||!first.table||group.some((row,index)=>Number(row.seq)!==index||row.table!==first.table||typeof row.from!=='string'||!row.from||row.on_delete!==first.on_delete||row.on_update!==first.on_update))throw schemaModelError('外键元数据不完整')
  const implicit=group.every(row=>row.to===null),mixed=group.some(row=>row.to===null)&&!implicit
  const rules=['RESTRICT','CASCADE','SET NULL','NO ACTION','SET DEFAULT']
  if(mixed||!rules.includes(String(first.on_delete))||!rules.includes(String(first.on_update)))throw schemaModelError('外键规则无法完整读取')
  const parentColumns=implicit?(target?.primaryKeys.length===group.length?target.primaryKeys:[]):group.map(row=>{
   if(typeof row.to!=='string'||!row.to)throw schemaModelError('外键目标字段无法完整读取')
   return canonical(target?.columns||[],row.to)
  })
  return {name:'FK '+id,columns:group.map(row=>canonical(childColumns,String(row.from))),parent:target?.name||first.table,parentColumns,onDelete:first.on_delete as SchemaModelForeignKey['onDelete'],onUpdate:first.on_update as SchemaModelForeignKey['onUpdate'],editable:false,...(implicit?{implicitParent:true}:{})}
 })
}

/** Match a native table-level FK to PRAGMA metadata, without relying on the
 * reverse declaration order SQLite happens to use for foreign_key_list IDs. */
export function attachSqliteForeignNames(foreign:SchemaModelForeignKey[],snapshot:TableDesignSnapshot):SchemaModelForeignKey[]{
 const identifier=/(?:"(?:[^"]|"")+"|`(?:[^`]|``)+`|\[[^\]]+\]|[^\s(),]+)/.source
 const unquote=(token:string)=>token.startsWith('"')?token.slice(1,-1).replaceAll('""','"'):token.startsWith('`')?token.slice(1,-1).replaceAll('``','`'):token.startsWith('[')?token.slice(1,-1):token
 const list=(value:string):string[]|undefined=>{
  const found:string[]=[];let rest=value.trim()
  while(rest){const token=new RegExp('^('+identifier+')').exec(rest);if(!token)return;found.push(unquote(token[1]!));rest=rest.slice(token[0].length).trim();if(!rest)break;if(!rest.startsWith(','))return;rest=rest.slice(1).trim();if(!rest)return}
  return found.length?found:undefined
 }
 const candidates=snapshot.constraints.flatMap(constraint=>{
  if(constraint.kind!=='foreign')return []
  const match=new RegExp('^(?:CONSTRAINT\\s+'+identifier+'\\s+)?FOREIGN\\s+KEY\\s*\\(\\s*('+identifier+'(?:\\s*,\\s*'+identifier+')*)\\s*\\)\\s+REFERENCES\\s+('+identifier+')(?:\\s*\\(\\s*('+identifier+'(?:\\s*,\\s*'+identifier+')*)\\s*\\))?(.*)$','i').exec(constraint.definition)
  if(!match)return []
  const columns=list(match[1]!),parentColumns=match[3]===undefined?undefined:list(match[3]);if(!columns||match[3]!==undefined&&!parentColumns)return []
  const rule=(action:string)=>new RegExp('\\bON\\s+'+action+'\\s+(RESTRICT|CASCADE|SET\\s+NULL|NO\\s+ACTION|SET\\s+DEFAULT)\\b','i').exec(match[4]!)?.[1]?.toUpperCase().replace(/\s+/g,' ')||'NO ACTION'
  return [{constraint,columns,parent:unquote(match[2]!),parentColumns,onDelete:rule('DELETE'),onUpdate:rule('UPDATE')}]
 })
 const used=new Set<string>()
 const equal=(a:string[],b:string[])=>a.length===b.length&&a.every((value,index)=>asciiFold(value)===asciiFold(b[index]!))
 return foreign.map(key=>{
  const matching=candidates.filter(item=>!used.has(item.constraint.name)&&equal(item.columns,key.columns)&&asciiFold(item.parent)===asciiFold(key.parent)&&(item.parentColumns?equal(item.parentColumns,key.parentColumns):key.implicitParent)&&item.onDelete===key.onDelete&&item.onUpdate===key.onUpdate)
  if(matching.length!==1)return key
  const native=matching[0]!.constraint;used.add(native.name)
  return {...key,name:native.name,editable:snapshot.sqliteRebuild?.available===true&&native.droppable===true}
 })
}
