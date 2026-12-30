import type { ExtendedSqlKind } from '../../shared/extended-sql'
import type { ConnectionConfig, ExplorerNode, MysqlOperation, OperationResult, SqlGridDelete, SqlGridEdit, SqlRow, SqlValue } from '../../shared/types'
import type { OperationContext } from './common'
import type { NativeSqlConnection, NativeSqlResult } from '../connections/extended-sql-contract'
import { checkAborted, databaseError, displayCell, emptyResult, MAX_BYTES, MAX_ROWS, MAX_VALUE_BYTES, page, requireWrite, resourceName, sqlRow } from './common'
import { bindExtendedSql, inspectExtendedSql, nativePlaceholder, quoteExtendedIdentifier } from './extended-sql-policy'
import {reviewNativeStructure} from './extended-sql-review'
import {verifyOracleReadReferences} from './extended-sql-read-references'
import { columnCatalogSql, compileExtendedFilter, indexCatalogSql, oracleFamily, paginateSql, postgresFamily, primaryKeySql, qualified, scalarEditableType, schemaCatalogSql, tableCatalogSql, type NativeMetadata, type NativeMetadataColumn, type NativeMetadataIndex, type SqlPlan } from './extended-sql-dialect'

export const extendedSqlActions=['nativeSql.structureReview','mysql.query','mysql.browse','mysql.structure','mysql.inspect','mysql.insert','mysql.insertBatch','mysql.update','mysql.updateBatch','mysql.delete','mysql.deleteBatch','mysql.import','mysql.begin','mysql.commit','mysql.rollback'] as const
export const extendedWriteActions=new Set<string>(['mysql.insert','mysql.insertBatch','mysql.update','mysql.updateBatch','mysql.delete','mysql.deleteBatch','mysql.import','mysql.begin','mysql.commit'])
const text=(v:unknown)=>v===null||v===undefined?'':String(v)
const bool=(v:unknown)=>v===true||v===1||v==='1'||v==='YES'||v==='Y'
const resultError=(message:string)=>Error('METADATA_INCOMPLETE: '+message)
const scalar=(v:unknown):v is SqlValue=>v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v))

/** A physical native connection belongs to exactly one explorer session.
 * Schema names are separate from the fixed configured database/service. */
export class ExtendedSqlOperations {
  private transaction=false
  private busy=false
  private closed=false
  private selectedSchema?:string
  readonly kind:ExtendedSqlKind
  constructor(readonly client:NativeSqlConnection,readonly config:ConnectionConfig){this.kind=client.kind}
  get transactionActive(){return this.transaction}
  get disconnected(){return this.closed||this.client.disconnected()}
  async close(){if(this.closed)return;this.closed=true;this.transaction=false;await this.client.close()}
  async cancel(){this.closed=true;this.transaction=false;await this.client.cancel()}
  /** Dedicated read endpoint: keep one stable native snapshot across pages. */
  async startReadSnapshot(signal?:AbortSignal){
    if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有事务')
    if(this.kind==='sqlserver')await this.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE',[],signal,1)
    await this.client.begin(true);this.transaction=true
    try{if(postgresFamily(this.kind))await this.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',[],signal,1)}
    catch(error){await this.cancel().catch(()=>{});throw error}
  }
  private async query(sql:string,parameters:SqlValue[]=[],signal?:AbortSignal,maxRows=1000):Promise<NativeSqlResult>{
    checkAborted(signal)
    if(this.disconnected)throw Error('SESSION_CLOSED: 会话已关闭，请重新连接')
    return this.client.query({sql,parameters,signal,maxRows,maxBytes:MAX_BYTES,timeoutMs:30000})
  }
  private async plan(plan:SqlPlan,signal?:AbortSignal,maxRows=1000){return this.query(plan.sql,plan.parameters,signal,maxRows)}
  private complete(result:NativeSqlResult,label:string){if(result.truncated)throw resultError(label+'超过有界读取范围，请缩小模式范围后重试');return result.rows}
  private schema(input:unknown){return resourceName(input,'模式')}
  private protectedSchema(schema:string){
    const s=schema.toUpperCase()
    if(postgresFamily(this.kind))return s==='INFORMATION_SCHEMA'||s.startsWith('PG_')
    if(this.kind==='sqlserver')return ['SYS','INFORMATION_SCHEMA','GUEST'].includes(s)
    return ['SYS','SYSTEM',...(this.kind==='dm'?[]:['SYSDBA']),'SYSAUDITOR','SYSSSO','SYSCAT','MDSYS','CTXSYS','XDB','AUDSYS','DBSNMP','OUTLN'].includes(s)
  }
  private writableSchema(schema:string){if(this.protectedSchema(schema))throw Error('READ_ONLY: 系统模式不支持数据写入')}
  private async scope(schema:string|undefined,signal?:AbortSignal){
    if(!schema||this.selectedSchema===schema||this.kind==='sqlserver')return
    const q=quoteExtendedIdentifier(this.kind,this.schema(schema))
    const sql=postgresFamily(this.kind)?'SET search_path TO pg_catalog, '+q:this.kind==='dm'?'SET SCHEMA '+q:'ALTER SESSION SET CURRENT_SCHEMA = '+q
    await this.query(sql,[],signal,1);this.selectedSchema=schema
  }
  private async read<T>(work:()=>Promise<T>){
    if(this.transaction)return work()
    await this.client.begin(true)
    try{return await work()}finally{if(!this.disconnected)try{await this.client.rollback()}catch{await this.cancel().catch(()=>{});throw Error('SESSION_CLOSED: 读取事务无法结束，连接已关闭，请重新连接')}}
  }
  private async atomic<T>(work:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
    const existing=this.transaction;let committing=false
    if(existing)await this.query(this.kind==='sqlserver'?'SAVE TRANSACTION dbex_b14_grid':'SAVEPOINT dbex_b14_grid',[],signal,1)
    else await this.client.begin(false)
    try{
      const result=await work()
      if(existing){if(postgresFamily(this.kind))await this.query('RELEASE SAVEPOINT dbex_b14_grid',[],signal,1)}
      else {committing=true;await this.client.commit()}
      return result
    }catch(error){
      if(committing||this.disconnected||signal?.aborted){await this.cancel().catch(()=>{});throw Error('WRITE_UNCERTAIN: 写入结果待核对，请重新连接；已提交的操作不会重试')}
      try{
        if(existing){await this.query(this.kind==='sqlserver'?'ROLLBACK TRANSACTION dbex_b14_grid':postgresFamily(this.kind)?'ROLLBACK TO SAVEPOINT dbex_b14_grid':'ROLLBACK TO dbex_b14_grid',[],signal,1);if(postgresFamily(this.kind))await this.query('RELEASE SAVEPOINT dbex_b14_grid',[],signal,1)}
        else await this.client.rollback()
      }catch{await this.cancel().catch(()=>{});throw Error('WRITE_UNCERTAIN: 无法确认回滚结果，请重新连接核对')}
      throw error
    }
  }
  async roots(context:OperationContext):Promise<ExplorerNode[]>{
    checkAborted(context.signal)
    const preferred=this.config.sqlOptions?.schema?this.schema(this.config.sqlOptions.schema):undefined
    return this.read(async()=>{
      const data=await this.query(schemaCatalogSql(this.kind),[],context.signal,2000)
      const schemas=[...new Set(this.complete(data,'模式目录').map(row=>this.schema(row[0])))]
      // A default schema sets the initial workspace location, not a catalog
      // filter. Keep the server's visible schemas and prefer an existing default.
      if(preferred&&schemas.includes(preferred)){schemas.splice(schemas.indexOf(preferred),1);schemas.unshift(preferred)}
      return schemas.map(schema=>({id:'schema:'+schema,label:schema,kind:'database' as const,database:schema,readOnly:this.protectedSchema(schema)}))
    })
  }
  async catalog(schemaInput:string,context:OperationContext):Promise<ExplorerNode[]>{
    const schema=this.schema(schemaInput)
    return this.read(async()=>{
      const data=await this.plan(tableCatalogSql(this.kind,schema),context.signal,2000)
      return this.complete(data,'对象目录').map(row=>{const entity=resourceName(row[0]),view=text(row[1])==='VIEW';return {id:JSON.stringify(['sql-object',schema,entity]),label:entity,kind:view?'view' as const:'table' as const,database:schema,entity,readOnly:view||this.protectedSchema(schema)}})
    })
  }
  async structure(schemaInput:string,entityInput:string,signal?:AbortSignal):Promise<NativeMetadata>{
    const schema=this.schema(schemaInput),entity=resourceName(entityInput)
    const items=await this.plan(tableCatalogSql(this.kind,schema),signal,2000)
    const object=this.complete(items,'对象目录').find(r=>text(r[0])===entity)
    if(!object)throw Error('OBJECT_NOT_FOUND: 对象不存在或当前账户无权查看')
    const tableType=text(object[1])==='VIEW'?'view':'table'
    const rawColumns=this.complete(await this.plan(columnCatalogSql(this.kind,schema,entity),signal,501),'字段目录')
    if(!rawColumns.length||rawColumns.length>500)throw resultError('无法完整读取字段')
    const columns:NativeMetadataColumn[]=rawColumns.map(r=>{
      let type=text(r[1]),generated=false,identity=false,nullable=false
      if(postgresFamily(this.kind)){
        nullable=r[2]==='YES';identity=r[8]==='YES';generated=r[9]!==undefined&&r[9]!=='NEVER'
        if(type==='USER-DEFINED'||type==='ARRAY')type=type+' '+text(r[4])
        else if(['character varying','character','varchar','char'].includes(type)&&r[5]!==null&&r[5]!==undefined)type+='('+text(r[5])+')'
        else if(['numeric','decimal'].includes(type)&&r[6]!==null&&r[6]!==undefined)type+='('+text(r[6])+(r[7]!==null&&r[7]!==undefined?','+text(r[7]):'')+')'
        else if(/^time(?:stamp)?(?: |$)/i.test(type)&&r[10]!==null&&r[10]!==undefined)type=type.replace(/^(timestamp|time)/i,'$1('+text(r[10])+')')
      }else if(this.kind==='sqlserver'){
        nullable=bool(r[2]);identity=bool(r[7]);generated=bool(r[8])
        if(type.toLowerCase()==='timestamp')type='rowversion'
        if(/^(?:n?varchar|n?char|varbinary|binary)$/i.test(type))type+='('+(Number(r[4])===-1?'max':String(/^n/i.test(type)?Number(r[4])/2:Number(r[4])))+')'
        else if(/^(?:numeric|decimal)$/i.test(type))type+='('+text(r[5])+','+text(r[6])+')'
        else if(/^(?:datetime2|datetimeoffset|time)$/i.test(type))type+='('+text(r[6])+')'
        if(bool(r[9]))type='USER-DEFINED '+type
      }else{
        nullable=r[2]==='Y'
        if(/^(?:varchar2?|nvarchar2?|n?char)$/i.test(type)&&r[4]!==null&&r[4]!==undefined)type+='('+text(r[4])+')'
        else if(/^(?:number|numeric|decimal)$/i.test(type)&&r[5]!==null&&r[5]!==undefined)type+='('+text(r[5])+(r[6]!==null&&r[6]!==undefined?','+text(r[6]):'')+')'
        if(r[7]!==null&&r[7]!==undefined&&text(r[7]))type='USER-DEFINED '+text(r[7])+'.'+type
        // Identity/virtual attributes differ across vendor versions. Identity
        // metadata is not guessed from type names or displayed defaults.
      }
      return {name:resourceName(r[0],'字段'),type,nullable,defaultValue:r[3]===null||r[3]===undefined?undefined:text(r[3]).trim(),generated,identity,comment:''}
    })
    let writableMetadata=this.kind==='postgresql'||this.kind==='sqlserver'
    if(this.kind==='gaussdb'){
      // GaussDB 8.x uses attidentity + pg_attrdef.adgencol, rather than
      // PostgreSQL's attgenerated. Probe attribute names before a query:
      // a failed SELECT would abort the surrounding native transaction.
      const available=this.complete(await this.query("SELECT c.relname, a.attname FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='pg_catalog' AND c.relname IN ('pg_attribute','pg_attrdef') AND a.attname IN ('attidentity','adgencol','adsrc_on_update') AND a.attnum>0 AND NOT a.attisdropped",[],signal,20),'原生字段能力目录')
      const found=new Set(available.map(r=>text(r[0])+'.'+text(r[1])))
      if(['pg_attribute.attidentity','pg_attrdef.adgencol','pg_attrdef.adsrc_on_update'].every(v=>found.has(v))){
        const attrs=this.complete(await this.query('SELECT a.attname, a.attidentity, d.adgencol, d.adsrc_on_update FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname=$1 AND c.relname=$2 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum',[schema,entity],signal,1000),'自动生成字段目录')
        writableMetadata=columns.every(c=>attrs.filter(r=>text(r[0])===c.name).length===1)&&attrs.every(r=>['','0','\0','a','d','n'].includes(text(r[1]))&&['','0','\0','s'].includes(text(r[2])))
        for(const c of columns){const a=attrs.find(r=>text(r[0])===c.name);if(a){c.identity=['a','d','n'].includes(text(a[1]));c.generated=text(a[2])==='s'||text(a[3]).trim().length>0}}
      }
    }
    if(this.kind==='oracle'||this.kind==='yashandb'){
      // These attributes are mandatory for mutations. Older catalogs remain
      // browseable, but cannot silently treat every column as user-writable.
      try{
        const attrs=this.complete(await this.query('SELECT column_name, identity_column, virtual_column FROM all_tab_cols WHERE owner = '+nativePlaceholder(this.kind,1)+' AND table_name = '+nativePlaceholder(this.kind,2),[schema,entity],signal,1000),'自动生成字段目录')
        writableMetadata=columns.every(c=>attrs.filter(r=>text(r[0])===c.name).length===1)&&attrs.every(r=>['YES','NO','Y','N'].includes(text(r[1]))&&['YES','NO','Y','N'].includes(text(r[2])))
        for(const c of columns){const a=attrs.find(r=>text(r[0])===c.name);if(a){c.identity=bool(a[1]);c.generated=bool(a[2])}}
      }catch(error){checkAborted(signal);if(this.disconnected)throw error;writableMetadata=false}
    }
    if(this.kind==='dm'){
      try{
        // DM INFO2 is an identity bit only for ordinary row-store tables.
        // HUGE/partition children use other meanings, so they remain read-only.
        const sql="SELECT c.NAME, (c.INFO2 & 1), (COALESCE(i.INFO1,0) & 1), (COALESCE(i.INFO1,0) & 64) FROM SYS.SYSOBJECTS t JOIN SYS.SYSOBJECTS s ON s.ID=t.SCHID AND s.TYPE$='SCH' JOIN SYS.SYSCOLUMNS c ON c.ID=t.ID LEFT JOIN SYS.SYSCOLINFOS i ON i.ID=c.ID AND i.COLID=c.COLID WHERE s.NAME=? AND t.NAME=? AND t.SUBTYPE$='UTAB' AND t.PID=-1 AND (t.INFO3 & 0X3F) NOT BETWEEN 0X21 AND 0X27 AND NOT EXISTS (SELECT 1 FROM SYS.SYSOBJECTS child WHERE child.PID=t.ID AND child.SUBTYPE$='UTAB') ORDER BY c.COLID"
        const attrs=this.complete(await this.query(sql,[schema,entity],signal,1000),'自动生成字段目录')
        writableMetadata=columns.every(c=>attrs.filter(r=>text(r[0])===c.name).length===1)
        for(const c of columns){const a=attrs.find(r=>text(r[0])===c.name);if(a){c.identity=bool(a[1]);c.generated=bool(a[2])||Number(a[3])!==0}}
      }catch(error){checkAborted(signal);if(this.disconnected)throw error;writableMetadata=false}
    }
    if(new Set(columns.map(c=>c.name)).size!==columns.length)throw resultError('字段名称重复')
    const primaryKeys=tableType==='table'?this.complete(await this.plan(primaryKeySql(this.kind,schema,entity),signal,501),'主键目录').map(r=>resourceName(r[0])):[]
    if(primaryKeys.some(k=>!columns.some(c=>c.name===k))||new Set(primaryKeys).size!==primaryKeys.length)throw resultError('主键目录不完整')
    const indexRows=this.complete(await this.plan(indexCatalogSql(this.kind,schema,entity),signal,2000),'索引目录'),indexes:NativeMetadataIndex[]=[]
    if(postgresFamily(this.kind))for(const r of indexRows)indexes.push({name:text(r[0]),definition:text(r[1]),columns:[],primary:false,unique:/^CREATE UNIQUE INDEX\b/i.test(text(r[1]))})
    else for(const r of indexRows){
      const name=text(r[0]);let index=indexes.find(i=>i.name===name)
      if(!index){index={name,definition:'',columns:[],unique:this.kind==='sqlserver'?bool(r[2]):r[2]==='UNIQUE',primary:this.kind==='sqlserver'?bool(r[3]):false};indexes.push(index)}
      if(r[1]!==null)index.columns.push(text(r[1]))
    }
    return {schema,entity,tableType,columns,primaryKeys,indexes,writableMetadata}
  }
  private capabilities(meta:NativeMetadata){
    const nativeTable=meta.tableType==='table'&&!this.protectedSchema(meta.schema)&&meta.writableMetadata!==false
    const comparable=meta.columns.every(c=>scalarEditableType(c.type,this.kind))
    return {insert:nativeTable,update:nativeTable&&comparable&&meta.primaryKeys.length>0,delete:nativeTable&&comparable&&meta.primaryKeys.length>0,import:nativeTable,transactional:nativeTable}
  }
  private structureResult(meta:NativeMetadata):OperationResult {
    return {columns:['name','type','nullable','key','extra','comment','default','hasDefault','engine','indexes'],rows:meta.columns.map(c=>({name:c.name,type:c.type,nullable:String(c.nullable),key:meta.primaryKeys.includes(c.name)?'PRI':'',extra:c.generated?'GENERATED':c.identity?'IDENTITY':'',comment:c.comment,default:c.defaultValue??'',hasDefault:String(c.defaultValue!==undefined||c.identity),engine:this.kind,indexes:meta.indexes.filter(i=>i.columns.includes(c.name)).map(i=>i.name+(i.unique?' (unique)':'')).join(', ')})),primaryKeys:meta.primaryKeys,objectCapabilities:this.capabilities(meta)}
  }
  private result(data:NativeSqlResult,limit:number,offset=0,table?:NativeMetadata):OperationResult {
    const names=data.columns.map(c=>c.name),unique=new Set(names).size===names.length
    if(!unique)throw Error('RESULT_COLUMNS: 查询包含重名列，请给列设置不同别名')
    const source=data.rows.slice(offset,offset+limit),rows:Record<string,string>[]=[],rawRows:SqlRow[]=[],nullCells:number[][]=[],binaryCells:Record<string,string>[]=[]
    let editable:boolean=unique,bytes=0,byteLimited=false
    for(const row of source){
      if(row.length!==names.length)throw resultError('结果字段与数据不匹配')
      const current:Record<string,string>=Object.create(null),raw:SqlRow=Object.create(null),nulls:number[]=[],binary:Record<string,string>=Object.create(null)
      let rowBytes=0
      for(let i=0;i<names.length;i++){
        const name=names[i]!,value=row[i]!
        if(value===null)nulls.push(i)
        if(Buffer.isBuffer(value)){editable=false;if(value.length<=MAX_VALUE_BYTES)binary[name]=value.toString('base64');rowBytes+=value.length;if(value.length>MAX_VALUE_BYTES)byteLimited=true}
        else if(scalar(value)){raw[name]=value;rowBytes+=Buffer.byteLength(value===null?'null':String(value));if(typeof value==='string'&&Buffer.byteLength(value)>MAX_VALUE_BYTES){editable=false;byteLimited=true}}
        else throw resultError('驱动返回了不支持的值类型')
        current[name]=displayCell(value)
      }
      if(bytes+rowBytes>MAX_BYTES){byteLimited=true;break}
      bytes+=rowBytes;rows.push(current);rawRows.push(raw);nullCells.push(nulls);binaryCells.push(binary)
    }
    const more=data.truncated||data.rows.length>offset+limit||rows.length<source.length
    return {columns:names,columnTypes:data.columns.map(c=>c.type),rows,nullCells,...(binaryCells.some(r=>Object.keys(r).length)?{binaryCells}:{}),...(editable&&!byteLimited?{rawRows}:{}),...(more?{...(rows.length?{nextOffset:offset+rows.length}:{}),truncated:true,truncationReason:byteLimited?'bytes':'page'}:{}),...(byteLimited?{truncated:true,truncationReason:'bytes'}:{}),...(table?{primaryKeys:table.primaryKeys,objectCapabilities:this.capabilities(table)}:{})}
  }
  async execute(operation:MysqlOperation,context:OperationContext):Promise<OperationResult>{
    if(this.busy)throw Error('SESSION_BUSY: 当前连接正在执行操作')
    if(!extendedSqlActions.includes(operation.action as typeof extendedSqlActions[number]))throw Error('INVALID_OPERATION: 当前数据库不支持此操作')
    this.busy=true;const started=Date.now()
    try{
      checkAborted(context.signal)
      const result=await this.run(operation,context)
      return {...result,durationMs:Date.now()-started,transaction:this.transaction,disconnected:this.disconnected}
    }catch(error){throw databaseError(error)}finally{this.busy=false}
  }
  private async run(op:MysqlOperation,context:OperationContext):Promise<OperationResult>{
    const signal=context.signal
    if(op.action==='mysql.begin'){
      requireWrite(context);if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
      await this.client.begin(false);this.transaction=true;return emptyResult('事务已开始')
    }
    if(op.action==='mysql.commit'||op.action==='mysql.rollback'){
      if(op.action==='mysql.commit')requireWrite(context)
      if(!this.transaction)return emptyResult('当前没有活动事务')
      try{if(op.action==='mysql.commit')await this.client.commit();else {await this.client.rollback();this.selectedSchema=undefined}}
      catch{await this.cancel().catch(()=>{});throw Error('WRITE_UNCERTAIN: 事务结果待核对，请重新连接')}
      this.transaction=false;return emptyResult(op.action==='mysql.commit'?'事务已提交':'事务已回滚')
    }
    if(op.action==='mysql.query')return this.userQuery(op,context)
    if(!('database' in op)||!('entity' in op))throw Error('INVALID_OPERATION: 不支持此操作')
    const schema=this.schema(op.database),entity=resourceName(op.entity)
    if(op.action==='nativeSql.structureReview'){
      if(this.transaction)throw Error('TRANSACTION_ACTIVE: 请先结束当前事务')
      return this.read(async()=>({columns:[],rows:[],nativeStructureReview:await reviewNativeStructure(this.kind,await this.structure(schema,entity,signal),(sql,parameters)=>this.query(sql,parameters,signal,2000))}))
    }
    if(op.action==='mysql.structure')return this.read(async()=>this.structureResult(await this.structure(schema,entity,signal)))
    if(op.action==='mysql.inspect')return this.inspect(schema,entity,signal)
    if(op.action==='mysql.browse')return this.browse(op,signal)
    requireWrite(context);this.writableSchema(schema)
    return this.atomic(async()=>{
      const meta=await this.structure(schema,entity,signal)
      if(meta.tableType!=='table')throw Error('READ_ONLY: 视图不开放记录写入')
      if(meta.writableMetadata===false)throw Error('METADATA_INCOMPLETE: 当前服务器未提供完整的自动生成字段属性，请通过原生 SQL 操作')
      if(op.action==='mysql.insert')return this.insertRows(meta,[op.values],signal)
      if(op.action==='mysql.import')return this.insertRows(meta,op.rows,signal)
      if(op.action==='mysql.insertBatch'){
        if(!Array.isArray(op.rows)||op.rows.some(r=>!r||!r.binaryValues||Object.keys(r.binaryValues).length))throw Error('INVALID_INPUT: 新引擎二进制字段暂不支持表格写入')
        return this.insertRows(meta,op.rows.map(r=>r.values),signal)
      }
      if(op.action==='mysql.update'||op.action==='mysql.delete')return this.editRows(meta,[op],op.action==='mysql.delete',signal)
      if(op.action==='mysql.updateBatch'||op.action==='mysql.deleteBatch')return this.editRows(meta,op.edits,op.action==='mysql.deleteBatch',signal)
      throw Error('INVALID_OPERATION: 不支持此操作')
    },signal)
  }
  private async userQuery(op:Extract<MysqlOperation,{action:'mysql.query'}>,context:OperationContext):Promise<OperationResult>{
    const policy=inspectExtendedSql(this.kind,op.sql),bound=bindExtendedSql(this.kind,policy.sql,op.parameters),paging=page(op),signal=context.signal
    const schema=op.database?this.schema(op.database):this.config.sqlOptions?.schema
    if(policy.mode==='write'){
      requireWrite(context);if(schema)this.writableSchema(schema)
      if(policy.ddl&&this.transaction)throw Error('TRANSACTION_ACTIVE: 结构修改请先结束当前事务')
    }
    await this.scope(schema,signal)
    if(policy.mode==='read')return this.read(async()=>{
      await verifyOracleReadReferences(this.kind,bound.sql,schema||this.config.username?.toUpperCase(),async(owner,table)=>{
        try{return await this.structure(owner,table,signal)}catch(error){checkAborted(signal);if(this.disconnected)throw error;throw Error('SQL_POLICY: 只读 SQL 的表与字段无法通过原生目录核验，请使用真实模式和表名')}
      })
      if(paging.offset+paging.limit+1>10000)throw Error('LIMIT_EXCEEDED: 原生查询最多浏览前 10000 行，请使用筛选或原生 SQL 分页')
      const result=await this.query(bound.sql,bound.parameters,signal,paging.offset+paging.limit+1)
      return {...this.result(result,paging.limit,paging.offset),queryReadOnly:true,...(this.kind==='sqlserver'&&schema?{message:'SQL Server 查询使用登录用户的默认模式；请使用 [模式].[对象] 完整名称。'}:{})}
    })
    return this.atomic(async()=>{
      const result=await this.query(bound.sql,bound.parameters,signal,paging.limit+1)
      if(result.columns.length)return {...this.result(result,paging.limit),affectedRows:result.affectedRows,queryReadOnly:false}
      return {...emptyResult('操作已完成',result.affectedRows),queryReadOnly:false}
    },signal)
  }
  private async browse(op:Extract<MysqlOperation,{action:'mysql.browse'}>,signal?:AbortSignal):Promise<OperationResult>{
    const paging=page(op),schema=this.schema(op.database),entity=resourceName(op.entity)
    return this.read(async()=>{
      const meta=await this.structure(schema,entity,signal),plan=compileExtendedFilter(this.kind,schema,entity,op.filter,new Set(meta.columns.map(c=>c.name)))
      if(op.countOnly){const data=await this.query(plan.countSql,plan.parameters,signal,1);this.complete(data,'统计结果');const count=text(data.rows[0]?.[0]);if(!/^\d+$/.test(count))throw resultError('统计结果无效');return {columns:[],rows:[],totalRows:count,countLimited:BigInt(count)>10000n}}
      // A primary-key order makes unfiltered successive pages deterministic.
      const ordered=plan.ordered||meta.primaryKeys.length>0,sql=plan.sql+(!plan.ordered&&meta.primaryKeys.length?' ORDER BY '+meta.primaryKeys.map(k=>quoteExtendedIdentifier(this.kind,k)).join(', '):'')
      const data=await this.query(paginateSql(this.kind,sql,paging.offset,paging.limit+1,ordered),plan.parameters,signal,paging.limit+1)
      const result=this.result(data,paging.limit,0,meta)
      if(result.nextOffset!==undefined)result.nextOffset=paging.offset+result.rows.length
      return result
    })
  }
  private validateValues(meta:NativeMetadata,input:unknown,writing:boolean):SqlRow{
    const values=sqlRow(input,writing?'修改值':'原始记录'),fields=new Map(meta.columns.map(c=>[c.name,c]))
    for(const [name,value] of Object.entries(values)){
      const field=fields.get(name)
      if(!field)throw Error('INVALID_INPUT: 字段不存在')
      if(writing&&(field.generated||field.identity))throw Error('INVALID_INPUT: 自动生成的字段不能直接写入')
      if(writing&&value===null&&!field.nullable)throw Error('INVALID_INPUT: 非空字段不能写入 NULL')
      if(value!==null&&!scalarEditableType(field.type,this.kind))throw Error('READ_ONLY: 此原生字段类型请通过原生 SQL 修改')
    }
    return values
  }
  /** Match the fixed string formats established by the Oracle-family drivers. */
  private valuePlaceholder(column:NativeMetadataColumn,value:SqlValue,index:number):string{
    const p=nativePlaceholder(this.kind,index)
    if(!oracleFamily(this.kind)||value===null)return p
    if(/^DATE\b/i.test(column.type))return 'TO_DATE('+p+", 'YYYY-MM-DD HH24:MI:SS')"
    if(/^TIMESTAMP.*WITH TIME ZONE/i.test(column.type))return 'TO_TIMESTAMP_TZ('+p+", 'YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM')"
    if(/^TIMESTAMP/i.test(column.type))return 'TO_TIMESTAMP('+p+", 'YYYY-MM-DD HH24:MI:SS.FF9')"
    return p
  }
  private async insertRows(meta:NativeMetadata,raw:unknown,signal?:AbortSignal):Promise<OperationResult>{
    if(!Array.isArray(raw)||!raw.length||raw.length>MAX_ROWS||Buffer.byteLength(JSON.stringify(raw))>MAX_BYTES)throw Error('LIMIT_EXCEEDED: 单批写入最多 500 行和 2 MiB')
    const rows=raw.map(r=>this.validateValues(meta,r,true));let completed=0
    for(const row of rows){
      checkAborted(signal)
      const names=Object.keys(row),params=names.map(n=>row[n]!),target=qualified(this.kind,meta.schema,meta.entity)
      let sql:string
      if(!names.length){if(oracleFamily(this.kind))throw Error('INVALID_INPUT: 当前数据库新增记录至少需要一个字段');sql='INSERT INTO '+target+' DEFAULT VALUES'}
      else sql='INSERT INTO '+target+' ('+names.map(n=>quoteExtendedIdentifier(this.kind,n)).join(', ')+') VALUES ('+names.map((n,i)=>this.valuePlaceholder(meta.columns.find(c=>c.name===n)!,row[n]!,i+1)).join(', ')+')'
      const result=await this.query(sql,params,signal,1)
      if(result.affectedRows!==1)throw Error('WRITE_UNCERTAIN: 数据库未报告预期的一行写入结果')
      completed++
    }
    return {...emptyResult('操作已完成',completed),gridBatch:{total:rows.length,completed,atomic:true}}
  }
  private async editRows(meta:NativeMetadata,input:unknown,deleting:boolean,signal?:AbortSignal):Promise<OperationResult>{
    if(!this.capabilities(meta)[deleting?'delete':'update'])throw Error('NO_PRIMARY_KEY: 当前对象缺少可安全编辑的完整主键或原生字段类型')
    if(!Array.isArray(input)||!input.length||input.length>MAX_ROWS||Buffer.byteLength(JSON.stringify(input))>MAX_BYTES)throw Error('LIMIT_EXCEEDED: 单批编辑最多 500 行和 2 MiB')
    const identities=new Set<string>()
    const edits=input.map((r:SqlGridDelete|SqlGridEdit)=>{
      if(!r||typeof r!=='object')throw Error('INVALID_INPUT: 编辑记录无效')
      const key=sqlRow(r.key,'主键'),original=this.validateValues(meta,r.original,false),changes=deleting?undefined:this.validateValues(meta,(r as SqlGridEdit).changes,true)
      if(Object.keys(original).length!==meta.columns.length||meta.columns.some(c=>!Object.hasOwn(original,c.name)))throw Error('INCOMPLETE_ROW: 编辑前请获取包含全部字段的原始记录')
      if(Object.keys(key).length!==meta.primaryKeys.length||meta.primaryKeys.some(k=>!Object.hasOwn(key,k)||key[k]===null||key[k]!==original[k]))throw Error('INVALID_PRIMARY_KEY: 必须提供完整且与原始记录相符的主键')
      if(changes&&(!Object.keys(changes).length||Object.keys(changes).some(k=>meta.primaryKeys.includes(k))))throw Error('INVALID_INPUT: 表格编辑不能修改主键')
      const identity=JSON.stringify(meta.primaryKeys.map(k=>key[k]));if(identities.has(identity))throw Error('INVALID_INPUT: 批量操作包含重复主键');identities.add(identity)
      return {key,original,changes}
    })
    const target=qualified(this.kind,meta.schema,meta.entity);let completed=0
    for(const edit of edits){
      checkAborted(signal)
      const params=meta.primaryKeys.map(k=>edit.key[k]!),where=meta.primaryKeys.map((k,i)=>quoteExtendedIdentifier(this.kind,k)+' = '+this.valuePlaceholder(meta.columns.find(c=>c.name===k)!,edit.key[k]!,i+1)).join(' AND ')
      // Compare locked original values in JavaScript, so case-insensitive or
      // space-padding collations cannot hide a concurrent update.
      const lockSql='SELECT '+meta.columns.map(c=>quoteExtendedIdentifier(this.kind,c.name)).join(', ')+' FROM '+target+(this.kind==='sqlserver'?' WITH (UPDLOCK, ROWLOCK, HOLDLOCK)':'')+' WHERE '+where+(this.kind==='sqlserver'?'':' FOR UPDATE')
      const locked=await this.query(lockSql,params,signal,2)
      if(locked.truncated||locked.rows.length!==1||locked.rows[0]!.length!==meta.columns.length||meta.columns.some((c,i)=>locked.rows[0]![i]!==edit.original[c.name]))throw Error('EDIT_CONFLICT: 记录已被修改或删除，请刷新后重试')
      let sql:string,bound:SqlValue[]
      if(deleting){sql='DELETE FROM '+target+' WHERE '+where;bound=params}
      else{
        const names=Object.keys(edit.changes!).filter(n=>edit.changes![n]!==edit.original[n])
        if(!names.length){completed++;continue}
        bound=names.map(n=>edit.changes![n]!)
        const updates=names.map((n,i)=>quoteExtendedIdentifier(this.kind,n)+' = '+this.valuePlaceholder(meta.columns.find(c=>c.name===n)!,edit.changes![n]!,i+1))
        const changedWhere=meta.primaryKeys.map(k=>{bound.push(edit.key[k]!);return quoteExtendedIdentifier(this.kind,k)+' = '+this.valuePlaceholder(meta.columns.find(c=>c.name===k)!,edit.key[k]!,bound.length)}).join(' AND ')
        sql='UPDATE '+target+' SET '+updates.join(', ')+' WHERE '+changedWhere
      }
      const result=await this.query(sql,bound,signal,1)
      if(result.affectedRows!==1)throw Error('EDIT_CONFLICT: 写入影响行数与预期不符，操作已回滚')
      completed++
    }
    return {...emptyResult('操作已完成',completed),gridBatch:{total:edits.length,completed,atomic:true}}
  }
  private async inspect(schema:string,entity:string,signal?:AbortSignal):Promise<OperationResult>{
    return this.read(async()=>{
      const meta=await this.structure(schema,entity,signal);let definition:string|undefined,definitionNote='结构摘要由原生字段和主键元数据生成；未包含全部约束、权限、存储选项或触发器，不能作为无损重建脚本。'
      if(this.kind==='oracle'||this.kind==='dm'){
        try{
          const type=meta.tableType==='view'?'VIEW':'TABLE',sql='SELECT '+(this.kind==='oracle'?'SYS.':'')+"DBMS_METADATA.GET_DDL('"+type+"', "+nativePlaceholder(this.kind,1)+', '+nativePlaceholder(this.kind,2)+') FROM DUAL'
          const result=await this.query(sql,[entity,schema],signal,1)
          if(!result.truncated&&typeof result.rows[0]?.[0]==='string'){definition=result.rows[0][0];definitionNote='原生 DBMS_METADATA 定义；执行前需要审阅当前数据库版本与依赖。'}
        }catch(error){checkAborted(signal);if(this.disconnected)throw error}
      }
      if(meta.tableType==='view'&&!definition){
        try{
          const p1=nativePlaceholder(this.kind,1),p2=nativePlaceholder(this.kind,2)
          const sql=postgresFamily(this.kind)?'SELECT view_definition FROM information_schema.views WHERE table_schema = '+p1+' AND table_name = '+p2:this.kind==='sqlserver'?'SELECT m.definition FROM sys.sql_modules m JOIN sys.objects o ON m.object_id=o.object_id JOIN sys.schemas s ON o.schema_id=s.schema_id WHERE s.name = '+p1+' AND o.name = '+p2:'SELECT text FROM all_views WHERE owner = '+p1+' AND view_name = '+p2
          const result=await this.query(sql,[schema,entity],signal,1)
          if(!result.truncated&&typeof result.rows[0]?.[0]==='string'){definition=result.rows[0][0];definitionNote='服务器返回的视图定义；其他对象属性需单独检查。'}
        }catch(error){checkAborted(signal);if(this.disconnected)throw error}
      }
      if(!definition&&meta.tableType==='view')definitionNote='当前账户无法读取视图定义；请使用原生目录核对，不生成替代建表脚本。'
      if(!definition&&meta.tableType==='table'){
        const columns=meta.columns.map(c=>'  '+quoteExtendedIdentifier(this.kind,c.name)+' '+c.type+(c.nullable?'':' NOT NULL'))
        if(meta.primaryKeys.length)columns.push('  PRIMARY KEY ('+meta.primaryKeys.map(k=>quoteExtendedIdentifier(this.kind,k)).join(', ')+')')
        definition='-- Metadata summary; not a complete reconstruction script.\nCREATE TABLE '+qualified(this.kind,schema,entity)+' (\n'+columns.join(',\n')+'\n);'
        if(meta.indexes.length)definition+='\n\n'+meta.indexes.filter(i=>i.definition).map(i=>i.definition+';').join('\n')
      }
      return {columns:[],rows:[],inspection:{kind:meta.tableType,metrics:[{label:'数据库类型',value:this.kind},{label:'模式',value:schema},{label:'字段数',value:String(meta.columns.length)},{label:'主键',value:meta.primaryKeys.join(', ')||'—'},{label:'索引数',value:String(meta.indexes.length)}],definition,definitionNote}}
    })
  }
}
