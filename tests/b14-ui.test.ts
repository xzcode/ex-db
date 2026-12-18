import test from 'node:test'
import assert from 'node:assert/strict'
import {newDatabasePalette,databaseTypeColor} from '../src/shared/database-palette'
import {gridCellSpec,fieldCellSpec,prepareGridEdits} from '../src/shared/grid-edit'
import {newSqlInsertFields,prepareSqlInsert} from '../src/shared/sql-insert-draft'
import {duplicateInsertDraft,prepareInsertBatch} from '../src/shared/grid-insert-batch'
import type {OperationResult} from '../src/shared/types'
import {normalizeRecoveryDraft,recoveryKey} from '../src/shared/preferences'
import {extendedSqlKinds} from '../src/shared/extended-sql'
import {newConnectionConfig,prepareConnection,initialAuth,defaultPorts} from '../src/shared/connection-form'
import {databaseCapabilities} from '../src/shared/database-capabilities'
import {canCreateObject,canDesignObject,protectedDatabase} from '../src/shared/database-admin'
import {catalogInspection} from '../src/shared/catalog-inspection'
import {objectMenu,batchObjectMenu} from '../src/shared/object-menu'
import {normalizeQueryScope,normalizeQueryDraft,portableQuery,readPortableQuery,type SavedQuery} from '../src/shared/saved-query'
import {quoteSqlUi,sqlParameterHint,initialSql} from '../src/renderer/sql-engine-ui'
import {inferMetadataTable,inferMetadataReferences,inferCteMetadata} from '../src/renderer/metadata-completion'
import {translate} from '../src/shared/i18n'
import {nativeMigration,migrationStructureAvailable,migrationUiMode,migrationUiPolicies,migrationObjectEligible,nativeMigrationRequestAllowed} from '../src/renderer/migration-ui'

test('B14 profile forms use engine identifiers and strip inactive Mongo connection state',()=>{
 const ports={postgresql:5432,oracle:1521,sqlserver:1433,dm:5236,gaussdb:8000,yashandb:1688}
 for(const kind of extendedSqlKinds){
  const config=newConnectionConfig(kind)
  assert.equal(config.port,ports[kind]);assert.equal(defaultPorts[kind],ports[kind]);assert.equal(initialAuth(config),'password')
  config.uri='mongodb://unused';config.nodes=[{host:'unused',port:27017}];config.authSource='admin';config.mongoReplicaSet='unused'
  config.sqlOptions={...config.sqlOptions,schema:'  native_owner  '}
  const prepared=prepareConnection(config,{auth:'password',entry:'fields',clearSecrets:[],allowUnnamed:true})
  assert.equal(prepared.config.kind,kind);assert.equal(prepared.config.sqlOptions?.schema,'native_owner')
  assert.equal(prepared.config.uri,'');assert.equal(prepared.config.authSource,'');assert.deepEqual(prepared.config.nodes,[])
  assert.ok(prepared.clearSecrets.includes('uri'))
 }
 assert.equal(newConnectionConfig('oracle').sqlOptions?.serviceName,'FREEPDB1')
 assert.equal(newConnectionConfig('sqlserver').database,'master')
 assert.equal(newConnectionConfig('postgresql').sqlOptions?.schema,'public')
})

test('DM local driver directory survives a connection form round trip and the installation guidance is localized',()=>{
 const config=newConnectionConfig('dm')
 config.sqlOptions={schema:'SYSDBA',dmDriverPath:'  /opt/dameng/node_modules/dmdb  '}
 const prepared=prepareConnection(config,{auth:'password',entry:'fields',clearSecrets:[],allowUnnamed:true})
 assert.equal(prepared.config.sqlOptions?.dmDriverPath,'/opt/dameng/node_modules/dmdb')
 assert.equal(prepared.config.sqlOptions?.schema,'SYSDBA')
 assert.equal(config.sqlOptions.dmDriverPath,'  /opt/dameng/node_modules/dmdb  ')
 for(const key of ['达梦官方驱动目录','达梦官方驱动需单独安装；请选择包含 package.json 的 dmdb 目录。','INVALID_CONNECTION: 请选择包含 package.json 的 dmdb 驱动目录']){
  assert.notEqual(translate('en',key),key)
  assert.notEqual(translate('zh-TW',key),key)
 }
})

test('B14 visible native commands keep raw SQL and scalar data operations separate from unsupported designers',()=>{
 const node={id:'users',label:'users',kind:'table' as const,database:'app',entity:'users'}
 for(const kind of extendedSqlKinds){
  assert.equal(databaseCapabilities(kind).transactions,true)
  assert.equal(databaseCapabilities(kind).browser,'relational')
  assert.equal(databaseCapabilities(kind).databaseAdministration,false)
  assert.equal(canCreateObject(kind,node),false);assert.equal(canDesignObject(kind,node),false)
  assert.deepEqual(catalogInspection(kind,node),{action:'mysql.inspect',database:'app',entity:'users'})
  const commands=objectMenu(kind,node,true).map(command=>command.action)
  for(const action of ['query','structure','inspect','import','export','transfer-data'])assert.ok(commands.includes(action as never),kind+': '+action)
  for(const action of ['create-table','design-table','rename-table','batch-drop','schema-model','data-search','mysql-backup','sync-structure'])assert.ok(!commands.includes(action as never),kind+': '+action)
  const batch=batchObjectMenu(kind,[node,{...node,id:'other',entity:'other'}],true,false).map(command=>command.action)
  assert.ok(batch.includes('transfer-data'));assert.ok(!batch.includes('sync-structure'))
 }
 for(const kind of ['postgresql','gaussdb'] as const)for(const schema of ['pg_catalog','information_schema','pg_toast','pg_temp_2'])assert.ok(protectedDatabase(kind,schema))
 assert.ok(protectedDatabase('sqlserver','SYS'));assert.ok(protectedDatabase('oracle','SYSTEM'));assert.ok(protectedDatabase('yashandb','SYS'))
 assert.equal(protectedDatabase('dm','SYSDBA'),false)
})

test('B14 query context and portable drafts preserve engine SQL and bind arrays byte for byte',()=>{
 for(const kind of extendedSqlKinds){
  const scope=normalizeQueryScope({connectionId:'native',kind,database:'Case Sensitive Schema'})
  const sql='-- retain native SQL\n'+initialSql(kind)+'\n'
  const draft=normalizeQueryDraft(kind,{name:'Exact SQL',mode:'sql',text:sql,parameters:'["9007199254740993", null]'})
  const saved:SavedQuery={...scope,...draft,id:'query',revision:'r1',createdAt:'2026-12-17',updatedAt:'2026-12-17'}
  const restored=readPortableQuery(kind,'sql',JSON.stringify(portableQuery(saved)),'ignored',false)
  assert.equal(restored.text,sql);assert.equal(restored.parameters,draft.parameters)
  assert.throws(()=>readPortableQuery(kind==='postgresql'?'oracle':'postgresql','sql',JSON.stringify(portableQuery(saved)),'ignored',false),/类型不匹配/)
 }
 assert.equal(sqlParameterHint('postgresql'),'$1, $2, …');assert.equal(sqlParameterHint('oracle'),':1, :2, …');assert.equal(sqlParameterHint('sqlserver'),'@p1, @p2, …')
})

test('native identifier completion preserves SQL Server bracket escapes and current schema boundaries',()=>{
 assert.equal(quoteSqlUi('postgresql','odd"name'),'"odd""name"')
 assert.equal(quoteSqlUi('sqlserver','odd]name'),'[odd]]name]')
 assert.equal(inferMetadataTable('SELECT * FROM [app].[odd]]name]',['odd]name'],'app'),'odd]name')
 assert.equal(inferMetadataTable('SELECT * FROM [other].[users]',['users'],'app'),'')
 assert.deepEqual(inferMetadataReferences('SELECT u.id FROM [app].[users] AS [u]', ['users'],'app'),[{database:'app',table:'users',alias:'u'}])
 assert.deepEqual(inferCteMetadata('WITH [recent] ([id], [odd]]name]) AS (SELECT id, name FROM [app].[users]) SELECT * FROM [recent] AS [r]'),{names:['recent'],fields:Object.assign(Object.create(null),{recent:['id','odd]name'],r:['id','odd]name']})})
})

test('native query recovery keys preserve engines and legacy recovery kinds',()=>{
 const base={connectionId:'connection',database:'public',entity:'users',text:JSON.stringify({sql:'SELECT $1',parameters:'[1]'})}
 const legacy=normalizeRecoveryDraft({...base,kind:'mysql-query'})
 for(const kind of extendedSqlKinds){
  const native=normalizeRecoveryDraft({...base,kind:kind+'-query'})
  assert.equal(native.kind,kind+'-query');assert.notEqual(recoveryKey(native),recoveryKey(legacy))
 }
 assert.equal(legacy.kind,'mysql-query')
 assert.throws(()=>normalizeRecoveryDraft({...base,kind:'unrecognized-query'}),/INVALID_RECOVERY/)
})

test('native generated, identity and computed columns cannot stage or submit scalar writes',()=>{
 const result:OperationResult={columns:['id','protected','mutable'],rows:[{id:'1',protected:'7',mutable:'9'}],rawRows:[{id:'1',protected:'7',mutable:'9'}]}
 for(const kind of extendedSqlKinds)for(const extra of ['GENERATED','IDENTITY','COMPUTED','GENERATED ALWAYS AS IDENTITY']){
  const structure:OperationResult={columns:['name','type','extra'],rows:[{name:'id',type:'BIGINT',extra:''},{name:'protected',type:'BIGINT',extra,nullable:'false',hasDefault:'false'},{name:'mutable',type:'BIGINT',extra:''}],primaryKeys:['id']}
  assert.equal(gridCellSpec(result,structure,kind,['id'],0,'protected'),undefined)
  assert.equal(fieldCellSpec(result,structure,kind,['id'],0,'protected'),undefined)
  assert.throws(()=>prepareGridEdits(result,structure,kind,['id'],[{row:0,field:'protected',text:'8'}]))
  assert.equal(gridCellSpec(result,structure,kind,['id'],0,'mutable')?.text,'9')
  const fields=newSqlInsertFields(structure,result.columns,kind),generated=fields.find(f=>f.name==='protected')!
  assert.equal(generated.generated,true);assert.equal(generated.required,false);assert.equal(generated.mode,'default')
  assert.ok(!Object.hasOwn(prepareSqlInsert(fields),'protected'))
  generated.mode='value';generated.text='8'
  assert.throws(()=>prepareSqlInsert(fields),/生成列/)
 }
 const mysql:OperationResult={columns:['name','type','extra'],rows:[{name:'stamp',type:'TIMESTAMP',extra:'DEFAULT_GENERATED',nullable:'true'}]}
 assert.equal(newSqlInsertFields(mysql,['stamp'],'mysql')[0]?.generated,false)
})

test('SQL Server timestamp coloring follows its binary type, not its datetime spelling',()=>{
 const palette=newDatabasePalette()
 assert.equal(databaseTypeColor('sqlserver',palette,'TIMESTAMP'),databaseTypeColor('sqlserver',palette,'BINARY'))
 assert.equal(databaseTypeColor('sqlserver',palette,'DATETIME2(7)'),databaseTypeColor('postgresql',palette,'TIMESTAMP(9)'))
 assert.notEqual(databaseTypeColor('sqlserver',palette,'TIMESTAMP'),databaseTypeColor('sqlserver',palette,'DATETIME2(7)'))
})

test('native record duplication protects unsupported values before opening a draft and preserves SQL Server BIT scalars',()=>{
 const row={id:'42',flag:true,amount:'9007199254740993.0000001',calculated:'99'}
 const result:OperationResult={columns:Object.keys(row),rows:[{id:'42',flag:'true',amount:row.amount,calculated:'99'}],rawRows:[row]}
 const structure:OperationResult={columns:['name','type','extra'],rows:[{name:'id',type:'BIGINT',extra:'IDENTITY',nullable:'false'},{name:'flag',type:'BIT',extra:'',nullable:'false'},{name:'amount',type:'DECIMAL(38,7)',extra:'',nullable:'false'},{name:'calculated',type:'INTEGER',extra:'COMPUTED',nullable:'false'}]}
 const copied=duplicateInsertDraft(result,structure,'sqlserver',['id'],0)
 assert.equal(copied.find(f=>f.name==='id')?.mode,'default')
 assert.equal(copied.find(f=>f.name==='calculated')?.mode,'default')
 const batch=prepareInsertBatch([copied],'sqlserver')
 assert.equal(batch.kind,'sql')
 if(batch.kind==='sql')assert.deepEqual({...batch.rows[0]!.values},{flag:true,amount:row.amount})
 for(const [kind,type,value,binary] of [['oracle','BLOB',undefined,'AA=='],['postgresql','JSONB','{"n":1}',undefined],['sqlserver','ROWVERSION',undefined,'AA==']] as const){
  const snapshot:OperationResult={columns:['id','value'],rows:[{id:'42',value:'preview'}],rawRows:[{id:'42',...(value===undefined?{}:{value})}],...(binary?{binaryCells:[{value:binary}]}:{})}
  const metadata:OperationResult={columns:['name','type','extra'],rows:[{name:'id',type:'BIGINT',extra:'IDENTITY'},{name:'value',type,extra:'',nullable:'true'}]}
  assert.throws(()=>duplicateInsertDraft(snapshot,metadata,kind,['id'],0),/GRID_INSERT/)
 }
})

test('native transfer UI exposes existing tables and append data while legacy engine defaults remain available',()=>{
 const request={source:{connectionId:'source',database:'app'},target:{connectionId:'target',database:'other'},mode:'data' as const,objects:['users']}
 for(const kind of extendedSqlKinds){
  assert.equal(nativeMigration(kind,'mysql'),true)
  assert.equal(migrationStructureAvailable(kind),false)
  assert.equal(migrationUiMode('structure-data',kind),'data')
  assert.equal(migrationUiMode('structure-data','mysql',kind),'data')
  assert.deepEqual(migrationUiPolicies(kind,'mysql'),['append'])
  assert.deepEqual(migrationUiPolicies('mysql',kind),['append'])
  assert.ok(migrationObjectEligible(kind,{name:'users',type:'BASE TABLE',engine:kind}))
  assert.equal(migrationObjectEligible(kind,{name:'users',type:'VIEW',engine:kind}),false)
  assert.equal(migrationObjectEligible(kind,{name:'users',type:'BASE TABLE',engine:kind},'schema'),false)
  assert.ok(nativeMigrationRequestAllowed(request,kind,'mysql'))
  assert.equal(nativeMigrationRequestAllowed({...request,mode:'schema'},kind,'mysql'),false)
  assert.equal(nativeMigrationRequestAllowed({...request,policy:'replace'},'mysql',kind),false)
  assert.equal(nativeMigrationRequestAllowed({...request,includeDependencies:true},kind,'mysql'),false)
 }
 assert.equal(migrationUiMode('structure-data','mysql','mariadb'),'structure-data')
 assert.equal(migrationUiMode('schema','sqlite','sqlite'),'schema')
 assert.equal(migrationUiMode('structure-data','redis','redis'),'data')
 assert.deepEqual(migrationUiPolicies('postgresql','mongodb'),['append'])
 assert.deepEqual(migrationUiPolicies('mysql','mariadb'),['append','upsert','replace'])
 assert.deepEqual(migrationUiPolicies('mongodb','mongodb'),['append','upsert'])
 assert.ok(migrationObjectEligible('mysql',{name:'users',type:'BASE TABLE',engine:'InnoDB'}))
 assert.equal(migrationObjectEligible('mysql',{name:'users',type:'BASE TABLE',engine:'MyISAM'}),false)
 assert.ok(migrationObjectEligible('sqlite',{name:'users',type:'BASE TABLE'}))
 assert.ok(nativeMigrationRequestAllowed({...request,mode:'schema'},'mysql','mysql'))
})
