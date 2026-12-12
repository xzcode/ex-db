import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import mysql from 'mysql2/promise'
import { BSON, MongoClient } from 'mongodb'
import { MysqlOperations } from '../src/main/operations/mysql'
import { MongoOperations } from '../src/main/operations/mongodb'
import {prepareGridEdits} from '../src/shared/grid-edit'
import {newBrowseFilter} from '../src/shared/browse-filter'
import {compileMongoScript} from '../src/shared/mongo-query-script'
import {verifyNativeQueryPlan} from './native-query-plan-fixture'

const enabled = process.env.DB_EX_INTEGRATION === '1'
const read = { writable: false, confirmed: false }
const write = { writable: true, confirmed: true }
const name = () => `dbex_it_${Date.now()}_${randomBytes(4).toString('hex')}`
function localUrl(name: string, fallback: string): string {
  const value = process.env[name] ?? fallback
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(value).hostname)) throw new Error('Integration fixtures only connect to localhost test services')
  return value
}

test('MySQL real database: pagination, prepared CRUD, conflicts, transactions and atomic import', { skip: !enabled, timeout: 90_000 }, async () => {
  const client = await mysql.createConnection({
    uri: localUrl('MYSQL_URL', 'mysql://root:dbex-test@127.0.0.1:3306'),
    dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, decimalNumbers: false, jsonStrings: true,
    multipleStatements: false,
  })
  const database = name()
  const operations = new MysqlOperations(client)
  try {
    await assert.rejects(operations.execute({action:'mysql.createDatabase',database},read),/READ_ONLY/)
    await operations.execute({action:'mysql.createDatabase',database},write)
    await assert.rejects(operations.execute({action:'mysql.dropDatabase',database:'mysql'},write),/PROTECTED_DATABASE/)
    await client.query(`CREATE TABLE \`${database}\`.records (id BIGINT PRIMARY KEY, name VARCHAR(255) COLLATE utf8mb4_general_ci NULL, amount DECIMAL(20,5) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`)
    const target = { database, entity: 'records' }
    const autoTarget={database,entity:'auto_rows'}
    await client.query('CREATE TABLE '+database+'.auto_rows (id BIGINT AUTO_INCREMENT PRIMARY KEY, label VARCHAR(50) NOT NULL DEFAULT \'auto\', note VARCHAR(50) NULL, computed INT GENERATED ALWAYS AS (CHAR_LENGTH(label)) VIRTUAL) ENGINE=InnoDB')
    const autoStructure=await operations.execute({action:'mysql.structure',...autoTarget},read)
    assert.equal(autoStructure.rows.find(r=>r.name==='label')?.default,'auto')
    assert.equal(autoStructure.rows.find(r=>r.name==='label')?.hasDefault,'true')
    await operations.execute({action:'mysql.insert',...autoTarget,values:{}},write)
    await operations.execute({action:'mysql.insert',...autoTarget,values:{label:'',note:null}},write)
    const autoResult=await operations.execute({action:'mysql.query',database,sql:'SELECT * FROM auto_rows ORDER BY id'},read)
    assert.equal(autoResult.rawRows?.[0]?.label,'auto');assert.equal(autoResult.rawRows?.[1]?.label,'')
    assert.equal(autoResult.rawRows?.[0]?.note,null);assert.equal(autoResult.rawRows?.[1]?.note,null)
    await assert.rejects(operations.execute({action:'mysql.insert',...autoTarget,values:{computed:1}},write),/生成列/)

    await operations.execute({ action: 'mysql.insert', ...target, values: { id: '9007199254740993', name: 'original', amount: '123456789012345.12345' } }, write)
    await verifyNativeQueryPlan('mysql',(sql,parameters)=>operations.execute({action:'mysql.query',database,sql,parameters},read),'records','9007199254740993')
    const result = await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records' }, read)
    assert.equal(result.rawRows?.[0].id, '9007199254740993')
    assert.equal(result.rawRows?.[0].amount, '123456789012345.12345')
    assert.equal(result.columnTypes?.[result.columns.indexOf('id')], 'BIGINT')
    assert.equal(result.columnTypes?.[result.columns.indexOf('amount')], 'DECIMAL')
    const inspected = (await operations.execute({ action: 'mysql.inspect', ...target }, read)).inspection!
    assert.equal(inspected.kind, 'table')
    assert.equal(inspected.metrics.find(item => item.label === '存储引擎')?.value, 'InnoDB')
    assert.equal(inspected.metrics.find(item => item.label === '字段数')?.value, '3')
    assert.match(inspected.definition || '', /CREATE TABLE.*records/s)
    const browse = { join: 'and' as const, groups: [{ join: 'and' as const, rules: [{ field: 'id', operator: 'eq' as const, type: 'Long' as const, value: '9007199254740993' }] }], sort: [{ field: 'id', direction: -1 as const }] }
    const filtered = await operations.execute({ action: 'mysql.browse', ...target, filter: browse, limit: 100 }, read)
    assert.equal(filtered.rawRows?.[0]?.id, '9007199254740993')
    assert.equal((await operations.execute({ action: 'mysql.browse', ...target, filter: browse, countOnly: true }, read)).totalRows, '1')
    const original = result.rawRows![0]
    const schema = await operations.execute({ action: 'mysql.structure', ...target }, read)
    assert.deepEqual(schema.primaryKeys, ['id'])
    await client.execute(`UPDATE \`${database}\`.records SET name = ? WHERE id = ?`, ['ORIGINAL', original.id])
    await assert.rejects(operations.execute({ action: 'mysql.update', ...target, key: { id: original.id }, original, changes: { name: 'must conflict' } }, write), /EDIT_CONFLICT/)
    await client.execute(`UPDATE \`${database}\`.records SET name = ? WHERE id = ?`, ['original ', original.id])
    await assert.rejects(operations.execute({ action: 'mysql.delete', ...target, key: { id: original.id }, original }, write), /EDIT_CONFLICT/)
    await client.execute(`UPDATE \`${database}\`.records SET name = ? WHERE id = ?`, ['original', original.id])
    const injection = "x'); DROP TABLE records; --"
    await operations.execute({ action: 'mysql.update', ...target, key: { id: original.id }, original, changes: { name: injection } }, write)
    await assert.rejects(operations.execute({ action: 'mysql.delete', ...target, key: { id: original.id }, original }, write), /EDIT_CONFLICT/)
    const updated = await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records WHERE name = ?', parameters: [injection] }, read)
    assert.equal(updated.rawRows?.[0].name, injection)
    await operations.execute({ action: 'mysql.begin' }, write)
    await operations.execute({ action: 'mysql.insert', ...target, values: { id: 2, name: 'rollback', amount: '1' } }, write)
    await operations.execute({ action: 'mysql.rollback' }, read)
    assert.equal((await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records WHERE id = 2' }, read)).rows.length, 0)
    await operations.execute({ action: 'mysql.begin' }, write)
    await operations.execute({ action: 'mysql.insert', ...target, values: { id: 2, name: 'commit', amount: '1' } }, write)
    await operations.execute({ action: 'mysql.commit' }, write)
    assert.equal((await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records WHERE id = 2' }, read)).rows.length, 1)
    await client.query(`DELETE FROM \`${database}\`.records WHERE id = 2`)
    // Binary prepared parameters remain safe even when SQL escaping rules change.
    const [modes] = await client.query('SELECT @@SESSION.sql_mode AS mode')
    const mode = String((modes as { mode: string }[])[0].mode)
    await client.execute('SET SESSION sql_mode = ?', [mode.includes('NO_BACKSLASH_ESCAPES') ? mode : `${mode},NO_BACKSLASH_ESCAPES`])
    const quoteValue = "quote\\' OR '1'='1"
    const bound = await operations.execute({ action: 'mysql.query', database, sql: 'SELECT ? AS bound_value', parameters: [quoteValue] }, read)
    assert.equal(bound.rawRows?.[0].bound_value, quoteValue)
    await client.execute('SET SESSION sql_mode = ?', [mode])
    await operations.execute({ action: 'mysql.import', ...target, rows: [{ id: 10, name: 'a', amount: '1' }, { id: 11, name: 'b', amount: '2' }, { id: 12, name: 'c', amount: '3' }] }, write)
    await assert.rejects(operations.execute({ action: 'mysql.import', ...target, rows: [{ id: 13, name: 'should rollback', amount: '1' }, { id: 10, name: 'duplicate', amount: '1' }] }, write), /DATABASE_ERROR/)
    assert.equal((await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records WHERE id = 13' }, read)).rows.length, 0)
    const paged = await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records ORDER BY id', limit: 2 }, read)
    assert.equal(paged.rows.length, 2)
    assert.equal(paged.nextOffset, 2)
    assert.equal((await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records ORDER BY id', limit: 2, offset: 2 }, read)).rows.length, 2)
    await assert.rejects(operations.execute({ action: 'mysql.query', database, sql: 'SELECT user_defined_function()' }, read), /SQL_POLICY/)
    // Derived tables reject duplicate aliases; no silent overwriting of result columns.
    await assert.rejects(operations.execute({ action: 'mysql.query', database, sql: 'SELECT 1 AS x, 2 AS x' }, read), /DATABASE_ERROR/)
    await operations.execute({ action: 'mysql.delete', ...target, key: { id: updated.rawRows![0].id }, original: updated.rawRows![0] }, write)
    assert.equal((await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM records WHERE id = ?', parameters: [original.id] }, read)).rows.length, 0)
    // JSON is fetched as server text; no JavaScript JSON.parse precision loss.
    // The optimistic binary predicate must also accept unchanged JSON text.
    await client.query(`CREATE TABLE \`${database}\`.json_records (id INT PRIMARY KEY, payload JSON, created_at DATETIME(6)) ENGINE=InnoDB`)
    const jsonTarget = { database, entity: 'json_records' }
    await operations.execute({ action: 'mysql.insert', ...jsonTarget, values: { id: 1, payload: '{"huge":9007199254740993,"nested":{"b":2,"a":1}}', created_at: '2025-01-01 10:00:00.123456' } }, write)
    const jsonRow = (await operations.execute({ action: 'mysql.query', database, sql: 'SELECT * FROM json_records' }, read)).rawRows![0]
    assert.match(String(jsonRow.payload), /9007199254740993/)
    assert.equal(jsonRow.created_at, '2025-01-01 10:00:00.123456')
    await operations.execute({ action: 'mysql.update', ...jsonTarget, key: { id: 1 }, original: jsonRow, changes: { payload: '{"huge":9007199254740995}' } }, write)
    await assert.rejects(operations.execute({ action: 'mysql.delete', ...jsonTarget, key: { id: 1 }, original: jsonRow }, write), /EDIT_CONFLICT/)
    // Regression: apply only staged records, preserve exact types, and roll
    // back the whole batch on a stale original. Existing fixtures remain isolated.
    const batchTarget={database,entity:'batch_records'}
    await client.query('CREATE TABLE '+database+'.batch_records (id BIGINT PRIMARY KEY, name VARCHAR(50) NOT NULL, amount DECIMAL(20,5) NOT NULL) ENGINE=InnoDB')
    await operations.execute({action:'mysql.import',...batchTarget,rows:[
      {id:'9007199254740993',name:'one',amount:'123456789012345.12345'},
      {id:'9007199254740994',name:'two',amount:'9.87654'},
      {id:'9007199254740995',name:'three',amount:'1.23456'}
    ]},write)
    const batchStructure=await operations.execute({action:'mysql.structure',...batchTarget},read)
    const batchBrowse=()=>operations.execute({action:'mysql.browse',...batchTarget,filter:{...newBrowseFilter(),sort:[{field:'id',direction:1}]}},read)
    let snapshot=await batchBrowse()
    const plan=(value:string)=>prepareGridEdits(snapshot,batchStructure,'mysql',['id'],[{row:0,field:'name',text:value},{row:1,field:'name',text:value}]).sqlEdits
    const batch={action:'mysql.updateBatch' as const,...batchTarget,edits:plan('updated')}
    await assert.rejects(operations.execute(batch,read),/READ_ONLY/)
    await assert.rejects(operations.execute(batch,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
    assert.deepEqual((await operations.execute(batch,write)).gridBatch,{total:2,completed:2,atomic:true})
    snapshot=await batchBrowse()
    assert.deepEqual(snapshot.rawRows!.map(r=>r.name),['updated','updated','three'])
    assert.equal(snapshot.rawRows![0]!.id,'9007199254740993')
    assert.equal(snapshot.rawRows![0]!.amount,'123456789012345.12345')
    const stale=plan('rollback')
    await client.query('UPDATE '+database+'.batch_records SET name="external" WHERE id=9007199254740994')
    await assert.rejects(operations.execute({...batch,edits:stale},write),/EDIT_CONFLICT/)
    assert.deepEqual((await batchBrowse()).rawRows!.map(r=>r.name),['updated','external','three'])
    snapshot=await batchBrowse()
    await operations.execute({action:'mysql.begin'},write)
    assert.equal((await operations.execute({...batch,edits:plan('pending')},write)).transaction,true)
    await operations.execute({action:'mysql.rollback'},read)
    assert.deepEqual((await batchBrowse()).rawRows!.map(r=>r.name),['updated','external','three'])
    // Mixed scalar/binary edits retain exact bytes and roll back earlier rows
    // when a later row has changed on the server.
    const mixedTarget={database,entity:'mixed_records'}
    await client.query('CREATE TABLE '+database+'.mixed_records (id BIGINT PRIMARY KEY, name VARCHAR(50) NOT NULL, payload BLOB NULL) ENGINE=InnoDB')
    await operations.execute({action:'mysql.binaryInsert',...mixedTarget,values:{id:'9007199254740993',name:'original'},binaryValues:{payload:'AP8B'}},write)
    await operations.execute({action:'mysql.insert',...mixedTarget,values:{id:'9007199254740994',name:'second',payload:null}},write)
    const mixedSchema=await operations.execute({action:'mysql.structure',...mixedTarget},read)
    const mixedBrowse=()=>operations.execute({action:'mysql.browse',...mixedTarget,filter:{...newBrowseFilter(),sort:[{field:'id',direction:1}]}},read)
    let mixedSnapshot=await mixedBrowse()
    const mixedPlan=()=>prepareGridEdits(mixedSnapshot,mixedSchema,'mysql',['id'],[{row:0,field:'name',text:'changed'},{row:0,field:'payload',text:'{"$dbexBinary":"AID/"}',format:'binary'},{row:1,field:'payload',text:'{"$dbexBinary":""}',format:'binary'}]).mixedEdits
    const mixedOp={action:'mysql.mixedUpdateBatch' as const,...mixedTarget,edits:mixedPlan()}
    await client.execute('UPDATE '+database+'.mixed_records SET name=? WHERE id=?',['external','9007199254740994'])
    await assert.rejects(operations.execute(mixedOp,write),/EDIT_CONFLICT/)
    mixedSnapshot=await mixedBrowse()
    assert.equal(mixedSnapshot.binaryRowOriginals?.[0]?.name,'original')
    assert.equal(mixedSnapshot.binaryCells?.[0]?.payload,'AP8B')
    assert.deepEqual((await operations.execute({...mixedOp,edits:mixedPlan()},write)).gridBatch,{total:2,completed:2,atomic:true})
    mixedSnapshot=await mixedBrowse()
    assert.equal(mixedSnapshot.binaryRowOriginals?.[0]?.name,'changed')
    assert.equal(mixedSnapshot.binaryCells?.[0]?.payload,'AID/')
    assert.equal(mixedSnapshot.binaryCells?.[1]?.payload,'')
    // Multi-table batches respect real foreign keys, and a duplicate child
    // rolls the newly inserted parent back with it.
    await client.query('CREATE TABLE '+database+'.seed_parent (id BIGINT PRIMARY KEY) ENGINE=InnoDB')
    await client.query('CREATE TABLE '+database+'.seed_child (id BIGINT PRIMARY KEY, parent_id BIGINT NOT NULL, CONSTRAINT fk_seed FOREIGN KEY(parent_id) REFERENCES '+database+'.seed_parent(id)) ENGINE=InnoDB')
    const parentTable={entity:'seed_parent',rows:[{id:'9007199254740993'}]},childTable={entity:'seed_child',rows:[{id:'1',parent_id:'9007199254740993'}]}
    const multi={action:'mysql.generateTables' as const,database,tables:[parentTable,childTable]}
    await assert.rejects(operations.execute({...multi,tables:[childTable,parentTable]},write),/父表/)
    assert.equal((await operations.execute(multi,write)).affectedRows,2)
    await assert.rejects(operations.execute({...multi,tables:[{entity:'seed_parent',rows:[{id:'9007199254740994'}]},{entity:'seed_child',rows:[{id:'1',parent_id:'9007199254740994'}]}]},write),/DATABASE_ERROR/)
    assert.equal((await operations.execute({action:'mysql.query',database,sql:'SELECT * FROM seed_parent WHERE id = ?',parameters:['9007199254740994']},read)).rows.length,0)
    const nonAtomic={database,entity:'batch_nonatomic'}
    await client.query('CREATE TABLE '+database+'.batch_nonatomic (id INT PRIMARY KEY,name VARCHAR(40)) ENGINE=MyISAM')
    await client.query('INSERT INTO '+database+'.batch_nonatomic VALUES (1,"one"),(2,"two")')
    const partial=await operations.execute({action:'mysql.updateBatch',...nonAtomic,edits:[
      {key:{id:1},original:{id:1,name:'one'},changes:{name:'saved'}},
      {key:{id:2},original:{id:2,name:'stale'},changes:{name:'not saved'}}
    ]},write)
    assert.deepEqual([partial.gridBatch?.completed,partial.gridBatch?.atomic,partial.gridBatch?.failed,partial.gridBatch?.uncertain],[1,false,true,false])
    const [remaining]=await client.query('SELECT name FROM '+database+'.batch_nonatomic ORDER BY id')
    assert.deepEqual((remaining as {name:string}[]).map(r=>r.name),['saved','two'])

  } finally {
    await operations.close()
    const cleanup = operations.disconnected ? await mysql.createConnection(localUrl('MYSQL_URL', 'mysql://root:dbex-test@127.0.0.1:3306')) : client
    try { await cleanup.query(`DROP DATABASE IF EXISTS \`${database}\``) } finally { await cleanup.end() }
  }
})

test('MongoDB real database: BSON exactness, filter, aggregation, indexes and optimistic CRUD', { skip: !enabled, timeout: 90_000 }, async () => {
  const client = await new MongoClient(localUrl('MONGODB_URI', 'mongodb://127.0.0.1:27017'), { serverSelectionTimeoutMS: 10_000 }).connect()
  const database = name()
  const target = { database, entity: 'records' }
  const operations = new MongoOperations(client)
  const canonical = (value: unknown) => BSON.EJSON.stringify(value, { relaxed: false })
  try {
    await assert.rejects(operations.execute({action:'mongo.createDatabase',database,initialCollection:'records'},read),/READ_ONLY/)
    await assert.rejects(operations.execute({action:'mongo.dropDatabase',database:'admin'},write),/PROTECTED_DATABASE/)
    await operations.execute({action:'mongo.createDatabase',database,initialCollection:'records'},write)
    assert((await client.db(database).listCollections({name:'records'}).toArray()).length===1)
    const document = { _id: new BSON.ObjectId(), score: new BSON.Int32(5), big: BSON.Long.fromString('9223372036854775807'), money: BSON.Decimal128.fromString('123456789.123456789'), date: new Date('2025-01-01T00:00:00.000Z') }
    await operations.execute({ action: 'mongo.insert', ...target, documents: [canonical(document)] }, write)
    const first = await operations.execute({ action: 'mongo.find', ...target, filter: '{"score":{"$gte":5}}', sort: '{"score":-1}' }, read)
    assert.equal(first.documents?.length, 1)
    assert.equal((await operations.execute({ action: 'mongo.count', ...target, filter: '{"score":{"$numberInt":"5"}}' }, read)).totalRows, '1')
    const parsed = BSON.EJSON.parse(first.documents![0], { relaxed: false })
    assert.equal(parsed.big.toString(), '9223372036854775807')
    assert.equal(parsed.money.toString(), '123456789.123456789')
    await operations.execute({ action: 'mongo.replace', ...target, original: first.documents![0], document: canonical({ ...parsed, score: new BSON.Int32(7) }) }, write)
    await assert.rejects(operations.execute({ action: 'mongo.delete', ...target, original: first.documents![0] }, write), /EDIT_CONFLICT/)
    const aggregate = await operations.execute({ action: 'mongo.aggregate', ...target, pipeline: '[{"$group":{"_id":null,"total":{"$sum":"$score"}}}]' }, read)
    assert.equal(BSON.EJSON.parse(aggregate.documents![0], { relaxed: true }).total, 7)
    await assert.rejects(operations.execute({ action: 'mongo.aggregate', ...target, pipeline: '[{"$out":"forbidden"}]' }, read), /MONGO_POLICY/)
    const profileTarget={database,entity:'profile_records'}
    await operations.execute({action:'mongo.insert',...profileTarget,documents:[
      '{"tenant":"one","v":{"$numberLong":"9007199254740993"}}',
      '{"tenant":"one","v":{"$numberLong":"9007199254740993"}}',
      '{"tenant":"one","v":"9007199254740993"}',
      '{"tenant":"one","v":null}',
      '{"tenant":"one"}',
      '{"tenant":"one","v":{"nested":true}}',
      '{"tenant":"two","v":""}'
    ]},write)
    const profile=(await operations.execute({action:'mongo.profile',...profileTarget,field:'v',filter:'{"tenant":"one"}'},read)).serverProfile!
    assert.deepEqual([profile.rows,profile.nonNull,profile.nulls,profile.missing,profile.excluded,profile.distinct,profile.unique,profile.numericCount],['6','4','1','1','1','2','1','2'])
    assert.equal(profile.max,'9007199254740993')
    assert.equal(profile.frequencies[0]?.type,'long')
    assert.equal(profile.frequencies[0]?.count,'2')
    assert.equal((await operations.execute({action:'mongo.profile',...profileTarget,field:'v',filter:'{"tenant":"missing"}'},read)).serverProfile?.rows,'0')

    await operations.execute({ action: 'mongo.createIndex', ...target, keys: '{"score":1}', options: '{"name":"score_index","unique":true}' }, write)
    const indexes = await operations.execute({ action: 'mongo.indexes', ...target }, read)
    assert.equal(indexes.documents!.some(text => BSON.EJSON.parse(text).name === 'score_index'), true)
    const inspected = (await operations.execute({ action: 'mongo.inspect', ...target }, read)).inspection!
    assert.equal(inspected.kind, 'collection')
    assert.equal(inspected.metrics.find(item => item.label === '文档数')?.value, '1')
    assert.equal(inspected.metrics.find(item => item.label === '索引数')?.value, '2')
    assert.match(inspected.definition || '', /createCollection\("records"/)
    assert.match(inspected.definition || '', /createIndex/)
    assert.match(inspected.definition || '', /score_index/)
    assert.match(inspected.definition || '', /unique/)
    await operations.execute({ action: 'mongo.dropIndex', ...target, name: 'score_index' }, write)
    const latest = await operations.execute({ action: 'mongo.find', ...target, filter: '{}' }, read)
    const projected = await operations.execute({ action: 'mongo.find', ...target, projection: '{"_id":1}' }, read)
    await assert.rejects(operations.execute({ action: 'mongo.delete', ...target, original: projected.documents![0] }, write), /EDIT_CONFLICT/)
    await operations.execute({ action: 'mongo.delete', ...target, original: latest.documents![0] }, write)
    assert.equal((await operations.execute({ action: 'mongo.find', ...target }, read)).documents?.length, 0)
    await assert.rejects(operations.execute({ action: 'mongo.insert', ...target, documents: ['{}'] }, read), /READ_ONLY/)
    await assert.rejects(operations.execute({ action: 'mongo.insert', database, entity: 'bulk', documents: ['{"_id":"same","value":1}', '{"_id":"same","value":2}'] }, write), /PARTIAL_WRITE:.*1/)
    assert.equal(await client.db(database).collection('bulk').countDocuments(), 1)
    const batchTarget={database,entity:'batch_records'}
    const batchDoc=(id:number,name:string)=>canonical({_id:new BSON.ObjectId(String(id).padStart(24,'0')),name,big:BSON.Long.fromString('9223372036854775807'),money:BSON.Decimal128.fromString('123456789.123456789'),score:new BSON.Int32(7),date:new Date('2025-01-01T00:00:00Z')})
    await operations.execute({action:'mongo.insert',...batchTarget,documents:[batchDoc(1,'one'),batchDoc(2,'two'),batchDoc(3,'three')]},write)
    const batchFind=()=>operations.execute({action:'mongo.find',...batchTarget,sort:'{"_id":1}'},read)
    let snapshot=await batchFind()
    const batch={action:'mongo.replaceBatch' as const,...batchTarget,edits:prepareGridEdits(snapshot,null,'mongodb',[],[
      {row:0,field:'name',text:'updated'},{row:1,field:'name',text:'updated'},{row:0,field:'big',text:'9223372036854775806'}
    ]).mongoEdits}
    await assert.rejects(operations.execute(batch,read),/READ_ONLY/)
    await assert.rejects(operations.execute(batch,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
    assert.deepEqual((await operations.execute(batch,write)).gridBatch,{total:2,completed:2,atomic:false})
    snapshot=await batchFind()
    const docs=snapshot.documents!.map(text=>JSON.parse(text))
    assert.deepEqual(docs.map(x=>x.name),['updated','updated','three'])
    assert.equal(docs[0].big.$numberLong,'9223372036854775806')
    assert.equal(docs[0].money.$numberDecimal,'123456789.123456789')
    assert.deepEqual(docs[0].score,{$numberInt:'7'})
    assert.equal(docs[0].date.$date.$numberLong,'1735689600000')
    const edits=prepareGridEdits(snapshot,null,'mongodb',[],[{row:0,field:'name',text:'partial'},{row:1,field:'name',text:'not saved'}]).mongoEdits
    await client.db(database).collection(batchTarget.entity).updateOne({_id:new BSON.ObjectId('000000000000000000000002')},{$set:{name:'external'}})
    const partial=await operations.execute({...batch,edits},write)
    assert.deepEqual([partial.gridBatch?.completed,partial.gridBatch?.failed,partial.gridBatch?.uncertain],[1,true,false])
    assert.deepEqual((await batchFind()).documents!.map(text=>JSON.parse(text).name),['partial','external','three'])
    const script=compileMongoScript('db.batch_records.find({big:NumberLong("9223372036854775806")}).limit(1)',database).operation
    assert.equal((await operations.execute(script,read)).documents?.length,1)

    await operations.execute({action:'mongo.dropDatabase',database},write)
    assert.equal((await client.db(database).listCollections().toArray()).length,0)
  } finally {
    await operations.close()
    await client.db(database).dropDatabase()
    await client.close()
  }
})


test('MongoDB real collection maintenance: explicit create, rename, empty and drop; protected targets rejected',{skip:!enabled,timeout:90000},async()=>{
 const client=await new MongoClient(localUrl('MONGODB_URI','mongodb://127.0.0.1:27017'),{serverSelectionTimeoutMS:10000}).connect()
 const database=name(),db=client.db(database),ops=new MongoOperations(client)
 try{
  const target={database,entity:'items'}
  await assert.rejects(ops.execute({action:'mongo.createCollection',...target},read),/READ_ONLY/)
  await assert.rejects(ops.execute({action:'mongo.createCollection',...target},{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
  await assert.rejects(ops.execute({action:'mongo.createCollection',database:'admin',entity:'dbex_rejected'},write),/PROTECTED_DATABASE/)
  await ops.execute({action:'mongo.createCollection',...target},write)
  await db.collection('items').insertMany([{n:1},{n:2}])
  await db.collection('items').createIndex({n:1})
  await db.createCollection('existing')
  await assert.rejects(ops.execute({action:'mongo.renameCollection',...target,newName:'existing'},write),/集合名称已存在/)
  await assert.rejects(ops.execute({action:'mongo.clearCollection',...target},read),/READ_ONLY/)
  await ops.execute({action:'mongo.renameCollection',...target,newName:'renamed'},write)
  assert.equal(await db.collection('renamed').countDocuments(),2)
  assert.equal((await db.listCollections({name:'items'}).toArray()).length,0)
  await ops.execute({action:'mongo.clearCollection',database,entity:'renamed'},write)
  assert.equal(await db.collection('renamed').countDocuments(),0)
  assert.equal((await db.collection('renamed').listIndexes().toArray()).length,2)
  await db.createCollection('capped',{capped:true,size:4096})
  await assert.rejects(ops.execute({action:'mongo.clearCollection',database,entity:'capped'},write),/不支持此集合/)
  await assert.rejects(ops.execute({action:'mongo.dropCollection',database,entity:'fs.files'},write),/不支持此集合/)
  await ops.execute({action:'mongo.dropCollection',database,entity:'renamed'},write)
  assert.equal((await db.listCollections({name:'renamed'}).toArray()).length,0)
  assert.equal((await db.listCollections({name:'existing'}).toArray()).length,1)
 }finally{await ops.close();await db.dropDatabase();await client.close()}
})

test('MongoDB real database: native query signatures and typed guarded writes', {skip: !enabled,timeout:90_000},async()=>{
 const client=new MongoClient(localUrl('MONGODB_URL','mongodb://127.0.0.1:27017'))
 const database=name()
 const operations=new MongoOperations(client)
 try{
  await client.connect()
  const collection=client.db(database).collection('records')
  const id=new BSON.ObjectId()
  await collection.insertOne({_id:id,score:1,wide:BSON.Long.fromString('9223372036854775807')})
  const run=(script:string,context=read)=>operations.execute(compileMongoScript(script,database).operation,context)
  const found=await run('db.records.find({score:1},{},{hint:"_id_",collation:{locale:"simple"},batchSize:10,maxTimeMS:3000})')
  assert.equal(found.documents?.length,1)
  assert.equal(found.queryReadOnly,true)
  const command='db.records.findOneAndUpdate({_id:ObjectId("'+id.toHexString()+'")},{$set:{score:2}},{returnDocument:"after"})'
  await assert.rejects(run(command,read),/READ_ONLY/)
  const updated=await run(command,write)
  assert.equal(updated.documents?.length,1)
  assert.equal(JSON.parse(updated.documents![0]).wide.$numberLong,'9223372036854775807')
  assert.equal((await collection.findOne({_id:id}))?.score,2)
  await run('db.records.updateMany({score:2},{$set:{score:3}})',write)
  assert.equal((await collection.findOne({_id:id}))?.score,3)
  assert.equal((await run('db.records.getIndexes()')).rows.length,1)
  await run('db.records.deleteOne({score:3})',write)
  assert.equal(await collection.countDocuments(),0)
 }finally{await client.db(database).dropDatabase().catch(()=>{});await operations.close().catch(()=>{});await client.close()}
})

test('MySQL and MongoDB real databases: reviewed cross-engine masked append preserves exact values and source records', {skip:!enabled,timeout:90_000},async()=>{
 const {MigrationService}=await import('../src/main/migration/service')
 const sqlUrl=localUrl('MYSQL_URL','mysql://root:dbex-test@127.0.0.1:3306'),mongoUri=localUrl('MONGODB_URI','mongodb://127.0.0.1:27017')
 const url=new URL(sqlUrl),ssh={enabled:false,host:'',port:22,username:'',authMode:'password' as const},tls={enabled:false}
 const sqlConfig={name:'SQL fixture',kind:'mysql' as const,host:url.hostname,port:Number(url.port||3306),username:decodeURIComponent(url.username),password:decodeURIComponent(url.password),ssh,tls}
 const mongoConfig={name:'Mongo fixture',kind:'mongodb' as const,host:'127.0.0.1',port:27017,uri:mongoUri,ssh,tls}
 const sourceDb=name(),targetDb=name(),mongoDb=name()
 const sql=await mysql.createConnection({uri:sqlUrl,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false})
 const mongo=await new MongoClient(mongoUri).connect()
 const service=new MigrationService(id=>id==='mongo'?mongoConfig:sqlConfig)
 try{
  await sql.query('CREATE DATABASE '+sourceDb)
  await sql.query('CREATE DATABASE '+targetDb)
  await sql.query('CREATE TABLE '+sourceDb+'.records (id BIGINT PRIMARY KEY, name VARCHAR(64) NOT NULL, amount DECIMAL(30,8) NOT NULL) ENGINE=InnoDB')
  await sql.execute('INSERT INTO '+sourceDb+'.records VALUES (?,?,?)',['9007199254740993','Original fixture','9007199254740993.12345678'])
  await sql.query('CREATE TABLE '+targetDb+'.masked (id BIGINT AUTO_INCREMENT PRIMARY KEY, alias VARCHAR(64) NOT NULL, amount DECIMAL(30,8) NOT NULL) ENGINE=InnoDB')
  await mongo.db(mongoDb).createCollection('masked')
  const fields=[{source:'name',target:'alias',sourceType:'TEXT',conversion:'auto' as const},{source:'amount',target:'amount',sourceType:'DECIMAL(30,8)',conversion:'auto' as const}]
  const request={sourceDatabase:sourceDb,sourceEntity:'records',targetConnectionId:'mongo',targetDatabase:mongoDb,targetEntity:'masked',fields,rows:[{name:'person-1',amount:'9007199254740993.12345678'}]}
  const preview=await service.previewMasked(1,'source-sql',sqlConfig,request)
  assert.deepEqual(preview.sample[0]?.amount,{$numberDecimal:'9007199254740993.12345678'})
  assert.equal(await mongo.db(mongoDb).collection('masked').countDocuments(),0)
  assert.equal(await service.runMasked(1,'source-sql',sqlConfig,preview.id),1)
  const doc=await mongo.db(mongoDb).collection('masked').findOne({})
  assert.equal(doc?.alias,'person-1')
  assert.equal(doc?.amount.toString(),'9007199254740993.12345678')
  const reverse={sourceDatabase:mongoDb,sourceEntity:'masked',targetConnectionId:'sql',targetDatabase:targetDb,targetEntity:'masked',fields:[{source:'alias',target:'alias',sourceType:'BSON',conversion:'auto' as const},{source:'amount',target:'amount',sourceType:'BSON',conversion:'auto' as const}],rows:[{alias:'person-2',amount:{$numberDecimal:'9007199254740993.12345678'}}]}
  const reversePreview=await service.previewMasked(1,'source-mongo',mongoConfig,reverse)
  assert.equal(await service.runMasked(1,'source-mongo',mongoConfig,reversePreview.id),1)
  const [written]=await sql.query('SELECT alias,amount FROM '+targetDb+'.masked')
  assert.deepEqual(JSON.parse(JSON.stringify(written)),[{alias:'person-2',amount:'9007199254740993.12345678'}])
  await assert.rejects(service.previewMasked(1,'source-sql',sqlConfig,{...request,targetConnectionId:'sql',targetDatabase:sourceDb,targetEntity:'records'}),/同一数据库/)
  const [original]=await sql.query('SELECT name,amount FROM '+sourceDb+'.records')
  assert.deepEqual(JSON.parse(JSON.stringify(original)),[{name:'Original fixture',amount:'9007199254740993.12345678'}])
  assert.equal(await mongo.db(mongoDb).collection('masked').countDocuments(),1)
 }finally{
  await service.closeAll()
  await Promise.allSettled([sql.query('DROP DATABASE IF EXISTS '+targetDb),mongo.db(mongoDb).dropDatabase()])
  await sql.query('DROP DATABASE IF EXISTS '+sourceDb).catch(()=>{})
  await sql.end();await mongo.close()
 }
})

test('MySQL real database: object batch preserves data on copy, distinguishes clear/truncate and never overwrites a target', {skip:!enabled,timeout:90_000},async()=>{
 const client=await mysql.createConnection({uri:localUrl('MYSQL_URL','mysql://root:dbex-test@127.0.0.1:3306'),supportBigNumbers:true,bigNumberStrings:true,dateStrings:true})
 const database=name(),operations=new MysqlOperations(client)
 try{
  await client.query('CREATE DATABASE '+database)
  await client.query('CREATE TABLE '+database+'.source (id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, payload VARBINARY(16), value VARCHAR(32)) ENGINE=InnoDB')
  const [oldMode]=await client.query('SELECT @@SESSION.sql_mode AS mode') as any
  await client.query("SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'")
  await client.execute('INSERT INTO '+database+'.source(id,payload,value) VALUES (?,?,?),(?,?,?)',['0',Buffer.from([0,255]),'zero','9007199254740993',Buffer.from([128]),'large'])
  await client.query('SET SESSION sql_mode = ?',[oldMode[0].mode])
  const op=(mode:'copy-data'|'copy-structure'|'clear'|'truncate'|'drop',items:{entity:string;target?:string}[])=>operations.execute({action:'mysql.objectBatch',database,mode,items},write)
  const copy=await op('copy-data',[{entity:'source',target:'copied'}])
  assert.deepEqual(copy.objectBatch?.completed,['source'])
  const [original]=await client.query('SELECT id,HEX(payload) AS payload,value FROM '+database+'.source ORDER BY id')
  const [copied]=await client.query('SELECT id,HEX(payload) AS payload,value FROM '+database+'.copied ORDER BY id')
  assert.deepEqual(copied,original)
  const [modeAfter]=await client.query('SELECT @@SESSION.sql_mode AS mode')
  assert.deepEqual(modeAfter,oldMode)
  await assert.rejects(op('copy-data',[{entity:'source',target:'copied'}]),/名称已存在/)
  await assert.rejects(op('drop',[{entity:'copied'},{entity:'missing'}]),/普通数据表/)
  assert.equal((await op('copy-structure',[{entity:'source',target:'structure_only'}])).objectBatch?.completed.length,1)
  const [empty]=await client.query('SELECT COUNT(*) AS count FROM '+database+'.structure_only') as any
  assert.equal(String(empty[0].count),'0')
  await op('clear',[{entity:'copied'}])
  await client.query('INSERT INTO '+database+".copied(value) VALUES ('after clear')")
  const [afterClear]=await client.query('SELECT id FROM '+database+'.copied') as any
  assert(BigInt(afterClear[0].id)>9007199254740993n)
  await op('truncate',[{entity:'copied'}])
  await client.query('INSERT INTO '+database+".copied(value) VALUES ('after truncate')")
  const [afterTruncate]=await client.query('SELECT id FROM '+database+'.copied') as any
  assert.equal(String(afterTruncate[0].id),'1')
  const dropped=await op('drop',[{entity:'copied'},{entity:'structure_only'}])
  assert.deepEqual(dropped.objectBatch?.completed,['copied','structure_only'])
  const [remaining]=await client.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME',[database])
  assert.deepEqual(JSON.parse(JSON.stringify(remaining)),[{TABLE_NAME:'source'}])
 }finally{await client.query('DROP DATABASE IF EXISTS '+database).catch(()=>{});await operations.close();await client.end()}
})
test('MongoDB real database: batch maintenance preflights collection types and clears or drops only selected collections', {skip:!enabled,timeout:90_000},async()=>{
 const client=await new MongoClient(localUrl('MONGODB_URI','mongodb://127.0.0.1:27017')).connect(),database=name(),db=client.db(database),operations=new MongoOperations(client)
 try{
  await db.createCollection('ordinary1');await db.createCollection('ordinary2');await db.createCollection('protected',{capped:true,size:4096})
  await db.collection('ordinary1').insertOne({value:'test'})
  await db.collection('ordinary2').insertOne({value:'test'})
  await db.collection('ordinary1').createIndex({value:1})
  const op=(mode:'drop'|'clear',entities:string[])=>operations.execute({action:'mongo.objectBatch',database,mode,items:entities.map(entity=>({entity}))},write)
  await assert.rejects(op('clear',['ordinary1','protected']),/普通集合/)
  assert.equal(await db.collection('ordinary1').countDocuments(),1)
  const clear=await op('clear',['ordinary1','ordinary2'])
  assert.deepEqual(clear.objectBatch?.completed,['ordinary1','ordinary2'])
  assert.equal(await db.collection('ordinary1').countDocuments(),0)
  assert.equal((await db.collection('ordinary1').listIndexes().toArray()).length,2)
  const drop=await op('drop',['ordinary1','ordinary2'])
  assert.deepEqual(drop.objectBatch?.completed,['ordinary1','ordinary2'])
  assert.deepEqual((await db.listCollections({},{nameOnly:true}).toArray()).map(c=>c.name),['protected'])
 }finally{await db.dropDatabase().catch(()=>{});await client.close()}
})

test('MySQL real database: native advanced indexes, cross-schema FK and partition metadata', {skip:!enabled,timeout:90_000},async()=>{
 const {newTableColumn}=await import('../src/shared/table-designer')
 const client=await mysql.createConnection({uri:localUrl('MYSQL_URL','mysql://root:dbex-test@127.0.0.1:3306'),supportBigNumbers:true,bigNumberStrings:true,dateStrings:true})
 const database=name(),refDb=name(),ops=new MysqlOperations(client)
 const id=newTableColumn('mysql','id',true),title={...newTableColumn('mysql','title'),type:'VARCHAR',parameters:'100'},owner={...newTableColumn('mysql','owner'),type:'BIGINT'}
 try{
  await client.query('CREATE DATABASE '+database);await client.query('CREATE DATABASE '+refDb)
  await client.query('CREATE TABLE '+refDb+'.owners (id BIGINT PRIMARY KEY) ENGINE=InnoDB')
  await ops.execute({action:'mysql.createTable',database,definition:{name:'records',engine:'InnoDB',columns:[id,title,owner],mysqlOptions:{rowFormat:'DYNAMIC',autoIncrementStart:'9007199254740993'},indexes:[{name:'ix_title',columns:[{name:'title',direction:'DESC',prefix:20}],nativeType:'BTREE',unique:false,comment:'prefix test',optimizer:'disabled'}],foreignKeys:[{name:'fk_owner',columns:['owner'],parentDatabase:refDb,parent:'owners',parentColumns:['id'],onDelete:'SET NULL',onUpdate:'CASCADE'}]}},write)
  const target={database,entity:'records'}
  const snapshot=(await ops.execute({action:'mysql.tableDesign',...target},read)).tableDesign!
  assert.equal(snapshot.indexes.find(i=>i.name==='ix_title')?.optimizer,'disabled')
  assert.equal(snapshot.indexes.find(i=>i.name==='ix_title')?.comment,'prefix test')
  assert.match(snapshot.indexes.find(i=>i.name==='ix_title')?.definition||'',/title\(20\) DESC/)
  assert.equal(snapshot.constraints.find(c=>c.name==='fk_owner')?.foreign?.parentDatabase,refDb)
  assert.equal(snapshot.constraints.find(c=>c.name==='fk_owner')?.foreign?.onDelete,'SET NULL')
  await ops.execute({action:'mysql.alterTable',...target,baseline:snapshot,changes:[{kind:'rename-index',name:'ix_title',next:'ix_renamed'}]},write)
  const renamed=(await ops.execute({action:'mysql.tableDesign',...target},read)).tableDesign!
  assert.equal(renamed.indexes.find(i=>i.name==='ix_renamed')?.optimizer,'disabled')
  await ops.execute({action:'mysql.alterTable',...target,baseline:renamed,changes:[{kind:'index-optimizer',name:'ix_renamed',optimizer:'enabled'}]},write)
  assert.equal((await ops.execute({action:'mysql.tableDesign',...target},read)).tableDesign?.indexes.find(i=>i.name==='ix_renamed')?.optimizer,'enabled')
  await client.query('INSERT INTO '+database+".records(title) VALUES ('x')")
  const [data]=await client.query('SELECT id FROM '+database+'.records') as any
  assert.equal(String(data[0].id),'9007199254740993')
  await ops.execute({action:'mysql.createTable',database,definition:{name:'partitioned',engine:'InnoDB',columns:[id,title],mysqlPartition:{method:'HASH',columns:['id'],count:4}}},write)
  const page=await ops.execute({action:'mysql.partitionInfo',database,entity:'partitioned',limit:2},read)
  assert.deepEqual(page.rows.map(r=>r.name),['p0','p1']);assert.equal(page.nextOffset,2)
  const next=await ops.execute({action:'mysql.partitionInfo',database,entity:'partitioned',limit:2,offset:page.nextOffset},read)
  assert.deepEqual(next.rows.map(r=>r.name),['p2','p3']);assert.equal(next.nextOffset,undefined)
  await assert.rejects(ops.execute({action:'mysql.createTable',database,definition:{name:'bad_partition',engine:'InnoDB',columns:[id,title],mysqlPartition:{method:'KEY',columns:['title'],count:4}}},write),/唯一索引/)
 }finally{await client.query('DROP DATABASE IF EXISTS '+database).catch(()=>{});await client.query('DROP DATABASE IF EXISTS '+refDb).catch(()=>{});await ops.close();await client.end()}
})
