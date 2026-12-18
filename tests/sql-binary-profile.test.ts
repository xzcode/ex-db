import assert from 'node:assert/strict'
import test from 'node:test'
import {EventEmitter} from 'node:events'
import type {Connection} from 'mysql2/promise'
import {MysqlOperations} from '../src/main/operations/mysql'
import {mysqlAdapter} from '../src/main/connections/adapters/mysql'
import {sqliteAdapter} from '../src/main/connections/adapters/sqlite'
import {prepareSqlBinaryEdit,prepareSqlBinaryInsert,sqlBinarySpec,validateSqlBinary,sqlBinaryDraftText} from '../src/shared/sql-binary'
import {newSqlInsertFields} from '../src/shared/sql-insert-draft'
import {newBrowseFilter} from '../src/shared/browse-filter'
import {serverProfileSql,readServerProfile} from '../src/shared/server-profile'
import {appendBrowsePage} from '../src/shared/browse-navigation'
import type {OperationResult} from '../src/shared/types'

const write={writable:true,confirmed:true},read={writable:false,confirmed:false}
const db='fixture',entity='photos'
const caps={insert:true,update:true,delete:true,import:true,transactional:true}
const schema:OperationResult={columns:['name','type'],rows:[{name:'id',type:'bigint',nullable:'false',extra:'auto_increment'},{name:'title',type:'varchar(100)',nullable:'false'},{name:'payload',type:'blob',nullable:'true'}],primaryKeys:['id'],objectCapabilities:caps}
const source:OperationResult={columns:['id','title','payload'],rows:[{id:'9007199254740993',title:'Original',payload:'base64:AP8B'}],binaryCells:[{payload:'AP8B'}],binaryRowOriginals:[{id:'9007199254740993',title:'Original'}],columnTypes:['BIGINT','VARCHAR','BLOB']}
function fixture(affected=1){
 const calls:{sql:string;values:unknown[]}[]=[]
 const client={connection:{execute:invoke,query:invoke},destroy(){}}
 function invoke(input:{sql:string},values:unknown[]=[]){
  const q=new EventEmitter();calls.push({sql:input.sql,values})
  queueMicrotask(()=>{
   const s=input.sql
   const emit=(fields:string[],rows:unknown[][])=>{q.emit('fields',fields.map(name=>({name})));rows.forEach(r=>q.emit('result',r));q.emit('end')}
   if(s.startsWith('SHOW FULL COLUMNS'))emit(['Field','Type','Null','Key','Extra'],[['id','bigint','NO','PRI','auto_increment'],['title','varchar(100)','NO','',''],['payload','blob','YES','','']])
   else if(s.startsWith('SHOW INDEX'))emit(['Key_name','Column_name','Seq_in_index','Non_unique'],[['PRIMARY','id',1,0]])
   else if(s.startsWith('SELECT ENGINE'))emit(['ENGINE','TABLE_TYPE'],[['InnoDB','BASE TABLE']])
   else if(s.startsWith('SELECT * FROM \x60fixture\x60.\x60photos\x60'))emit(source.columns,[['9007199254740993','Original',Buffer.from('AP8B','base64')]])
   else if(s.startsWith('SELECT COALESCE(SUM(dbex_count)'))emit(['total','non_null','distinct_count','unique_count','min_value','max_value'],[['9007199254740995','9007199254740994','2','1','1','9007199254740993']])
   else if(s.startsWith('SELECT LEFT(CAST(dbex_value'))emit(['label','frequency'],[['9007199254740993','9007199254740993'],['1','1']])
   else if(s.startsWith('SELECT AVG(dbex_value)'))emit(['avg_value','stddev_value'],[['9007199254740992.0000',1.5]])
   else{q.emit('result',{affectedRows:affected});q.emit('end')}
  });return q
 }
 return {ops:new MysqlOperations(client as unknown as Connection),calls}
}
test('binary draft validates lengths, exact row snapshot and typed insertion',()=>{
 assert.deepEqual(sqlBinarySpec('BINARY(2)'),{max:2,fixed:2})
 assert.throws(()=>validateSqlBinary('BINARY(2)','AA=='))
 assert.throws(()=>validateSqlBinary('TINYBLOB',Buffer.alloc(256).toString('base64')))
 assert.throws(()=>validateSqlBinary('BLOB','invalid'))
 const edit=prepareSqlBinaryEdit(source,schema,['id'],0,'payload','AID/')
 assert.deepEqual(edit.key,{id:'9007199254740993'})
 assert.equal(edit.original.binary.payload,'AP8B')
 assert.throws(()=>prepareSqlBinaryEdit({...source,binaryRowOriginals:[{id:'1'}]},schema,['id'],0,'payload',''))
 const fields=newSqlInsertFields(schema,source.columns)
 Object.assign(fields[1]!,{mode:'value',text:'A'})
 Object.assign(fields[2]!,{mode:'value',text:sqlBinaryDraftText('AP8B')})
 const batch=prepareSqlBinaryInsert(fields)
 assert.deepEqual({...batch.values},{title:'A'})
 assert.deepEqual({...batch.binaryValues},{payload:'AP8B'})
 const merged=appendBrowsePage({...source,nextOffset:1},{...source,binaryRowOriginals:[{id:'2',title:'B'}]},'mysql')
 assert.equal(merged.binaryRowOriginals?.[1]?.id,'2')
})
test('binary writes require explicit permission and compare all original bytes',async()=>{
 const {ops,calls}=fixture()
 const edit=prepareSqlBinaryEdit(source,schema,['id'],0,'payload','AID/')
 const operation={action:'mysql.binaryUpdate' as const,database:db,entity,edit}
 await assert.rejects(ops.execute(operation,read),/READ_ONLY/)
 assert.equal(calls.length,0)
 assert.equal(mysqlAdapter.writes(operation,true),true)
 assert(!sqliteAdapter.actions.includes('mysql.binaryUpdate'))
 const browse=await ops.execute({action:'mysql.browse',database:db,entity,filter:newBrowseFilter()},read)
 assert.equal(browse.rawRows,undefined)
 assert.deepEqual({...browse.binaryRowOriginals?.[0]},{id:'9007199254740993',title:'Original'})
 assert.equal(browse.binaryCells?.[0]?.payload,'AP8B')
 const result=await ops.execute(operation,write)
 assert.equal(result.affectedRows,1)
 const update=calls.find(c=>c.sql.startsWith('UPDATE'))!
 assert.match(update.sql,/CAST\(\x60payload\x60 AS BINARY\) <=> CAST\(\? AS BINARY\)/)
 assert.deepEqual(update.values,[Buffer.from('AID/','base64'),'9007199254740993','Original',Buffer.from('AP8B','base64')])
 const failed=fixture(0)
 await assert.rejects(failed.ops.execute(operation,write),/EDIT_CONFLICT/)
 await ops.execute({action:'mysql.binaryInsert',database:db,entity,values:{title:'New'},binaryValues:{payload:'AP8B'}},write)
 assert.deepEqual(calls.find(c=>c.sql.startsWith('INSERT'))?.values,['New',Buffer.from('AP8B','base64')])
})
test('server profile uses bound filter, exact aggregate counts and server numeric statistics',async()=>{
 const filter={...newBrowseFilter(),groups:[{join:'and' as const,rules:[{field:'title',type:'String' as const,operator:'eq' as const,value:"x' OR 1=1"}]}]}
 const plan=serverProfileSql(db,entity,'id','BIGINT',filter)
 assert.deepEqual(plan.parameters,["x' OR 1=1"])
 assert(!plan.stats.includes("x' OR 1=1"))
 assert.match(plan.stats,/GROUP BY dbex_value/)
 assert.match(plan.frequencies,/LIMIT 30$/)
 assert.match(plan.numeric!,/STDDEV_POP/)
 assert.throws(()=>serverProfileSql(db,entity,'payload','BLOB',filter))
 const {ops,calls}=fixture()
 const operation={action:'mysql.profile' as const,database:db,entity,field:'id',filter}
 assert.equal(mysqlAdapter.writes(operation,false),false)
 const result=await ops.execute(operation,read)
 assert.equal(result.serverProfile?.rows,'9007199254740995')
 assert.equal(result.serverProfile?.nulls,'1')
 assert.equal(result.serverProfile?.average,'9007199254740992.0000')
 assert.equal(result.serverProfile?.stddev,'1.5')
 assert(calls.some(c=>c.sql==='START TRANSACTION READ ONLY'))
 assert.equal(calls.at(-1)?.sql,'ROLLBACK')
 assert.throws(()=>readServerProfile('id','INT',{total:'1',non_null:'2',distinct_count:'1',unique_count:'0'},[]))
})

test('mixed grid edits combine scalar and binary drafts with complete original and rollback together',async()=>{
 const {prepareGridEdits,gridCellSpec}=await import('../src/shared/grid-edit')
 assert.equal(gridCellSpec(source,schema,'mysql',['id'],0,'title')?.text,'Original')
 const prepared=prepareGridEdits(source,schema,'mysql',['id'],[{row:0,field:'title',text:'Changed'},{row:0,field:'payload',text:sqlBinaryDraftText('AID/'),format:'binary'}])
 assert.equal(prepared.mixedEdits.length,1)
 assert.deepEqual({...prepared.mixedEdits[0]!.changes},{title:'Changed'})
 assert.deepEqual({...prepared.mixedEdits[0]!.binaryChanges},{payload:'AID/'})
 assert.equal(prepared.mixedEdits[0]!.original.binary.payload,'AP8B')
 const {ops,calls}=fixture(),operation={action:'mysql.mixedUpdateBatch' as const,database:db,entity,edits:prepared.mixedEdits}
 await assert.rejects(ops.execute(operation,read),/READ_ONLY/)
 assert.equal(calls.length,0)
 assert(mysqlAdapter.writes(operation,true))
 assert(!sqliteAdapter.actions.includes('mysql.mixedUpdateBatch'))
 const result=await ops.execute(operation,write)
 assert.deepEqual(result.gridBatch,{total:1,completed:1,atomic:true})
 const update=calls.find(c=>c.sql.startsWith('UPDATE'))!
 assert.match(update.sql,/SET \x60title\x60 = \?, \x60payload\x60 = \?/)
 assert.deepEqual(update.values,['Changed',Buffer.from('AID/','base64'),'9007199254740993','Original',Buffer.from('AP8B','base64')])
 assert.equal(calls.at(-1)?.sql,'COMMIT')
 const conflict=fixture(0)
 await assert.rejects(conflict.ops.execute(operation,write),/EDIT_CONFLICT/)
 assert.equal(conflict.calls.at(-1)?.sql,'ROLLBACK')
 const rejected=fixture()
 await assert.rejects(rejected.ops.execute({...operation,edits:[{...prepared.mixedEdits[0]!,original:{scalar:{id:'9007199254740993',title:'Original'},binary:{}}}]},write),/INCOMPLETE_ROW/)
 assert(!rejected.calls.some(c=>c.sql.startsWith('UPDATE')))
 assert.throws(()=>prepareGridEdits({...source,binaryRowOriginals:[{id:'1',title:'Original'}],binaryCells:[{}]},schema,'mysql',['id'],[{row:0,field:'title',text:'Changed'}]))
})
