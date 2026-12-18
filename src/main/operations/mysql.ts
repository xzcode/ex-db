import {executeMysqlSchemaModel} from './schema-model'
import {executeMysqlAdvanced} from './mysql-advanced'
import {executeMysqlActivity} from './server-activity'
import {executeMysqlMaintenance} from './database-maintenance'
import {executeMysqlAccount} from './mysql-account-admin'
import {validateSqlEditValue} from '../../shared/sql-edit-validation'
import {normalizeObjectBatch,objectBatchError,type ObjectBatchResult} from '../../shared/object-batch'
import {mysqlTableRenameSql} from '../../shared/mysql-table-rename'
import {executeServerProgram} from './program-design'
import {mysqlVersionNumber,indexCapabilities,nativeIndexOptions} from '../../shared/mysql-designer-options'
import {mysqlNativeColumnDraft} from '../../shared/mysql-column-design'
import {createDesignStatements,editableColumn,designError,type ExistingColumn,type ExistingIndex,type ExistingConstraint} from '../../shared/object-design'
import {sealDesign,verifyDesign} from './design-snapshot'
import {parseMysqlShape,recognizedMysqlColumn} from '../migration/mysql-schema'
import type { Connection } from 'mysql2/promise'
import type { Connection as CoreConnection, FieldPacket, ResultSetHeader } from 'mysql2'
import type { MysqlOperation, OperationResult, SqlRow, SqlValue } from '../../shared/types'
import { checkAborted, databaseError, displayCell, emptyResult, MAX_BYTES, MAX_ROWS, MAX_VALUE_BYTES, page, plainObject, requireWrite, resourceName, sqlRow, TIMEOUT_MS, type OperationContext } from './common'
import { mysqlObjectCapabilities } from '../../shared/relational-capabilities'
import { validateDatabaseName, protectedDatabase, databaseEncodingClause, normalizeDatabaseEncoding, type DatabaseCreationOptions } from '../../shared/database-admin'
import { compileMysqlFilter } from '../../shared/browse-filter'
import { metric, metrics, mysqlFieldType, type ObjectInspection } from '../../shared/object-inspection'
import { inspectSql, quoteIdentifier } from './sql-policy'
import {validateGenerationBatch,validateGenerationOrder,type GenerationTarget} from '../../shared/multi-generation'
import {validateMaskTarget,prepareMaskedSqlRows} from '../../shared/masked-append'
import {sqlBinarySpec,validateSqlBinary} from '../../shared/sql-binary'
import {serverProfileSql,readServerProfile} from '../../shared/server-profile'
import {foreignKeyReferences} from '../../shared/foreign-key'
import {sqlTraceActions,type SqlTraceEntry} from '../../shared/grid-history'

interface QueryData {
  columns: string[]
  values: unknown[][]
  columnTypes?: string[]
  header?: ResultSetHeader
  truncated: boolean
  truncationReason?:OperationResult['truncationReason']
}
interface ColumnInfo { name: string; type: string; nullable: boolean; key: string; extra: string; comment:string; defaultValue?:string }
interface Structure { columns: ColumnInfo[]; primaryKeys: string[]; indexes: Record<string, unknown>[]; engine: string; tableType:string }

/** One instance per physical connection; transactions cannot bleed between tabs. */
export class MysqlOperations {
  private readonly core: CoreConnection
  private controller?: AbortController
  private transaction = false
  private closed = false
  private trace?:{entries:SqlTraceEntry[];size:number;truncated:boolean}

  constructor(private readonly client: Connection, private readonly kind:'mysql'|'mariadb'='mysql', private readonly serverVersion?:string) {
    // mysql2's promise wrapper exposes its underlying streaming connection.
    this.core = (client as unknown as { connection: CoreConnection }).connection
    if (!this.core) throw new Error('DRIVER_ERROR: MySQL 连接缺少流式查询接口')
  }

  get transactionActive(): boolean { return this.transaction }
  get disconnected(): boolean { return this.closed }

  cancel(): void {
    if (!this.controller) return
    this.controller.abort(new Error('CANCELLED: 操作已取消；MySQL 会话已断开，未提交事务将由服务器回滚，请重新连接'))
    this.destroy()
  }

  async close(): Promise<void> {
    if (this.controller) { this.cancel(); return }
    if (this.transaction && !this.closed) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3000)
      try { await this.query('ROLLBACK', [], controller.signal, 1, false) } catch { this.destroy() }
      finally { clearTimeout(timer); this.transaction = false }
    }
  }

  private destroy(): void {
    this.closed = true
    this.transaction = false
    this.client.destroy()
  }

  async execute(operation: MysqlOperation, context: OperationContext): Promise<OperationResult> {
    if (this.closed) throw new Error('SESSION_CLOSED: MySQL 会话已关闭，请重新连接')
    if (this.controller) throw new Error('SESSION_BUSY: 当前会话已有查询执行中')
    const started = Date.now()
    const controller = new AbortController()
    const onAbort = () => controller.abort(new Error('CANCELLED: 操作已取消；请重新连接 MySQL'))
    context.signal?.addEventListener('abort', onAbort, { once: true })
    this.controller = controller
    this.trace=sqlTraceActions.has(operation.action)?{entries:[],size:0,truncated:false}:undefined
    const timeoutMs=operation.action==='schemaModel.read'?120_000:TIMEOUT_MS
    const timer = setTimeout(() => controller.abort(new Error('TIMEOUT: 操作超过 '+(timeoutMs/1000)+' 秒；MySQL 会话已断开，请重新连接')), timeoutMs)
    try {
      checkAborted(context.signal)
      const result = await this.run(operation, context, controller.signal)
      return { ...result, durationMs: Date.now() - started, transaction: this.transaction, disconnected: this.closed,...(this.trace?{sqlTrace:this.trace.entries,sqlTraceTruncated:this.trace.truncated}:{}) }
    } catch (error) {
      throw databaseError(error)
    } finally {
      clearTimeout(timer)
      context.signal?.removeEventListener('abort', onAbort)
      this.controller = undefined
      this.trace=undefined
    }
  }

  private async databaseOptions(signal:AbortSignal):Promise<DatabaseCreationOptions>{
    const charset=await this.query('SELECT CHARACTER_SET_NAME, DEFAULT_COLLATE_NAME FROM information_schema.CHARACTER_SETS ORDER BY CHARACTER_SET_NAME',[],signal,500)
    const collations=await this.query('SELECT CHARACTER_SET_NAME,COLLATION_NAME FROM information_schema.COLLATION_CHARACTER_SET_APPLICABILITY WHERE CHARACTER_SET_NAME IS NOT NULL ORDER BY CHARACTER_SET_NAME,COLLATION_NAME',[],signal,10000)
    const defaults=await this.query('SELECT @@character_set_server, @@collation_server, @@default_storage_engine, VERSION()',[],signal,1,false)
    const engines=await this.query("SELECT ENGINE FROM information_schema.ENGINES WHERE SUPPORT IN ('YES','DEFAULT') ORDER BY ENGINE",[],signal,500)
    if([charset,collations,defaults,engines].some(v=>v.truncated)||!defaults.values[0])throw Error('INVALID_DATABASE: 无法完整读取服务器创建选项')
    return {charsets:charset.values.map(v=>({name:String(v[0]),defaultCollation:String(v[1])})),collations:collations.values.map(v=>({charset:String(v[0]),name:String(v[1])})),defaultCharset:String(defaults.values[0][0]),defaultCollation:String(defaults.values[0][1]),defaultEngine:String(defaults.values[0][2]||''),serverVersion:String(defaults.values[0][3]||''),engines:engines.values.map(v=>String(v[0])).filter(v=>['innodb','myisam','aria','memory'].includes(v.toLowerCase()))}
  }
  private async checksSupported(signal:AbortSignal){
    const version=String((await this.query('SELECT VERSION()',[],signal,1,false)).values[0]?.[0]||'')
    const v=version.replace(/^5\.5\.5-/,'').match(/^(\d+)\.(\d+)\.(\d+)/)
    if(!v)return false
    const n=Number(v[1])*1000000+Number(v[2])*1000+Number(v[3])
    return n>=(this.kind==='mysql'?8000016:10002001)
  }
  private async advancedColumns(columns:import('../../shared/table-designer').TableColumnDraft[],signal:AbortSignal){
    if(!columns.some(c=>c.defaultMode==='expression'||c.generatedMode&&c.generatedMode!=='none'))return
    const version=String((await this.query('SELECT VERSION()',[],signal,1,false)).values[0]?.[0]||'').replace(/^5\.5\.5-/,'')
    const v=/^(\d+)\.(\d+)\.(\d+)/.exec(version),n=v?Number(v[1])*1000000+Number(v[2])*1000+Number(v[3]):0
    if(columns.some(c=>c.defaultMode==='expression')&&n<(this.kind==='mysql'?8000013:10002001))throw designError('服务器版本不支持表达式默认值')
    if(columns.some(c=>c.generatedMode&&c.generatedMode!=='none')&&n<(this.kind==='mysql'?5007006:10002001))throw designError('服务器版本不支持生成字段')
  }
  private async tableDesign(database:string,entity:string,signal:AbortSignal){
    const target=quoteIdentifier(database)+'.'+quoteIdentifier(entity),params=[database,entity]
    const metadata=await this.query('SELECT ENGINE,TABLE_TYPE,TABLE_COLLATION,TABLE_COMMENT,ROW_FORMAT FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=? LIMIT 1',params,signal,1)
    const info=this.records(metadata)[0]
    if(!info||!['BASE TABLE','SYSTEM VERSIONED'].includes(String(info.TABLE_TYPE)))throw designError('当前对象不支持修改')
    const ddl=await this.query('SHOW CREATE TABLE '+target,[],signal,1,false)
    const definition=String(ddl.values[0]?.[1]||'')
    if(ddl.truncated||!definition)throw designError('无法完整读取对象结构')
    const fields=await this.query('SHOW FULL COLUMNS FROM '+target,[],signal,500,false)
    const keyData=await this.query('SHOW INDEX FROM '+target,[],signal,2000,false)
    const triggers=await this.query('SELECT TRIGGER_NAME,ACTION_TIMING,EVENT_MANIPULATION,ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA=? AND EVENT_OBJECT_TABLE=? ORDER BY TRIGGER_NAME',params,signal,500)
    const fks=await this.query('SELECT k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_SCHEMA,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.DELETE_RULE,r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME WHERE k.TABLE_SCHEMA=? AND k.TABLE_NAME=? AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.CONSTRAINT_NAME,k.ORDINAL_POSITION',params,signal,500)
    if([fields,keyData,triggers,fks].some(v=>v.truncated))throw designError('无法完整读取对象结构')
    const shape=parseMysqlShape(entity,definition),serverVersion=String((await this.query('SELECT VERSION()',[],signal,1,false)).values[0]?.[0]||''),checkSupport=mysqlVersionNumber(serverVersion)>=(this.kind==='mysql'?8000016:10002001)
    const constraints:ExistingConstraint[]=this.records(triggers).map(r=>({name:String(r.TRIGGER_NAME),kind:'trigger',definition:String(r.ACTION_TIMING)+' '+String(r.EVENT_MANIPULATION)+' '+String(r.ACTION_STATEMENT)}))
    const foreignRows=this.records(fks)
    for(const name of [...new Set(foreignRows.map(r=>String(r.CONSTRAINT_NAME)))]){
      const group=foreignRows.filter(r=>r.CONSTRAINT_NAME===name)
      const first=group[0]!,rule=(v:unknown):v is 'RESTRICT'|'CASCADE'|'SET NULL'|'NO ACTION'=>typeof v==='string'&&['RESTRICT','CASCADE','SET NULL','NO ACTION'].includes(v)
      const foreign=rule(first.DELETE_RULE)&&rule(first.UPDATE_RULE)&&group.every(r=>r.REFERENCED_TABLE_SCHEMA===first.REFERENCED_TABLE_SCHEMA&&r.REFERENCED_TABLE_NAME===first.REFERENCED_TABLE_NAME)?{name,columns:group.map(r=>String(r.COLUMN_NAME)),parent:String(first.REFERENCED_TABLE_NAME),parentDatabase:String(first.REFERENCED_TABLE_SCHEMA),parentColumns:group.map(r=>String(r.REFERENCED_COLUMN_NAME)),onDelete:first.DELETE_RULE,onUpdate:first.UPDATE_RULE}:undefined
      constraints.push({name,kind:'foreign',definition:group.map(r=>String(r.COLUMN_NAME)+' → '+String(r.REFERENCED_TABLE_SCHEMA)+'.'+String(r.REFERENCED_TABLE_NAME)+'.'+String(r.REFERENCED_COLUMN_NAME)).join(', ')+(foreign?' · ON DELETE '+foreign.onDelete+' · ON UPDATE '+foreign.onUpdate:''),droppable:true,...(foreign?{foreign}:{})})
    }
    for(const other of shape?.other||[])if(!/^CONSTRAINT.*FOREIGN KEY/i.test(other)){
      const named=/^CONSTRAINT\s+(\x60(?:[^\x60]|\x60\x60)+\x60)\s+CHECK\b/i.exec(other)
      constraints.push({name:named?named[1]!.slice(1,-1).replaceAll(String.fromCharCode(96).repeat(2),String.fromCharCode(96)):'constraint-'+constraints.length,kind:/CHECK/i.test(other)?'check':'other',definition:other,droppable:!!named&&checkSupport})
    }
    const keys=this.records(keyData),primary=keys.filter(r=>r.Key_name==='PRIMARY').sort((a,b)=>Number(a.Seq_in_index)-Number(b.Seq_in_index)).map(r=>String(r.Column_name))
    const columns:ExistingColumn[]=this.records(fields).map(r=>{
      const extra=String(r.Extra||''),c:ExistingColumn={name:String(r.Field),type:String(r.Type),nullable:r.Null==='YES',key:primary.includes(String(r.Field)),defaultExpression:r.Default===null||r.Default===undefined?undefined:String(r.Default),extra,comment:String(r.Comment||''),collation:r.Collation?String(r.Collation):undefined}
      const native=shape?.columns.find(v=>v.name===c.name)?.definition
      if(native&&!foreignRows.some(f=>f.COLUMN_NAME===c.name))c.draft=mysqlNativeColumnDraft(this.kind,c.name,native,c.key)
      if(native&&(c.draft||recognizedMysqlColumn(c.name,native)))c.nativeDefinition=native
      c.protected=!c.draft||foreignRows.some(f=>f.COLUMN_NAME===c.name)
      return c
    })
    const indexes:ExistingIndex[]=[...new Set(keys.map(r=>String(r.Key_name)))].map(name=>{
      const rows=keys.filter(r=>r.Key_name===name).sort((a,b)=>Number(a.Seq_in_index)-Number(b.Seq_in_index))
      const first=rows[0]!,nativeType=String(first?.Index_type||''),comment=String(first?.Index_comment||'')
      const optimizer=indexCapabilities(this.kind,serverVersion).optimizer?(this.kind==='mysql'?first.Visible==='YES'?'enabled' as const:first.Visible==='NO'?'disabled' as const:undefined:first.Ignored==='YES'?'disabled' as const:first.Ignored==='NO'?'enabled' as const:undefined):undefined
      return {name,nativeType,comment,...(optimizer?{optimizer}:{}),definition:(name==='PRIMARY'?'PRIMARY':Number(rows[0]?.Non_unique)===0?'UNIQUE':String(rows[0]?.Index_type||''))+' ('+rows.map(r=>String(r.Column_name??r.Expression??'?')+(r.Sub_part?'('+r.Sub_part+')':'')+(r.Collation==='D'?' DESC':'')).join(', ')+')',primary:name==='PRIMARY',columns:rows.filter(r=>typeof r.Column_name==='string').map(r=>String(r.Column_name)),droppable:name!=='PRIMARY',unique:Number(first.Non_unique)===0,expression:rows.some(r=>typeof r.Column_name!=='string'),prefix:rows.some(r=>r.Sub_part!==null&&r.Sub_part!==undefined)}
    })
    const writable=info.TABLE_TYPE==='BASE TABLE'&&!protectedDatabase(this.kind,database)&&['InnoDB','MyISAM','Aria','MEMORY'].some(v=>v.toLowerCase()===String(info.ENGINE).toLowerCase())
    // The counter is data-dependent. Retain the entire original DDL for
    // viewing and conflict checking, even if this conservatively rejects a
    // concurrent auto-increment insert.
    return sealDesign({kind:this.kind,database,entity,engine:String(info.ENGINE),definition,columns,indexes,constraints,options:{collation:String(info.TABLE_COLLATION||''),comment:String(info.TABLE_COMMENT||''),rowFormat:String(info.ROW_FORMAT||''),checkConstraints:String(checkSupport),serverVersion},writable,primaryKeys:primary})
  }
  private async run(operation: MysqlOperation, context: OperationContext, signal: AbortSignal): Promise<OperationResult> {
    switch (operation.action) {
      case 'schemaModel.catalog':case 'schemaModel.read':return executeMysqlSchemaModel(this.kind,operation,{...context,signal},{transactionActive:this.transaction,query:async(sql,params,limit)=>{const data=await this.query(sql,params,signal,limit,true);return {rows:this.records(data),truncated:data.truncated}},table:(database,entity)=>this.tableDesign(database,entity,signal)})
      case 'mysql.eventList':case 'mysql.eventLoad':case 'mysql.eventSave':case 'mysql.eventStatus':case 'mysql.eventDrop':case 'mysql.routineList':case 'mysql.routineLoad':case 'mysql.routineCall':return executeMysqlAdvanced(this.kind,operation,{...context,signal},{transactionActive:this.transaction,serverVersion:this.serverVersion,core:this.core,invalidate:()=>this.destroy(),query:(sql,parameters,limit,prepared)=>this.query(sql,parameters,signal,limit,prepared,true)})
      case 'server.activityList':case 'server.activityTerminate':return executeMysqlActivity(this.kind,operation,{...context,signal},{transactionActive:this.transaction,query:async(sql,params,limit,prepared)=>{const r=this.result(await this.query(sql,params,signal,limit,prepared,true));return {rows:r.rawRows||[],truncated:r.truncated}}})
      case 'mysql.accounts':case 'mysql.accountGrants':case 'mysql.changeGrant':case 'mysql.accountLifecycle':case 'mysql.roleGraph':case 'mysql.changeRole':return executeMysqlAccount(this.kind,operation,{...context,signal},{transactionActive:this.transaction,query:(sql,parameters,limit,prepared)=>this.query(sql,parameters,signal,limit,prepared,true)})
      case 'program.list':case 'program.load':case 'program.save':case 'program.drop':return executeServerProgram(this.kind,operation,context,{
       transactionActive:this.transaction,invalidate:()=>this.destroy(),
       query:async(sql,limit)=>{const result=await this.query(sql,[],signal,limit??1000,false);if(result.truncated)throw Error('PROGRAM_DESIGN: 对象定义过大，无法完整读取');return this.records(result)},
       command:async(sql)=>{await this.query(sql,[],signal,1,false)}
      })
      case 'mysql.tableDesign':return {...emptyResult(''),tableDesign:await this.tableDesign(operation.database,operation.entity,signal)}
      case 'mysql.partitionInfo':{
        const database=resourceName(operation.database,'数据库'),entity=resourceName(operation.entity,'表'),{limit,offset}=page(operation)
        const data=await this.query('SELECT PARTITION_NAME AS name,SUBPARTITION_NAME AS subpartition,PARTITION_METHOD AS method,PARTITION_EXPRESSION AS expression,PARTITION_DESCRIPTION AS description,TABLE_ROWS AS estimatedRows,DATA_LENGTH AS dataBytes,INDEX_LENGTH AS indexBytes FROM information_schema.PARTITIONS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND PARTITION_NAME IS NOT NULL ORDER BY PARTITION_ORDINAL_POSITION,SUBPARTITION_ORDINAL_POSITION LIMIT '+(limit+1)+' OFFSET '+offset,[database,entity],signal,limit+1,true,true)
        const more=data.values.length>limit||data.truncated&&data.values.length>0
        if(more)data.values=data.values.slice(0,limit)
        return {...this.result(data),nextOffset:more&&!this.closed?offset+data.values.length:undefined}
      }
      case 'mysql.maintenance':return executeMysqlMaintenance(this.kind,operation,{...context,signal},{transactionActive:this.transaction,query:async(sql,params,limit,prepared)=>{const r=this.result(await this.query(sql,params,signal,limit,prepared,true));return {rows:r.rawRows||[],truncated:r.truncated}}})
      case 'mysql.objectBatch':return this.objectBatch(operation,context,signal)
      case 'mysql.renameTable':{
        requireWrite(context)
        if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
        const sql=mysqlTableRenameSql(this.kind,operation.database,operation.entity,operation.newName)
        const result=await this.query('SELECT TABLE_NAME,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND BINARY TABLE_NAME=BINARY ? LIMIT 2',[operation.database,operation.entity],signal,2)
        const rows=this.records(result)
        if(result.truncated||rows.length!==1||rows[0]!.TABLE_TYPE!=='BASE TABLE')throw Error('TABLE_DESIGN: 仅支持重命名普通表')
        await this.query(sql,[],signal,1,false)
        return emptyResult('操作已完成')
      }
      case 'mysql.alterTable':{
        requireWrite(context)
        if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
        const actual=await this.tableDesign(operation.database,operation.entity,signal)
        await this.advancedColumns(operation.changes.flatMap(c=>c.kind==='add-column'||c.kind==='modify-column'?[c.column]:[]),signal)
        if(operation.changes.some(c=>c.kind==='add-check'||c.kind==='drop-check')&&actual.options.checkConstraints!=='true')throw designError('服务器版本不支持 CHECK 约束')
        const metadata=operation.changes.some(c=>c.kind==='options')?await this.databaseOptions(signal):undefined
        const statements=verifyDesign(actual,operation.baseline,operation.changes,metadata)
        // Server DDL has its own metadata lock. We do not claim distributed
        // atomicity against an unrelated concurrent administrative DDL.
        if(statements.length!==1)throw designError()
        await this.query(statements[0]!,[],signal,1,false)
        return emptyResult('表结构已保存')
      }
      case 'mysql.createTable':{
        requireWrite(context)
        if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
        await this.advancedColumns(operation.definition.columns,signal)
        if(operation.definition?.checks?.length&&!await this.checksSupported(signal))throw designError('服务器版本不支持 CHECK 约束')
        const d=operation.definition,advanced=!!d.mysqlPartition||!!d.mysqlOptions||!!d.foreignKeys?.length||d.indexes?.some(i=>nativeIndexOptions(i)||i.columns?.some(c=>c.direction==='DESC'))
        const metadata=d.engine||d.encoding?.charset||advanced?await this.databaseOptions(signal):undefined
        if(d.indexes?.some(i=>i.optimizer!==undefined)&&!indexCapabilities(this.kind,metadata?.serverVersion).optimizer)throw designError('服务器版本不支持索引可见性')
        const [sql]=createDesignStatements(this.kind,operation.database,d,metadata)
        await this.query(sql!,[],signal,1,false)
        return emptyResult('表已创建')
      }
      case 'mysql.databaseOptions': return {...emptyResult(''),databaseOptions:await this.databaseOptions(signal)}
      case 'mysql.createDatabase': case 'mysql.dropDatabase': {
        requireWrite(context)
        if (this.transaction) throw new Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
        const database = quoteIdentifier(validateDatabaseName(this.kind, operation.database))
        const encoding=operation.action==='mysql.createDatabase'?normalizeDatabaseEncoding(operation.encoding):{}
        const suffix=encoding.charset?databaseEncodingClause(encoding,await this.databaseOptions(signal)):''
        await this.query((operation.action === 'mysql.createDatabase' ? 'CREATE DATABASE ' : 'DROP DATABASE ') + database + suffix, [], signal, 1, false)
        return emptyResult(operation.action === 'mysql.createDatabase' ? '数据库已创建' : '数据库已删除')
      }
      case 'mariadb.object': case 'mariadb.sequenceRestart': return this.mariaObject(operation,context,signal)
      case 'mysql.query': return this.executeSql(operation, context, signal)
      case 'mysql.browse': return this.browse(operation, signal)
      case 'mysql.profile':return this.profile(operation,signal)
      case 'mysql.insertBatch':return this.insertBatch(operation,context,signal)
      case 'mysql.binaryInsert':return this.binaryInsert(operation,context,signal)
      case 'mysql.binaryUpdate':return this.binaryUpdate(operation,context,signal)
      case 'mysql.mixedUpdateBatch':return this.mixedUpdateBatch(operation,context,signal)
      case 'mysql.inspect': return this.inspectObject(operation.database, operation.entity, signal)
      case 'mysql.structure': {
        const structure = await this.structure(operation.database, operation.entity, signal)
        const rows = structure.columns.map(column => ({
          name: column.name, type: column.type, nullable: String(column.nullable), key: column.key,
          extra: column.extra, comment:column.comment, default:column.defaultValue??'', hasDefault:String(column.defaultValue!==undefined), engine: structure.engine,
          indexes: structure.indexes.filter(index => index.Column_name === column.name).map(index => `${index.Key_name}${Number(index.Non_unique) === 0 ? ' (unique)' : ''}`).join(', '),
        }))
        let foreignKeys:ReturnType<typeof foreignKeyReferences>=[],foreignKeysComplete=false
        if(structure.tableType==='BASE TABLE'||structure.tableType==='SYSTEM VERSIONED'){
          try{
            const data=await this.query('SELECT CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_SCHEMA,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,ORDINAL_POSITION FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY CONSTRAINT_NAME,ORDINAL_POSITION',[operation.database,operation.entity],signal,500)
            if(!data.truncated){const records=this.records(data);foreignKeys=foreignKeyReferences(records);foreignKeysComplete=foreignKeys.reduce((n,r)=>n+r.columns.length,0)===records.length}
          }catch(error){checkAborted(signal);if(this.closed)throw error}
        }
        return { columns: ['name', 'type', 'nullable', 'key', 'extra','comment', 'default','hasDefault','engine', 'indexes'], rows, primaryKeys: structure.primaryKeys, foreignKeys, foreignKeysComplete, objectCapabilities:mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0) }
      }
      case 'mysql.begin': {
        requireWrite(context)
        if (this.transaction) throw new Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
        await this.query('START TRANSACTION READ WRITE', [], signal, 1, false)
        this.transaction = true
        return emptyResult('事务已开始；修改需要显式提交')
      }
      case 'mysql.commit': {
        requireWrite(context)
        if (!this.transaction) throw new Error('NO_TRANSACTION: 当前没有活动事务')
        await this.query('COMMIT', [], signal, 1, false)
        this.transaction = false
        return emptyResult('事务已提交')
      }
      case 'mysql.rollback': {
        if (!this.transaction) return emptyResult('当前没有活动事务')
        await this.query('ROLLBACK', [], signal, 1, false)
        this.transaction = false
        return emptyResult('事务已回滚')
      }
      case 'mysql.insert': return this.insert(operation.database, operation.entity, operation.values, context, signal)
      case 'mysql.update': return this.change(operation, context, signal)
      case 'mysql.deleteBatch':
      case 'mysql.updateBatch': return this.updateBatch(operation,context,signal)
      case 'mysql.delete': return this.change(operation, context, signal)
      case 'mysql.generateTables':return this.generateTables(operation,context,signal)
      case 'mysql.maskedAppend':{
        requireWrite(context)
        if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
        const target=validateMaskTarget(this.kind,operation.sourceDatabase,operation.database,operation.entity)
        const structure=await this.structure(target.database,target.entity,signal)
        const rows=prepareMaskedSqlRows(operation.rows,{columns:[],rows:structure.columns.map(c=>({name:c.name,type:c.type,nullable:String(c.nullable),extra:c.extra,hasDefault:String(c.defaultValue!==undefined),default:c.defaultValue??''})),objectCapabilities:mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0)})
        return this.importRows({action:'mysql.import',...target,rows,confirmed:true},context,signal,structure)
      }
      case 'mysql.import': return this.importRows(operation, context, signal)
      default: throw new Error('INVALID_OPERATION: 不支持的 MySQL 操作')
    }
  }

  private async mariaObject(operation:Extract<MysqlOperation,{action:'mariadb.object'|'mariadb.sequenceRestart'}>,context:OperationContext,signal:AbortSignal):Promise<OperationResult>{
    if(this.kind!=='mariadb')throw new Error('INVALID_OPERATION: MariaDB only')
    const database=resourceName(operation.database),entity=resourceName(operation.entity)
    const target=quoteIdentifier(database)+'.'+quoteIdentifier(entity)
    const type=this.records(await this.query('SELECT TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_NAME=? LIMIT 1',[database,entity],signal,1))[0]?.TABLE_TYPE
    if(operation.action==='mariadb.sequenceRestart'){
      requireWrite(context)
      if(this.transaction)throw new Error('IMPLICIT_COMMIT: DDL 会隐式提交，请先显式提交或回滚当前事务')
      validateDatabaseName('mariadb',database)
      if(type!=='SEQUENCE'||typeof operation.value!=='string'||!/^-?(?:0|[1-9][0-9]{0,19})$/.test(operation.value))throw new Error('INVALID_INPUT: MariaDB sequence')
      const value=BigInt(operation.value)
      if(value<-(1n<<63n)||value>(1n<<63n)-1n)throw new Error('INVALID_INPUT: MariaDB sequence value')
      await this.query('ALTER SEQUENCE '+target+' RESTART WITH '+value.toString(),[],signal,1,false)
      return emptyResult('操作已完成')
    }
    const {limit,offset}=page(operation)
    let sql:string,params:SqlValue[]=[]
    if(operation.view==='sequence'&&type==='SEQUENCE'){
      // Reading the sequence table itself is non-consuming; never invoke NEXT VALUE.
      sql='SELECT * FROM '+target
    }else if(operation.view==='history'&&type==='SYSTEM VERSIONED'){
      // Implicit period columns are hidden from SELECT *. Explicit period
      // names are reported by SHOW CREATE TABLE on older server versions too.
      const ddl=await this.query('SHOW CREATE TABLE '+target,[],signal,1,false)
      const definition=String(ddl.values[0]?.[1]||'')
      const period=/PERIOD\s+FOR\s+SYSTEM_TIME\s*\(\s*`((?:``|[^`])+)`\s*,\s*`((?:``|[^`])+)`\s*\)/i.exec(definition)
      const start=period?quoteIdentifier(period[1]!.replaceAll('``','`')):'ROW_START',end=period?quoteIdentifier(period[2]!.replaceAll('``','`')):'ROW_END'
      const columns=await this.query('SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? LIMIT 501',[database,entity],signal,501)
      const names=new Set(columns.values.map(row=>String(row[0]).toLowerCase()))
      const alias=(name:string)=>{while(names.has(name))name='_'+name;names.add(name);return quoteIdentifier(name)}
      sql='SELECT *, '+start+' AS '+alias('dbex_row_start')+', '+end+' AS '+alias('dbex_row_end')+' FROM '+target+' FOR SYSTEM_TIME ALL ORDER BY '+start+', '+end
    }else if(operation.view==='partitions'&&(type==='BASE TABLE'||type==='SYSTEM VERSIONED')){
      sql='SELECT PARTITION_NAME,PARTITION_ORDINAL_POSITION,SUBPARTITION_NAME,PARTITION_METHOD,PARTITION_EXPRESSION,PARTITION_DESCRIPTION,TABLE_ROWS,DATA_LENGTH,INDEX_LENGTH FROM information_schema.PARTITIONS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND PARTITION_NAME IS NOT NULL ORDER BY PARTITION_ORDINAL_POSITION,SUBPARTITION_ORDINAL_POSITION'
      params=[database,entity]
    }else throw new Error('INVALID_OPERATION: MariaDB object type')
    const temporary=!this.transaction
    if(temporary)await this.query('START TRANSACTION READ ONLY',[],signal,1,false)
    try{
      const data=await this.query(sql+' LIMIT '+(limit+1)+' OFFSET '+offset,params,signal,limit+1)
      const more=data.values.length>limit;if(more)data.values.pop()
      const result=this.result(data)
      return {...result,rawRows:undefined,nextOffset:more?offset+limit:undefined,truncated:result.truncated||more}
    }finally{if(temporary&&!this.closed)await this.query('ROLLBACK',[],signal,1,false)}
  }

  private async browse(operation: Extract<MysqlOperation, { action: 'mysql.browse' }>, signal: AbortSignal): Promise<OperationResult> {
    const { limit, offset } = page(operation)
    const compiled = compileMysqlFilter(operation.database, operation.entity, operation.filter)
    const temporary = !this.transaction
    if (temporary) await this.query('START TRANSACTION READ ONLY', [], signal, 1, false)
    try {
      if (operation.countOnly === true) {
        const data = await this.query(compiled.countSql, compiled.parameters, signal, 1)
        const count = String(data.values[0]?.[0] ?? '')
        if (!/^\d+$/.test(count)) throw new Error('INVALID_FILTER: 筛选或排序条件无效')
        return { columns: [], rows: [], totalRows: count, countLimited: BigInt(count) >= 1000001n }
      }
      // Direct ORDER BY + LIMIT ensures the selected ordering isn't discarded
      // by a derived-table pagination wrapper.
      const data = await this.query(compiled.sql + ' LIMIT ' + (limit + 1) + ' OFFSET ' + offset, compiled.parameters, signal, limit + 1,true,true)
      const more = data.values.length > limit
      if (more) data.values.pop()
      const result = this.result(data,true)
      result.nextOffset = (more||data.truncated)&&data.truncationReason!=='document'&&result.rows.length ? offset + result.rows.length : undefined
      if(more&&!data.truncated)result.truncationReason='page'
      result.truncated = result.truncated || more
      return result
    } finally {
      if (temporary && !this.closed) await this.query('ROLLBACK', [], signal, 1, false)
    }
  }

  private async executeSql(operation: Extract<MysqlOperation, { action: 'mysql.query' }>, context: OperationContext, signal: AbortSignal): Promise<OperationResult> {
    const policy = inspectSql(operation.sql, context.writable)
    if (policy.mode === 'write') requireWrite(context)
    if (policy.ddl && this.transaction) throw new Error('IMPLICIT_COMMIT: DDL 会隐式提交，请先显式提交或回滚当前事务')
    const { limit, offset } = page(operation)
    const parameters = operation.parameters ?? []
    if (!Array.isArray(parameters) || parameters.length > 1000) throw new Error('INVALID_INPUT: SQL 参数必须是最多 1000 项的数组')
    parameters.forEach((value, index) => sqlRow({ value }, `参数 ${index + 1}`))
    if (operation.database) {
      // Use a validated, quoted identifier rather than accepting raw USE SQL from the UI.
      await this.query(`USE ${quoteIdentifier(operation.database)}`, [], signal, 1, false)
    }
    const temporaryReadTransaction = policy.mode === 'read' && !this.transaction
    if (temporaryReadTransaction) await this.query('START TRANSACTION READ ONLY', [], signal, 1, false)
    try {
      const sql = policy.select
        ? `SELECT * FROM (${policy.sql}\n) AS \`dbex_result\` LIMIT ${limit + 1} OFFSET ${offset}`
        : policy.sql
      const data = await this.query(sql, parameters, signal, policy.select ? limit + 1 : MAX_ROWS,true,policy.select)
      if (data.header) return emptyResult(`语句已执行${this.transaction ? '（事务尚未提交）' : ''}`, data.header.affectedRows)
      const hasNext = policy.select && data.values.length > limit
      if (hasNext) data.values.pop()
      const result = this.result(data)
      result.nextOffset = policy.select&&(hasNext||data.truncated)&&data.truncationReason!=='document'&&result.rows.length ? offset + result.rows.length : undefined
      if(hasNext&&!data.truncated)result.truncationReason='page'
      result.truncated = result.truncated || hasNext
      return {...result,queryReadOnly:policy.mode==='read'}
    } finally {
      if (temporaryReadTransaction && !this.closed) await this.query('ROLLBACK', [], signal, 1, false)
    }
  }

  private async inspectObject(database: string, entity: string, signal: AbortSignal): Promise<OperationResult> {
    const target = quoteIdentifier(database) + '.' + quoteIdentifier(entity)
    const inspection: ObjectInspection = { kind: 'table', metrics: [] }
    let sequence=false
    try {
      const meta = await this.query('SELECT TABLE_TYPE, ENGINE, TABLE_ROWS, AVG_ROW_LENGTH, DATA_LENGTH, INDEX_LENGTH, DATA_FREE, AUTO_INCREMENT, TABLE_COLLATION, ROW_FORMAT, CREATE_TIME, UPDATE_TIME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? LIMIT 1', [database, entity], signal, 1)
      const row = this.records(meta)[0]
      if (row) {
        inspection.kind = row.TABLE_TYPE === 'VIEW' ? 'view' : 'table'
        sequence=this.kind==='mariadb'&&row.TABLE_TYPE==='SEQUENCE'
        inspection.metrics = metrics(metric('存储引擎', row.ENGINE), metric('记录数（估算）', row.TABLE_ROWS, 'estimate'), metric('平均记录大小', row.AVG_ROW_LENGTH, 'bytes'), metric('数据大小', row.DATA_LENGTH, 'bytes'), metric('索引的总大小', row.INDEX_LENGTH, 'bytes'), metric('空闲空间', row.DATA_FREE, 'bytes'), metric('自增值', row.AUTO_INCREMENT), metric('排序规则', row.TABLE_COLLATION), metric('行格式', row.ROW_FORMAT), metric('创建时间', row.CREATE_TIME), metric('更新时间', row.UPDATE_TIME))
      } else inspection.infoNote = '部分元数据不可用或无读取权限。'
    } catch (error) { checkAborted(signal); if (this.closed) throw error; inspection.infoNote = '部分元数据不可用或无读取权限。' }
    try {
      const sizes = await this.query('SELECT (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?) AS column_count, (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?) AS index_count', [database, entity, database, entity], signal, 1)
      const row = this.records(sizes)[0]
      if (row) inspection.metrics.push(...metrics(metric('字段数', row.column_count), metric('索引数', row.index_count)))
    } catch (error) { checkAborted(signal); if (this.closed) throw error; inspection.infoNote = '部分元数据不可用或无读取权限。' }
    try {
      const ddl = await this.query((sequence?'SHOW CREATE SEQUENCE ':'SHOW CREATE TABLE ') + target, [], signal, 1)
      const row = this.records(ddl)[0]
      const statement = row?.['Create Table'] ?? row?.['Create View'] ?? row?.['Create Sequence']
      if (typeof statement === 'string' && !ddl.truncated) {
        inspection.definition = statement.trimEnd().replace(/;$/, '') + ';'
        if (row?.['Create View'] !== undefined) inspection.kind = 'view'
      } else inspection.definitionNote = 'DDL 不可用或超出读取上限。'
    } catch (error) { checkAborted(signal); if (this.closed) throw error; inspection.definitionNote = 'DDL 不可用或超出读取上限。' }
    return { columns: [], rows: [], inspection }
  }

  private async objectBatch(operation:Extract<MysqlOperation,{action:'mysql.objectBatch'}>,context:OperationContext,signal:AbortSignal):Promise<OperationResult>{
    requireWrite(context)
    if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
    const {database,mode,items}=normalizeObjectBatch(this.kind,operation.database,operation.mode,operation.items)
    const copying=mode==='copy-data'||mode==='copy-structure',q=(name:string)=>quoteIdentifier(database)+'.'+quoteIdentifier(name)
    const details=new Map<string,string[]>()
    // Validate all objects before the first mutation. Never disable foreign keys,
    // overwrite a destination or copy a view as a table.
    for(const item of items){
      const meta=await this.query('SELECT TABLE_NAME,ENGINE,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND BINARY TABLE_NAME=BINARY ? LIMIT 2',[database,item.entity],signal,2)
      const info=this.records(meta)
      if(meta.truncated||info.length!==1||info[0]?.TABLE_NAME!==item.entity||info[0]?.TABLE_TYPE!=='BASE TABLE'||!['innodb','myisam','aria','memory'].includes(String(info[0]?.ENGINE).toLowerCase()))throw objectBatchError('仅支持普通数据表')
      if(copying){
        const exists=await this.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND LOWER(TABLE_NAME)=LOWER(?) LIMIT 2',[database,item.target!],signal,2)
        if(exists.values.length||exists.truncated)throw objectBatchError('目标表名称已存在')
        const ddl=await this.query('SHOW CREATE TABLE '+q(item.entity),[],signal,1,false)
        const shape=parseMysqlShape(item.entity,String(ddl.values[0]?.[1]||''))
        const triggers=await this.query('SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA=? AND EVENT_OBJECT_TABLE=? LIMIT 1',[database,item.entity],signal,1)
        // CREATE LIKE cannot preserve foreign keys/triggers. Reject these and
        // unrecognized definitions instead of silently losing their semantics.
        if(ddl.truncated||!shape?.safe||shape.foreignKeys?.length||triggers.values.length||triggers.truncated)throw objectBatchError('复制表需要普通 InnoDB 结构且无外键和触发器')
        details.set(item.entity,shape.columns.map(c=>c.name))
      }
    }
    const batch:ObjectBatchResult={total:items.length,completed:[],created:[]}
    let originalMode:string|undefined,restoreMode=false
    if(mode==='copy-data'){
      const original=await this.query('SELECT @@SESSION.sql_mode AS mode',[],signal,1)
      const value=original.values[0]?.[0]
      if(original.truncated||typeof value!=='string'||value.split(',').filter(Boolean).some(v=>!(/^[A-Z0-9_]+$/).test(v)))throw objectBatchError('无法读取当前 SQL 模式')
      originalMode=value
    }
    try{
    if(originalMode!==undefined){
      // Preserve explicit zero auto-increment values and strict writes.
      const strict=[...new Set([...originalMode.split(',').filter(Boolean),'STRICT_ALL_TABLES','NO_ENGINE_SUBSTITUTION','NO_AUTO_VALUE_ON_ZERO'])].join(',')
      restoreMode=true
      await this.query('SET SESSION sql_mode = ?', [strict],signal,1)
    }
    for(const item of items){
      try{
        checkAborted(signal)
        if(copying){
          await this.query('CREATE TABLE '+q(item.target!)+' LIKE '+q(item.entity),[],signal,1,false)
          batch.created.push(item.target!)
          if(mode==='copy-data'){
            const cols=details.get(item.entity)!.map(quoteIdentifier).join(', ')
            await this.query('INSERT INTO '+q(item.target!)+' ('+cols+') SELECT '+cols+' FROM '+q(item.entity),[],signal,1,false)
          }
        }else{
          const sql=mode==='drop'?'DROP TABLE ':mode==='truncate'?'TRUNCATE TABLE ':'DELETE FROM '
          await this.query(sql+q(item.entity),[],signal,1,false)
        }
        batch.completed.push(item.entity)
      }catch(error){
        batch.failed=item.entity;batch.error=databaseError(error).message
        batch.uncertain=true
        break
      }
    }
    }finally{
      if(restoreMode&&!this.closed){
        try{if(signal.aborted)throw Error('CANCELLED');await this.query('SET SESSION sql_mode = ?', [originalMode!],signal,1)}
        catch{this.destroy()}
      }
    }
    return {...emptyResult(batch.failed?'批量对象操作未全部完成':'操作已完成',batch.completed.length),objectBatch:batch}
  }

  private async structure(database: string, entity: string, signal: AbortSignal): Promise<Structure> {
    const target = `${quoteIdentifier(database)}.${quoteIdentifier(entity)}`
    const fields = await this.query(`SHOW FULL COLUMNS FROM ${target}`, [], signal, 500)
    if (fields.truncated) throw new Error('LIMIT_EXCEEDED: 表字段过多，不能安全编辑')
    const records = this.records(fields)
    const columns = records.map(row => ({
      name: String(row.Field), type: String(row.Type), nullable: row.Null === 'YES', key: String(row.Key), extra: String(row.Extra),comment:typeof row.Comment==='string'?row.Comment:'',defaultValue:row.Default===null||row.Default===undefined?undefined:String(row.Default),
    }))
    const engineData = await this.query('SELECT ENGINE,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? LIMIT 1', [database, entity], signal, 1)
    const engine = String(engineData.values[0]?.[0] ?? '')
    const tableType=String(engineData.values[0]?.[1]??'')
    if(tableType==='VIEW'||tableType==='SEQUENCE')return {columns,primaryKeys:[],indexes:[],engine,tableType}
    const indexData = await this.query(`SHOW INDEX FROM ${target}`, [], signal, 500)
    if (indexData.truncated) throw new Error('LIMIT_EXCEEDED: 表索引过多')
    const indexes = this.records(indexData)
    const primaryKeys = indexes.filter(row => row.Key_name === 'PRIMARY')
      .sort((a, b) => Number(a.Seq_in_index) - Number(b.Seq_in_index)).map(row => String(row.Column_name))
    return { columns, primaryKeys, indexes, engine,tableType }
  }

  private assertRecordWrite(structure:Structure,operation:'insert'|'update'|'delete'|'import'):void {
    // Preserve the existing MySQL behavior; for the new MariaDB adapter do
    // not route sequence, view or system-versioned writes through generic CRUD.
    if(this.kind!=='mariadb')return
    const cap=mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0)
    if(!cap[operation]){
      if(operation==='import')throw new Error('TRANSACTION_REQUIRED: 批量导入仅支持 InnoDB 表，确保失败可以回滚')
      if((operation==='update'||operation==='delete')&&cap.insert&&!structure.primaryKeys.length)throw new Error('NO_PRIMARY_KEY: 该表没有主键，不能安全进行单行修改或删除')
      throw new Error('READ_ONLY: 请先启用当前会话的写入权限')
    }
    if(this.transaction&&!cap.transactional)throw new Error('TRANSACTION_REQUIRED: 批量导入仅支持 InnoDB 表，确保失败可以回滚')
  }

  private validateColumns(row: SqlRow, structure: Structure, changes: boolean): void {
    const known = new Map(structure.columns.map(column => [column.name, column]))
    for (const name of Object.keys(row)) {
      const column = known.get(name)
      if (!column) throw new Error('INVALID_INPUT: 数据包含不属于该表的字段')
      if (changes && /\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b/i.test(column.extra)) throw new Error('INVALID_INPUT: 不可手动修改生成列')
    }
  }

  private binaryValues(input:unknown,structure:Structure,changes:boolean):Record<string,Buffer>{
    const raw=plainObject(input,'二进制字段'),out:Record<string,Buffer>=Object.create(null)
    if(Object.keys(raw).length>500)throw Error('INVALID_INPUT: 无法安全修改二进制字段')
    for(const [name,value] of Object.entries(raw)){
      const c=structure.columns.find(c=>c.name===name)
      if(!c||!sqlBinarySpec(c.type)||typeof value!=='string'||changes&&/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(c.extra))throw Error('INVALID_INPUT: 无法安全修改二进制字段')
      out[name]=Buffer.from(validateSqlBinary(c.type,value),'base64')
    }
    return out
  }
  private assertBinaryTable(database:string,structure:Structure,operation:'insert'|'update'){
    const cap=mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0)
    if(protectedDatabase(this.kind,database)||!cap[operation]||this.transaction&&!cap.transactional)throw Error('READ_ONLY: 无法安全修改二进制字段')
  }
  private async insertBatch(operation:Extract<MysqlOperation,{action:'mysql.insertBatch'}>,context:OperationContext,signal:AbortSignal){
    requireWrite(context)
    if(!Array.isArray(operation.rows)||!operation.rows.length||operation.rows.length>100||Buffer.byteLength(JSON.stringify(operation.rows))>MAX_BYTES)throw Error('GRID_INSERT: 新增批次超过 2 MiB')
    const structure=await this.structure(operation.database,operation.entity,signal)
    this.assertBinaryTable(operation.database,structure,'insert')
    if(structure.engine.toUpperCase()!=='INNODB')throw Error('TRANSACTION_REQUIRED: 批量导入仅支持 InnoDB 表，确保失败可以回滚')
    const rows=operation.rows.map(row=>{
      const scalar=sqlRow(row.values,'新增记录'),binary=this.binaryValues(row.binaryValues,structure,true)
      this.validateColumns(scalar,structure,true)
      for(const c of structure.columns){
        const hasScalar=Object.hasOwn(scalar,c.name),hasBinary=Object.hasOwn(binary,c.name)
        const generated=/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(c.extra)
        if(hasScalar&&hasBinary||generated&&(hasScalar||hasBinary)||hasScalar&&scalar[c.name]===null&&!c.nullable||hasScalar&&sqlBinarySpec(c.type)&&scalar[c.name]!==null)throw Error('INVALID_INPUT: 无法安全修改二进制字段')
        if(hasScalar&&scalar[c.name]!==null)validateSqlEditValue(c.type,String(scalar[c.name]))
      }
      return {...scalar,...binary}
    })
    const existing=this.transaction
    await this.query(existing?'SAVEPOINT dbex_insert_batch':'START TRANSACTION READ WRITE',[],signal,1,false)
    let completed=0
    try{
      for(const row of rows){
        checkAborted(signal)
        const fields=Object.keys(row)
        const reply=await this.query('INSERT INTO '+quoteIdentifier(operation.database)+'.'+quoteIdentifier(operation.entity)+' ('+fields.map(quoteIdentifier).join(', ')+') VALUES ('+fields.map(()=>'?').join(', ')+')',fields.map(f=>row[f]!),signal,1)
        if(reply.header?.affectedRows!==1)throw Error('GRID_INSERT: 新增结果未确认，请刷新核对')
        completed++
      }
      await this.query(existing?'RELEASE SAVEPOINT dbex_insert_batch':'COMMIT',[],signal,1,false)
      return {...emptyResult('操作已完成',completed),gridBatch:{total:rows.length,completed,atomic:true}}
    }catch(error){
      if(!this.closed&&!signal.aborted){try{await this.query(existing?'ROLLBACK TO SAVEPOINT dbex_insert_batch':'ROLLBACK',[],signal,1,false);if(existing)await this.query('RELEASE SAVEPOINT dbex_insert_batch',[],signal,1,false)}catch{this.destroy();throw Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')}}
      else throw Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')
      throw error
    }
  }
  private async binaryInsert(operation:Extract<MysqlOperation,{action:'mysql.binaryInsert'}>,context:OperationContext,signal:AbortSignal){
    requireWrite(context)
    if(Buffer.byteLength(JSON.stringify(operation))>MAX_BYTES)throw Error('LIMIT_EXCEEDED: 单行超过 2 MiB')
    const structure=await this.structure(operation.database,operation.entity,signal)
    this.assertBinaryTable(operation.database,structure,'insert')
    const scalar=sqlRow(operation.values,'新增记录'),binary=this.binaryValues(operation.binaryValues,structure,true)
    this.validateColumns(scalar,structure,true)
    if(!Object.keys(binary).length||Object.keys(binary).some(k=>Object.hasOwn(scalar,k))||Object.keys(scalar).some(k=>sqlBinarySpec(structure.columns.find(c=>c.name===k)!.type)&&(scalar[k]!==null||!structure.columns.find(c=>c.name===k)!.nullable)))throw Error('INVALID_INPUT: 无法安全修改二进制字段')
    const fields=[...Object.keys(scalar),...Object.keys(binary)]
    const result=await this.query('INSERT INTO '+quoteIdentifier(operation.database)+'.'+quoteIdentifier(operation.entity)+' ('+fields.map(quoteIdentifier).join(', ')+') VALUES ('+fields.map(()=>'?').join(', ')+')',fields.map(f=>Object.hasOwn(binary,f)?binary[f]!:scalar[f]!),signal,1)
    return emptyResult('操作已完成',result.header?.affectedRows??0)
  }
  private async binaryUpdate(operation:Extract<MysqlOperation,{action:'mysql.binaryUpdate'}>,context:OperationContext,signal:AbortSignal){
    requireWrite(context)
    if(Buffer.byteLength(JSON.stringify(operation))>MAX_BYTES)throw Error('LIMIT_EXCEEDED: 单行超过 2 MiB')
    const structure=await this.structure(operation.database,operation.entity,signal)
    this.assertBinaryTable(operation.database,structure,'update')
    const edit=operation.edit,key=sqlRow(edit.key,'主键'),scalar=sqlRow(edit.original.scalar,'原始记录'),binary=this.binaryValues(edit.original.binary,structure,false)
    const field=structure.columns.find(c=>c.name===edit.field)
    if(!field||!sqlBinarySpec(field.type)||/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(field.extra)||structure.primaryKeys.includes(field.name)||!Object.hasOwn(binary,field.name)&&scalar[field.name]!==null)throw Error('INVALID_INPUT: 无法安全修改二进制字段')
    this.validateColumns(scalar,structure,false)
    if(!structure.primaryKeys.length||Object.keys(key).length!==structure.primaryKeys.length||structure.primaryKeys.some(k=>!Object.hasOwn(scalar,k)||key[k]===null||key[k]===undefined||key[k]!==scalar[k])||structure.columns.some(c=>Object.hasOwn(scalar,c.name)===Object.hasOwn(binary,c.name)||Object.hasOwn(scalar,c.name)&&!!sqlBinarySpec(c.type)&&scalar[c.name]!==null))throw Error('INCOMPLETE_ROW: 编辑前请获取包含全部字段的原始记录')
    const value=edit.value===null?(field.nullable?null:undefined):typeof edit.value==='string'?Buffer.from(validateSqlBinary(field.type,edit.value),'base64'):undefined
    if(value===undefined)throw Error('INVALID_INPUT: 无法安全修改二进制字段')
    const original=Object.hasOwn(binary,field.name)?binary[field.name]!:null
    if(value===null&&original===null||Buffer.isBuffer(value)&&Buffer.isBuffer(original)&&value.equals(original))return emptyResult('记录没有变化',0)
    const where=structure.columns.map(c=>/^(?:char|varchar|tinytext|text|mediumtext|longtext|enum|set|json)\b/i.test(c.type)||sqlBinarySpec(c.type)?'CAST('+quoteIdentifier(c.name)+' AS BINARY) <=> CAST(? AS BINARY)':quoteIdentifier(c.name)+' <=> ?').join(' AND ')
    const parameters=[value,...structure.columns.map(c=>Object.hasOwn(binary,c.name)?binary[c.name]!:scalar[c.name]!)]
    const result=await this.query('UPDATE '+quoteIdentifier(operation.database)+'.'+quoteIdentifier(operation.entity)+' SET '+quoteIdentifier(field.name)+' = ? WHERE '+where+' LIMIT 1',parameters,signal,1)
    if(result.header?.affectedRows!==1)throw Error('EDIT_CONFLICT: 记录已被修改或删除，请刷新后重试')
    return emptyResult('操作已完成',1)
  }
  private async mixedUpdateBatch(operation:Extract<MysqlOperation,{action:'mysql.mixedUpdateBatch'}>,context:OperationContext,signal:AbortSignal):Promise<OperationResult>{
    requireWrite(context)
    if(!Array.isArray(operation.edits)||!operation.edits.length||operation.edits.length>MAX_ROWS||Buffer.byteLength(JSON.stringify(operation.edits))>MAX_BYTES)throw Error('LIMIT_EXCEEDED: 单批编辑最多 500 行和 2 MiB')
    const structure=await this.structure(operation.database,operation.entity,signal)
    this.assertBinaryTable(operation.database,structure,'update')
    const atomic=structure.engine.toUpperCase()==='INNODB',existing=this.transaction
    if(existing&&!atomic)throw Error('TRANSACTION_REQUIRED: 非事务表不能参与批量事务编辑')
    const identities=new Set<string>(),columnNames=new Set(structure.columns.map(c=>c.name))
    const edits=operation.edits.map(item=>{
      const key=sqlRow(item.key,'主键'),scalar=sqlRow(item.original.scalar,'原始记录'),binary=this.binaryValues(item.original.binary,structure,false)
      const changes=sqlRow(item.changes,'修改值'),rawBinary=plainObject(item.binaryChanges,'二进制修改值')
      this.validateColumns(scalar,structure,false);this.validateColumns(changes,structure,true)
      if(!structure.primaryKeys.length||Object.keys(key).length!==structure.primaryKeys.length||structure.primaryKeys.some(k=>!Object.hasOwn(scalar,k)||key[k]===null||key[k]===undefined||key[k]!==scalar[k])||structure.columns.some(c=>Object.hasOwn(scalar,c.name)===Object.hasOwn(binary,c.name)||Object.hasOwn(scalar,c.name)&&!!sqlBinarySpec(c.type)&&scalar[c.name]!==null))throw Error('INCOMPLETE_ROW: 编辑前请获取包含全部字段的原始记录')
      const identity=JSON.stringify(structure.primaryKeys.map(k=>String(key[k])))
      if(identities.has(identity))throw Error('INVALID_INPUT: 重复记录')
      identities.add(identity)
      const names=[...Object.keys(changes),...Object.keys(rawBinary)]
      if(!names.length||new Set(names).size!==names.length||names.some(k=>!columnNames.has(k)||structure.primaryKeys.includes(k)))throw Error('INVALID_INPUT: 批量编辑不能修改主键')
      const updates:Record<string,SqlValue|Buffer>=Object.create(null)
      for(const [name,value] of Object.entries(changes)){
        const c=structure.columns.find(c=>c.name===name)!
        if(sqlBinarySpec(c.type)||Object.hasOwn(binary,name)||/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(c.extra)||value===null&&!c.nullable)throw Error('INVALID_INPUT: 无法安全修改二进制字段')
        if(value!==scalar[name])updates[name]=value
      }
      for(const [name,value] of Object.entries(rawBinary)){
        const c=structure.columns.find(c=>c.name===name)!
        if(!sqlBinarySpec(c.type)||/\b(?:VIRTUAL|STORED|PERSISTENT) GENERATED\b|HIDDEN/i.test(c.extra)||value===null&&!c.nullable||value!==null&&typeof value!=='string')throw Error('INVALID_INPUT: 无法安全修改二进制字段')
        const bytes=value===null?null:Buffer.from(validateSqlBinary(c.type,value as string),'base64')
        const old=Object.hasOwn(binary,name)?binary[name]!:null
        if(!(bytes===null&&old===null||Buffer.isBuffer(bytes)&&Buffer.isBuffer(old)&&bytes.equals(old)))updates[name]=bytes
      }
      return {scalar,binary,updates}
    })
    const where=structure.columns.map(c=>/^(?:char|varchar|tinytext|text|mediumtext|longtext|enum|set|json)\b/i.test(c.type)||sqlBinarySpec(c.type)?'CAST('+quoteIdentifier(c.name)+' AS BINARY) <=> CAST(? AS BINARY)':quoteIdentifier(c.name)+' <=> ?').join(' AND ')
    const target=quoteIdentifier(operation.database)+'.'+quoteIdentifier(operation.entity)
    let completed=0
    if(atomic)await this.query(existing?'SAVEPOINT dbex_grid_mixed':'START TRANSACTION READ WRITE',[],signal,1,false)
    try{
      for(const edit of edits){
        checkAborted(signal)
        const names=Object.keys(edit.updates)
        if(names.length){
          const result=await this.query('UPDATE '+target+' SET '+names.map(n=>quoteIdentifier(n)+' = ?').join(', ')+' WHERE '+where+' LIMIT 1',[...names.map(n=>edit.updates[n]!),...structure.columns.map(c=>Object.hasOwn(edit.binary,c.name)?edit.binary[c.name]!:edit.scalar[c.name]!)],signal,1)
          if(result.header?.affectedRows!==1)throw Error('EDIT_CONFLICT: 记录已被修改或删除，请刷新后重试')
        }
        completed++
      }
      if(atomic)await this.query(existing?'RELEASE SAVEPOINT dbex_grid_mixed':'COMMIT',[],signal,1,false)
      return {...emptyResult('操作已完成',completed),gridBatch:{total:edits.length,completed,atomic}}
    }catch(error){
      if(atomic){
        if(!this.closed&&!signal.aborted){try{await this.query(existing?'ROLLBACK TO SAVEPOINT dbex_grid_mixed':'ROLLBACK',[],signal,1,false);if(existing)await this.query('RELEASE SAVEPOINT dbex_grid_mixed',[],signal,1,false)}catch{this.destroy();throw Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')}}
        else throw Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')
        throw error
      }
      const failure=databaseError(error)
      return {...emptyResult('批量编辑未全部完成',completed),gridBatch:{total:edits.length,completed,atomic:false,failed:true,uncertain:!failure.message.startsWith('EDIT_CONFLICT:'),error:failure.message}}
    }
  }
  private async profile(operation:Extract<MysqlOperation,{action:'mysql.profile'}>,signal:AbortSignal):Promise<OperationResult>{
    const structure=await this.structure(operation.database,operation.entity,signal)
    const column=structure.columns.find(c=>c.name===operation.field)
    if(!column)throw Error('INVALID_INPUT: 字段不存在')
    const plan=serverProfileSql(operation.database,operation.entity,column.name,column.type,operation.filter)
    const temporary=!this.transaction
    if(temporary)await this.query('START TRANSACTION READ ONLY',[],signal,1,false)
    try{
      const stats=await this.query(plan.stats,plan.parameters,signal,1)
      const frequencies=await this.query(plan.frequencies,plan.parameters,signal,30)
      const numeric=plan.numeric?await this.query(plan.numeric,plan.parameters,signal,1):undefined
      if(stats.truncated||frequencies.truncated||numeric?.truncated)throw Error('LIMIT_EXCEEDED: 数据分析结果不完整')
      return {columns:[],rows:[],serverProfile:readServerProfile(column.name,column.type,this.records(stats)[0],this.records(frequencies),numeric?this.records(numeric)[0]:undefined)}
    }finally{if(temporary&&!this.closed)await this.query('ROLLBACK',[],signal,1,false)}
  }
  private async insert(database: string, entity: string, value: SqlRow, context: OperationContext, signal: AbortSignal): Promise<OperationResult> {
    requireWrite(context)
    const values = sqlRow(value, '新增记录')
    const structure = await this.structure(database, entity, signal)
    this.assertRecordWrite(structure,'insert')
    this.validateColumns(values, structure, true)
    const affected = await this.insertRow(database, entity, values, signal, true)
    return emptyResult(`已新增 ${affected} 行${this.transaction ? '（事务尚未提交）' : ''}`, affected)
  }

  private async insertRow(database: string, entity: string, values: SqlRow, signal: AbortSignal, allowDefaults=false): Promise<number> {
    const columns = Object.keys(values)
    if (!columns.length && !allowDefaults) throw new Error('INVALID_INPUT: 新增记录至少需要一个字段')
    const data = await this.query(
      `INSERT INTO ${quoteIdentifier(database)}.${quoteIdentifier(entity)} (${columns.map(quoteIdentifier).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      columns.map(column => values[column]), signal, 1,
    )
    return data.header?.affectedRows ?? 0
  }

  private async change(operation: Extract<MysqlOperation, { action: 'mysql.update' | 'mysql.delete' }>, context: OperationContext, signal: AbortSignal,knownStructure?:Structure): Promise<OperationResult> {
    requireWrite(context)
    const key = sqlRow(operation.key, '主键')
    const original = sqlRow(operation.original, '原始记录')
    const structure = knownStructure||await this.structure(operation.database, operation.entity, signal)
    this.assertRecordWrite(structure,operation.action==='mysql.update'?'update':'delete')
    if (!structure.primaryKeys.length) throw new Error('NO_PRIMARY_KEY: 该表没有主键，不能安全进行单行修改或删除')
    if (Object.keys(key).length !== structure.primaryKeys.length || structure.primaryKeys.some(name => !(name in key) || key[name] === null || key[name] !== original[name])) {
      throw new Error('INVALID_PRIMARY_KEY: 必须提供完整且与原始记录相符的主键')
    }
    this.validateColumns(original, structure, false)
    if (structure.columns.some(column => !Object.hasOwn(original, column.name))) {
      throw new Error('INCOMPLETE_ROW: 编辑前请获取包含全部字段的原始记录')
    }
    const names = Object.keys(original)
    const columnTypes = new Map(structure.columns.map(column => [column.name, column.type]))
    // Text comparison must ignore the table's case/accent-insensitive collation
    // and PAD SPACE rules; otherwise an externally changed row can look equal.
    // Numeric/date columns retain typed comparison so DECIMAL formatting does
    // not produce false conflicts. Binary result rows are not editable.
    const where = names.map(name => /^(?:char|varchar|tinytext|text|mediumtext|longtext|enum|set|json)\b/i.test(columnTypes.get(name) || '')
      ? `CAST(${quoteIdentifier(name)} AS BINARY) <=> CAST(? AS BINARY)`
      : `${quoteIdentifier(name)} <=> ?`).join(' AND ')
    const target = `${quoteIdentifier(operation.database)}.${quoteIdentifier(operation.entity)}`
    let sql: string
    let parameters: SqlValue[]
    if (operation.action === 'mysql.update') {
      const changes = sqlRow(operation.changes, '修改值')
      this.validateColumns(changes, structure, true)
      const changed = Object.keys(changes).filter(name => changes[name] !== original[name])
      if (!changed.length) return emptyResult('记录没有变化', 0)
      sql = `UPDATE ${target} SET ${changed.map(name => `${quoteIdentifier(name)} = ?`).join(', ')} WHERE ${where} LIMIT 1`
      parameters = [...changed.map(name => changes[name]), ...names.map(name => original[name])]
    } else {
      sql = `DELETE FROM ${target} WHERE ${where} LIMIT 1`
      parameters = names.map(name => original[name])
    }
    const result = await this.query(sql, parameters, signal, 1)
    if (result.header?.affectedRows !== 1) throw new Error('EDIT_CONFLICT: 记录已被修改或删除，请刷新后重试')
    return emptyResult(`已${operation.action === 'mysql.update' ? '修改' : '删除'} 1 行${this.transaction ? '（事务尚未提交）' : ''}`, 1)
  }

  private async updateBatch(operation:Extract<MysqlOperation,{action:'mysql.updateBatch'|'mysql.deleteBatch'}>,context:OperationContext,signal:AbortSignal):Promise<OperationResult>{
    requireWrite(context)
    const deleting=operation.action==='mysql.deleteBatch'
    if(!Array.isArray(operation.edits)||!operation.edits.length||operation.edits.length>(deleting?100:MAX_ROWS)||Buffer.byteLength(JSON.stringify(operation.edits))>MAX_BYTES)throw new Error(deleting?'GRID_DELETE: 单批删除最多 100 条记录及 2 MiB 原始值':'LIMIT_EXCEEDED: 单批编辑最多 500 行和 2 MiB')
    if(deleting&&protectedDatabase(this.kind,operation.database))throw Error('READ_ONLY: 只读对象')
    const structure=await this.structure(operation.database,operation.entity,signal)
    const atomic=structure.engine.toUpperCase()==='INNODB',existing=this.transaction
    if(operation.action==='mysql.updateBatch'&&operation.queryResult===true){
      if(existing||!atomic||protectedDatabase(this.kind,operation.database)||!mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0).update)throw new Error('QUERY_EDIT: 查询结果无法安全编辑')
      // MySQL may report the permanent table in information_schema while
      // SHOW CREATE TABLE resolves a temporary table on this connection.
      const ddl=await this.query('SHOW CREATE TABLE '+quoteIdentifier(operation.database)+'.'+quoteIdentifier(operation.entity),[],signal,1)
      const definition=String(ddl.values[0]?.[1]??'')
      if(ddl.truncated||!/^CREATE\s+TABLE\b/i.test(definition))throw new Error('QUERY_EDIT: 查询结果无法安全编辑')
    }
    this.assertRecordWrite(structure,deleting?'delete':'update')
    if(!mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0)[deleting?'delete':'update'])throw new Error('READ_ONLY: 只读对象')
    if(existing&&!atomic)throw new Error('TRANSACTION_REQUIRED: 非事务表不能参与批量事务编辑')
    const identities=new Set<string>()
    const edits=operation.edits.map(item=>{
      const key=sqlRow(item.key,'主键'),original=sqlRow(item.original,'原始记录'),changes=deleting?{}:sqlRow('changes' in item?item.changes:undefined,'修改值')
      if(Object.keys(key).length!==structure.primaryKeys.length||structure.primaryKeys.some(k=>key[k]===null||key[k]===undefined||key[k]!==original[k]))throw new Error('INVALID_PRIMARY_KEY: 必须提供完整且与原始记录相符的主键')
      if(structure.columns.some(c=>!Object.hasOwn(original,c.name)||deleting&&sqlBinarySpec(c.type)&&original[c.name]!==null))throw new Error('INCOMPLETE_ROW: 编辑前请获取包含全部字段的原始记录')
      this.validateColumns(original,structure,false);this.validateColumns(changes,structure,true)
      if(!deleting&&(!Object.keys(changes).length||Object.keys(changes).some(k=>structure.primaryKeys.includes(k))))throw new Error('INVALID_INPUT: 批量编辑不能修改主键')
      const identity=JSON.stringify(structure.primaryKeys.map(k=>key[k]))
      if(identities.has(identity))throw new Error('INVALID_INPUT: 重复记录')
      identities.add(identity)
      return {key,original,changes}
    })
    let completed=0
    if(atomic)await this.query(existing?'SAVEPOINT dbex_grid_batch':'START TRANSACTION READ WRITE',[],signal,1,false)
    try{
      for(const edit of edits){
        checkAborted(signal)
        const target={database:operation.database,entity:operation.entity,key:edit.key,original:edit.original,confirmed:true as const}
        await this.change(deleting?{action:'mysql.delete',...target}:{action:'mysql.update',...target,changes:edit.changes},context,signal,structure)
        completed++
      }
      if(atomic)await this.query(existing?'RELEASE SAVEPOINT dbex_grid_batch':'COMMIT',[],signal,1,false)
      return {...emptyResult('操作已完成',completed),gridBatch:{total:edits.length,completed,atomic}}
    }catch(error){
      if(atomic){
        if(!this.closed&&!signal.aborted){
          try{
            await this.query(existing?'ROLLBACK TO SAVEPOINT dbex_grid_batch':'ROLLBACK',[],signal,1,false)
            if(existing)await this.query('RELEASE SAVEPOINT dbex_grid_batch',[],signal,1,false)
          }catch{this.destroy();throw new Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')}
        }else throw new Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')
        throw error
      }
      const failure=databaseError(error)
      return {...emptyResult('批量编辑未全部完成',completed),gridBatch:{total:edits.length,completed,atomic:false,failed:true,uncertain:!failure.message.startsWith('EDIT_CONFLICT:'),error:failure.message}}
    }
  }

  private async generateTables(operation:Extract<MysqlOperation,{action:'mysql.generateTables'}>,context:OperationContext,signal:AbortSignal):Promise<OperationResult>{
    requireWrite(context)
    if(this.transaction)throw Error('TRANSACTION_ACTIVE: 当前已有未完成事务')
    const database=resourceName(operation.database,'数据库')
    if(protectedDatabase(this.kind,database))throw Error('PROTECTED_DATABASE: 不允许新建或删除系统数据库')
    const tables=validateGenerationBatch(operation.tables),targets:GenerationTarget[]=[],batches:{entity:string;rows:SqlRow[]}[]=[]
    // Revalidate every table and dependency before opening the write transaction.
    for(const table of tables){
      const entity=resourceName(table.entity,'表'),structure=await this.structure(database,entity,signal)
      const cap=mysqlObjectCapabilities(structure.tableType,structure.engine,structure.primaryKeys.length>0)
      if(!cap.import||structure.engine.toUpperCase()!=='INNODB')throw Error('INVALID_INPUT: 多表生成仅支持 InnoDB 数据表')
      const metadata=await this.query('SELECT CONSTRAINT_NAME,COLUMN_NAME,REFERENCED_TABLE_SCHEMA,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,ORDINAL_POSITION FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY CONSTRAINT_NAME,ORDINAL_POSITION',[database,entity],signal,500)
      if(metadata.truncated)throw Error('INVALID_INPUT: 多表生成配置无效')
      const records=this.records(metadata),references=foreignKeyReferences(records)
      if(references.reduce((n,r)=>n+r.columns.length,0)!==records.length)throw Error('INVALID_INPUT: 多表生成配置无效')
      targets.push({entity,references})
      const rows=prepareMaskedSqlRows(table.rows,{columns:[],rows:structure.columns.map(c=>({name:c.name,type:c.type,nullable:String(c.nullable),extra:c.extra,hasDefault:String(c.defaultValue!==undefined),default:c.defaultValue??''})),objectCapabilities:cap})
      batches.push({entity,rows})
    }
    validateGenerationOrder(database,targets,batches.map(t=>t.entity))
    await this.query('START TRANSACTION READ WRITE',[],signal,1,false)
    let affected=0
    try{
      for(const table of batches)for(const row of table.rows){checkAborted(signal);affected+=await this.insertRow(database,table.entity,row,signal)}
      await this.query('COMMIT',[],signal,1,false)
      return emptyResult('操作已完成',affected)
    }catch(error){
      if(!this.closed&&!signal.aborted){try{await this.query('ROLLBACK',[],signal,1,false)}catch{this.destroy();throw Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')}}
      else throw Error('BATCH_UNCERTAIN: 写入结果待核对，请重新连接。')
      throw error
    }
  }

  private async importRows(operation: Extract<MysqlOperation, { action: 'mysql.import' }>, context: OperationContext, signal: AbortSignal,knownStructure?:Structure): Promise<OperationResult> {
    requireWrite(context)
    if (!Array.isArray(operation.rows) || operation.rows.length < 1 || operation.rows.length > MAX_ROWS) throw new Error('LIMIT_EXCEEDED: 每批导入 1 至 500 行')
    const rows = operation.rows.map(row => sqlRow(row, '导入行'))
    if (Buffer.byteLength(JSON.stringify(rows)) > MAX_BYTES) throw new Error('LIMIT_EXCEEDED: 单批导入最大 2 MiB')
    const structure = knownStructure??await this.structure(operation.database, operation.entity, signal)
    this.assertRecordWrite(structure,'import')
    if (structure.engine.toUpperCase() !== 'INNODB') throw new Error('TRANSACTION_REQUIRED: 批量导入仅支持 InnoDB 表，确保失败可以回滚')
    for (const row of rows) this.validateColumns(row, structure, true)
    const existingTransaction = this.transaction
    await this.query(existingTransaction ? 'SAVEPOINT dbex_import' : 'START TRANSACTION READ WRITE', [], signal, 1, false)
    let affected = 0
    try {
      for (const row of rows) {
        checkAborted(signal)
        affected += await this.insertRow(operation.database, operation.entity, row, signal)
      }
      await this.query(existingTransaction ? 'RELEASE SAVEPOINT dbex_import' : 'COMMIT', [], signal, 1, false)
      return emptyResult(`已导入 ${affected} 行${existingTransaction ? '（事务尚未提交）' : ''}`, affected)
    } catch (error) {
      if (!this.closed) {
        await this.query(existingTransaction ? 'ROLLBACK TO SAVEPOINT dbex_import' : 'ROLLBACK', [], signal, 1, false)
        if (existingTransaction) await this.query('RELEASE SAVEPOINT dbex_import', [], signal, 1, false)
      }
      throw error
    }
  }

  private records(data: QueryData): Record<string, unknown>[] {
    return data.values.map(values => Object.fromEntries(data.columns.map((column, index) => [column, values[index]])))
  }

  private result(data: QueryData,tableBrowse=false): OperationResult {
    const records = this.records(data)
    const rows = records.map(row => Object.fromEntries(data.columns.map(column => [column, displayCell(row[column])])))
    const binaryCells=records.map(row=>Object.fromEntries(Object.entries(row).filter(([,value])=>Buffer.isBuffer(value)&&value.length<=MAX_VALUE_BYTES).map(([key,value])=>[key,(value as Buffer).toString('base64')])))
    const editable = !records.some(row => Object.values(row).some(value => Buffer.isBuffer(value)))
    const rawRows: SqlRow[] | undefined = editable ? records.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => {
      if (value === null || value === undefined) return [key, null]
      if (typeof value === 'bigint') return [key, value.toString()]
      if (value instanceof Date) return [key, value.toISOString()]
      if (typeof value === 'object') return [key, JSON.stringify(value)]
      return [key, value]
    })) as SqlRow) : undefined
    const binaryRowOriginals=tableBrowse&&!editable?records.map(row=>{
      try{
        const scalar=Object.fromEntries(Object.entries(row).filter(([,value])=>!Buffer.isBuffer(value)).map(([key,value])=>[key,typeof value==='bigint'?value.toString():value]))
        if(Object.values(row).some(v=>Buffer.isBuffer(v)&&v.length>MAX_VALUE_BYTES))return null
        return sqlRow(scalar,'原始记录')
      }catch{return null}
    }):undefined
    return {
      columns: data.columns, rows, rawRows,...(binaryRowOriginals?{binaryRowOriginals}:{}),...(binaryCells.some(row=>Object.keys(row).length)?{binaryCells}:{}), columnTypes: data.columnTypes, nullCells: data.values.map(values => values.flatMap((value, index) => value === null || value === undefined ? [index] : [])), truncated: data.truncated,truncationReason:data.truncationReason,
      message: data.truncated ? '返回量达到上限；请缩小查询范围后重试' : editable ? undefined : tableBrowse?'二进制字段可通过专用编辑器修改，普通行编辑仍受限':'含二进制字段的结果仅供浏览，避免从编码预览误写数据',
    }
  }

  /** Prepared statements, event-by-event rows, strict byte cap, never buffered .toArray(). */
  private query(sql: string, parameters: (SqlValue|Buffer)[], signal: AbortSignal, maxRows: number, prepared = true, drainBoundedPage=false): Promise<QueryData> {
    checkAborted(signal)
    if (this.closed) return Promise.reject(new Error('SESSION_CLOSED: 请重新连接 MySQL'))
    const started=Date.now(),trace=this.trace
    return new Promise((resolve, reject) => {
      const data: QueryData = { columns: [], values: [], truncated: false }
      let bytes = 0
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', abort)
        if(trace){
          const template=sql.slice(0,4000)
          if(trace.entries.length<200&&trace.size+template.length<=64000){trace.entries.push({sql:template,parameterCount:parameters.length,status:error?'failed':'success',durationMs:Date.now()-started});trace.size+=template.length;if(template.length<sql.length)trace.truncated=true}
          else trace.truncated=true
        }
        if (error) reject(error); else resolve(data)
      }
      const abort = () => {
        this.destroy()
        finish(signal.reason instanceof Error ? signal.reason : new Error('CANCELLED: MySQL 操作已取消，请重新连接'))
      }
      signal.addEventListener('abort', abort, { once: true })
      const options = { sql, rowsAsArray: true, timeout: TIMEOUT_MS }
      const query = prepared ? this.core.execute(options, parameters) : this.core.query(options)
      query.on('fields', (fields?: FieldPacket[]) => {
        if (!fields) return
        data.columnTypes = fields.map(mysqlFieldType)
        const counts = new Map<string, number>()
        data.columns = fields.map(field => {
          const count = (counts.get(field.name) ?? 0) + 1
          counts.set(field.name, count)
          return count === 1 ? field.name : `${field.name}#${count}`
        })
      })
      query.on('result', (value: unknown) => {
        if (settled) return
        if (!Array.isArray(value)) { data.header = value as ResultSetHeader; return }
        const rowBytes = Buffer.byteLength(JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item))
        if(data.truncated&&drainBoundedPage&&rowBytes<=MAX_VALUE_BYTES&&value.length<=500)return
        if (data.values.length >= maxRows || bytes + rowBytes > MAX_BYTES || rowBytes > MAX_VALUE_BYTES || value.length > 500) {
          data.truncated = true
          data.truncationReason=rowBytes>MAX_VALUE_BYTES||value.length>500?'document':bytes+rowBytes>MAX_BYTES?'bytes':'page'
          if(drainBoundedPage&&data.truncationReason!=='document')return // Drain only a bounded page of individually bounded rows.
          this.destroy()
          finish()
          return
        }
        data.values.push(value)
        bytes += rowBytes
      })
      query.on('error', (error: Error & { fatal?: boolean }) => {
        if (error.fatal) this.destroy()
        finish(error)
      })
      query.on('end', () => finish())
    })
  }
}
