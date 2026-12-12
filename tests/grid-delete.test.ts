import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import mysql from 'mysql2/promise'
import {MongoClient,BSON} from 'mongodb'
import {SqliteOperations} from '../src/main/operations/sqlite'
import {MysqlOperations} from '../src/main/operations/mysql'
import {MongoOperations} from '../src/main/operations/mongodb'
import {gridDeleteRow,prepareGridDelete,gridDeleteOutcomes} from '../src/shared/grid-delete'
import {newBrowseFilter} from '../src/shared/browse-filter'
import type {OperationResult,SqlGridDelete,SqlRow} from '../src/shared/types'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const structure:OperationResult={columns:['name','type'],rows:[{name:'id',type:'BIGINT'},{name:'name',type:'VARCHAR(50)'}],primaryKeys:['id']}
const rawRows=[{id:'9007199254740993',name:'Ada'},{id:'2',name:null}]
const result:OperationResult={columns:['id','name'],rows:rawRows.map(r=>({id:r.id,name:r.name??'NULL'})),rawRows}
const edits=(rows:SqlRow[]):SqlGridDelete[]=>rows.map(original=>({key:{id:original.id!},original}))
test('B7 explicit row deletion retains exact primary keys, rejects incomplete rows and duplicate selections',()=>{
 assert.deepEqual(prepareGridDelete(result,structure,'mysql',['id'],[1,0]),{kind:'sql',edits:edits(rawRows),identities:['{"id":"9007199254740993"}','{"id":"2"}']})
 assert.equal(gridDeleteRow({...result,rawRows:undefined},structure,'mysql',['id'],0),undefined)
 assert.equal(gridDeleteRow({...result,rawRows:[{id:'2'}]},structure,'mysql',['id'],0),undefined)
 assert.equal(gridDeleteRow(result,structure,'mysql',[],0),undefined)
 assert.equal(gridDeleteRow({...result,queryReadOnly:true},structure,'mysql',['id'],0),undefined)
 for(const rows of [[0,0],[0,5],[],Array.from({length:101},(_,i)=>i)])assert.throws(()=>prepareGridDelete(result,structure,'mysql',['id'],rows),/GRID_DELETE/)
 assert.throws(()=>prepareGridDelete({...result,rawRows:[rawRows[0]!,rawRows[0]!]},structure,'mysql',['id'],[0,1]),/GRID_DELETE/)
 assert.deepEqual(gridDeleteOutcomes(3,{total:3,completed:1,atomic:false,failed:true,uncertain:false}),['deleted','conflict','not-run'])
 assert.deepEqual(gridDeleteOutcomes(3,{total:3,completed:1,atomic:false,failed:true,uncertain:true}),['deleted','unknown','not-run'])
 assert.deepEqual(gridDeleteOutcomes(2,undefined),['unknown','unknown'])
})
test('B7 SQLite batch delete rolls back stale originals and retains outer transaction semantics',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dbex-b7-delete-')),file=join(dir,'test.sqlite')
 const seed=new DatabaseSync(file);seed.exec("CREATE TABLE t(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO t VALUES(1,'a'),(2,'b'),(3,'c')");seed.close()
 const db=new SqliteOperations(file),target={database:'main',entity:'t'}
 const browse=()=>db.execute({action:'mysql.browse',...target,filter:newBrowseFilter(),limit:100},read).rawRows!
 try{
  const old=edits(browse()),operation={action:'mysql.deleteBatch' as const,...target,edits:old.slice(0,2),confirmed:true}
  assert.throws(()=>db.execute(operation,read),/READ_ONLY/)
  db.execute({action:'mysql.update',...target,key:old[1]!.key,original:old[1]!.original,changes:{name:'changed'},confirmed:true},write)
  assert.throws(()=>db.execute(operation,write),/ROW_CONFLICT/)
  assert.equal(browse().length,3)
  const fresh={...operation,edits:edits(browse()).slice(0,2)}
  db.execute({action:'mysql.begin',confirmed:true},write)
  assert.deepEqual(db.execute(fresh,write).gridBatch,{total:2,completed:2,atomic:true})
  assert.equal(browse().length,1)
  db.execute({action:'mysql.rollback'},read)
  assert.equal(browse().length,3)
  assert.equal(db.execute(fresh,write).gridBatch?.completed,2)
  assert.deepEqual(browse().map(r=>r.id),[3])
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
for(const kind of ['mysql','mariadb'] as const){
 const enabled=kind==='mysql'?process.env.DB_EX_INTEGRATION==='1':process.env.DB_EX_DELETE_MARIADB==='1'
 test('B7 real '+kind+' atomic batch delete protects changed rows and rolls back existing transaction',{skip:!enabled,timeout:90000},async()=>{
  const uri=kind==='mysql'?(process.env.MYSQL_URL||'mysql://root:dbex-test@127.0.0.1:3306'):(process.env.MARIADB_URL||'mysql://root:dbex-test@127.0.0.1:3306')
  assert.equal(new URL(uri).hostname,'127.0.0.1')
  const client=await mysql.createConnection({uri,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false,jsonStrings:true,multipleStatements:false})
  const database='dbex_b7_'+randomUUID().replace(/-/g,''),target={database,entity:'records'},ops=new MysqlOperations(client,kind)
  const browse=async()=>(await ops.execute({action:'mysql.browse',...target,filter:newBrowseFilter(),limit:100},read)).rawRows!
  try{
   await client.query('CREATE DATABASE '+database)
   await client.query("CREATE TABLE "+database+".records(id BIGINT PRIMARY KEY,name VARCHAR(100) NULL) ENGINE=InnoDB")
   await client.query("INSERT INTO "+database+".records VALUES(1,'a'),(2,'b'),(9007199254740993,NULL)")
   const old=edits(await browse()),op={action:'mysql.deleteBatch' as const,...target,edits:old.slice(0,2),confirmed:true}
   await assert.rejects(ops.execute(op,read),/READ_ONLY/)
   await assert.rejects(ops.execute({...op,edits:[old[0]!,old[0]!]},write),/重复记录/)
   await client.query("UPDATE "+database+".records SET name='B' WHERE id=2")
   await assert.rejects(ops.execute(op,write),/EDIT_CONFLICT/)
   assert.equal((await browse()).length,3)
   const fresh={...op,edits:edits(await browse()).slice(0,2)}
   await ops.execute({action:'mysql.begin',confirmed:true},write)
   assert.equal((await ops.execute(fresh,write)).gridBatch?.completed,2)
   await ops.execute({action:'mysql.rollback'},read)
   assert.equal((await browse()).length,3)
   assert.deepEqual((await ops.execute(fresh,write)).gridBatch,{total:2,completed:2,atomic:true})
   assert.equal(String((await browse())[0]?.id),'9007199254740993')
  }finally{await client.query('DROP DATABASE IF EXISTS '+database).catch(()=>{});await client.end().catch(()=>{})}
 })
}
test('B7 real MongoDB batch delete stops at a stale document and reports prior deletes',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:60000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 assert(/^mongodb:\/\/127\.0\.0\.1:\d+(?:\/.*)?$/.test(uri))
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:10000}).connect()
 const database='dbex_b7_'+randomUUID().replace(/-/g,''),target={database,entity:'records'},ops=new MongoOperations(client)
 const collection=client.db(database).collection('records')
 try{
  await collection.insertMany([{_id:1,name:'a'},{_id:2,name:'b'},{_id:3,name:'c'}] as any)
  const page=await ops.execute({action:'mongo.find',...target,sort:'{"_id":1}',limit:100},read)
  const selection=prepareGridDelete(page,null,'mongodb',[],[0,1,2])
  assert.equal(selection.kind,'mongo');if(selection.kind!=='mongo')throw Error('unexpected')
  const op={action:'mongo.deleteBatch' as const,...target,originals:selection.originals,confirmed:true}
  await assert.rejects(ops.execute(op,read),/READ_ONLY/)
  await assert.rejects(ops.execute({...op,originals:[selection.originals[0]!,selection.originals[0]!]},write),/重复记录/)
  assert.equal(await collection.countDocuments(),3)
  await collection.updateOne({_id:2} as any,{$set:{name:'B'}})
  const batch=(await ops.execute(op,write)).gridBatch
  assert.equal(batch?.completed,1);assert.equal(batch?.failed,true);assert.equal(batch?.uncertain,false)
  assert.deepEqual(gridDeleteOutcomes(3,batch),['deleted','conflict','not-run'])
  assert.equal(await collection.countDocuments(),2)
  assert.equal((await collection.findOne({_id:2} as any))?.name,'B')
  const next=await ops.execute({action:'mongo.find',...target,sort:'{"_id":1}',limit:100},read)
  assert.equal((await ops.execute({...op,originals:next.documents!},write)).gridBatch?.completed,2)
  assert.equal(await collection.countDocuments(),0)
 }finally{await client.db(database).dropDatabase();await client.close()}
})
