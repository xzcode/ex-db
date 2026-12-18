import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import mysql from 'mysql2/promise'
import { MongoClient } from 'mongodb'
import Redis from 'ioredis'
import { createClient } from '@clickhouse/client'
import { MysqlOperations } from '../src/main/operations/mysql'
import { MongoOperations } from '../src/main/operations/mongodb'
import { RedisOperations } from '../src/main/operations/redis'
import { ClickHouseOperations } from '../src/main/operations/clickhouse'
import type { ServerActivityOperation, ServerActivitySnapshot } from '../src/shared/server-activity'

// Explicit opt-in and loopback URLs are mandatory. Only clients/queries created
// inside these fixtures may be selected for termination.
const enabled = process.env.DB_EX_ACTIVITY_NATIVE === '1'
const read = { writable: false, confirmed: false }, write = { writable: true, confirmed: true }
function fixtureUrl(name: string) {
  const value = process.env[name]!, parsed = new URL(value)
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname), 'Activity fixtures require an isolated loopback server')
  return value
}
function termination(snapshot: ServerActivitySnapshot, id: string, mode: 'query' | 'connection'): ServerActivityOperation {
  const selected = snapshot.rows.find(row => row.id === id)
  assert(selected, 'Fixture target is visible in the native activity snapshot')
  return { action: 'server.activityTerminate', engine: snapshot.engine, scope: snapshot.scope, ...(snapshot.node ? { node: snapshot.node } : {}), target: { id, revision: selected.revision }, mode, typedId: id, confirmed: true }
}
async function waitForPage(load: () => Promise<ServerActivitySnapshot>, ready: (page: ServerActivitySnapshot) => boolean) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const page = await load()
    if (ready(page)) return page
    await delay(75)
  }
  assert.fail('Fixture target did not reach its expected native activity state')
}

for (const kind of ['mysql', 'mariadb'] as const) {
  const key = kind === 'mysql' ? 'MYSQL_URL' : 'MARIADB_URL'
  test('B11 real ' + kind + ' activity: cancel fixture query, retain connection, disconnect fixture client and protect observer', { skip: !enabled || !process.env[key], timeout: 60000 }, async () => {
    const uri = fixtureUrl(key)
    const options = { uri, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false }
    const observer = await mysql.createConnection(options), target = await mysql.createConnection(options), ops = new MysqlOperations(observer, kind)
    const load = async () => (await ops.execute({ action: 'server.activityList', engine: kind }, read)).serverActivity!
    try {
      const id = String(target.threadId)
      const started = performance.now()
      const pending = target.query("SELECT SLEEP(20) AS delay_value, 'b11-sensitive-literal' AS fixture_value").then(
        ([rows]) => ({ sleepValue: Number((rows as { delay_value: unknown }[])[0]?.delay_value), errorCode: undefined as number | undefined }),
        error => ({ sleepValue: undefined as number | undefined, errorCode: Number(error.errno) }),
      )
      const page = await waitForPage(load, snapshot => snapshot.rows.some(row => row.id === id && row.canQuery && row.statement.includes('SLEEP')))
      assert.equal(JSON.stringify(page).includes('b11-sensitive-literal'), false)
      await assert.rejects(ops.execute(termination(page, id, 'query'), read), /READ_ONLY/)
      const ownId = page.currentId!
      assert(page.rows.find(row => row.id === ownId)?.protection === 'current')
      await assert.rejects(ops.execute(termination(page, ownId, 'connection'), write), /protected/)
      assert.equal((await ops.execute(termination(page, id, 'query'), write)).serverActivityOutcome?.state, 'submitted')
      const interrupted = await pending
      // Native SLEEP can acknowledge interruption as result 1 instead of 1317.
      // Ordinary completion returns 0 and must never satisfy this assertion.
      assert(interrupted.sleepValue === 1 || interrupted.errorCode === 1317, 'Fixture query must report native interruption (SLEEP=1 or ER_QUERY_INTERRUPTED)')
      assert(performance.now() - started < 20000, 'Fixture query must stop before its natural 20-second duration')
      const [pong] = await target.query('SELECT 1 AS alive')
      assert.equal(String((pong as { alive: string | number }[])[0]?.alive), '1')
      const idle = await waitForPage(load, snapshot => snapshot.rows.some(row => row.id === id && row.command === 'Sleep'))
      assert.equal((await ops.execute(termination(idle, id, 'connection'), write)).serverActivityOutcome?.state, 'submitted')
      await assert.rejects(target.query('SELECT 1'))
      const gone = await waitForPage(load, snapshot => !snapshot.rows.some(row => row.id === id))
      assert.equal(gone.currentId, ownId)
    } finally {
      await target.end().catch(() => {}); await observer.end().catch(() => {})
    }
  })
}

test('B11 real Redis activity terminates only the created client with native ID and SKIPME protection', { skip: !enabled || !process.env.REDIS_URL, timeout: 30000 }, async () => {
  const url = fixtureUrl('REDIS_URL'), options = { retryStrategy: () => null, maxRetriesPerRequest: 0, autoResubscribe: false, autoResendUnfulfilledCommands: false }
  const observer = new Redis(url, options), target = new Redis(url, options), ops = new RedisOperations(observer)
  observer.on('error', () => {}); target.on('error', () => {})
  try {
    await observer.ping(); await target.ping()
    const id = String(await target.call('CLIENT', 'ID'))
    const page = (await ops.execute({ action: 'server.activityList', engine: 'redis' }, read)).serverActivity!
    assert(page.rows.some(row => row.id === id && row.canConnection))
    await assert.rejects(ops.execute(termination(page, page.currentId!, 'connection'), write), /protected/)
    await assert.rejects(ops.execute(termination(page, id, 'connection'), { writable: true, confirmed: false }), /CONFIRMATION_REQUIRED/)
    assert.equal((await ops.execute(termination(page, id, 'connection'), write)).serverActivityOutcome?.state, 'submitted')
    await waitForPage(async () => (await ops.execute({ action: 'server.activityList', engine: 'redis', node: page.node }, read)).serverActivity!, next => !next.rows.some(row => row.id === id))
    assert.equal(await observer.ping(), 'PONG')
  } finally { observer.disconnect(); target.disconnect() }
})

test('B11 real MongoDB currentOp and killOp cancel a bounded fixture query without returning command documents', { skip: !enabled || !process.env.MONGODB_URL, timeout: 45000 }, async () => {
  const url = fixtureUrl('MONGODB_URL'), observer = await new MongoClient(url, { appName: 'ex-db-b11-activity-observer' }).connect(), target = await new MongoClient(url, { appName: 'ex-db-b11-activity-target' }).connect()
  const database = 'dbex_activity_' + randomUUID().replace(/-/g, '').slice(0, 12), ops = new MongoOperations(observer)
  const load = async () => (await ops.execute({ action: 'server.activityList', engine: 'mongodb' }, read)).serverActivity!
  let running: Promise<{ completed: boolean }> | undefined
  try {
    await target.db(database).collection('items').insertOne({ privateValue: 'b11-sensitive-document' })
    // Server-side JS is confined to this disposable fixture to keep one bounded
    // query visible long enough to verify the native cancellation path.
    running = target.db(database).collection('items').find({ $where: 'function(){const start=Date.now();while(Date.now()-start<20000){};return true;}' }, { maxTimeMS: 22000, comment: 'b11-sensitive-query-comment' }).toArray().then(() => ({ completed: true }), () => ({ completed: false }))
    const page = await waitForPage(load, value => value.rows.some(row => row.database === database + '.items' && row.command === 'find' && row.canQuery))
    assert.equal(JSON.stringify(page).includes('b11-sensitive'), false)
    assert.equal(JSON.stringify(page).includes('$where'), false)
    const fixture = page.rows.find(row => row.database === database + '.items' && row.command === 'find')!
    const request = termination(page, fixture.id, 'query')
    await assert.rejects(ops.execute(request, read), /READ_ONLY/)
    assert.equal((await ops.execute(request, write)).serverActivityOutcome?.state, 'submitted')
    assert.equal((await running).completed, false)
    await waitForPage(load, next => !next.rows.some(row => row.id === fixture.id))
    assert.equal(await observer.db(database).collection('items').countDocuments(), 1)
  } finally {
    if (running) await running
    await observer.db(database).dropDatabase().catch(() => {})
    await target.close(); await observer.close()
  }
})

test('B11 real ClickHouse system.processes native cancellation preserves the selected query identity', { skip: !enabled || !process.env.CLICKHOUSE_URL, timeout: 45000 }, async () => {
  const url = new URL(fixtureUrl('CLICKHOUSE_URL'))
  const options = { url: url.origin, username: decodeURIComponent(url.username) || process.env.CLICKHOUSE_USER || 'default', password: decodeURIComponent(url.password) || process.env.CLICKHOUSE_PASSWORD || '', request_timeout: 30000 }
  const observer = createClient(options), target = createClient(options), ops = new ClickHouseOperations(observer, database => createClient({ ...options, database }))
  const id = 'exdb-b11-' + randomUUID(), load = async () => (await ops.execute({ action: 'server.activityList', engine: 'clickhouse' }, read)).serverActivity!
  const expectedRows = 400
  let running: Promise<{ body: string; errorCode?: number }> | undefined
  try {
    const started = performance.now()
    running = (async () => {
      const result = await target.query({ query: "SELECT number AS fixture_row, sleepEachRow(0.05) AS delay_value, 'b11-sensitive-literal' AS fixture_value FROM numbers(400)", query_id: id, format: 'JSONEachRow', clickhouse_settings: { max_block_size: '1', max_execution_time: '25' } })
      return { body: await result.text() }
    })().catch(error => ({ body: '', errorCode: Number(error.code) }))
    const page = await waitForPage(load, value => value.rows.some(row => row.id === id && row.canQuery))
    assert.equal(JSON.stringify(page).includes('b11-sensitive-literal'), false)
    await assert.rejects(ops.execute(termination(page, id, 'query'), read), /READ_ONLY/)
    assert.equal((await ops.execute(termination(page, id, 'query'), write)).serverActivityOutcome?.state, 'submitted')
    const response = await running
    // Once HTTP headers have been sent, ClickHouse may append a native error to
    // the response body rather than rejecting the transport's text() promise.
    // A cleanly ended partial response is also possible when a pipeline stops.
    const lines = response.body.split('\n').filter(line => line.trim())
    const rows: number[] = []
    let nativeError = response.errorCode
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]!
      if (!line.trimStart().startsWith('{')) {
        const tail = lines.slice(index).join('\n'), code = /^Code:\s*(\d+)\.\s*DB::Exception\b/.exec(tail)
        assert(code, 'An incomplete native response must identify its server error')
        nativeError = Number(code[1]); break
      }
      const row = JSON.parse(line) as { fixture_row?: unknown; delay_value?: unknown; exception?: unknown }
      if (Object.hasOwn(row, 'exception')) {
        assert.equal(typeof row.exception, 'string')
        const code = /^Code:\s*(\d+)\.\s*DB::Exception\b/.exec(String(row.exception))
        assert(code, 'A JSON native exception must identify its server error')
        assert.equal(index, lines.length - 1, 'The native exception must end the result stream')
        nativeError = Number(code[1]); break
      }
      const number = Number(row.fixture_row)
      assert(Number.isInteger(number) && number >= 0 && number < expectedRows, 'The response must contain only valid fixture rows')
      assert.equal(Number(row.delay_value), 0)
      rows.push(number)
    }
    if (nativeError !== undefined) assert([394, 735].includes(nativeError), 'The only accepted native error is QUERY_WAS_CANCELLED or QUERY_WAS_CANCELLED_BY_CLIENT')
    assert.equal(new Set(rows).size, rows.length, 'Fixture result rows must be unique')
    assert(rows.length < expectedRows, 'Native termination must prevent the complete 400-row result')
    assert(performance.now() - started < 20000, 'Fixture query must stop before its natural 20-second duration')
    await waitForPage(load, value => !value.rows.some(row => row.id === id))
    const alive = await observer.query({ query: 'SELECT 1 AS alive', format: 'JSONEachRow' })
    assert.equal((await alive.json<{ alive: number }>())[0]?.alive, 1)
  } finally {
    // Scope cleanup to the fixture's random query ID if an assertion interrupted it.
    await observer.command({ query: 'KILL QUERY WHERE query_id={id:String} ASYNC', query_params: { id } }).catch(() => {})
    if (running) await running
    await target.close(); await observer.close()
  }
})
