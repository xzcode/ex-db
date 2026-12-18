import test from 'node:test'
import assert from 'node:assert/strict'
import { databaseAdapter, adapterAllowsAction, isKnownDatabaseAction,adapterOperationWrites } from '../src/main/connections/adapters'
import { databaseCapabilities } from '../src/shared/database-capabilities'
import type { DatabaseKind } from '../src/shared/types'
const kinds:DatabaseKind[]=['mysql','mariadb','sqlite','mongodb','redis']
test('adapter registry matches implemented capabilities and rejects cross-engine actions',()=>{
  for(const kind of kinds){
    const adapter=databaseAdapter(kind),cap=databaseCapabilities(kind)
    assert.equal(adapter.kind,kind)
    assert.equal(Boolean(adapter.rollback),cap.transactions)
    assert.equal(new Set(adapter.actions).size,adapter.actions.length)
    for(const action of adapter.actions)assert.equal(adapterAllowsAction(kind,action),true)
  }
  assert.equal(adapterAllowsAction('sqlite','mysql.createDatabase'),false)
  assert.equal(adapterAllowsAction('sqlite','mysql.dropDatabase'),false)
  assert.equal(adapterAllowsAction('sqlite','mysql.query'),true)
  assert.equal(adapterAllowsAction('mysql','mongo.find'),false)
  assert.equal(adapterAllowsAction('mongodb','redis.command'),false)
  assert.equal(adapterAllowsAction('redis','mysql.rollback'),false)
  assert.equal(isKnownDatabaseAction('mysql.fake'),false)
  assert.equal(isKnownDatabaseAction('toString'),false)
  assert.throws(()=>databaseAdapter('__proto__' as DatabaseKind),/INVALID_OPERATION/)
})
test('preview operations preserve the existing dialect-specific IPC contract',()=>{
  assert.deepEqual(databaseAdapter('mysql').preview?.('app','users',100),{action:'mysql.query',database:'app',sql:'SELECT * FROM '+String.fromCharCode(96)+'app'+String.fromCharCode(96)+'.'+String.fromCharCode(96)+'users'+String.fromCharCode(96),offset:100,limit:100})
  assert.deepEqual(databaseAdapter('sqlite').preview?.('main','users',200),{action:'mysql.browse',database:'main',entity:'users',filter:{join:'and',groups:[],sort:[]},offset:200,limit:100})
  assert.deepEqual(databaseAdapter('mongodb').preview?.('app','users',50),{action:'mongo.find',database:'app',entity:'users',offset:50,limit:100})
  assert.equal(databaseAdapter('redis').preview,undefined)
})

test('native write confirmation is dispatched by adapter and cannot use another engine policy',()=>{
  const sql={action:'mysql.query',sql:'SELECT 1'} as const
  assert.equal(adapterOperationWrites('mariadb',sql,false),false)
  assert.equal(adapterOperationWrites('mariadb',{action:'mysql.query',sql:'DELETE FROM users'},true),true)
  assert.throws(()=>adapterOperationWrites('mariadb',{action:'mysql.query',sql:'DELETE FROM users'},false),/READ_ONLY/)
  assert.throws(()=>adapterOperationWrites('mariadb',{action:'redis.command',args:['PING']},true),/INVALID_OPERATION/)
  assert.throws(()=>adapterOperationWrites('sqlite',{action:'mysql.dropDatabase',database:'main'},true),/INVALID_OPERATION/)
  assert.equal(adapterOperationWrites('redis',{action:'redis.command',args:['GET','a']},false),false)
  assert.equal(adapterOperationWrites('redis',{action:'redis.command',args:['DEL','a']},true),true)
})


test('B11 server administration is not inherited by the SQLite compatibility adapter',()=>{
  for(const action of ['mysql.eventLoad','mysql.eventSave','mysql.routineLoad','mysql.routineCall','server.activityList','server.activityTerminate'])assert.equal(adapterAllowsAction('sqlite',action),false,action)
  assert.equal(adapterAllowsAction('mysql','mysql.routineCall'),true)
  assert.equal(adapterAllowsAction('mariadb','mysql.eventSave'),true)
  assert.equal(adapterAllowsAction('mongodb','mysql.routineCall'),false)
  assert.equal(adapterAllowsAction('redis','mysql.eventSave'),false)
  assert.throws(()=>adapterOperationWrites('sqlite',{action:'server.activityList',engine:'mysql'},false),/INVALID_OPERATION/)
})

test('B12 schema modeling reads are limited to the three relational model engines',()=>{
 for(const kind of ['mysql','mariadb','sqlite'] as const){
  const database=kind==='sqlite'?'main':'app'
  assert.equal(adapterAllowsAction(kind,'schemaModel.catalog'),true)
  assert.equal(adapterAllowsAction(kind,'schemaModel.read'),true)
  assert.equal(adapterOperationWrites(kind,{action:'schemaModel.catalog',database},false),false)
  assert.equal(adapterOperationWrites(kind,{action:'schemaModel.read',database,entities:['items']},false),false)
 }
 for(const kind of ['mongodb','redis','clickhouse'] as const){
  assert.equal(adapterAllowsAction(kind,'schemaModel.read'),false)
  assert.throws(()=>adapterOperationWrites(kind,{action:'schemaModel.read',database:'app',entities:['items']},true),/INVALID_OPERATION/)
 }
})
