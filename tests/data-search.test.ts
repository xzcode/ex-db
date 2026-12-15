import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { compileDataSearch, dataSearchFields, runDataSearch, validateDataSearch, DATA_SEARCH_MAX_ROWS, DATA_SEARCH_MAX_BYTES, type DataSearchTarget, type DataSearchOptions } from '../src/shared/data-search'
import { inspectSql } from '../src/main/operations/sql-policy'
import { inspectSqliteSql } from '../src/main/operations/sqlite-policy'
import { inspectClickHouseSql } from '../src/main/operations/clickhouse-policy'
import { parseEjson, validateReadDocument } from '../src/main/operations/mongodb'
import type { OperationResult } from '../src/shared/types'

const target = (entity = 'records', fields = ['value'], database = 'main'): DataSearchTarget => ({
  node: { id: JSON.stringify([database, entity]), label: entity, database, entity, kind: 'table' }, fields,
})
const options: DataSearchOptions = { mode: 'contains', text: '%_\\.*$\' OR 1=1 --', perObjectLimit: 50 }
const result = (rows: Record<string, string>[], extra: Partial<OperationResult> = {}): OperationResult => ({ columns: Object.keys(rows[0] || {}), rows, ...extra })

test('data search quotes SQL identifiers, binds hostile values, and remains accepted read-only SQL', () => {
  const object = target('orders`"; DROP TABLE x;--', ['a`"; DROP TABLE x;--', '__proto__'], 'database`"')
  for (const kind of ['mysql', 'mariadb', 'sqlite', 'clickhouse'] as const) {
    const selected = kind === 'sqlite' ? { ...object, node: { ...object.node, database: 'main' } } : object
    const operation = compileDataSearch(kind, selected, options)
    assert.ok(operation.action === 'mysql.query' || operation.action === 'clickhouse.query')
    assert.ok(!operation.sql.includes(options.text))
    assert.match(operation.sql, /LIMIT 51$/)
    assert.equal(operation.limit, 50)
    const policy = kind === 'sqlite' ? inspectSqliteSql(operation.sql) : kind === 'clickhouse' ? inspectClickHouseSql(operation.sql) : inspectSql(operation.sql, false)
    assert.equal(policy.mode, 'read')
    if (operation.action === 'mysql.query') assert.deepEqual(operation.parameters, [options.text, options.text])
    else assert.deepEqual(operation.parameters, { search: options.text })
  }
  for (const kind of ['mysql', 'mariadb'] as const) assert.throws(() => compileDataSearch(kind, target('has\\slash'), options), /反斜杠/)
  const ch = compileDataSearch('clickhouse', target('has\\slash', ['a"\\b']), options)
  assert.ok(ch.action === 'clickhouse.query'); assert.equal(inspectClickHouseSql(ch.sql).mode, 'read')
})

test('SQLite executes literal exact/contains, empty and NULL semantics on hostile names and mixed storage classes', () => {
  const db = new DatabaseSync(':memory:')
  const table = 'x"; DROP TABLE survivor; --', column = 'va"lue\\._', quote = (value: string) => '"' + value.replaceAll('"', '""') + '"'
  db.exec('CREATE TABLE survivor(id INTEGER); CREATE TABLE ' + quote(table) + '(' + quote(column) + ', marker TEXT)')
  const insert = db.prepare('INSERT INTO ' + quote(table) + ' VALUES (?, ?)')
  const inputs: [string | number | bigint | Uint8Array | null, string][] = [
    ['A%_\\.*$', 'literal'], ['a%_\\.*$', 'case'], ['A%_\\.*$ ', 'space'], ['plain', 'plain'], ['', 'empty'],
    [null, 'null'], ['NULL', 'null-string'], [123n, 'number'], [1.25, 'real'], [new Uint8Array([65, 37, 95, 92]), 'binary'], ["' OR 1=1 --", 'injection'],
  ]
  for (const [value, marker] of inputs) insert.run(value, marker)
  function search(mode: DataSearchOptions['mode'], text: string): string[] {
    const operation = compileDataSearch('sqlite', target(table, [column, 'marker']), { mode, text, perObjectLimit: 50 })
    assert.ok(operation.action === 'mysql.query')
    assert.equal(inspectSqliteSql(operation.sql).mode, 'read')
    return db.prepare(operation.sql).all(...operation.parameters as string[]).map(row => String(row.marker))
  }
  try {
    assert.deepEqual(search('exact', 'A%_\\.*$'), ['literal'])
    assert.deepEqual(search('exact', 'A%_\\.*$ '), ['space'])
    assert.deepEqual(search('contains', '%_\\.*$'), ['literal', 'case', 'space'])
    assert.deepEqual(search('contains', '\\'), ['literal', 'case', 'space'])
    assert.deepEqual(search('exact', "' OR 1=1 --"), ['injection'])
    assert.deepEqual(search('exact', ''), ['empty'])
    assert.deepEqual(search('null', ''), ['null'])
    assert.deepEqual(search('exact', 'NULL'), ['null-string'])
    assert.deepEqual(search('exact', '123'), ['number'])
    assert.deepEqual(search('exact', '1.25'), ['real'])
    assert.equal(db.prepare('SELECT count(*) AS n FROM survivor').get()?.n, 0)
    const limit = compileDataSearch('sqlite', target(table, [column]), { mode: 'contains', text: '%', perObjectLimit: 1 })
    assert.ok(limit.action === 'mysql.query')
    assert.equal(db.prepare(limit.sql).all(...limit.parameters as string[]).length, 2, 'server-side limit includes only one extra row for truncation')
  } finally { db.close() }
})

test('MongoDB expressions keep top-level names and values literal, use scalar guards, and distinguish NULL from missing', () => {
  const selected = target('collection', ['$name.with.dot', '__proto__'])
  selected.node.kind = 'collection'
  for (const mode of ['exact', 'contains', 'null'] as const) {
    const operation = compileDataSearch('mongodb', selected, { mode, text: '$hostile.*%_', perObjectLimit: 23 })
    assert.equal(operation.action, 'mongo.find')
    if (operation.action !== 'mongo.find') throw Error('Unexpected operation')
    validateReadDocument(parseEjson(operation.filter, 'Filter'))
    assert.deepEqual(operation.settings, { maxTimeMS: 25000, batchSize: 24 })
    const filter = JSON.parse(operation.filter!)
    const clauses = filter.$expr.$or
    assert.deepEqual(clauses.map((clause: any) => clause.$let.vars.value.$getField), selected.fields.map(field => ({ field: { $literal: field }, input: '$$ROOT' })))
    if (mode === 'null') assert.deepEqual(clauses[0].$let.in, { $eq: [{ $type: '$$value' }, 'null'] })
    else {
      const conditional = clauses[0].$let.in.$cond
      assert.deepEqual(conditional[0].$in[1], ['string', 'int', 'long', 'double', 'decimal', 'bool', 'date', 'objectId'])
      const comparison = mode === 'exact' ? conditional[1].$and[0].$eq[0].$indexOfCP : conditional[1].$gte[0].$indexOfCP
      assert.deepEqual(comparison[1], { $literal: '$hostile.*%_' })
      if (mode === 'exact') assert.deepEqual(conditional[1].$and[1].$eq[1], [...'$hostile.*%_'].length)
      assert.equal(conditional[2], false)
      assert.equal(operation.filter!.includes('$regex'), false)
    }
  }
})

test('field metadata excludes unsupported SQL values and retains SQLite runtime-polymorphic columns', () => {
  const rows = ['varchar(255)', 'decimal(65,30)', 'json', 'blob', 'bit(1)', 'geometry'].map((Type, index) => ({ Field: 'c' + index, Type }))
  assert.deepEqual(dataSearchFields('mysql', result(rows)).map(field => field.supported), [true, true, false, false, false, false])
  const ch = ['Nullable(LowCardinality(String))', 'UInt256', 'Decimal(38, 10)', 'DateTime64(3)', 'Array(String)', 'Tuple(x UInt8)', 'Map(String, String)', 'AggregateFunction(sum, UInt64)'].map((type, index) => ({ name: 'c' + index, type }))
  assert.deepEqual(dataSearchFields('clickhouse', result(ch)).map(field => field.supported), [true, true, true, true, false, false, false, false])
  assert.equal(dataSearchFields('sqlite', result([{ name: 'v', type: 'BLOB' }]))[0]?.supported, true, 'SQLite runtime typeof guard excludes blobs, not entire mixed columns')
})

test('data search validation rejects accidental match-all, malformed or unbounded scopes before issuing queries', async () => {
  assert.throws(() => validateDataSearch({ ...options, text: '' }), /非空/)
  assert.doesNotThrow(() => validateDataSearch({ ...options, mode: 'exact', text: '' }))
  assert.throws(() => validateDataSearch({ ...options, text: '中'.repeat(1366) }), /4096/)
  for (const limit of [0, 501, 1.5, NaN, Infinity]) assert.throws(() => validateDataSearch({ ...options, perObjectLimit: limit }), /1–500/)
  for (const fields of [[], ['same', 'same'], Array.from({ length: 51 }, (_, i) => 'c' + i), ['has\0nul']]) {
    assert.throws(() => compileDataSearch('mysql', target('table', fields), options), /DATA_SEARCH/)
  }
  let queries = 0
  const execute = async () => { queries++; return result([]) }
  await assert.rejects(runDataSearch('mysql', [], options, { execute }), /1–100/)
  await assert.rejects(runDataSearch('mysql', [target(), target()], options, { execute }), /1–100/)
  await assert.rejects(runDataSearch('mysql', [target('ok'), target('bad', [])], options, { execute }), /1–50/)
  assert.equal(queries, 0)
})

test('the search runner continues after object errors, reports actual preview truncation, and preserves NULL/missing cells', async () => {
  const states: string[] = []
  const report = await runDataSearch('mysql', [target('denied'), target('allowed', ['value', 'other'])], options, {
    execute: async operation => {
      assert.ok(operation.action === 'mysql.query')
      if (operation.sql.includes('`denied`')) throw Error('ACCESS_DENIED: fixture')
      return result([{ value: 'NULL', other: '' }, { value: 'NULL' }], { columns: ['value', 'other'], nullCells: [[], [0]], truncated: true })
    }, progress: value => states.push(value.results.map(item => item.state).join(',')),
  })
  assert.equal(report.state, 'completed'); assert.equal(report.processed, 2); assert.equal(report.rowCount, 2)
  assert.deepEqual(report.results.map(item => item.state), ['failed', 'completed'])
  assert.equal(report.results[0]?.error, 'ACCESS_DENIED: fixture')
  assert.equal(report.results[1]?.truncated, true)
  assert.deepEqual(report.results[1]?.nullCells, [[], [0]])
  assert.deepEqual(report.results[1]?.missingCells, [[], [1]])
  assert.ok(states.includes('failed,running'))
})

test('cancellation discards an in-flight reply and prevents subsequent objects from starting', async () => {
  const abort = new AbortController()
  let finish!: (value: OperationResult) => void, queries = 0
  const run = runDataSearch('mysql', [target('one'), target('two')], options, {
    signal: abort.signal,
    execute: () => { queries++; return new Promise(resolve => { finish = resolve }) },
  })
  abort.abort(); finish(result([{ value: 'must not appear' }]))
  const report = await run
  assert.equal(queries, 1); assert.equal(report.state, 'cancelled'); assert.equal(report.rowCount, 0)
  assert.deepEqual(report.results.map(item => item.state), ['cancelled', 'cancelled'])
  const early = new AbortController(); early.abort()
  await runDataSearch('mysql', [target()], options, { signal: early.signal, execute: async () => { throw Error('Must never execute') } })
})

test('total row and byte budgets stop scheduling work and the request scope is snapshotted', async () => {
  const targets = [target('one'), target('two'), target('three')]
  let calls = 0
  const rows = Array.from({ length: 500 }, (_, i) => ({ value: String(i) }))
  const report = await runDataSearch('mysql', targets, { ...options, perObjectLimit: 500 }, {
    execute: async () => { calls++; targets[1]!.fields.push('changed-mid-run'); return result(rows, { truncated: true }) },
  })
  assert.equal(calls, 2); assert.equal(report.rowCount, DATA_SEARCH_MAX_ROWS); assert.equal(report.state, 'limited')
  assert.equal(report.results[2]?.state, 'limited'); assert.deepEqual(report.results[1]?.columns, ['value'])
  const wide = Array.from({ length: 50 }, (_, i) => 'field' + i), longRow = Object.fromEntries(wide.map(field => [field, '中'.repeat(1500)]))
  const bounded = await runDataSearch('mysql', [target('large', wide), target('later')], { ...options, perObjectLimit: 500 }, { execute: async () => result(Array.from({ length: 500 }, () => longRow)) })
  assert.equal(bounded.state, 'limited'); assert.equal(bounded.results[1]?.state, 'limited')
  assert.equal(bounded.results[0]?.valuesTruncated, true)
  assert.ok(Buffer.byteLength(JSON.stringify(bounded.results[0]!.rows), 'utf8') <= DATA_SEARCH_MAX_BYTES + 1000)
  assert.equal(bounded.results[0]?.rows[0]?.field0.length, 1000)
})

test('Mongo canonical documents preserve exact selected names beyond the grid window and distinguish null from a NULL string', async () => {
  const selected = target('docs', ['a.b', '$literal', '__proto__', 'missing']); selected.node.kind = 'collection'
  const document = '{"a.b":null,"$literal":"NULL","__proto__":{"$numberLong":"9223372036854775807"}}'
  const report = await runDataSearch('mongodb', [selected], options, { execute: async () => result([{}], { documents: [document], columns: [] }) })
  assert.deepEqual(report.results[0]?.nullCells, [[0]])
  assert.deepEqual(report.results[0]?.missingCells, [[3]])
  assert.equal(report.results[0]?.rows[0]?.['$literal'], 'NULL')
  assert.equal(report.results[0]?.rows[0]?.['__proto__'], '{"$numberLong":"9223372036854775807"}')
  assert.equal(Object.getPrototypeOf(report.results[0]?.rows[0]), null)
})
