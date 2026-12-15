import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import mysql from 'mysql2/promise'
import {MongoClient} from 'mongodb'
import {normalizeMaintenance,maintenancePreview,supportsMysqlMaintenance,maintenanceWrites,type MysqlMaintenance} from '../src/shared/database-maintenance'
import {executeMysqlMaintenance,type MysqlMaintenanceDriver} from '../src/main/operations/database-maintenance'
import {MysqlOperations} from '../src/main/operations/mysql'
import {MongoOperations} from '../src/main/operations/mongodb'
import {SqliteOperations} from '../src/main/operations/sqlite'
import {adapterAllowsAction} from '../src/main/connections/adapters'
const read={writable:false,confirmed:true},write={writable:true,confirmed:true}
test('B9 maintenance scope, engine capabilities, and all-target preflight',async()=>{
 const op:MysqlMaintenance={action:'mysql.maintenance',database:'app',tables:['a','b','c'],mode:'repair',confirmed:true}
 assert(maintenanceWrites(op));assert(maintenancePreview(op).includes('REPAIR TABLE'))
 assert(!supportsMysqlMaintenance('mysql','repair','InnoDB'));assert(supportsMysqlMaintenance('mariadb','repair','Aria'))
 assert(!adapterAllowsAction('sqlite','mysql.maintenance'));assert(!adapterAllowsAction('mysql','sqlite.maintenance'))
 assert.throws(()=>normalizeMaintenance({...op,database:'mysql'}))
 let engine='InnoDB';const calls:string[]=[]
 const driver:MysqlMaintenanceDriver={transactionActive:false,query:async(sql,params)=>{
  if(sql.includes('information_schema.TABLES'))return {rows:[{TABLE_NAME:params[1]!,TABLE_TYPE:'BASE TABLE',ENGINE:params[1]==='b'?engine:'MyISAM'}]}
  calls.push(sql);const bad=sql.endsWith(String.fromCharCode(96)+'b'+String.fromCharCode(96));return {rows:[{Msg_type:bad?'error':'status',Msg_text:bad?'Corrupt':'OK'}]}
 }}
 await assert.rejects(executeMysqlMaintenance('mysql',op,read,driver),/READ_ONLY/)
 await assert.rejects(executeMysqlMaintenance('mysql',op,write,driver),/不支持/)
 assert.equal(calls.length,0);engine='MyISAM'
 const r=(await executeMysqlMaintenance('mysql',op,write,driver)).maintenance!
 assert.deepEqual(r.items.map(i=>i.state),['ok','failed']);assert.deepEqual(r.remaining,['c'])
})
test('B9 SQLite native checks and vacuum',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'dbex-maintenance-')),file=join(dir,'fixture.sqlite')
 try{const db=new DatabaseSync(file);db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY); INSERT INTO items VALUES(1)');db.close();const ops=new SqliteOperations(file)
  try{assert.equal(ops.execute({action:'sqlite.maintenance',database:'main',mode:'quickCheck',confirmed:true},read).maintenance!.items[0]?.state,'ok')
   assert.equal(ops.execute({action:'sqlite.maintenance',database:'main',mode:'foreignKeyCheck',confirmed:true},read).maintenance!.items[0]?.state,'ok')
   assert.throws(()=>ops.execute({action:'sqlite.maintenance',database:'main',mode:'vacuum',confirmed:true},read),/READ_ONLY/)
   assert.equal(ops.execute({action:'sqlite.maintenance',database:'main',mode:'vacuum',confirmed:true},write).maintenance!.items[0]?.state,'ok')
  }finally{ops.close()}
 }finally{await rm(dir,{recursive:true,force:true})}
})
for(const kind of ['mysql','mariadb'] as const){
 test('B9 real '+kind+' maintenance',{skip:kind==='mysql'?process.env.DB_EX_INTEGRATION!=='1':process.env.DB_EX_ACCOUNT_MARIADB!=='1',timeout:90000},async()=>{
  const uri=kind==='mysql'?(process.env.MYSQL_URL||'mysql://root:dbex-test@127.0.0.1:3306'):(process.env.MARIADB_URL||'mysql://root:dbex-test@127.0.0.1:3306')
  assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname))
  const client=await mysql.createConnection({uri,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,multipleStatements:false}),database='dbex_maint_'+randomUUID().replace(/-/g,'').slice(0,12),ops=new MysqlOperations(client,kind)
  try{await client.query('CREATE DATABASE '+database);await client.query('CREATE TABLE '+database+'.items (id INT PRIMARY KEY) ENGINE=InnoDB');await client.query('CREATE TABLE '+database+'.legacy (id INT PRIMARY KEY) ENGINE=MyISAM')
   const base={action:'mysql.maintenance' as const,database,tables:['items'],confirmed:true}
   assert(['ok','warning'].includes((await ops.execute({...base,mode:'check'},read)).maintenance!.items[0]!.state))
   assert(['ok','warning'].includes((await ops.execute({...base,mode:'analyze'},write)).maintenance!.items[0]!.state))
   await assert.rejects(ops.execute({...base,mode:'repair'},write),/不支持/)
   assert(['ok','warning'].includes((await ops.execute({...base,tables:['legacy'],mode:'repair'},write)).maintenance!.items[0]!.state))
  }finally{await client.query('DROP DATABASE IF EXISTS '+database).catch(()=>{});await client.end().catch(()=>{})}
 })
}
test('B9 real MongoDB collection validation',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:60000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017';assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname))
 const client=await new MongoClient(uri).connect(),database='dbex_maint_'+randomUUID().replace(/-/g,'').slice(0,12),ops=new MongoOperations(client)
 try{await client.db(database).collection('items').insertOne({value:1});const r=await ops.execute({action:'mongo.maintenance',database,collections:['items'],mode:'validate',confirmed:true},read);assert(['ok','warning'].includes(r.maintenance!.items[0]!.state))
 await assert.rejects(ops.execute({action:'mongo.maintenance',database,collections:['missing'],mode:'validate',confirmed:true},read),/不存在/)
 }finally{await client.db(database).dropDatabase().catch(()=>{});await client.close()}
})
