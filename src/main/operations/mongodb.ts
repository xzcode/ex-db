import {executeMongoActivity} from './server-activity'
import {createHash} from 'node:crypto'
import {executeMongoMaintenance} from './database-maintenance'
import {executeMongoAccount,nativeMongoAccountDriver} from './mongo-account-admin'
import {verifiedGridFs,gridFsFileFilter,deleteGridFs} from './mongo-gridfs'
import {mongoReadStages} from '../../shared/mongo-read-stages'
import {normalizeMongoView,mongoViewChanged,type MongoViewDraft,type MongoViewSnapshot} from '../../shared/mongo-view-design'
import {parseIndexDraft,indexObjectEntries,indexAlterChanges,readIndexBaseline} from '../../shared/mongo-index-design'
import {normalizeObjectBatch,objectBatchError,type ObjectBatchResult} from '../../shared/object-batch'
import {validateMaskTarget} from '../../shared/masked-append'
import {mongoProfilePipeline,readMongoServerProfile} from '../../shared/mongo-profile'
import {collectionChanges,normalizeCollectionSettings,collectionDesignError,type CollectionDesignSnapshot,type CollectionSettings} from '../../shared/collection-design'
import { BSON, MongoBulkWriteError, type AbstractCursor, type CreateIndexesOptions, type Document, type FindOptions, type UpdateFilter, type IndexDirection, type MongoClient, type Sort } from 'mongodb'
import type { MongoOperation, OperationResult,MongoFindSettings,MongoExplainQuery } from '../../shared/types'
import type { BsonTypeBranch } from '../../shared/bson-types'
import { describeBsonDocument, newTypeBudget } from './bson-metadata'
import { metric, metrics, type ObjectInspection } from '../../shared/object-inspection'
import { validateDatabaseName, validateInitialCollection,validateManagedCollection } from '../../shared/database-admin'
import { mongoDefinition } from './mongo-definition'
import { boundedText, checkAborted, databaseError, displayCell, emptyResult, MAX_BYTES, MAX_ROWS, MAX_VALUE_BYTES, page, plainObject, requireWrite, resourceName, TIMEOUT_MS, type OperationContext } from './common'

const FORBIDDEN_OPERATORS = new Set(['$where', '$function', '$accumulator', '$out', '$merge'])
const READ_STAGES = new Set<string>(mongoReadStages)

export function parseEjson(text: unknown, label: string): unknown {
  const source = boundedText(text, label)
  try { return BSON.EJSON.parse(source, { relaxed: false }) }
  catch { throw new Error(`INVALID_EJSON: ${label}不是有效的 Extended JSON`) }
}

/** Block server-side JavaScript, write stages and prototype keys at every depth. */
export function validateReadDocument(value: unknown): void {
  let nodes = 0
  const walk = (item: unknown, depth: number): void => {
    if (++nodes > 20_000 || depth > 64) throw new Error('LIMIT_EXCEEDED: MongoDB 表达式过大或嵌套超过 64 层')
    if (item instanceof BSON.Code) throw new Error('MONGO_POLICY: 不执行服务端 JavaScript')
    if (item === null || typeof item !== 'object') return
    if (Array.isArray(item)) { item.forEach(child => walk(child, depth + 1)); return }
    if (item instanceof BSON.BSONValue || item instanceof Date || item instanceof RegExp || Buffer.isBuffer(item)) return
    for (const [key, child] of Object.entries(item)) {
      if (FORBIDDEN_OPERATORS.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) {
        throw new Error('MONGO_POLICY: 读取操作不支持写入阶段、服务端 JavaScript 或原型字段')
      }
      walk(child, depth + 1)
    }
  }
  walk(value, 0)
}

export function parsePipeline(text: unknown): Document[] {
  const value = parseEjson(text, '聚合管线')
  if (!Array.isArray(value) || value.length > 100) throw new Error('INVALID_PIPELINE: 管线必须是最多 100 个阶段的数组')
  for (const stage of value) {
    const keys = Object.keys(plainObject(stage, '聚合阶段'))
    if (keys.length !== 1 || !READ_STAGES.has(keys[0])) throw new Error('MONGO_POLICY: 只接受受支持的读取聚合阶段；不允许 $out / $merge')
  }
  validateReadDocument(value)
  return value as Document[]
}

function objectEjson(text: string | undefined, label: string): Document {
  const result = plainObject(parseEjson(text?.trim() || '{}', label), label)
  validateReadDocument(result)
  return result
}

function scalarNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value
  if (value instanceof BSON.Int32 || value instanceof BSON.Double || value instanceof BSON.Long) return Number(value.valueOf())
  return undefined
}

function projectionEjson(text?: string): Document {
  const result = objectEjson(text, 'Projection')
  for (const [key, value] of Object.entries(result)) {
    const number = scalarNumber(value)
    if (number !== 0 && number !== 1) throw new Error('INVALID_PROJECTION: Projection 的字段值必须为 0 或 1')
    result[key] = number
  }
  return result
}

function sortEjson(text?: string): Sort {
  const result = objectEjson(text, 'Sort')
  if (Object.keys(result).length > 32) throw new Error('LIMIT_EXCEEDED: 最多 32 个排序字段')
  for (const [key, value] of Object.entries(result)) {
    const number = scalarNumber(value)
    if (number !== -1 && number !== 1) throw new Error('INVALID_SORT: Sort 的字段值必须为 1 或 -1')
    result[key] = number
  }
  return result as Sort
}

export function mongoFindSettings(value:MongoFindSettings|undefined):FindOptions{
 if(value===undefined)return {}
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['hint','collation','batchSize','maxTimeMS'].includes(k)))throw new Error('MONGO_POLICY: 不支持的查询选项')
 const out:FindOptions={}
 if(value.hint!==undefined){
  const hint=parseEjson(value.hint,'Hint')
  if(typeof hint==='string')out.hint=resourceName(hint,'索引名称')
  else{
   const pattern=plainObject(hint,'Hint')
   validateReadDocument(pattern)
   if(!Object.keys(pattern).length||Object.keys(pattern).length>32)throw new Error('MONGO_POLICY: 不支持的查询选项')
   out.hint=Object.fromEntries(Object.entries(pattern).map(([k,v])=>{const n=scalarNumber(v);if(n!==1&&n!==-1)throw new Error('MONGO_POLICY: 不支持的查询选项');return [resourceName(k,'索引字段'),n]}))
  }
 }
 if(value.collation!==undefined){
  const c=objectEjson(value.collation,'Collation')
  const allowed=['locale','strength','caseLevel','caseFirst','numericOrdering','alternate','maxVariable','backwards','normalization']
  if(typeof c.locale!=='string'||!c.locale||c.locale.length>80||Object.keys(c).some(k=>!allowed.includes(k)))throw new Error('MONGO_POLICY: 不支持的查询选项')
  const normalized:Record<string,unknown>={}
  for(const [k,v] of Object.entries(c)){
   if(k==='strength'){const n=scalarNumber(v);if(!Number.isInteger(n)||n!<1||n!>5)throw new Error('MONGO_POLICY: 不支持的查询选项');normalized[k]=n}
   else if(['caseLevel','numericOrdering','backwards','normalization'].includes(k)){if(typeof v!=='boolean')throw new Error('MONGO_POLICY: 不支持的查询选项');normalized[k]=v}
   else {if(typeof v!=='string'||v.length>80)throw new Error('MONGO_POLICY: 不支持的查询选项');normalized[k]=v}
  }
  out.collation=normalized as unknown as NonNullable<FindOptions['collation']>
 }
 for(const key of ['batchSize','maxTimeMS'] as const){
  if(value[key]===undefined)continue
  if(!Number.isSafeInteger(value[key])||value[key]!<1||value[key]!>(key==='batchSize'?500:TIMEOUT_MS))throw new Error('MONGO_POLICY: 不支持的查询选项')
  out[key]=value[key]
 }
 return out
}
const scriptUpdates=new Set(['$set','$unset','$inc','$mul','$min','$max','$rename','$setOnInsert','$push','$addToSet','$pull','$pullAll','$pop','$currentDate','$bit'])
export function validateMongoScriptWrite(operation:Extract<MongoOperation,{action:'mongo.scriptWrite'}>){
 const methods=['updateOne','updateMany','replaceOne','deleteOne','deleteMany','findOneAndUpdate','findOneAndReplace','findOneAndDelete']
 if(!methods.includes(operation.method))throw new Error('MONGO_POLICY: 不支持的查询写入方法')
 const filter=objectEjson(operation.filter,'Filter')
 if(!Object.keys(filter).length)throw new Error('MONGO_POLICY: 查询写入需要非空筛选条件')
 const deleting=['deleteOne','deleteMany','findOneAndDelete'].includes(operation.method),replacing=['replaceOne','findOneAndReplace'].includes(operation.method),find=operation.method.startsWith('findOneAnd')
 const input=objectEjson(operation.options,'Options')
 const allowed=deleting?(find?['sort']:[]):find?['upsert','returnDocument','sort']:['upsert']
 if(Object.keys(input).some(k=>!allowed.includes(k))||input.upsert!==undefined&&typeof input.upsert!=='boolean'||input.returnDocument!==undefined&&!['before','after'].includes(input.returnDocument))throw new Error('MONGO_POLICY: 不支持的查询写入选项')
 const opts={...(input.upsert!==undefined?{upsert:input.upsert as boolean}:{}),...(input.returnDocument!==undefined?{returnDocument:input.returnDocument as 'before'|'after'}:{}),...(input.sort!==undefined?{sort:sortEjson(BSON.EJSON.stringify(input.sort,{relaxed:false}))}:{})}
 let value:Document|undefined
 if(deleting){if(operation.value!==undefined)throw new Error('MONGO_POLICY: 不支持的查询写入选项')}
 else if(replacing){value=documentEjson(operation.value!,'替换文档');validateReadDocument(value);if(Object.keys(value).some(k=>k.startsWith('$')))throw new Error('MONGO_POLICY: 不支持的查询写入选项')}
 else{
  value=objectEjson(operation.value,'Update')
  if(!Object.keys(value).length||Object.keys(value).some(k=>!scriptUpdates.has(k)))throw new Error('MONGO_POLICY: 更新仅支持明确列出的更新运算符')
  for(const op of Object.values(value))plainObject(op,'Update')
 }
 return {filter,value,opts}
}

function documentEjson(text: string, label: string): Document {
  const document = plainObject(parseEjson(text, label), label)
  if (Buffer.byteLength(BSON.EJSON.stringify(document, { relaxed: false })) > MAX_VALUE_BYTES) throw new Error('LIMIT_EXCEEDED: 单份文档最多 512 KiB')
  // Documents may contain literal $ fields; they are never executed as filters.
  for (const key of Object.keys(document)) if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('INVALID_DOCUMENT: 不支持原型字段')
  return document
}

/** Shared by the read-only validation command and the actual replacement. */
function checkedReplacement(originalText: string, replacementText: string): { original: Document; replacement: Document } {
  const original = documentEjson(originalText, '原始文档')
  const replacement = documentEjson(replacementText, '替换文档')
  if (!Object.hasOwn(original, '_id') || !Object.hasOwn(replacement, '_id') || BSON.EJSON.stringify(replacement._id, { relaxed: false }) !== BSON.EJSON.stringify(original._id, { relaxed: false })) {
    throw new Error('IMMUTABLE_ID: 替换文档必须保留原来的 _id')
  }
  return { original, replacement }
}
/** Validate without connecting to a database or changing its state. */
export function validateMongoDocumentEdit(text: string, original?: string): void {
  const document = original === undefined ? documentEjson(text, '新增文档') : checkedReplacement(original, text).replacement
  try { BSON.serialize(document) } catch { throw new Error('INVALID_DOCUMENT: 文档 BSON 类型无效') }
}

/** Compare the complete old document as a literal, so missing/new fields cause a conflict. */
export function optimisticFilter(original: Document): Document {
  if (!Object.hasOwn(original, '_id')) throw new Error('MISSING_ID: 修改或删除前必须读取包含 _id 的完整文档')
  return { _id: { $eq: original._id }, $expr: { $eq: ['$$ROOT', { $literal: original }] } }
}

/** Build an estimated native command, never execute the user query or accept a raw command. */
export function mongoExplainCommand(entity:string,query:MongoExplainQuery):Document{
 if(!query||typeof query!=='object'||Array.isArray(query))throw Error('MONGO_POLICY: 只支持 find / aggregate 的查询计划')
 const {limit,offset}=page(query.mode==='find'?query:{limit:query.limit})
 if(query.mode==='find'){
  const settings=mongoFindSettings(query.settings)
  const find:Document={find:resourceName(entity,'集合'),filter:objectEjson(query.filter,'Filter'),projection:projectionEjson(query.projection),sort:sortEjson(query.sort),skip:offset,limit:limit+1}
  if(settings.hint!==undefined)find.hint=settings.hint
  if(settings.collation!==undefined)find.collation=settings.collation
  return {explain:find,verbosity:'queryPlanner',maxTimeMS:Math.min(TIMEOUT_MS,settings.maxTimeMS??TIMEOUT_MS)}
 }
 if(query.mode==='aggregate')return {explain:{aggregate:resourceName(entity,'集合'),pipeline:[...parsePipeline(query.pipeline),{$limit:limit+1}],cursor:{},allowDiskUse:false},verbosity:'queryPlanner',maxTimeMS:TIMEOUT_MS}
 throw Error('MONGO_POLICY: 只支持 find / aggregate 的查询计划')
}

export class MongoOperations {
  private controller?: AbortController
  private cursor?: AbstractCursor

  constructor(private readonly client: MongoClient) {}

  cancel(): void { this.controller?.abort(new Error('CANCELLED: MongoDB 操作已取消')) }
  async close(): Promise<void> {
    this.cancel()
    try { await this.cursor?.close() } catch { /* Parent closes the client next. */ }
  }

  async execute(operation: MongoOperation, context: OperationContext): Promise<OperationResult> {
    if (this.controller) throw new Error('SESSION_BUSY: 当前会话已有操作执行中')
    const controller = new AbortController()
    this.controller = controller
    const started = Date.now()
    const onAbort = () => controller.abort(new Error('CANCELLED: MongoDB 操作已取消'))
    context.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => controller.abort(new Error('TIMEOUT: MongoDB 操作超过 30 秒')), TIMEOUT_MS)
    try {
      checkAborted(context.signal)
      const result = await this.run(operation, context, controller.signal)
      return { ...result, durationMs: Date.now() - started }
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason
      throw databaseError(error)
    } finally {
      clearTimeout(timer)
      context.signal?.removeEventListener('abort', onAbort)
      this.controller = undefined
      this.cursor = undefined
    }
  }

  private collectionOptions(settings:unknown,creating:boolean){
    const s=normalizeCollectionSettings(settings,creating)
    const validator=objectEjson(s.validator,'集合验证规则')
    // This is server-evaluated validation; never accept embedded JavaScript.
    validateReadDocument(validator)
    return {validator,validationLevel:s.validationLevel,validationAction:s.validationAction,...(s.capped?{capped:true,size:s.size,...(s.max!==undefined?{max:s.max}:{})}:{}),...(s.locale?{collation:{locale:s.locale}}:{})}
  }
  private async collectionDesign(database:string,entity:string,signal:AbortSignal):Promise<CollectionDesignSnapshot>{
    const db=this.client.db(database),rows=await db.listCollections({name:entity},{nameOnly:false,batchSize:1,timeoutMS:TIMEOUT_MS,signal}).toArray(),collection=rows[0]
    if(!collection||collection.type!=='collection'&&collection.type!=='timeseries')throw collectionDesignError('当前对象不支持修改')
    const options=collection.options||{},indexRows=await db.collection(entity).listIndexes({timeoutMS:TIMEOUT_MS}).toArray()
    if(indexRows.length>500)throw collectionDesignError('无法完整读取对象结构')
    const settings:CollectionSettings={validator:BSON.EJSON.stringify(options.validator||{},{relaxed:false}),validationLevel:['off','strict','moderate'].includes(options.validationLevel)?options.validationLevel:'strict',validationAction:options.validationAction==='warn'?'warn':'error'}
    const optionText=BSON.EJSON.stringify(options,{relaxed:false}),indexes=indexRows.map(r=>BSON.EJSON.stringify(r,{relaxed:false})).sort()
    if(Buffer.byteLength(optionText)+Buffer.byteLength(settings.validator)+Buffer.byteLength(JSON.stringify(indexes))>MAX_BYTES)throw collectionDesignError('无法完整读取对象结构')
    let writable=collection.type==='collection'&&!options.timeseries&&!options.clusteredIndex&&!options.encryptedFields&&!options.capped&&(!options.validationAction||['error','warn'].includes(options.validationAction))
    try{validateDatabaseName('mongodb',database);validateManagedCollection(entity)}catch{writable=false}
    const identity=createHash('sha256').update(BSON.EJSON.stringify(collection.info||{},{relaxed:false})).digest('hex')
    const content={database,entity,identity,settings,options:optionText,indexes,writable}
    const revision=createHash('sha256').update(JSON.stringify(content)).digest('hex')
    return {...content,revision}
  }
  private async viewDesign(database:string,entity:string,signal:AbortSignal):Promise<MongoViewSnapshot>{
    const db=this.client.db(database)
    const data=await this.readCursor(db.listCollections({name:entity},{nameOnly:false,batchSize:1,timeoutMS:TIMEOUT_MS,signal,raw:true}),1,signal)
    if(data.truncated||data.documents?.length!==1)throw Error('MONGO_VIEW: 无法完整读取视图定义')
    const raw=data.documents[0]!,info=BSON.EJSON.parse(raw,{relaxed:false}) as Document
    if(info.type!=='view'||typeof info.options?.viewOn!=='string'||!Array.isArray(info.options.pipeline))throw Error('MONGO_VIEW: 目标不是视图')
    const options=info.options
    const collation=Object.fromEntries(Object.entries(options.collation||{locale:'simple'}).filter(([key])=>key!=='version'))
    const definition:MongoViewDraft={source:options.viewOn,pipeline:BSON.EJSON.stringify(options.pipeline,{relaxed:false}),collation:BSON.EJSON.stringify(collation,{relaxed:false})}
    let editable=true
    try{validateDatabaseName('mongodb',database);validateManagedCollection(entity);normalizeMongoView(entity,definition);mongoFindSettings({collation:definition.collation})}catch{editable=false}
    const revision=createHash('sha256').update(raw).digest('hex')
    return {database,entity,definition,revision,editable,raw}
  }
  private async viewSource(database:string,entity:string,signal:AbortSignal){
    const info=(await this.client.db(database).listCollections({name:entity},{nameOnly:true,batchSize:1,timeoutMS:TIMEOUT_MS,signal}).toArray())[0]
    if(!info||!['collection','view','timeseries'].includes(info.type||''))throw Error('MONGO_VIEW: 来源集合或视图不存在')
  }
  private async run(operation: MongoOperation, context: OperationContext, signal: AbortSignal): Promise<OperationResult> {
    if(operation.action==='server.activityList'||operation.action==='server.activityTerminate')return executeMongoActivity(operation,{...context,signal},{
      fixedEndpoint:this.client.options.directConnection===true,
      aggregate:async(pipeline,comment,limit)=>{
        const cursor=this.client.db('admin').aggregate(pipeline,{comment,readPreference:'primary',maxTimeMS:TIMEOUT_MS,timeoutMS:TIMEOUT_MS,batchSize:Math.min(limit,100)})
        const stop=()=>{void cursor.close().catch(()=>{})};signal.addEventListener('abort',stop,{once:true})
        try{checkAborted(signal);const rows=await cursor.limit(limit).toArray();checkAborted(signal);return rows}
        finally{signal.removeEventListener('abort',stop);await cursor.close().catch(()=>{})}
      },
      command:command=>this.client.db('admin').command(command,{signal,timeoutMS:TIMEOUT_MS,readPreference:'primary'})
    })
    if(operation.action==='mongo.accountCatalog'||operation.action==='mongo.accountDetail'||operation.action==='mongo.changeAccount')return executeMongoAccount(operation,{...context,signal},nativeMongoAccountDriver(this.client,signal))
    if(operation.action==='mongo.maintenance')return executeMongoMaintenance(operation,{...context,signal},{exists:async(db,collection)=>{const rows=await this.client.db(db).listCollections({name:collection},{nameOnly:false,batchSize:2,timeoutMS:TIMEOUT_MS,signal}).toArray();return rows.length===1&&rows[0]?.type==='collection'&&!rows[0]?.options?.timeseries&&!rows[0]?.options?.capped&&!rows[0]?.options?.encryptedFields&&!rows[0]?.options?.clusteredIndex},command:(db,cmd)=>this.client.db(db).command(cmd,{signal,timeoutMS:TIMEOUT_MS,readPreference:'primary'})})
    const database = resourceName(operation.database, '数据库')
    if(operation.action==='mongo.gridfsList'){
      const {files}=await verifiedGridFs(this.client,database,operation.entity,signal)
      const {limit,offset}=page(operation)
      const cursor=files.find(gridFsFileFilter(operation.search),{sort:{uploadDate:-1,_id:-1},skip:offset,limit:limit+1,batchSize:Math.min(limit+1,50),raw:true,timeoutMS:TIMEOUT_MS,signal})
      const result=await this.readCursor(cursor,limit,signal)
      return {...result,queryReadOnly:true,...(result.truncationReason==='page'?{nextOffset:offset+result.rows.length}:{})}
    }
    if(operation.action==='mongo.gridfsDelete'){
      await deleteGridFs(this.client,database,operation.entity,operation.baseline,context)
      return emptyResult('GridFS 文件已删除',1)
    }
    if(operation.action==='mongo.objectBatch'){
      requireWrite(context)
      const {mode,items}=normalizeObjectBatch('mongodb',database,operation.mode,operation.items),db=this.client.db(database)
      for(const item of items){
        const entries=await db.listCollections({name:item.entity},{nameOnly:false,batchSize:1,timeoutMS:TIMEOUT_MS,signal}).toArray()
        const c=entries[0],o=c?.options
        if(entries.length!==1||!c||c.type!=='collection'||o?.capped||o?.timeseries||o?.clusteredIndex||o?.encryptedFields)throw objectBatchError('仅支持普通集合')
      }
      const batch:ObjectBatchResult={total:items.length,completed:[],created:[]}
      for(const item of items){
        try{
          checkAborted(signal)
          const collection=db.collection(item.entity)
          if(mode==='drop'){if(!await collection.drop({timeoutMS:TIMEOUT_MS}))throw objectBatchError('集合未删除')}
          else{const result=await collection.deleteMany({},{timeoutMS:TIMEOUT_MS});if(!result.acknowledged)throw objectBatchError('集合未清空')}
          batch.completed.push(item.entity)
        }catch(error){batch.failed=item.entity;batch.error=databaseError(error).message;batch.uncertain=true;break}
      }
      return {...emptyResult(batch.failed?'批量对象操作未全部完成':'操作已完成',batch.completed.length),objectBatch:batch}
    }
    if(operation.action==='mongo.viewDesign')return {...emptyResult(''),mongoView:await this.viewDesign(database,resourceName(operation.entity,'视图'),signal)}
    if(operation.action==='mongo.createView'||operation.action==='mongo.alterView'||operation.action==='mongo.dropView'||operation.action==='mongo.previewView'){
      const preview=operation.action==='mongo.previewView'
      if(!preview){requireWrite(context);validateDatabaseName('mongodb',database)}
      const entity=validateManagedCollection(operation.entity),db=this.client.db(database)
      let actual:MongoViewSnapshot|undefined
      if(operation.action==='mongo.alterView'||operation.action==='mongo.dropView'){
        actual=await this.viewDesign(database,entity,signal)
        if(JSON.stringify(actual)!==JSON.stringify(operation.baseline))throw Error('EDIT_CONFLICT: 视图定义已变更，请刷新后重试')
      }
      if(operation.action==='mongo.dropView'){
        // Refuse known direct viewOn dependencies; MongoDB remains authoritative
        // for concurrent DDL and more complex pipeline dependencies.
        const dependencies=db.listCollections({type:'view','options.viewOn':entity},{nameOnly:false,batchSize:1,timeoutMS:TIMEOUT_MS,signal})
        let dependent:boolean
        try{dependent=await dependencies.hasNext()}finally{await dependencies.close()}
        if(dependent)throw Error('MONGO_VIEW: 其他视图依赖此视图')
        checkAborted(signal)
        if(!await db.collection(entity).drop({timeoutMS:TIMEOUT_MS}))throw Error('MONGO_VIEW: 视图未删除')
        return emptyResult('视图已删除')
      }
      const definition=normalizeMongoView(entity,operation.definition)
      const pipeline=parsePipeline(definition.pipeline)
      const collation=mongoFindSettings({collation:definition.collation}).collation!
      await this.viewSource(database,definition.source,signal)
      checkAborted(signal)
      if(preview){
        const cursor=db.collection(definition.source).aggregate([...pipeline,{$limit:51}],{collation,maxTimeMS:TIMEOUT_MS,timeoutMS:TIMEOUT_MS,signal,allowDiskUse:false,batchSize:50,raw:true})
        return {...await this.readCursor(cursor,50,signal),queryReadOnly:true}
      }
      if(operation.action==='mongo.createView'){
        if((await db.listCollections({name:entity},{nameOnly:true,timeoutMS:TIMEOUT_MS,signal}).toArray()).length)throw Error('INVALID_INPUT: 集合名称已存在')
        await db.createCollection(entity,{viewOn:definition.source,pipeline,collation,timeoutMS:TIMEOUT_MS})
        return emptyResult('视图已创建')
      }
      if(!actual?.editable)throw Error('MONGO_VIEW: 当前视图仅支持查看原始定义')
      if(!mongoViewChanged(actual,definition))throw Error('MONGO_VIEW: 视图定义没有变化')
      await db.command({collMod:entity,viewOn:definition.source,pipeline},{timeoutMS:TIMEOUT_MS,signal})
      return emptyResult('视图定义已保存')
    }
    if(operation.action==='mongo.collectionDesign')return {...emptyResult(''),collectionDesign:await this.collectionDesign(database,resourceName(operation.entity,'集合'),signal)}
    if(operation.action==='mongo.alterCollection'){
      requireWrite(context);validateDatabaseName('mongodb',database)
      const entity=validateManagedCollection(operation.entity),actual=await this.collectionDesign(database,entity,signal)
      if(!actual.writable||JSON.stringify(actual)!==JSON.stringify(operation.baseline))throw collectionDesignError('表结构已变化，请重新加载')
      const delta=collectionChanges(actual.settings,operation.settings)
      if(!Object.keys(delta).length)return emptyResult('没有结构修改')
      const {validator,...rest}=delta
      const settings=validator!==undefined?{...rest,validator:this.collectionOptions(operation.settings,false).validator}:rest
      checkAborted(signal)
      await this.client.db(database).command({collMod:entity,...settings},{timeoutMS:TIMEOUT_MS,signal})
      return emptyResult('集合结构已保存')
    }
    if (operation.action === 'mongo.createDatabase' || operation.action === 'mongo.dropDatabase') {
      requireWrite(context)
      validateDatabaseName('mongodb', database)
      const db = this.client.db(database)
      if (operation.action === 'mongo.createDatabase') {
        const initial = validateInitialCollection(operation.initialCollection)
        await db.createCollection(initial, { timeoutMS: TIMEOUT_MS })
        return emptyResult('数据库已创建')
      }
      await db.dropDatabase({ timeoutMS: TIMEOUT_MS })
      return emptyResult('数据库已删除')
    }
    if(operation.action==='mongo.createCollection'||operation.action==='mongo.renameCollection'||operation.action==='mongo.dropCollection'||operation.action==='mongo.clearCollection'){
      requireWrite(context)
      validateDatabaseName('mongodb',database)
      const entity=validateManagedCollection(operation.entity),db=this.client.db(database)
      const current=(await db.listCollections({name:entity},{nameOnly:false,batchSize:1,timeoutMS:TIMEOUT_MS,signal}).toArray())[0]
      checkAborted(signal)
      if(operation.action==='mongo.createCollection'){
        if(current)throw new Error('INVALID_INPUT: 集合名称已存在')
        await db.createCollection(entity,{...(operation.settings?this.collectionOptions(operation.settings,true):{}),timeoutMS:TIMEOUT_MS})
        return emptyResult('集合已创建')
      }
      if(!current||current.type!=='collection'||current.options?.capped===true||current.options?.timeseries||current.options?.clusteredIndex)throw new Error('INVALID_DATABASE: 不支持此集合的通用维护')
      const collection=db.collection(entity)
      if(operation.action==='mongo.renameCollection'){
        const next=validateManagedCollection(operation.newName)
        if(next===entity||(await db.listCollections({name:next},{nameOnly:true,timeoutMS:TIMEOUT_MS,signal}).toArray()).length)throw new Error('INVALID_INPUT: 集合名称已存在')
        checkAborted(signal)
        await collection.rename(next,{dropTarget:false,timeoutMS:TIMEOUT_MS})
        return emptyResult('集合已重命名')
      }
      if(operation.action==='mongo.dropCollection'){
        await collection.drop({timeoutMS:TIMEOUT_MS})
        return emptyResult('集合已删除')
      }
      const result=await collection.deleteMany({}, {timeoutMS:TIMEOUT_MS})
      if(!result.acknowledged)throw new Error('DATABASE_ERROR: MongoDB')
      return emptyResult('集合已清空',result.deletedCount)
    }
    const entity = resourceName(operation.entity, '集合')
    const collection = this.client.db(database).collection(entity)
    // Protocol metadata (especially error.code) must remain JavaScript numbers:
    // the driver uses their numeric identity for SDAM and retryable-read checks.
    // Decode only raw user documents with BSON wrappers below, not whole replies.
    const options = { maxTimeMS: TIMEOUT_MS, timeoutMS: TIMEOUT_MS, signal, promoteValues: true, promoteLongs: true }
    switch (operation.action) {
      case 'mongo.inspect': {
        const db = this.client.db(database)
        const inspection: ObjectInspection = { kind: 'collection', metrics: [] }
        let collectionInfo: Document | undefined
        try {
          const cursor = db.listCollections({ name: entity }, { ...options, nameOnly: false, batchSize: 1, raw: true })
          const data = await this.readCursor(cursor, 1, signal)
          if (data.documents?.[0]) collectionInfo = BSON.EJSON.parse(data.documents[0], { relaxed: false }) as Document
          if (collectionInfo?.type === 'view') inspection.kind = 'view'
        } catch { checkAborted(signal) }
        if (inspection.kind !== 'view') {
          try {
            const stats = await db.command({ collStats: entity, scale: 1 }, { signal, timeoutMS: TIMEOUT_MS, raw: false, promoteValues: true, promoteLongs: false })
            inspection.metrics = metrics(metric('文档数', stats.count), metric('已固定', stats.capped ?? (collectionInfo ? collectionInfo.options?.capped === true : undefined), 'boolean'), metric('数据大小', stats.size, 'bytes'), metric('对象的平均大小', stats.avgObjSize, 'bytes'), metric('存储大小', stats.storageSize, 'bytes'), metric('索引数', stats.nindexes), metric('索引的总大小', stats.totalIndexSize))
          } catch {
            checkAborted(signal)
            inspection.infoNote = '部分元数据不可用或无读取权限。'
            try { inspection.metrics.push(...metrics(metric('文档数', await collection.estimatedDocumentCount({ timeoutMS: TIMEOUT_MS })))) } catch { checkAborted(signal) }
          }
        }
        if (!collectionInfo) inspection.definitionNote = 'DDL 不可用或超出读取上限。'
        else {
          try {
            let indexes: Document[] = []
            let limited = false
            if (inspection.kind !== 'view') {
              const data = await this.readCursor(collection.listIndexes({ ...options, batchSize: 50, raw: true }), MAX_ROWS, signal)
              indexes = (data.documents || []).map(value => BSON.EJSON.parse(value, { relaxed: false }) as Document)
              limited = Boolean(data.truncated)
              if (!limited && !inspection.metrics.some(item => item.label === '索引数')) inspection.metrics.push(...metrics(metric('索引数', indexes.length)))
            }
            const generated = mongoDefinition(database, entity, collectionInfo, indexes)
            if (Buffer.byteLength(generated.definition, 'utf8') > MAX_BYTES) inspection.definitionNote = 'DDL 不可用或超出读取上限。'
            else {
              inspection.definition = generated.definition
              if (limited || generated.incomplete) inspection.definitionNote = '部分索引无法完整生成，请核对索引列表。'
            }
          } catch { checkAborted(signal); inspection.definitionNote = 'DDL 不可用或超出读取上限。' }
        }
        return { columns: [], rows: [], inspection }
      }
      case 'mongo.estimateCount': {
        const count=await collection.estimatedDocumentCount(options)
        return {columns:['count'],rows:[{count:String(count)}],totalRows:String(count),queryReadOnly:true}
      }
      case 'mongo.count': {
        const count = await collection.countDocuments(objectEjson(operation.filter, 'Filter'), { ...options, limit: 1000001 })
        return { columns: [], rows: [], totalRows: String(count), countLimited: count >= 1000001,queryReadOnly:true }
      }
      case 'mongo.find': {
        const { limit, offset } = page(operation)
        const settings=mongoFindSettings(operation.settings)
        const cursor = collection.find(objectEjson(operation.filter, 'Filter'), {
          ...options, ...settings, projection: projectionEjson(operation.projection), sort: sortEjson(operation.sort),
          skip: offset, limit: limit + 1, batchSize: Math.min(limit + 1, settings.batchSize||50), raw: true,
        })
        const result = await this.readCursor(cursor, limit, signal)
        if (result.truncated && result.documents?.length && result.truncationReason!=='document') result.nextOffset = offset + result.documents.length
        return {...result,queryReadOnly:true}
      }
      case 'mongo.profile':{
        const filter=objectEjson(operation.filter,'Filter')
        const pipeline=mongoProfilePipeline(operation.field,filter)
        const cursor=collection.aggregate(pipeline,{...options,batchSize:1,allowDiskUse:false,raw:true})
        const data=await this.readCursor(cursor,1,signal)
        if(data.truncated||!data.documents?.[0])throw Error('LIMIT_EXCEEDED: 数据分析结果不完整')
        return {columns:[],rows:[],queryReadOnly:true,serverProfile:readMongoServerProfile(operation.field,data.documents[0])}
      }
      case 'mongo.explain': {
        const command=mongoExplainCommand(entity,operation.query)
        const native=await this.client.db(database).command(command,{signal,timeoutMS:TIMEOUT_MS,promoteValues:true,promoteLongs:false})
        checkAborted(signal)
        const text=BSON.EJSON.stringify(native,{relaxed:false})
        if(Buffer.byteLength(text,'utf8')>1024*1024)throw Error('LIMIT_EXCEEDED: 执行计划过大')
        return {columns:[],rows:[],mongoPlan:text,queryReadOnly:true}
      }
      case 'mongo.aggregate': {
        const { limit } = page(operation)
        const pipeline = parsePipeline(operation.pipeline)
        const cursor = collection.aggregate([...pipeline, { $limit: limit + 1 }], {
          ...options, batchSize: Math.min(limit + 1, 50), allowDiskUse: false, raw: true,
        })
        return {...await this.readCursor(cursor, limit, signal),queryReadOnly:true}
      }
      case 'mongo.scriptWrite': {
        requireWrite(context)
        validateDatabaseName('mongodb',database)
        validateManagedCollection(entity)
        const {filter,value,opts}=validateMongoScriptWrite(operation)
        const method=operation.method
        if(method==='deleteOne'||method==='deleteMany'){const r=method==='deleteOne'?await collection.deleteOne(filter,options):await collection.deleteMany(filter,options);return emptyResult('操作已完成',r.deletedCount)}
        if(method==='updateOne'||method==='updateMany'){const r=method==='updateOne'?await collection.updateOne(filter,value as UpdateFilter<Document>,{...options,...opts}):await collection.updateMany(filter,value as UpdateFilter<Document>,{...options,...opts});return emptyResult('操作已完成',r.modifiedCount+r.upsertedCount)}
        if(method==='replaceOne'){const r=await collection.replaceOne(filter,value!,{...options,...opts});return emptyResult('操作已完成',r.modifiedCount+r.upsertedCount)}
        // Find-and-write results are never editable snapshots. Use raw BSON
        // output so Int64, Decimal128 and all other native types retain their identity.
        const findOpts={...options,...opts,raw:true as const,includeResultMetadata:false as const}
        const doc=method==='findOneAndDelete'?await collection.findOneAndDelete(filter,findOpts):method==='findOneAndUpdate'?await collection.findOneAndUpdate(filter,value as UpdateFilter<Document>,findOpts):await collection.findOneAndReplace(filter,value!,findOpts)
        if(!doc)return emptyResult('操作已完成')
        return this.singleDocument(doc)
      }
      case 'mongo.maskedAppend':{
        requireWrite(context)
        validateMaskTarget('mongodb',operation.sourceDatabase,database,entity)
        const target=await this.collectionDesign(database,entity,signal)
        if(!target.writable)throw Error('INVALID_INPUT: 脱敏传输目标或数据无效')
        return this.run({action:'mongo.insert',database,entity,documents:operation.documents,confirmed:true},context,signal)
      }
      case 'mongo.insert': {
        requireWrite(context)
        if (!Array.isArray(operation.documents) || operation.documents.length < 1 || operation.documents.length > MAX_ROWS) throw new Error('LIMIT_EXCEEDED: 每次新增 1 至 500 份文档')
        const documents = operation.documents.map(text => documentEjson(text, '新增文档'))
        if (Buffer.byteLength(BSON.EJSON.stringify(documents, { relaxed: false })) > MAX_BYTES) throw new Error('LIMIT_EXCEEDED: 单批文档最多 2 MiB')
        try {
          const result = await collection.insertMany(documents, { ...options, ordered: true })
          return emptyResult(`已新增 ${result.insertedCount} 份文档`, result.insertedCount)
        } catch (error) {
          if (error instanceof MongoBulkWriteError && error.insertedCount > 0) {
            throw new Error(`PARTIAL_WRITE: 本批已有 ${error.insertedCount} 份文档写入，其余文档失败；请刷新检查，勿直接重试整批`)
          }
          throw error
        }
      }
      case 'mongo.replace': {
        requireWrite(context)
        const { original, replacement } = checkedReplacement(operation.original, operation.document)
        const result = await collection.replaceOne(optimisticFilter(original), replacement, { ...options, upsert: false })
        if (result.matchedCount !== 1) throw new Error('EDIT_CONFLICT: 文档已被修改、删除或原始文档不完整，请刷新后重试')
        return emptyResult(`已替换 ${result.modifiedCount} 份文档`, result.modifiedCount)
      }
      case 'mongo.replaceBatch': {
        requireWrite(context)
        if(!Array.isArray(operation.edits)||!operation.edits.length||operation.edits.length>MAX_ROWS||Buffer.byteLength(JSON.stringify(operation.edits))>MAX_BYTES)throw new Error('LIMIT_EXCEEDED: 单批编辑最多 500 行和 2 MiB')
        const identities=new Set<string>()
        const edits=operation.edits.map(item=>{
          const pair=checkedReplacement(item.original,item.document),identity=BSON.EJSON.stringify(pair.original._id,{relaxed:false})
          if(identities.has(identity))throw new Error('INVALID_INPUT: 重复记录')
          identities.add(identity)
          BSON.serialize(pair.replacement)
          return pair
        })
        let completed=0
        for(const {original,replacement} of edits){
          checkAborted(signal)
          try{
            const result=await collection.replaceOne(optimisticFilter(original),replacement,{...options,upsert:false})
            if(result.matchedCount!==1)throw new Error('EDIT_CONFLICT: 文档已被修改、删除或原始文档不完整，请刷新后重试')
            completed++
          }catch(error){
            const failure=databaseError(error)
            return {...emptyResult('批量编辑未全部完成',completed),gridBatch:{total:edits.length,completed,atomic:false,failed:true,uncertain:!failure.message.startsWith('EDIT_CONFLICT:'),error:failure.message}}
          }
        }
        return {...emptyResult('操作已完成',completed),gridBatch:{total:edits.length,completed,atomic:false}}
      }
      case 'mongo.deleteBatch': {
        requireWrite(context)
        validateDatabaseName('mongodb',database);validateManagedCollection(entity)
        if(!Array.isArray(operation.originals)||!operation.originals.length||operation.originals.length>100||Buffer.byteLength(JSON.stringify(operation.originals))>MAX_BYTES)throw Error('GRID_DELETE: 单批删除最多 100 条记录及 2 MiB 原始值')
        const current=(await this.client.db(database).listCollections({name:entity},{nameOnly:false,batchSize:1,timeoutMS:TIMEOUT_MS,signal}).toArray())[0]
        if(!current||current.type!=='collection'||current.options?.capped||current.options?.timeseries||current.options?.encryptedFields||current.options?.clusteredIndex)throw Error('READ_ONLY: 只读对象')
        const seen=new Set<string>()
        const filters=operation.originals.map(text=>{
          const original=documentEjson(text,'原始文档'),filter=optimisticFilter(original),id=BSON.EJSON.stringify(original._id,{relaxed:false})
          if(seen.has(id))throw Error('INVALID_INPUT: 重复记录')
          seen.add(id);BSON.serialize(original);return filter
        })
        let completed=0
        for(const filter of filters){
          try{
            checkAborted(signal)
            const reply=await collection.deleteOne(filter,{...options,collation:{locale:'simple'}})
            if(reply.deletedCount!==1)throw Error('EDIT_CONFLICT: 文档已被修改或删除，请刷新后重试')
            completed++
          }catch(error){
            const failure=databaseError(error)
            return {...emptyResult('批量删除未全部完成',completed),gridBatch:{total:filters.length,completed,atomic:false,failed:true,uncertain:!failure.message.startsWith('EDIT_CONFLICT:'),error:failure.message}}
          }
        }
        return {...emptyResult('操作已完成',completed),gridBatch:{total:filters.length,completed,atomic:false}}
      }
      case 'mongo.delete': {
        requireWrite(context)
        const original = documentEjson(operation.original, '原始文档')
        const result = await collection.deleteOne(optimisticFilter(original), options)
        if (result.deletedCount !== 1) throw new Error('EDIT_CONFLICT: 文档已被修改或删除，请刷新后重试')
        return emptyResult('已删除 1 份文档', 1)
      }
      case 'mongo.indexes': {
        const cursor = collection.listIndexes({ ...options, batchSize: 50, raw: true })
        return {...await this.readCursor(cursor, MAX_ROWS, signal),queryReadOnly:true}
      }
      case 'mongo.createIndex': {
        requireWrite(context)
        parseIndexDraft(operation.keys,operation.options||'{}')
        const keys = objectEjson(operation.keys, '索引字段')
        if (Object.keys(keys).length < 1 || Object.keys(keys).length > 32) throw new Error('INVALID_INDEX: 索引需要 1 至 32 个字段')
        const index = new Map<string,IndexDirection>()
        for (const [name] of indexObjectEntries(operation.keys)) {
          const direction=keys[name]
          resourceName(name, '索引字段')
          const numeric = scalarNumber(direction)
          if (numeric === 1 || numeric === -1) index.set(name,numeric)
          else if (direction === 'text' || direction === 'hashed' || direction === '2d' || direction === '2dsphere') index.set(name,direction)
          else throw new Error('INVALID_INDEX: 索引方向必须是 1、-1、text、hashed、2d 或 2dsphere')
        }
        const rawOptions = objectEjson(operation.options, '索引选项')
        const indexOptions: CreateIndexesOptions = { ...options }
        for (const [key, value] of Object.entries(rawOptions)) {
          if (key === 'name') indexOptions.name = resourceName(value, '索引')
          else if (['unique', 'sparse', 'hidden'].includes(key)) {
            if (typeof value !== 'boolean') throw new Error('INVALID_INDEX: 索引布尔选项无效')
            Object.assign(indexOptions, { [key]: value })
          } else if (key === 'expireAfterSeconds') {
            const seconds = scalarNumber(value)
            if (seconds === undefined || !Number.isSafeInteger(seconds) || seconds < 0 || seconds > 2147483647) throw new Error('INVALID_INDEX: TTL 秒数无效')
            indexOptions.expireAfterSeconds = seconds
          } else if (key === 'partialFilterExpression') indexOptions.partialFilterExpression = plainObject(value, '部分索引条件')
          else if (key === 'collation') indexOptions.collation=mongoFindSettings({collation:BSON.EJSON.stringify(value,{relaxed:false})}).collation
          else throw new Error('INVALID_INDEX: 不支持的索引选项')
        }
        const name = await collection.createIndex(index, indexOptions)
        return emptyResult(`索引已创建：${name}`, 1)
      }
      case 'mongo.alterIndex': {
        requireWrite(context)
        validateDatabaseName('mongodb',database)
        validateManagedCollection(entity)
        const baseline=boundedText(operation.baseline,'索引快照',MAX_VALUE_BYTES)
        const old=readIndexBaseline(baseline),changes=indexAlterChanges(baseline,operation.changes)
        const data=await this.readCursor(collection.listIndexes({...options,batchSize:50,raw:true}),MAX_ROWS,signal)
        if(data.truncated||!data.documents?.includes(baseline))throw Error('EDIT_CONFLICT: 索引定义已变更，请刷新后重试')
        await this.client.db(database).command({collMod:entity,index:{name:old.name,...changes}},{signal,timeoutMS:TIMEOUT_MS})
        return emptyResult('索引属性已更新',1)
      }
      case 'mongo.dropIndex': {
        requireWrite(context)
        const name = resourceName(operation.name, '索引')
        if (name === '*' || name === '_id_') throw new Error('MONGO_POLICY: 不允许批量删除索引或删除 _id 索引')
        await collection.dropIndex(name, options)
        return emptyResult('索引已删除', 1)
      }
      default: throw new Error('INVALID_OPERATION: 不支持的 MongoDB 操作')
    }
  }

  private singleDocument(raw:Document|Uint8Array):OperationResult{
    if(raw instanceof Uint8Array&&raw.byteLength>MAX_VALUE_BYTES)return {...emptyResult('操作已完成'),truncated:true,truncationReason:'document'}
    // Require raw data for a typed BSON result. Do not reconstruct a
    // potentially promoted numeric document returned by an older driver.
    if(!(raw instanceof Uint8Array))return emptyResult('操作已完成；返回文档无法无损显示，请重新查询')
    const doc=BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true})
    const canonical=BSON.EJSON.stringify(doc,{relaxed:false})
    if(Buffer.byteLength(canonical)>MAX_VALUE_BYTES)return {...emptyResult('操作已完成'),truncated:true,truncationReason:'document'}
    const columns=Object.keys(doc).slice(0,100)
    const row=Object.fromEntries(columns.map(k=>[k,displayCell(doc[k]&&typeof doc[k]==='object'?BSON.EJSON.serialize(doc[k],{relaxed:false}):doc[k])]))
    return {columns,rows:[row],documents:[canonical],bsonTypes:[describeBsonDocument(doc,columns,newTypeBudget())],message:'操作已完成'}
  }
  private async readCursor(cursor: AbstractCursor<Document>, limit: number, signal: AbortSignal): Promise<OperationResult> {
    this.cursor = cursor
    const documents: string[] = []
    const rows: Record<string, string>[] = []
    const columns = new Set<string>()
    const bsonTypes: BsonTypeBranch[] = []
    const typeBudget = newTypeBudget()
    let bytes = 0
    let truncated = false
    let truncationReason:OperationResult['truncationReason']
    try {
      for await (const rawDocument of cursor) {
        checkAborted(signal)
        if (documents.length >= limit) { truncated = true; truncationReason='page'; break }
        if (rawDocument instanceof Uint8Array && rawDocument.byteLength > MAX_VALUE_BYTES) { truncated = true; truncationReason='document'; break }
        const document: Document = rawDocument instanceof Uint8Array
          ? BSON.deserialize(rawDocument, { promoteValues: false, promoteLongs: false, bsonRegExp: true })
          : rawDocument
        const canonical = BSON.EJSON.stringify(document, { relaxed: false })
        const size = Buffer.byteLength(canonical, 'utf8')
        if (size > MAX_VALUE_BYTES || bytes + size > MAX_BYTES) { truncated = true; truncationReason=size>MAX_VALUE_BYTES?'document':'bytes'; break }
        const row: Record<string, string> = Object.create(null) as Record<string, string>
        for (const [key, value] of Object.entries(document)) {
          // Keep a stable 100-column window. Fields already displayed in the
          // grid must not disappear merely because their order differs in a row.
          if (!columns.has(key) && columns.size >= 100) continue
          columns.add(key)
          row[key] = value && typeof value === 'object' ? displayCell(BSON.EJSON.serialize(value, { relaxed: false })) : displayCell(value)
        }
        documents.push(canonical)
        rows.push(row)
        bsonTypes.push(describeBsonDocument(document, Object.keys(row), typeBudget))
        bytes += size
      }
    } finally {
      await cursor.close()
      if (this.cursor === cursor) this.cursor = undefined
    }
    return {
      columns: [...columns], rows, documents, bsonTypes, truncated,
      ...(truncationReason?{truncationReason}:{}),
      message: truncated && truncationReason!=='page' ? '已达到行数或 2 MiB 返回上限（单文档最大 512 KiB），请缩小筛选范围' : undefined,
    }
  }
}
