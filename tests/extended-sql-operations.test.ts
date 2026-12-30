import test from 'node:test'
import assert from 'node:assert/strict'
import { ExtendedSqlOperations } from '../src/main/operations/extended-sql'
import type { NativeSqlConnection, NativeSqlRequest, NativeSqlResult } from '../src/main/connections/extended-sql-contract'
import type { ConnectionConfig, MysqlOperation, SqlValue } from '../src/shared/types'
import type { ExtendedSqlKind } from '../src/shared/extended-sql'

const cfg=(kind:ExtendedSqlKind='postgresql'):ConnectionConfig=>({name:'fixture',kind,host:'127.0.0.1',port:5432,username:'test',database:'test',ssh:{enabled:false,host:'',port:22,username:'',authMode:'password'},tls:{enabled:false}})
const data=(names:string[],rows:(SqlValue|Buffer)[][]):NativeSqlResult=>({columns:names.map(name=>({name,type:'text'})),rows})
class RecordingConnection implements NativeSqlConnection {
  kind:ExtendedSqlKind='postgresql';serverVersion='recording fixture';events:string[]=[];requests:NativeSqlRequest[]=[];closed=false
  current:(SqlValue|Buffer)[]=['1','Original','12345678901234567890.123'];failWrite=false;failRollback=false;failCommit=false;binary=false;truncateMetadata=false
  async query(r:NativeSqlRequest):Promise<NativeSqlResult>{
    this.requests.push(r);this.events.push(r.sql)
    if(r.sql.startsWith('SET '))return data([],[])
    if(r.sql.includes('information_schema.schemata'))return data(['schema_name'],[['public']])
    if(r.sql.startsWith('SELECT table_name, table_type'))return {...data(['table_name','table_type'],[['items','BASE TABLE'],['v_items','VIEW']]),truncated:this.truncateMetadata}
    if(r.sql.startsWith('SELECT column_name, data_type'))return data(['name','type','nullable','default','udt','length','precision','scale','identity','generated'],[
      ['id','bigint','NO',null,'int8',null,null,null,'NO','NEVER'],['name',this.binary?'bytea':'character varying','YES',null,'varchar',200,null,null,'NO','NEVER'],['balance','numeric','NO',null,'numeric',null,38,3,'NO','NEVER']])
    if(r.sql.startsWith('SELECT k.column_name'))return data(['column_name'],[['id']])
    if(r.sql.startsWith('SELECT indexname, indexdef'))return data(['indexname','indexdef'],[['items_pkey','CREATE UNIQUE INDEX items_pkey ON public.items(id)']])
    if(r.sql.startsWith('SELECT COUNT(*)'))return data(['total'],[['10001']])
    if(r.sql.startsWith('SELECT * FROM "public".'))return data(['id','name','balance'],[this.current,['2','Second','0']])
    if(r.sql.endsWith('FOR UPDATE'))return data(['id','name','balance'],[this.current])
    if(/^(INSERT|UPDATE|DELETE)\b/.test(r.sql)){if(this.failWrite)throw Object.assign(Error('secret SQL should not escape'),{code:'23505'});return {columns:[],rows:[],affectedRows:1}}
    if(r.sql==='SELECT $1 AS answer')return data(['answer'],[[r.parameters![0]!]])
    if(/^(?:SAVEPOINT|RELEASE|ROLLBACK TO)/.test(r.sql))return data([],[])
    throw Error('Unexpected fixture query: '+r.sql)
  }
  async begin(readOnly=false){this.events.push(readOnly?'BEGIN READ ONLY':'BEGIN WRITE')}
  async commit(){this.events.push('COMMIT');if(this.failCommit)throw Error('commit reply lost')}
  async rollback(){this.events.push('ROLLBACK');if(this.failRollback)throw Error('rollback failed')}
  async close(){this.closed=true;this.events.push('CLOSE')}
  async cancel(){this.closed=true;this.events.push('CANCEL')}
  disconnected(){return this.closed}
}
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const browse=(limit=100):MysqlOperation=>({action:'mysql.browse',database:'public',entity:'items',offset:0,limit,filter:{join:'and',groups:[],sort:[]}})
const original={id:'1',name:'Original',balance:'12345678901234567890.123'}
test('B14 default schema prioritizes the workspace without hiding other visible schemas',async()=>{
  for(const kind of ['postgresql','oracle','sqlserver','dm','gaussdb','yashandb'] as const){
    const native=new RecordingConnection();native.kind=kind
    native.query=async request=>{native.requests.push(request);return data(['schema'],[['business'],['preferred'],['business']])}
    const ops=new ExtendedSqlOperations(native,{...cfg(kind),sqlOptions:{schema:'preferred'}})
    assert.deepEqual((await ops.roots(read)).map(node=>node.database),['preferred','business'])
    assert.equal(native.requests.length,1);assert.equal(native.requests[0]!.maxRows,2000)
    assert.deepEqual(native.events,['BEGIN READ ONLY','ROLLBACK'])
  }
})
test('B14 unavailable defaults do not create phantom roots or bypass incomplete metadata',async()=>{
  const native=new RecordingConnection()
  native.query=async request=>{native.requests.push(request);return data(['schema'],[['business']])}
  const ops=new ExtendedSqlOperations(native,{...cfg(),sqlOptions:{schema:'missing'}})
  assert.deepEqual((await ops.roots(read)).map(node=>node.database),['business'])
  native.query=async()=>({...data(['schema'],[['missing']]),truncated:true})
  await assert.rejects(()=>ops.roots(read),/METADATA_INCOMPLETE/)
})
test('B14 schema/catalog/structure reads use native metadata and rollback read-only transactions',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  assert.equal((await ops.roots(read))[0]!.database,'public')
  const objects=await ops.catalog('public',read);assert.equal(objects[1]!.readOnly,true)
  const structure=await ops.execute({action:'mysql.structure',database:'public',entity:'items'},read)
  assert.equal(structure.rows[2]!.type,'numeric(38,3)');assert.deepEqual(structure.primaryKeys,['id']);assert.equal(structure.objectCapabilities?.update,true)
  assert.equal(native.events.filter(e=>e==='BEGIN READ ONLY').length,3);assert.equal(native.events.filter(e=>e==='ROLLBACK').length,3)
  assert.equal(native.events.some(e=>e==='COMMIT'),false)
})
test('B14 native browse pages deterministically and preserves exact decimal originals',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  const result=await ops.execute(browse(1),read)
  assert.equal(result.rows.length,1);assert.equal(result.nextOffset,1);assert.equal(result.rawRows?.[0]?.balance,original.balance)
  assert.match(native.requests.find(r=>r.sql.startsWith('SELECT * FROM'))!.sql,/ORDER BY "id" LIMIT 2 OFFSET 0$/)
  assert.equal((await ops.execute({...browse(),countOnly:true} as MysqlOperation,read)).countLimited,true)
})
test('B14 refuses truncated catalogs and never enables editing of binary/LOB records',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  native.truncateMetadata=true
  await assert.rejects(()=>ops.catalog('public',read),/METADATA_INCOMPLETE/)
  native.truncateMetadata=false;native.binary=true;native.current=['1',Buffer.from('raw'),'123']
  const result=await ops.execute(browse(1),read)
  assert.equal(result.rawRows,undefined);assert.equal(result.objectCapabilities?.update,false);assert.equal(result.binaryCells?.[0]?.name,Buffer.from('raw').toString('base64'))
  await assert.rejects(()=>ops.execute({action:'mysql.update',database:'public',entity:'items',key:{id:'1'},original,changes:{name:'Changed'}},write),/NO_PRIMARY_KEY/)
})
test('B14 grid writes require both permission and confirmation before driver dispatch',async()=>{
  for(const context of [read,{writable:true,confirmed:false}]){
    const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
    await assert.rejects(()=>ops.execute({action:'mysql.insert',database:'public',entity:'items',values:{id:'1'}},context),/READ_ONLY|CONFIRMATION_REQUIRED/)
    assert.equal(native.events.length,0)
  }
})
test('B14 locked originals reject case-only concurrent changes before a write',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  native.current=['1','original',original.balance]
  await assert.rejects(()=>ops.execute({action:'mysql.update',database:'public',entity:'items',key:{id:'1'},original,changes:{name:'Changed'}},write),/EDIT_CONFLICT/)
  assert.ok(native.events.some(e=>e.endsWith('FOR UPDATE')));assert.equal(native.events.some(e=>e.startsWith('UPDATE ')),false);assert.equal(native.events.at(-1),'ROLLBACK')
})
test('B14 successful grid update commits only after native row count matches',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  const result=await ops.execute({action:'mysql.update',database:'public',entity:'items',key:{id:'1'},original,changes:{name:'Changed'}},write)
  assert.equal(result.affectedRows,1);assert.equal(result.gridBatch?.atomic,true);assert.equal(native.events.at(-1),'COMMIT')
  const update=native.requests.find(r=>r.sql.startsWith('UPDATE '))!
  assert.equal(update.sql,'UPDATE "public"."items" SET "name" = $1 WHERE "id" = $2');assert.deepEqual(update.parameters,['Changed','1'])
})
test('B14 explicit transactions isolate batch failures with savepoints and retain the transaction',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  await ops.execute({action:'mysql.begin'},write);native.failWrite=true
  await assert.rejects(()=>ops.execute({action:'mysql.import',database:'public',entity:'items',rows:[{id:'2',name:'new',balance:'1'}]},write),/DATABASE_ERROR.*23505/)
  assert.ok(native.events.includes('SAVEPOINT dbex_b14_grid'));assert.ok(native.events.includes('ROLLBACK TO SAVEPOINT dbex_b14_grid'));assert.equal(ops.transactionActive,true)
  await ops.execute({action:'mysql.rollback'},read);assert.equal(ops.transactionActive,false)
})
test('B14 failed rollback closes the session and reports uncertain outcomes without retry',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg());native.failWrite=true;native.failRollback=true
  await assert.rejects(()=>ops.execute({action:'mysql.insert',database:'public',entity:'items',values:{id:'1',name:'new',balance:'1'}},write),/WRITE_UNCERTAIN/)
  assert.equal(native.events.filter(e=>e.startsWith('INSERT ')).length,1);assert.equal(ops.disconnected,true)
})
test('B14 a lost commit reply remains uncertain even when rollback could succeed',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg());native.failCommit=true
  await assert.rejects(()=>ops.execute({action:'mysql.insert',database:'public',entity:'items',values:{id:'1',name:'new',balance:'1'}},write),/WRITE_UNCERTAIN/)
  assert.equal(native.events.filter(e=>e.startsWith('INSERT ')).length,1);assert.equal(native.events.includes('ROLLBACK'),false);assert.equal(ops.disconnected,true)
})
test('B14 query policy and parameter precision precede execution and protected schemas reject writes',async()=>{
  const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
  const result=await ops.execute({action:'mysql.query',database:'public',sql:'SELECT ? AS answer',parameters:[original.balance]},read)
  assert.equal(result.rawRows?.[0]?.answer,original.balance);assert.equal(result.queryReadOnly,true)
  const before=native.requests.length
  await assert.rejects(()=>ops.execute({action:'mysql.query',database:'public',sql:'WITH x AS (DELETE FROM public.items RETURNING id) SELECT * FROM x'},read),/SQL_POLICY/)
  assert.equal(native.requests.length,before)
  await assert.rejects(()=>ops.execute({action:'mysql.query',database:'pg_catalog',sql:'DELETE FROM dangerous'},write),/READ_ONLY/)
})
test('B14 GaussDB probes its real generated-column catalog before enabling writes',async()=>{
  class GaussCatalog extends RecordingConnection {
    override kind='gaussdb' as const
    supported=true
    override async query(request:NativeSqlRequest){
      if(request.sql.startsWith('SELECT c.relname, a.attname')){this.requests.push(request);return data(['relation','attribute'],this.supported?[['pg_attribute','attidentity'],['pg_attrdef','adgencol'],['pg_attrdef','adsrc_on_update']]:[])}
      if(request.sql.startsWith('SELECT a.attname, a.attidentity')){this.requests.push(request);return data(['name','identity','generated','on_update'],[['id','n','\0',null],['name','\0','s',null],['balance','\0','\0',null]])}
      return super.query(request)
    }
  }
  const native=new GaussCatalog(),ops=new ExtendedSqlOperations(native,cfg('gaussdb'))
  const result=await ops.execute({action:'mysql.structure',database:'public',entity:'items'},read)
  assert.equal(result.rows[0]!.extra,'IDENTITY');assert.equal(result.rows[1]!.extra,'GENERATED');assert.equal(result.objectCapabilities?.insert,true)
  native.supported=false;native.requests=[]
  const older=await ops.execute({action:'mysql.structure',database:'public',entity:'items'},read)
  assert.equal(older.objectCapabilities?.insert,false)
  assert.equal(native.requests.some(r=>r.sql.startsWith('SELECT a.attname, a.attidentity')),false)
})
test('B14 Oracle-family generated metadata is mandatory, including ordinary DM SYSDBA tables',async()=>{
  for(const kind of ['oracle','dm','yashandb'] as const){
    class OwnerCatalog extends RecordingConnection {
      override kind:ExtendedSqlKind=kind
      complete=true
      override async query(request:NativeSqlRequest){
        this.requests.push(request)
        if(request.sql.startsWith("SELECT table_name, 'BASE TABLE'"))return data(['name','type'],[['ITEMS','BASE TABLE']])
        if(request.sql.startsWith('SELECT column_name, data_type'))return data(['name','type','nullable','default','length','precision','scale','owner'],[['ID','NUMBER','N',null,22,19,0,null],['NOTE','VARCHAR2','Y',null,200,null,null,null]])
        if(request.sql.startsWith('SELECT column_name, identity_column'))return data(['name','identity','virtual'],this.complete?[['ID',kind==='yashandb'?'Y':'YES','NO'],['NOTE',kind==='yashandb'?'N':'NO','YES']]:[])
        if(request.sql.startsWith('SELECT c.NAME, (c.INFO2'))return data(['name','identity','virtual','on_update'],this.complete?[['ID',1,0,0],['NOTE',0,0,64]]:[])
        if(request.sql.startsWith('SELECT c.column_name FROM all_constraints'))return data(['name'],[['ID']])
        if(request.sql.startsWith('SELECT i.index_name'))return data([],[])
        throw Error('Unexpected owner-catalog fixture query')
      }
    }
    const native=new OwnerCatalog(),ops=new ExtendedSqlOperations(native,cfg(kind)),database=kind==='dm'?'SYSDBA':'APP'
    const result=await ops.execute({action:'mysql.structure',database,entity:'ITEMS'},read)
    assert.equal(result.rows[0]!.extra,'IDENTITY',kind);assert.equal(result.rows[1]!.extra,'GENERATED',kind);assert.equal(result.objectCapabilities?.insert,true,kind)
    native.complete=false
    const incomplete=await ops.execute({action:'mysql.structure',database,entity:'ITEMS'},read)
    assert.equal(incomplete.objectCapabilities?.insert,false,kind);assert.equal(incomplete.objectCapabilities?.update,false,kind)
  }
})

test('B23 native structure review is read-only, bound to one object and refuses truncated native metadata',async()=>{
 const native=new RecordingConnection(),base=native.query.bind(native)
 let truncated=false
 native.query=async request=>{
  if(request.sql.includes('pg_catalog.pg_get_indexdef(x.indexrelid)')){
   native.requests.push(request);assert.deepEqual(request.parameters,['public','items'])
   return {...data(['owner','name','type','unique','primary','status','ready','definition'],[['public','items_pkey','btree',true,true,'VALID','READY','CREATE UNIQUE INDEX items_pkey ON public.items(id)']]),truncated}
  }
  if(request.sql.includes('pg_catalog.pg_get_constraintdef(c.oid,true)')){
   native.requests.push(request);assert.deepEqual(request.parameters,['public','items'])
   return data(['name','type','state','validation','deferrable','deferred','definition'],[['items_pk','PRIMARY KEY',null,'VALIDATED',false,false,'PRIMARY KEY (id)']])
  }
  return base(request)
 }
 const ops=new ExtendedSqlOperations(native,cfg()),operation={action:'nativeSql.structureReview',database:'public',entity:'items'} as const
 const review=(await ops.execute(operation,read)).nativeStructureReview!
 assert.equal(review.schema,'public');assert.equal(review.entity,'items');assert.equal(review.fields.rows[0]?.[4],null)
 assert.deepEqual(review.indexes.rows[0]?.slice(0,5),['public','items_pkey','btree','true','true'])
 assert.equal(review.constraints.rows[0]?.[2],null)
 assert.equal(native.events[0],'BEGIN READ ONLY');assert.equal(native.events.at(-1),'ROLLBACK')
 truncated=true
 await assert.rejects(()=>ops.execute(operation,read),/METADATA_INCOMPLETE/)
 assert.equal(native.events.at(-1),'ROLLBACK')
 await ops.execute({action:'mysql.begin'},write)
 const requests=native.requests.length
 await assert.rejects(()=>ops.execute(operation,write),/TRANSACTION_ACTIVE/)
 assert.equal(native.requests.length,requests)
 await ops.execute({action:'mysql.rollback'},read)
})

test('B23 inaccessible view definition never masquerades as a replacement CREATE TABLE script',async()=>{
 const native=new RecordingConnection(),ops=new ExtendedSqlOperations(native,cfg())
 const response=await ops.execute({action:'mysql.inspect',database:'public',entity:'v_items'},read)
 assert.equal(response.inspection?.kind,'view')
 assert.equal(response.inspection?.definition,undefined)
 assert.match(response.inspection?.definitionNote||'',/无法读取视图定义/)
 assert.equal(native.events.at(-1),'ROLLBACK')
})
