import {createHash} from 'node:crypto'
import type {ConnectionConfig,SqlRow,SqlValue} from '../../shared/types'
import {isExtendedSql,type ExtendedSqlKind} from '../../shared/extended-sql'
import {protectedDatabase} from '../../shared/database-admin'
import {newBrowseFilter,type BrowseFilter} from '../../shared/browse-filter'
import type {DataFilePolicy} from '../../shared/file-transfer'
import type {MigrationCatalog,MigrationCopyOptions,MigrationMode,MigrationStep} from '../../shared/migration'
import {validateConnection} from '../connections/validation'
import {createTransport,type ConnectionTransport} from '../connections/transport'
import {loadConnectionTls} from '../connections/tls-material'
import {openExtendedSql} from '../connections/extended-sql-client'
import type {NativeSqlConnection} from '../connections/extended-sql-contract'
import type {SqliteProcessFactory} from '../operations/sqlite-client'
import {ExtendedSqlOperations} from '../operations/extended-sql'
import {compileExtendedFilter,paginateSql,postgresFamily,qualified,scalarEditableType,type NativeMetadata,type NativeMetadataColumn} from '../operations/extended-sql-dialect'
import {nativePlaceholder,quoteExtendedIdentifier as quote} from '../operations/extended-sql-policy'
import {MAX_BYTES,MAX_ROWS,MAX_VALUE_BYTES} from '../operations/common'
import {sqlFileValue} from '../file-transfer/records'
import {migrationBrowseFilter} from './condition'
import {checkedSnapshot,limitObjectNames,requireActive,reviewStep,type CopyCallbacks,type MigrationEndpoint} from './endpoint'
import type {SchemaObject,SchemaSnapshot} from './mysql-schema'

export interface ExtendedSqlShape {safe:boolean;writable:boolean;kind:ExtendedSqlKind;metadata:NativeMetadata}
export function extendedSqlShape(object?:SchemaObject):ExtendedSqlShape|undefined {
  const value=object?.details as ExtendedSqlShape|undefined
  return value&&isExtendedSql(value.kind)&&value.metadata&&Array.isArray(value.metadata.columns)?value:undefined
}
const error=(message:string)=>Error('MIGRATION_TYPE: '+message)
const signature=(metadata:NativeMetadata)=>JSON.stringify({columns:metadata.columns,primaryKeys:metadata.primaryKeys})
const simpleTypes=(kind:ExtendedSqlKind,meta:NativeMetadata)=>meta.columns.every(c=>scalarEditableType(c.type,kind)&&!/^money$|^smallmoney$/i.test(c.type))

/** Validate before binding so a database's implicit conversion cannot quietly
 * round decimal precision, truncate text, or reinterpret an exact integer. */
export function extendedTransferValue(kind:ExtendedSqlKind,column:NativeMetadataColumn,input:unknown):SqlValue {
  if(column.generated||column.identity)throw error('目标自动生成字段不能直接传输，请调整字段映射')
  if(input===null){if(!column.nullable)throw error('非空目标字段不能写入 NULL');return null}
  if(!scalarEditableType(column.type,kind))throw error('目标原生字段类型需要专用传输')
  const value=typeof input==='boolean'?input:sqlFileValue(input),type=column.type.toUpperCase()
  if(Buffer.isBuffer(value)||value===null)throw error('目标字段不接受二进制值')
  const raw=String(value)
  if(Buffer.byteLength(raw)>MAX_VALUE_BYTES)throw error('单个字段超过原生传输容量')
  if(/^(?:BOOL(?:EAN)?|BIT)$/.test(type)){
    if(typeof value==='boolean')return value
    if(!/^(?:0|1|true|false)$/i.test(raw))throw error('布尔值必须为 true、false、0 或 1')
    return raw==='1'||raw.toLowerCase()==='true'
  }
  if(/^(?:SMALLINT|INTEGER|INT(?:2|4|8)?|BIGINT|TINYINT|SERIAL|BIGSERIAL)$/.test(type)){
    if(!/^-?\d+$/.test(raw))throw error('整数目标字段需要精确整数')
    const bits=/^(?:BIGINT|INT8|BIGSERIAL)$/.test(type)?64:/^(?:SMALLINT|INT2)$/.test(type)?16:type==='TINYINT'?8:32
    const unsigned=kind==='sqlserver'&&type==='TINYINT',n=BigInt(raw)
    if(n<(unsigned?0n:-(1n<<BigInt(bits-1)))||n>=(1n<<BigInt(unsigned?bits:bits-1)))throw error('整数超出目标字段范围')
    return raw
  }
  if(/^(?:NUMBER|NUMERIC|DECIMAL)(?:\(|$)/.test(type)){
    const n=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw)
    if(!n)throw error('精确数值请使用普通十进制文本')
    const shape=/\((\d+)(?:,\s*(-?\d+))?\)/.exec(type),whole=n[2]!.replace(/^0+/,''),fraction=(n[3]||'').replace(/0+$/,'')
    if(shape){
      const precision=Number(shape[1]),scale=Number(shape[2]||0)
      if(scale>=0){if(whole.length>Math.max(0,precision-scale)||fraction.length>scale||scale>precision&&(n[3]||'').padEnd(scale,'0').slice(0,scale-precision).replace(/0/g,''))throw error('数值超出目标精度或小数位数')}
      else if(fraction||whole.length>precision-scale||whole&&!whole.endsWith('0'.repeat(-scale)))throw error('数值超出目标精度或小数位数')
    }
    return raw
  }
  if(/^(?:REAL|FLOAT(?:4|8)?|DOUBLE PRECISION|BINARY_FLOAT|BINARY_DOUBLE)(?:\(|$)/.test(type)){
    if(typeof value!=='number'&&typeof value!=='string'||!Number.isFinite(Number(value)))throw error('浮点目标字段需要有限数值')
    return raw
  }
  if(/^MONEY$|^SMALLMONEY$/.test(type))throw error('货币字段需要显式转换为精确数值')
  if(/^(?:DATE|TIME|TIMESTAMP|DATETIME|DATETIME2|SMALLDATETIME|DATETIMEOFFSET)(?:\b|\()/i.test(type)){
    if(typeof value!=='string')throw error('日期时间目标字段需要原生格式文本')
    if(!/^(?:\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?|\d{2}:\d{2}:\d{2})(?:\.\d+)?(?: ?[+-]\d{2}(?::?\d{2})?)?$/.test(raw))throw error('日期时间文本格式无效')
    const fraction=/\.(\d+)/.exec(raw)?.[1]||'',explicit=/\((\d+)\)/.exec(type)?.[1]
    const scale=explicit===undefined?type==='DATE'||type==='SMALLDATETIME'?0:type==='DATETIME'?3:6:Number(explicit)
    if(fraction.replace(/0+$/,'').length>scale)throw error('日期时间小数位超出目标精度')
    if(type==='DATE'&&postgresFamily(kind)&&raw.length!==10||type==='DATE'&&!postgresFamily(kind)&&kind!=='sqlserver'&&!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw))throw error('日期时间格式与目标数据库不兼容')
    if(kind==='sqlserver'&&type==='DATETIME'&&fraction.padEnd(3,'0').length===3&&!/[037]$/.test(fraction.padEnd(3,'0')))throw error('DATETIME 值不能精确表示该毫秒')
    if(type==='SMALLDATETIME'&&!/:00(?:\.0+)?$/.test(raw))throw error('SMALLDATETIME 仅支持整分钟值')
    return raw
  }
  if(/^(?:UUID|UNIQUEIDENTIFIER)$/.test(type)&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw))throw error('UUID 格式无效')
  if(typeof value!=='string')throw error('文本目标字段需要显式文本转换')
  const length=/\((\d+)\)$/.exec(type)
  if(length&&(kind==='sqlserver'?raw.length:[...raw].length)>Number(length[1]))throw error('文本超过目标字段长度')
  return raw
}

/** Native data-only endpoint. Schema DDL is deliberately never synthesized. */
export class ExtendedSqlMigrationEndpoint implements MigrationEndpoint {
  readonly kind:ExtendedSqlKind
  private closed=false
  private snapshot=false
  readonly operations:ExtendedSqlOperations
  private constructor(private client:NativeSqlConnection,private transport:ConnectionTransport,private signal:AbortSignal,config:ConnectionConfig,readonly identity:string){
    this.kind=client.kind;this.operations=new ExtendedSqlOperations(client,config)
    signal.addEventListener('abort',this.stop,{once:true})
  }
  private stop=()=>{void this.client.cancel().catch(()=>{}).then(()=>this.transport.close().catch(()=>{}))}
  static async open(input:ConnectionConfig,signal:AbortSignal,sqliteProcessFactory?:SqliteProcessFactory,sqliteModulePath?:string){
    const config=validateConnection(input)
    if(!isExtendedSql(config.kind))throw Error('MIGRATION_UNSUPPORTED: 当前数据库类型尚不支持此操作')
    requireActive(signal)
    const transport=await createTransport({ssh:config.ssh,proxy:config.proxy,timeoutMs:config.connectTimeoutMs})
    let client:NativeSqlConnection|undefined
    const stop=()=>{void (client?client.cancel().catch(()=>{}):Promise.resolve()).then(()=>transport.close().catch(()=>{}))}
    signal.addEventListener('abort',stop,{once:true})
    try{
      client=await openExtendedSql({config,transport,tls:await loadConnectionTls(config),sqliteProcessFactory,sqliteModulePath})
      requireActive(signal)
      const sql=postgresFamily(config.kind)?'SELECT current_database(), oid::text, EXTRACT(EPOCH FROM pg_postmaster_start_time())::text FROM pg_catalog.pg_database WHERE datname=current_database()':config.kind==='sqlserver'?"SELECT CONVERT(nvarchar(256),SERVERPROPERTY('ServerName')), CONVERT(varchar(20),DB_ID()), DB_NAME()":config.kind==='oracle'?"SELECT SYS_CONTEXT('USERENV','DB_UNIQUE_NAME'), SYS_CONTEXT('USERENV','CON_ID'), SYS_CONTEXT('USERENV','DB_NAME') FROM DUAL":config.kind==='dm'?'SELECT CAST(PERMANENT_MAGIC AS VARCHAR(128))':'SELECT DATABASE_ID, DATABASE_NAME FROM V$DATABASE'
      const result=await client.query({sql,signal,maxRows:2,maxBytes:4096})
      if(result.truncated||result.rows.length!==1||result.rows[0]!.some(v=>v===null||Buffer.isBuffer(v)||String(v)===''))throw Error('MIGRATION_DATABASE_ERROR: SERVER_IDENTITY')
      const identity=createHash('sha256').update(JSON.stringify([postgresFamily(config.kind)?'postgres-family':config.kind,result.rows[0]])).digest('hex')
      await client.rollback();requireActive(signal)
      return new ExtendedSqlMigrationEndpoint(client,transport,signal,config,identity)
    }catch(e){await client?.close().catch(()=>{});await transport.close().catch(()=>{});throw e}
    finally{signal.removeEventListener('abort',stop)}
  }
  async close(){if(this.closed)return;this.closed=true;this.signal.removeEventListener('abort',this.stop);await this.operations.close().catch(()=>{});await this.transport.close().catch(()=>{})}
  private context(write=false){return {writable:write,confirmed:write,signal:this.signal}}
  private async query(sql:string,parameters:SqlValue[]=[],maxRows=1000){requireActive(this.signal);return this.client.query({sql,parameters,maxRows,maxBytes:MAX_BYTES,signal:this.signal})}
  async catalog(database?:string):Promise<MigrationCatalog>{
    const roots=await this.operations.roots(this.context()),databases=roots.filter(n=>!n.readOnly).map(n=>n.database!)
    if(database===undefined)return {kind:this.kind,databases}
    if(!databases.includes(database))throw Error('MIGRATION_INPUT: 模式不存在或不允许操作')
    const objects=(await this.operations.catalog(database,this.context())).map(n=>({name:n.entity!,type:n.kind==='view'?'VIEW':'BASE TABLE',engine:this.kind}))
    limitObjectNames(objects,[],500)
    return {kind:this.kind,databases,objects}
  }
  async schema(database:string,names?:string[]):Promise<SchemaSnapshot>{
    if(protectedDatabase(this.kind,database))throw Error('MIGRATION_INPUT: 不允许操作系统模式')
    const objects=limitObjectNames((await this.catalog(database)).objects||[],names)
    const own=!this.operations.transactionActive
    if(own)await this.client.begin(true)
    try{
      const result:SchemaObject[]=[]
      for(const item of objects){
        const metadata=await this.operations.structure(database,item.name,this.signal),p1=nativePlaceholder(this.kind,1),p2=nativePlaceholder(this.kind,2)
        const sql=postgresFamily(this.kind)?'SELECT t.tgname FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname = '+p1+' AND c.relname = '+p2+' AND NOT t.tgisinternal ORDER BY t.tgname':this.kind==='sqlserver'?'SELECT t.name FROM sys.triggers t JOIN sys.objects o ON o.object_id=t.parent_id JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE s.name = '+p1+' AND o.name = '+p2+' ORDER BY t.name':'SELECT trigger_name FROM all_triggers WHERE table_owner = '+p1+' AND table_name = '+p2+' ORDER BY trigger_name'
        const triggers=await this.query(sql,[database,item.name],1000)
        if(triggers.truncated)throw Error('MIGRATION_LIMIT: 触发器元数据不完整')
        const triggerNames=triggers.rows.map(r=>String(r[0])),safe=metadata.tableType==='table'&&simpleTypes(this.kind,metadata)
        const details:ExtendedSqlShape={safe,writable:safe&&metadata.writableMetadata!==false&&!triggerNames.length,kind:this.kind,metadata}
        result.push({...item,definition:signature(metadata),triggerNames,details})
      }
      return checkedSnapshot(result)
    }finally{if(own)try{await this.client.rollback()}catch{this.stop();throw Error('MIGRATION_DATABASE_ERROR: READ_ROLLBACK')}}
  }
  async startSourceSnapshot(){if(this.snapshot)return;await this.operations.startReadSnapshot(this.signal);this.snapshot=true}
  async prepareTarget(){requireActive(this.signal)}
  async applyStep(_step:MigrationStep){throw Error('MIGRATION_UNSUPPORTED: 原生数据库结构修改需要人工执行 DDL')}
  private async object(database:string,name:string){const object=(await this.schema(database,[name])).objects[0],shape=extendedSqlShape(object);if(!object||!shape?.safe)throw error('当前原生对象包含不支持的字段或需要人工审核');return {object,shape}}
  async fileFields(database:string,name:string){return (await this.object(database,name)).shape.metadata.columns.map(c=>c.name)}
  async fileColumnTypes(database:string,name:string){return (await this.object(database,name)).shape.metadata.columns.map(c=>({name:c.name,type:c.type}))}
  async *fileRows(database:string,name:string,selected?:string[],filter?:BrowseFilter,snapshotStarted=false):AsyncIterable<Record<string,unknown>>{
    if(!snapshotStarted)await this.startSourceSnapshot()
    if(!this.snapshot)throw Error('MIGRATION_DATABASE_ERROR: SOURCE_SNAPSHOT_REQUIRED')
    const {shape}=await this.object(database,name),meta=shape.metadata,columns=selected||meta.columns.map(c=>c.name)
    if(!columns.length||new Set(columns).size!==columns.length||columns.some(n=>!meta.columns.some(c=>c.name===n)))throw error('源字段不存在或重复')
    const plan=compileExtendedFilter(this.kind,database,name,filter||newBrowseFilter(),new Set(meta.columns.map(c=>c.name)))
    const order=meta.primaryKeys.length?meta.primaryKeys:meta.columns.map(c=>c.name)
    const tie=order.filter(n=>!filter?.sort.some(s=>s.field===n))
    const sql=plan.sql.replace(/^SELECT \*/, 'SELECT '+columns.map(n=>quote(this.kind,n)).join(', '))+(tie.length?(plan.ordered?', ':' ORDER BY ')+tie.map(n=>quote(this.kind,n)).join(', '):'')
    let offset=0
    for(;;){
      const result=await this.query(paginateSql(this.kind,sql,offset,MAX_ROWS,true),plan.parameters,MAX_ROWS)
      if(result.columns.length!==columns.length||result.columns.some((c,i)=>c.name!==columns[i]))throw error('传输期间字段定义发生变化')
      if(!result.rows.length){if(result.truncated)throw error('单条记录超过原生读取容量');break}
      for(const row of result.rows){
        if(row.length!==columns.length||row.some(v=>Buffer.isBuffer(v)||typeof v==='string'&&Buffer.byteLength(v)>MAX_VALUE_BYTES))throw error('记录包含不支持的原生值')
        yield Object.fromEntries(columns.map((c,i)=>[c,row[i]]))
      }
      offset+=result.rows.length
      if(!Number.isSafeInteger(offset))throw Error('MIGRATION_LIMIT: 记录数量超过安全分页范围')
      if(result.rows.length<MAX_ROWS&&!result.truncated)break
    }
  }
  async fileWrite(database:string,name:string,columns:string[],policy:DataFilePolicy,records:AsyncIterable<Record<string,unknown>>,beforeCommit:()=>void,committed:(n:number)=>void,allowEmpty=false){
    if(policy!=='append')throw Error('MIGRATION_UNSUPPORTED: 原生数据库当前仅支持追加数据，冲突时整批回滚')
    const {shape}=await this.object(database,name),meta=shape.metadata
    if(!shape.writable||!columns.length||new Set(columns).size!==columns.length||columns.some(n=>!meta.columns.some(c=>c.name===n&&!c.generated&&!c.identity))||meta.columns.some(c=>!c.nullable&&!c.generated&&!c.identity&&c.defaultValue===undefined&&!columns.includes(c.name)))throw error('目标字段或自动生成属性需要人工审核')
    await this.operations.execute({action:'mysql.begin',confirmed:true},this.context(true))
    let total=0,batch:SqlRow[]=[],bytes=0,committing=false
    const flush=async()=>{if(!batch.length)return;await this.operations.execute({action:'mysql.import',database,entity:name,rows:batch,confirmed:true},this.context(true));total+=batch.length;batch=[];bytes=0}
    try{
      const target=qualified(this.kind,database,name)
      await this.query(this.kind==='sqlserver'?'SELECT TOP (1) 1 AS dbex_lock FROM '+target+' WITH (TABLOCKX, HOLDLOCK)':'LOCK TABLE '+target+' IN ROW EXCLUSIVE MODE',[],1)
      const locked=(await this.object(database,name)).shape
      if(!locked.writable||signature(locked.metadata)!==signature(meta))throw Error('MIGRATION_STALE: 目标结构已变化，请重新预览')
      for await(const record of records){
        requireActive(this.signal)
        if(columns.some(c=>!Object.hasOwn(record,c)))throw error('传输记录缺少已映射字段')
        const row=Object.fromEntries(columns.map(n=>[n,extendedTransferValue(this.kind,meta.columns.find(c=>c.name===n)!,record[n])])),size=Buffer.byteLength(JSON.stringify(row))
        if(size>MAX_BYTES-2048)throw error('单条记录超过原生写入容量')
        if(batch.length&&(batch.length>=MAX_ROWS||bytes+size>MAX_BYTES-2048))await flush()
        batch.push(row);bytes+=size
      }
      await flush();if(!total&&!allowEmpty)throw Error('FILE_TRANSFER: 没有可导入的记录')
      beforeCommit();committing=true;await this.operations.execute({action:'mysql.commit',confirmed:true},this.context(true));committed(total)
    }catch(e){if(!committing&&!this.operations.disconnected)await this.operations.execute({action:'mysql.rollback'},this.context()).catch(()=>{});throw e}
  }
  async copyFrom(source:MigrationEndpoint,sourceDb:string,targetDb:string,object:SchemaObject,options:MigrationCopyOptions,...[read,pending,beforeCommit,committed]:CopyCallbacks){
    if(!(source instanceof ExtendedSqlMigrationEndpoint)||source.kind!==this.kind)throw Error('MIGRATION_UNSUPPORTED: 跨引擎传输需要显式字段映射')
    const a=extendedSqlShape(object),b=(await this.object(targetDb,object.name)).shape
    if(!a?.safe||!b.writable||signature(a.metadata)!==signature(b.metadata)||b.metadata.columns.some(c=>c.generated||c.identity))throw error('源和目标字段需要显式映射或人工审核')
    const columns=a.metadata.columns.map(c=>c.name),rows=source.fileRows(sourceDb,object.name,columns,options.condition?migrationBrowseFilter(options.condition):undefined,true)
    let count=0
    async function* records(){for await(const row of rows){count++;read(1,Buffer.byteLength(JSON.stringify(row)));pending(count);yield row}}
    await this.fileWrite(targetDb,object.name,columns,options.policy,records(),beforeCommit,n=>{committed(n);pending(0)},true)
  }
}

export function planExtendedSqlMigration(source:SchemaSnapshot,target:SchemaSnapshot,mode:MigrationMode):MigrationStep[]{
  return source.objects.map((object,i)=>{
    const step=reviewStep(object.name,i),a=extendedSqlShape(object),b=extendedSqlShape(target.objects.find(t=>t.name===object.name))
    if(!a?.safe||!b?.writable||object.triggerNames.length||signature(a.metadata)!==signature(b.metadata))return {...step,changes:['NATIVE SCHEMA DDL REQUIRES MANUAL REVIEW; DATA TRANSFER NEEDS AN EXISTING COMPATIBLE TARGET']}
    if(mode==='schema')return {...step,action:'same' as const,changes:[]}
    if(b.metadata.columns.some(c=>c.generated||c.identity))return {...step,changes:['IDENTITY OR GENERATED COLUMNS REQUIRE EXPLICIT FIELD MAPPING']}
    return {...step,action:'copy' as const,executable:true,transfer:true,changes:['APPEND NATIVE DATA IN ONE TRANSACTION']}
  })
}
