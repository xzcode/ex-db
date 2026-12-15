import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import mysql from 'mysql2/promise'
import { MongoClient, BSON } from 'mongodb'
import { createClient } from '@clickhouse/client'
import { MysqlOperations } from '../src/main/operations/mysql'
import { MongoOperations } from '../src/main/operations/mongodb'
import { ClickHouseOperations } from '../src/main/operations/clickhouse'
import { compileDataSearch, runDataSearch, type DataSearchTarget, type DataSearchOptions } from '../src/shared/data-search'
import type { ClickHouseOperation, MongoOperation, MysqlOperation } from '../src/shared/types'

const enabled = process.env.DB_EX_DATA_SEARCH_NATIVE === '1'
const read = { writable: false, confirmed: false }
function fixtureName() { return 'dbex_search_' + randomBytes(8).toString('hex') }
function urlFromEnvironment(key: string): URL {
  const source = process.env[key]
  if (!source) throw Error('Native data-search fixture requires ' + key)
  const url = new URL(source)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw Error('Native data-search fixtures require explicit local test services')
  return url
}
const selected = (database: string, entity: string, fields: string[]): DataSearchTarget => ({ node: { id: entity, label: entity, database, entity, kind: 'table' }, fields })
const exact = (text: string, perObjectLimit = 20): DataSearchOptions => ({ mode: 'exact', text, perObjectLimit })

for (const [kind, variable] of [['mysql', 'MYSQL_URL'], ['mariadb', 'MARIADB_URL']] as const) {
  test(kind + ' native B11 data search preserves literal, binary-comparison, and truncation semantics', { skip: !enabled || !process.env[variable], timeout: 60_000 }, async () => {
    const client = await mysql.createConnection({ uri: urlFromEnvironment(variable).toString(), dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false })
    const database = fixtureName(), entity = 'records`quoted', field = 'v`alue'
    const quote = (name: string) => '`' + name.replaceAll('`', '``') + '`', table = quote(database) + '.' + quote(entity)
    const operations = new MysqlOperations(client, kind), scope = selected(database, entity, [field, 'marker'])
    async function search(options: DataSearchOptions) {
      return operations.execute(compileDataSearch(kind, scope, options) as MysqlOperation, read)
    }
    try {
      await client.query('CREATE DATABASE ' + quote(database) + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci')
      await client.query('CREATE TABLE ' + table + ' (' + quote(field) + ' VARCHAR(255) COLLATE utf8mb4_general_ci NULL, marker VARCHAR(50)) ENGINE=InnoDB')
      for (const [value, marker] of [['A%_\\.*$', 'literal'], ['a%_\\.*$', 'case'], ['A%_\\.*$ ', 'space'], ['', 'empty'], [null, 'null'], ['NULL', 'null-string'], ["' OR 1=1 --", 'injection']]) {
        await client.execute('INSERT INTO ' + table + ' VALUES (?, ?)', [value, marker])
      }
      assert.deepEqual((await search(exact('A%_\\.*$'))).rows.map(row => row.marker), ['literal'])
      assert.deepEqual((await search(exact('A%_\\.*$ '))).rows.map(row => row.marker), ['space'])
      assert.deepEqual((await search({ ...exact('%_\\.*$'), mode: 'contains' })).rows.map(row => row.marker).sort(), ['case', 'literal', 'space'])
      assert.deepEqual((await search(exact(''))).rows.map(row => row.marker), ['empty'])
      assert.deepEqual((await search({ ...exact(''), mode: 'null' })).rows.map(row => row.marker), ['null'])
      assert.deepEqual((await search(exact('NULL'))).rows.map(row => row.marker), ['null-string'])
      assert.deepEqual((await search(exact("' OR 1=1 --"))).rows.map(row => row.marker), ['injection'])
      const bounded = await search({ ...exact('%', 1), mode: 'contains' })
      assert.equal(bounded.rows.length, 1); assert.equal(bounded.truncated, true)
      const report = await runDataSearch(kind, [selected(database, 'missing_object', [field]), scope], exact('A%_\\.*$'), { execute: operation => operations.execute(operation as MysqlOperation, read) })
      assert.deepEqual(report.results.map(value => value.state), ['failed', 'completed']); assert.equal(report.rowCount, 1)
    } finally {
      try { await client.query('DROP DATABASE IF EXISTS ' + quote(database)) } finally { await operations.close(); await client.end() }
    }
  })
}

test('MongoDB native B11 data search uses exact top-level names and literal scalar/null semantics', { skip: !enabled || !process.env.MONGODB_URL, timeout: 60_000 }, async () => {
  const client = new MongoClient(urlFromEnvironment('MONGODB_URL').toString(), { serverSelectionTimeoutMS: 10000 })
  await client.connect()
  const database = fixtureName(), operations = new MongoOperations(client)
  const scope = selected(database, 'records', ['a.b', '$value']); scope.node.kind = 'collection'
  try {
    await client.db(database).collection('records').insertMany([
      { 'a.b': 'A%_\\.*$', '$value': 'literal', marker: 'literal' },
      { 'a.b': 'a%_\\.*$', marker: 'case' },
      { 'a.b': '', marker: 'empty' },
      { 'a.b': null, marker: 'null' },
      { 'a.b': 'NULL', marker: 'null-string' },
      { unrelated: 'missing', marker: 'missing' },
      { 'a.b': ['A%_\\.*$'], marker: 'array' },
      { 'a.b': { nested: 'A%_\\.*$' }, marker: 'object' },
      { 'a.b': BSON.Long.fromString('9223372036854775807'), marker: 'long' },
      { '$value': '$needle.*%_', marker: 'dollar' },
    ])
    const search = (options: DataSearchOptions) => operations.execute(compileDataSearch('mongodb', scope, options) as MongoOperation, read)
    assert.deepEqual((await search(exact('A%_\\.*$'))).rows.map(row => row.marker), ['literal'])
    assert.deepEqual((await search({ ...exact('%_\\.*$'), mode: 'contains' })).rows.map(row => row.marker).sort(), ['case', 'literal'])
    assert.deepEqual((await search(exact(''))).rows.map(row => row.marker), ['empty'])
    assert.deepEqual((await search({ ...exact(''), mode: 'null' })).rows.map(row => row.marker), ['null'])
    assert.deepEqual((await search(exact('NULL'))).rows.map(row => row.marker), ['null-string'])
    assert.deepEqual((await search(exact('$needle.*%_'))).rows.map(row => row.marker), ['dollar'])
    assert.deepEqual((await search(exact('9223372036854775807'))).rows.map(row => row.marker), ['long'])
    const bounded = await search({ ...exact('%', 1), mode: 'contains' })
    assert.equal(bounded.rows.length, 1); assert.equal(bounded.truncated, true)
    // Views inherit a fixed collation and reject attempts to override it. The
    // literal search must remain case-sensitive without such an override.
    const collation = { locale: 'en', strength: 1 }
    await client.db(database).createCollection('collated', { collation })
    await client.db(database).collection('collated').insertMany([{ value: 'A😀', marker: 'upper' }, { value: 'a😀', marker: 'lower' }, { value: 'A😀 ', marker: 'space' }])
    await client.db(database).createCollection('collated_view', { viewOn: 'collated', pipeline: [], collation })
    for (const entity of ['collated', 'collated_view']) {
      const collated = selected(database, entity, ['value']); collated.node.kind = entity.endsWith('_view') ? 'view' : 'collection'
      const value = await operations.execute(compileDataSearch('mongodb', collated, exact('A😀')) as MongoOperation, read)
      assert.deepEqual(value.rows.map(row => row.marker), ['upper'])
      const containing = await operations.execute(compileDataSearch('mongodb', collated, { ...exact('A😀'), mode: 'contains' }) as MongoOperation, read)
      assert.deepEqual(containing.rows.map(row => row.marker).sort(), ['space', 'upper'])
    }
  } finally {
    try { await client.db(database).dropDatabase() } finally { operations.cancel(); await client.close() }
  }
})

test('ClickHouse native B11 data search binds values, quotes names, and caps server results', { skip: !enabled || !process.env.CLICKHOUSE_URL, timeout: 60_000 }, async () => {
  const url = urlFromEnvironment('CLICKHOUSE_URL'), database = fixtureName(), entity = 'records"quoted', field = 'v"alue'
  const config = { url: url.origin, username: decodeURIComponent(url.username) || 'default', password: decodeURIComponent(url.password), request_timeout: 25000 }
  const client = createClient(config), operations = new ClickHouseOperations(client, name => createClient({ ...config, database: name }))
  const quote = (name: string) => '"' + name.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"', table = quote(database) + '.' + quote(entity)
  const scope = selected(database, entity, [field, 'marker'])
  try {
    await client.command({ query: 'CREATE DATABASE ' + quote(database) })
    await client.command({ query: 'CREATE TABLE ' + table + ' (' + quote(field) + ' Nullable(String), marker String) ENGINE=MergeTree ORDER BY marker' })
    await client.insert({ table, format: 'JSONEachRow', values: [
      { [field]: 'A%_\\.*$', marker: 'literal' }, { [field]: 'a%_\\.*$', marker: 'case' }, { [field]: 'A%_\\.*$ ', marker: 'space' },
      { [field]: '', marker: 'empty' }, { [field]: null, marker: 'null' }, { [field]: 'NULL', marker: 'null-string' }, { [field]: "' OR 1=1 --", marker: 'injection' },
    ] })
    const search = (options: DataSearchOptions) => operations.execute(compileDataSearch('clickhouse', scope, options) as ClickHouseOperation, read)
    assert.deepEqual((await search(exact('A%_\\.*$'))).rows.map(row => row.marker), ['literal'])
    assert.deepEqual((await search(exact('A%_\\.*$ '))).rows.map(row => row.marker), ['space'])
    assert.deepEqual((await search({ ...exact('%_\\.*$'), mode: 'contains' })).rows.map(row => row.marker).sort(), ['case', 'literal', 'space'])
    assert.deepEqual((await search(exact(''))).rows.map(row => row.marker), ['empty'])
    assert.deepEqual((await search({ ...exact(''), mode: 'null' })).rows.map(row => row.marker), ['null'])
    assert.deepEqual((await search(exact('NULL'))).rows.map(row => row.marker), ['null-string'])
    assert.deepEqual((await search(exact("' OR 1=1 --"))).rows.map(row => row.marker), ['injection'])
    const bounded = await search({ ...exact('%', 1), mode: 'contains' })
    assert.equal(bounded.rows.length, 1); assert.equal(bounded.truncated, true)
  } finally {
    try { await client.command({ query: 'DROP DATABASE IF EXISTS ' + quote(database) + ' SYNC' }) } finally { await client.close() }
  }
})
