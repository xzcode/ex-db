import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { Connection } from 'mysql2/promise'
import { MysqlOperations } from '../src/main/operations/mysql'

const read = { writable: false, confirmed: false }
const write = { writable: true, confirmed: true }

function fixture(options: { affected?: number; huge?: boolean; binary?:boolean; many?: boolean; pending?: boolean; failInsert?: number; foreign?:boolean; failMaintenance?:string; missingTable?:string; existingCopy?:boolean } = {}) {
  const calls: { sql: string; values: unknown[]; prepared: boolean }[] = []
  let destroyed = false
  let inserts = 0
  let onSelect!: () => void
  const selectStarted = new Promise<void>(resolve => { onSelect = resolve })
  const emit = (query: EventEmitter, columns: string[], values: unknown[][]) => {
    query.emit('fields', columns.map(name => ({ name })))
    for (const value of values) if (!destroyed) query.emit('result', value)
    query.emit('end')
  }
  const invoke = (prepared: boolean) => (input: { sql: string }, values: unknown[] = []) => {
    const query = new EventEmitter()
    calls.push({ sql: input.sql, values, prepared })
    queueMicrotask(() => {
      if (input.sql.startsWith('SHOW FULL COLUMNS')) emit(query, ['Field', 'Type', 'Null', 'Key', 'Extra'], [[ 'id', 'bigint', 'NO', 'PRI', ''], ['name', 'varchar(255)', 'YES', '', '']])
      else if (input.sql.startsWith('SHOW INDEX')) emit(query, ['Key_name', 'Column_name', 'Seq_in_index', 'Non_unique'], [['PRIMARY', 'id', 1, 0]])
      else if(input.sql==='SELECT @@SESSION.sql_mode AS mode')emit(query,['mode'],[['NO_ENGINE_SUBSTITUTION']])
      else if(input.sql.startsWith('SELECT TABLE_NAME,ENGINE,TABLE_TYPE'))emit(query,['TABLE_NAME','ENGINE','TABLE_TYPE'],values[1]===options.missingTable?[]:[[values[1],'InnoDB','BASE TABLE']])
      else if(input.sql.startsWith('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND LOWER'))emit(query,['TABLE_NAME'],options.existingCopy?[[values[1]]]:[])
      else if(input.sql.startsWith('SHOW CREATE TABLE')){const name=input.sql.split('.').at(-1)!;emit(query,['Table','Create Table'],[[name,'CREATE TABLE '+name+' ('+String.fromCharCode(96)+'id'+String.fromCharCode(96)+' bigint NOT NULL) ENGINE=InnoDB']])}
      else if(input.sql.startsWith('SELECT TRIGGER_NAME FROM'))emit(query,['TRIGGER_NAME'],[])
      else if(options.failMaintenance&&input.sql.startsWith(options.failMaintenance))query.emit('error',Object.assign(Error('fixture maintenance failure'),{code:'ER_LOCK_WAIT_TIMEOUT'}))
      else if (input.sql.startsWith('SELECT ENGINE')) emit(query, ['ENGINE','TABLE_TYPE'], [['InnoDB','BASE TABLE']])
      else if(input.sql.includes('information_schema.KEY_COLUMN_USAGE'))emit(query,['CONSTRAINT_NAME','COLUMN_NAME','REFERENCED_TABLE_SCHEMA','REFERENCED_TABLE_NAME','REFERENCED_COLUMN_NAME','ORDINAL_POSITION'],options.foreign?[['fk_owner','name','parent_db','owners','code',1]]:[])
      else if (input.sql.startsWith('SELECT * FROM (')) {
        onSelect()
        if (!options.pending) emit(query, ['id', 'name'], options.many?Array.from({length:40},(_,i)=>[i+1,'a'.repeat(100*1024)]):[[1, options.huge ? 'x'.repeat(512 * 1024 + 1) : options.binary?Buffer.alloc(5000,255):'Alice']])
      } else if (input.sql.startsWith('INSERT') && ++inserts === options.failInsert) query.emit('error', Object.assign(new Error('sensitive raw SQL error'), { code: 'ER_DUP_ENTRY' }))
      else { query.emit('result', { affectedRows: options.affected ?? 1 }); query.emit('end') }
    })
    return query
  }
  const client = {
    connection: { query: invoke(false), execute: invoke(true) },
    destroy() { destroyed = true },
  } as unknown as Connection
  return { operations: new MysqlOperations(client), calls, selectStarted, destroyed: () => destroyed }
}

test('read SQL uses a server READ ONLY transaction and bounded outer SELECT', async () => {
  const { operations, calls } = fixture()
  const result = await operations.execute({ action: 'mysql.query', sql: 'SELECT * FROM users LIMIT 10000000', limit: 100, offset: 200 }, read)
  assert.equal(calls[0].sql, 'START TRANSACTION READ ONLY')
  assert.match(calls[1].sql, /LIMIT 101 OFFSET 200$/)
  assert.equal(calls[1].prepared, true)
  assert.equal(calls.at(-1)?.sql, 'ROLLBACK')
  assert.deepEqual(result.rawRows, [{ id: 1, name: 'Alice' }])
})

test('write gate rejects both read-only and unconfirmed mutations before a database query', async () => {
  const { operations, calls } = fixture()
  const operation = { action: 'mysql.insert' as const, database: 'test', entity: 'users', values: { id: 1, name: 'x' } }
  await assert.rejects(operations.execute(operation, read), /READ_ONLY/)
  await assert.rejects(operations.execute(operation, { writable: true, confirmed: false }), /CONFIRMATION_REQUIRED/)
  assert.equal(calls.length, 0)
})

test('unsafe numeric parameters are rejected before precision loss reaches the server', async () => {
  const { operations, calls } = fixture()
  await assert.rejects(operations.execute({ action: 'mysql.query', sql: 'SELECT ?', parameters: [9007199254740992] }, read), /INVALID_INPUT/)
  assert.equal(calls.length, 0)
})

test('CRUD uses actual table primary key, full old row and bound values', async () => {
  const { operations, calls } = fixture()
  const text = "Robert'); DROP TABLE users; --"
  await operations.execute({ action: 'mysql.update', database: 'test', entity: 'users', key: { id: 1 }, original: { id: 1, name: 'Alice' }, changes: { name: text } }, write)
  const update = calls.find(call => call.sql.startsWith('UPDATE'))!
  assert.equal(update.sql, 'UPDATE `test`.`users` SET `name` = ? WHERE `id` <=> ? AND CAST(`name` AS BINARY) <=> CAST(? AS BINARY) LIMIT 1')
  assert.deepEqual(update.values, [text, 1, 'Alice'])
  assert.equal(update.prepared, true)
  assert.equal(update.sql.includes(text), false)
})

test('CRUD refuses incomplete originals and mismatching primary keys', async () => {
  const { operations, calls } = fixture()
  await assert.rejects(operations.execute({ action: 'mysql.delete', database: 'test', entity: 'users', key: { id: 1 }, original: { id: 1 } }, write), /INCOMPLETE_ROW/)
  await assert.rejects(operations.execute({ action: 'mysql.delete', database: 'test', entity: 'users', key: { id: 2 }, original: { id: 1, name: 'Alice' } }, write), /INVALID_PRIMARY_KEY/)
  assert.equal(calls.some(call => call.sql.startsWith('DELETE')), false)
})

test('a concurrent row change reports conflict instead of claiming success', async () => {
  const { operations } = fixture({ affected: 0 })
  await assert.rejects(operations.execute({ action: 'mysql.delete', database: 'test', entity: 'users', key: { id: 1 }, original: { id: 1, name: 'Alice' } }, write), /EDIT_CONFLICT/)
})

test('import rolls its own transaction back on duplicate and never leaks driver SQL', async () => {
  const { operations, calls } = fixture({ failInsert: 2 })
  await assert.rejects(operations.execute({ action: 'mysql.import', database: 'test', entity: 'users', rows: [{ id: 1, name: 'one' }, { id: 1, name: 'duplicate' }] }, write), error => {
    assert.match(String(error), /DATABASE_ERROR.*ER_DUP_ENTRY/)
    assert.doesNotMatch(String(error), /sensitive raw SQL/)
    return true
  })
  assert.equal(calls.at(-1)?.sql, 'ROLLBACK')
  assert.equal(calls.some(call => call.sql === 'COMMIT'), false)
})

test('active transactions prevent DDL implicit commit and rollback is always available', async () => {
  const { operations } = fixture()
  await operations.execute({ action: 'mysql.begin' }, write)
  assert.equal(operations.transactionActive, true)
  await assert.rejects(operations.execute({ action: 'mysql.query', sql: 'DROP TABLE users' }, write), /IMPLICIT_COMMIT/)
  await operations.execute({ action: 'mysql.rollback' }, read)
  assert.equal(operations.transactionActive, false)
})

test('cancellation tears down the underlying connection rather than only hiding the result', async () => {
  const { operations, selectStarted, destroyed } = fixture({ pending: true })
  const result = operations.execute({ action: 'mysql.query', sql: 'SELECT * FROM users' }, read)
  await selectStarted
  operations.cancel()
  await assert.rejects(result, /CANCELLED/)
  assert.equal(destroyed(), true)
  assert.equal(operations.disconnected, true)
})

test('oversized rows stop reading, cannot become editable partial data, and mark session closed', async () => {
  const { operations, destroyed } = fixture({ huge: true })
  const result = await operations.execute({ action: 'mysql.query', sql: 'SELECT * FROM users' }, read)
  assert.equal(result.truncated, true)
  assert.deepEqual(result.rawRows, [])
  assert.equal(result.disconnected, true)
  assert.equal(destroyed(), true)
})

test('bounded page aggregate byte cap returns actual next offset without disconnecting',async()=>{
 const {operations,destroyed}=fixture({many:true})
 const result=await operations.execute({action:'mysql.query',sql:'SELECT * FROM users',limit:100,offset:20},read)
 assert.equal(result.truncationReason,'bytes')
 assert(result.rows.length>0&&result.rows.length<40)
 assert.equal(result.nextOffset,20+result.rows.length)
 assert.equal(destroyed(),false)
 assert.equal(operations.disconnected,false)
})

test('SQL binary preview keeps all bounded bytes separate from lossy row display and editable originals',async()=>{
 const {operations}=fixture({binary:true})
 const result=await operations.execute({action:'mysql.query',sql:'SELECT * FROM users'},read)
 assert.equal(result.rawRows,undefined)
 assert.equal(result.binaryCells?.[0]?.name,Buffer.alloc(5000,255).toString('base64'))
 assert(result.rows[0]?.name?.endsWith('…'))
})


test('explicit single-row insertion can use database defaults, while bulk import keeps its original guard',async()=>{
 const {operations,calls}=fixture()
 await operations.execute({action:'mysql.insert',database:'test',entity:'users',values:{}},write)
 const inserted=calls.find(c=>c.sql.startsWith('INSERT'))
 assert.equal(inserted?.sql,'INSERT INTO `test`.`users` () VALUES ()')
 assert.deepEqual(inserted?.values,[])
 await assert.rejects(operations.execute({action:'mysql.import',database:'test',entity:'users',rows:[{}]},write),/新增记录至少需要一个字段/)
})

test('structure returns trusted foreign-key metadata and driver trace excludes bound values',async()=>{
 const {operations,calls}=fixture({foreign:true})
 const result=await operations.execute({action:'mysql.structure',database:'test',entity:'users'},read)
 assert.deepEqual(result.foreignKeys,[{name:'fk_owner',database:'parent_db',entity:'owners',columns:['name'],parentColumns:['code']}])
 assert.deepEqual(result.sqlTrace?.map(x=>x.sql),calls.map(c=>c.sql))
 assert(result.sqlTrace?.some(x=>x.parameterCount===2))
 const written=await operations.execute({action:'mysql.insert',database:'test',entity:'users',values:{id:1,name:'private fixture value'}},write)
 assert(written.sqlTrace?.some(x=>x.sql.startsWith('INSERT INTO')&&x.parameterCount===2))
 assert(!JSON.stringify(written.sqlTrace).includes('private fixture value'))
})

test('masked append validates destination and writes only masked values using the atomic import path',async()=>{
 const {operations,calls}=fixture()
 const op={action:'mysql.maskedAppend' as const,sourceDatabase:'production',database:'test',entity:'users',rows:[{id:'1',name:'masked-1'}],confirmed:true as const}
 await assert.rejects(operations.execute(op,read),/READ_ONLY/)
 await assert.rejects(operations.execute({...op,database:'production'},write),/不同/)
 assert.equal(calls.length,0)
 const result=await operations.execute(op,write)
 assert.equal(result.affectedRows,1)
 const insert=calls.find(c=>c.sql.startsWith('INSERT'))!
 assert.match(insert.sql,/INSERT INTO \x60test\x60\.\x60users\x60/)
 assert.deepEqual(insert.values,['1','masked-1'])
 assert.equal(calls.at(-1)?.sql,'COMMIT')
 assert(!calls.some(c=>c.sql.includes('production')))
})

test('multi-table generation validates permission and commits one transaction, rolling back all tables on error',async()=>{
 const op={action:'mysql.generateTables' as const,database:'test',tables:[{entity:'owners',rows:[{id:'1',name:'Parent'}]},{entity:'users',rows:[{id:'2',name:'Child'}]}],confirmed:true}
 const ok=fixture()
 await assert.rejects(ok.operations.execute(op,read),/READ_ONLY/)
 assert.equal(ok.calls.length,0)
 const result=await ok.operations.execute(op,write)
 assert.equal(result.affectedRows,2)
 assert.deepEqual(ok.calls.filter(c=>c.sql.startsWith('INSERT')).map(c=>c.sql.match(/INSERT INTO (\S+)/)?.[1]),['\x60test\x60.\x60owners\x60','\x60test\x60.\x60users\x60'])
 assert.equal(ok.calls.filter(c=>c.sql==='START TRANSACTION READ WRITE').length,1)
 assert.equal(ok.calls.at(-1)?.sql,'COMMIT')
 const fail=fixture({failInsert:2})
 await assert.rejects(fail.operations.execute(op,write),/DATABASE_ERROR/)
 assert.equal(fail.calls.at(-1)?.sql,'ROLLBACK')
 assert(!fail.calls.some(c=>c.sql==='COMMIT'))
})

test('object batch preflights all targets before mutating and reports partial completion',async()=>{
 const operation={action:'mysql.objectBatch' as const,database:'test',mode:'drop' as const,items:[{entity:'first'},{entity:'second'}]}
 const missing=fixture({missingTable:'second'})
 await assert.rejects(missing.operations.execute(operation,write),/普通数据表/)
 assert(!missing.calls.some(c=>c.sql.startsWith('DROP TABLE')))
 const gated=fixture()
 await assert.rejects(gated.operations.execute(operation,read),/READ_ONLY/)
 assert.equal(gated.calls.length,0)
 const partial=fixture({failMaintenance:'DROP TABLE \x60test\x60.\x60second\x60'})
 const result=await partial.operations.execute(operation,write)
 assert.deepEqual(result.objectBatch?.completed,['first'])
 assert.equal(result.objectBatch?.failed,'second')
 assert.equal(result.objectBatch?.uncertain,true)
 assert.equal(partial.calls.filter(c=>c.sql.startsWith('DROP TABLE')).length,2)
})
test('table copy uses checked exact source, rejects existing target and tracks created tables on failure',async()=>{
 const operation={action:'mysql.objectBatch' as const,database:'test',mode:'copy-data' as const,items:[{entity:'source',target:'destination'}]}
 const existing=fixture({existingCopy:true})
 await assert.rejects(existing.operations.execute(operation,write),/名称已存在/)
 assert(!existing.calls.some(c=>c.sql.startsWith('CREATE TABLE')))
 const ok=fixture()
 const result=await ok.operations.execute(operation,write)
 assert.deepEqual(result.objectBatch?.completed,['source'])
 assert.deepEqual(result.objectBatch?.created,['destination'])
 assert.deepEqual(ok.calls.filter(c=>c.sql==='SET SESSION sql_mode = ?').map(c=>c.values),[['NO_ENGINE_SUBSTITUTION,STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'],['NO_ENGINE_SUBSTITUTION']])
 assert(ok.calls.some(c=>c.sql==='CREATE TABLE \x60test\x60.\x60destination\x60 LIKE \x60test\x60.\x60source\x60'))
 assert(ok.calls.some(c=>c.sql==='INSERT INTO \x60test\x60.\x60destination\x60 (\x60id\x60) SELECT \x60id\x60 FROM \x60test\x60.\x60source\x60'))
 const fail=fixture({failInsert:1})
 const outcome=await fail.operations.execute(operation,write)
 assert.equal(outcome.objectBatch?.failed,'source')
 assert.deepEqual(outcome.objectBatch?.created,['destination'])
 assert(!fail.calls.some(c=>c.sql.startsWith('DROP TABLE')))
})
