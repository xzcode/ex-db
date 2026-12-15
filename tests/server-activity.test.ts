import test from 'node:test'
import assert from 'node:assert/strict'
import { ObjectId } from 'mongodb'
import { activityId, activityWrites, normalizeServerActivity, redactActivitySql, serverActivityPreview, type ServerActivityOperation, type ServerActivitySnapshot } from '../src/shared/server-activity'
import { executeMysqlActivity, executeMongoActivity, executeRedisActivity, executeClickHouseActivity, type MysqlActivityDriver, type MongoActivityDriver, type RedisActivityDriver, type ClickHouseActivityDriver } from '../src/main/operations/server-activity'
import { adapterAllowsAction, adapterOperationWrites } from '../src/main/connections/adapters'
import { inspectClickHouseSql } from '../src/main/operations/clickhouse-policy'
import type { OperationResult, SqlRow } from '../src/shared/types'

const read = { writable: false, confirmed: false }, write = { writable: true, confirmed: true }
const hash = 'a'.repeat(64)
const list = (engine: 'mysql' | 'mariadb' | 'mongodb' | 'redis' | 'clickhouse'): ServerActivityOperation => ({ action: 'server.activityList', engine })
function terminate(page: ServerActivitySnapshot, id: string, mode: 'query' | 'connection' = 'query'): ServerActivityOperation {
  const row = page.rows.find(value => value.id === id)!
  return { action: 'server.activityTerminate', engine: page.engine, ...(page.node ? { node: page.node } : {}), scope: page.scope, target: { id, revision: row.revision }, mode, typedId: id, confirmed: true }
}
const grid = (rawRows: SqlRow[]): OperationResult => ({ columns: Object.keys(rawRows[0] || {}), rows: [], rawRows })

test('B11 server activity has typed bounded native requests and independent write permissions', () => {
  assert.deepEqual(normalizeServerActivity(list('mysql')), { action: 'server.activityList', engine: 'mysql', limit: 100, offset: 0 })
  const op = { action: 'server.activityTerminate', engine: 'mysql', scope: hash, target: { id: '18446744073709551615', revision: hash }, mode: 'query', typedId: '18446744073709551615', confirmed: true } as const
  assert.equal(activityWrites(op), true)
  assert.match(serverActivityPreview(op), /KILL QUERY 18446744073709551615/)
  for (const engine of ['mysql', 'mariadb', 'mongodb', 'redis', 'clickhouse'] as const) {
    assert(adapterAllowsAction(engine, 'server.activityList'))
    assert(adapterAllowsAction(engine, 'server.activityTerminate'))
    assert.equal(adapterOperationWrites(engine, list(engine), false), false)
  }
  assert.equal(adapterAllowsAction('sqlite', 'server.activityList'), false)
  assert.equal(adapterOperationWrites('mysql', op, false), true)
  assert.throws(() => inspectClickHouseSql('KILL QUERY WHERE 1'), /SQL_POLICY/)
  for (const invalid of [
    { ...op, target: { ...op.target, id: '9; KILL 1' }, typedId: '9; KILL 1' },
    { ...op, typedId: 'wrong' }, { ...op, scope: 'missing' }, { ...op, engine: 'sqlite' },
    { ...op, engine: 'redis', node: '127.0.0.1:6379' }, { ...op, engine: 'redis', mode: 'connection' },
    { ...op, engine: 'mongodb', mode: 'connection' }, { ...op, node: 'unexpected' },
    { ...list('mysql'), limit: 201 }, { ...list('mysql'), offset: -1 }, { ...list('mysql'), limit: 1.5 },
  ]) assert.throws(() => normalizeServerActivity(invalid), /SERVER_ACTIVITY/)
  assert.throws(() => activityId('mongodb', '9007199254740992'), /SERVER_ACTIVITY/)
  assert.throws(() => activityId('mysql', '18446744073709551616'), /SERVER_ACTIVITY/)
})

test('B11 activity SQL previews remove literals, comments, credentials, URLs and heredocs', () => {
  const input = `SELECT 'private-value', "other-private", \`private-identifier\`, 782199, 0xdeadbeef FROM items WHERE id=42 /* hidden-comment */ -- hidden-line\nAND email='name@example.test'`
  const redacted = redactActivitySql(input)
  assert.equal(redacted, 'SELECT ?, ?, ?, ?, ? FROM items WHERE id=? AND email=?')
  for (const value of ["ALTER USER app IDENTIFIED BY 'secret-value'", "SELECT * FROM url('https://private.example')", 'SELECT $$hidden-heredoc$$', 'SELECT $tag$hidden-heredoc$tag$', 'SELECT token FROM sessions', 'x'.repeat(4097)]) assert.equal(redactActivitySql(value), '')
  assert.equal(redactActivitySql("SELECT 'unterminated-private"), 'SELECT ?')
  assert.equal(redactActivitySql("SELECT 'back\\'slash-private', 'two''quotes-private'"), 'SELECT ?, ?')
  assert.equal(redactActivitySql(null), '')
  assert.equal(redactActivitySql('SELECT 1 /* outer /* nested */ private-comment */'), 'SELECT ?')
})

function mysqlFixture() {
  const calls: { sql: string; params: string[]; prepared: boolean }[] = []
  let currentId = '7', statementHash = hash, gone = false, failKill = false
  const clientRow = (id = '42'): SqlRow => ({ id, user: 'app', host: '127.0.0.1:43112', db: 'fixture', command: 'Query', seconds: 4, state: 'User sleep', statement: "SELECT SLEEP(12), 'fixture-sensitive'", statement_hash: statementHash })
  const driver: MysqlActivityDriver = { transactionActive: false, query: async (sql, params, _limit, prepared) => {
    calls.push({ sql, params, prepared })
    if (sql.startsWith('SELECT CAST(CONNECTION_ID')) return { rows: [{ current_id: currentId, server_host: 'fixture', server_port: '3306', server_id: '1', version: '8.4', server_uuid: 'fixture-server' }] }
    if (sql.startsWith('KILL ')) { if (failKill) throw Object.assign(Error('fixture-sensitive must not escape'), { code: 'ER_UNKNOWN_THREAD_ID' }); return { rows: [] } }
    if (sql.includes('WHERE ID=?')) return { rows: gone ? [] : [params[0] === '9' ? { ...clientRow('9'), user: 'system user', host: '', command: 'Daemon' } : clientRow(params[0])] }
    return { rows: [clientRow('7'), { ...clientRow('9'), user: 'system user', host: '', command: 'Daemon' }, clientRow()] }
  } }
  return { calls, driver, setHash: (value: string) => { statementHash = value }, setCurrent: (value: string) => { currentId = value }, setGone: () => { gone = true }, setFailure: () => { failKill = true } }
}

test('B11 MySQL native snapshots protect self/system, redact data and precisely target query/connection', async () => {
  const f = mysqlFixture()
  const page = (await executeMysqlActivity('mysql', list('mysql'), read, f.driver)).serverActivity!
  assert.equal(page.rows[0]?.protection, 'current')
  assert.equal(page.rows[1]?.protection, 'system')
  assert.equal(page.rows[2]?.statement, 'SELECT SLEEP(?), ?')
  assert.equal(JSON.stringify(page).includes('fixture-sensitive'), false)
  await assert.rejects(executeMysqlActivity('mysql', terminate(page, '7'), write, f.driver), /protected/)
  await assert.rejects(executeMysqlActivity('mysql', terminate(page, '9'), write, f.driver), /protected/)
  assert.equal((await executeMysqlActivity('mysql', terminate(page, '42'), write, f.driver)).serverActivityOutcome?.state, 'submitted')
  assert.deepEqual(f.calls.at(-1), { sql: 'KILL QUERY 42', params: [], prepared: false })
  assert(f.calls.some(call => call.sql.includes('WHERE ID=?') && call.params[0] === '42'))
  assert.equal((await executeMysqlActivity('mysql', terminate(page, '42', 'connection'), write, f.driver)).serverActivityOutcome?.state, 'submitted')
  assert.equal(f.calls.at(-1)?.sql, 'KILL CONNECTION 42')
})

test('B11 MySQL termination refuses unconfirmed, readonly, transactional, changed or disconnected identities', async () => {
  const f = mysqlFixture(), page = (await executeMysqlActivity('mysql', list('mysql'), read, f.driver)).serverActivity!, op = terminate(page, '42')
  await assert.rejects(executeMysqlActivity('mysql', op, read, f.driver), /READ_ONLY/)
  await assert.rejects(executeMysqlActivity('mysql', op, { writable: true, confirmed: false }, f.driver), /CONFIRMATION_REQUIRED/)
  f.driver.transactionActive = true
  await assert.rejects(executeMysqlActivity('mysql', op, write, f.driver), /TRANSACTION_ACTIVE/)
  f.driver.transactionActive = false; f.setHash('b'.repeat(64))
  await assert.rejects(executeMysqlActivity('mysql', op, write, f.driver), /EDIT_CONFLICT/)
  f.setHash(hash); f.setCurrent('8')
  await assert.rejects(executeMysqlActivity('mysql', op, write, f.driver), /EDIT_CONFLICT/)
  assert.equal(f.calls.some(call => call.sql.startsWith('KILL ')), false)
  f.setCurrent('7'); f.setGone()
  assert.equal((await executeMysqlActivity('mysql', op, write, f.driver)).serverActivityOutcome?.state, 'gone')
  assert.equal(f.calls.some(call => call.sql.startsWith('KILL ')), false)
})

test('B11 native termination errors are uncertain and do not expose driver query text or retry', async () => {
  const f = mysqlFixture(), page = (await executeMysqlActivity('mysql', list('mysql'), read, f.driver)).serverActivity!
  f.setFailure()
  await assert.rejects(executeMysqlActivity('mysql', terminate(page, '42'), write, f.driver), error => {
    assert.match(String(error), /SERVER_ACTIVITY_UNCERTAIN/); assert.equal(String(error).includes('fixture-sensitive'), false); return true
  })
  assert.equal(f.calls.filter(call => call.sql.startsWith('KILL ')).length, 1)
})

test('B11 MariaDB uses its own native identity without a MySQL-only server_uuid variable', async () => {
  const f = mysqlFixture(), page = (await executeMysqlActivity('mariadb', list('mariadb'), read, f.driver)).serverActivity!
  assert.equal(page.engine, 'mariadb')
  assert.equal(f.calls[0]?.sql.includes('@@server_uuid'), false)
  await assert.rejects(executeMysqlActivity('mysql', list('mariadb'), read, f.driver), /engine/)
})

function redisFixture() {
  const calls: string[][] = []
  let runId = 'a'.repeat(40), address = '127.0.0.1:45002', ownId = 7, missing = false
  const line = (id: string, flags = 'N') => `id=${id} addr=${id === '42' ? address : '127.0.0.1:45000'} laddr=127.0.0.1:6379 fd=${id} name=private-name age=12 idle=0 flags=${flags} db=0 cmd=ping user=default tot-mem=19480 unknown-future-field=ignored\n`
  const driver: RedisActivityDriver = { node: '127.0.0.1:6379', call: async (...args) => {
    calls.push(args)
    if (args[0] === 'INFO') return Buffer.from(`redis_version:7.4.0\r\nrun_id:${runId}\r\n`)
    if (args[1] === 'ID') return ownId
    if (args[1] === 'KILL') return 1
    return Buffer.from(args[2] === 'ID' ? missing ? '' : line(args[3]!) : line('7') + line('9', 'S') + line('42'))
  } }
  return { calls, driver, changeIdentity: () => { address = '127.0.0.1:45003' }, failover: () => { runId = 'b'.repeat(40) }, reconnect: () => { ownId++ }, gone: () => { missing = true } }
}

test('B11 Redis parses native bounded CLIENT LIST and kills exactly one normal client on its node', async () => {
  const f = redisFixture(), page = (await executeRedisActivity(list('redis'), read, f.driver)).serverActivity!
  assert.equal(page.currentId, '7'); assert.equal(page.node, f.driver.node)
  assert.equal(page.rows[0]?.protection, 'current'); assert.equal(page.rows[1]?.protection, 'system')
  assert.equal(JSON.stringify(page).includes('private-name'), false)
  assert.equal((await executeRedisActivity(terminate(page, '42', 'connection'), write, f.driver)).serverActivityOutcome?.state, 'submitted')
  assert.deepEqual(f.calls.at(-1), ['CLIENT', 'KILL', 'ID', '42', 'TYPE', 'NORMAL', 'SKIPME', 'YES'])
  await assert.rejects(executeRedisActivity(terminate(page, '7', 'connection'), write, f.driver), /protected/)
  f.changeIdentity()
  await assert.rejects(executeRedisActivity(terminate(page, '42', 'connection'), write, f.driver), /EDIT_CONFLICT/)
  await assert.rejects(executeRedisActivity({ ...terminate(page, '42', 'connection'), node: 'other:6379' }, write, f.driver), /EDIT_CONFLICT/)
})

test('B11 Redis rejects failover/reconnect snapshots and absent targets need no kill', async () => {
  for (const change of ['failover', 'reconnect', 'gone'] as const) {
    const f = redisFixture(), page = (await executeRedisActivity(list('redis'), read, f.driver)).serverActivity!
    f[change]()
    if (change === 'gone') assert.equal((await executeRedisActivity(terminate(page, '42', 'connection'), write, f.driver)).serverActivityOutcome?.state, 'gone')
    else await assert.rejects(executeRedisActivity(terminate(page, '42', 'connection'), write, f.driver), /EDIT_CONFLICT/)
    assert.equal(f.calls.some(call => call[1] === 'KILL'), false)
  }
})

test('B11 Redis distinguishes an absent client from a native kill that matched no eligible target', async () => {
  const f = redisFixture(), call = f.driver.call
  f.driver.call = (...args) => args[1] === 'KILL' ? Promise.resolve(0) : call(...args)
  const page = (await executeRedisActivity(list('redis'), read, f.driver)).serverActivity!
  const result = await executeRedisActivity(terminate(page, '42', 'connection'), write, f.driver)
  assert.equal(result.serverActivityOutcome?.state, 'not-matched')
  assert.equal(result.message?.includes('no termination command was sent'), false)
})

function mongoFixture() {
  const commands: Record<string, unknown>[] = [], pipelines: Record<string, unknown>[][] = []
  let process = '64b000000000000000000001', allUsersDenied = false, changed = false
  const doc = (system = false) => ({ opid: 42, type: 'op', op: 'query', active: true, client: system ? '' : '127.0.0.1:45004', connectionId: 42, ns: 'fixture.items', desc: 'conn42', secs_running: 5, effectiveUsers: [{ db: 'admin', user: 'app' }], commandName: changed ? 'update' : 'find' })
  const driver: MongoActivityDriver = { command: async command => {
    commands.push(command)
    return command.hello ? { ok: 1, topologyVersion: { processId: new ObjectId(process) } } : { ok: 1 }
  }, aggregate: async pipeline => {
    pipelines.push(pipeline)
    if (allUsersDenied && pipeline[0]?.$currentOp.allUsers) throw Object.assign(Error('private-native-message'), { code: 13 })
    return [doc()]
  } }
  return { driver, commands, pipelines, currentOnly: () => { allUsersDenied = true }, restart: () => { process = '64b000000000000000000002' }, change: () => { changed = true }, doc }
}

test('B11 MongoDB currentOp projection excludes documents and fallback respects native current-user visibility', async () => {
  const f = mongoFixture(); f.currentOnly()
  const page = (await executeMongoActivity(list('mongodb'), read, f.driver)).serverActivity!
  assert.equal(page.visibility, 'currentUser'); assert.equal(page.rows[0]?.command, 'find'); assert.equal(page.rows[0]?.statement, '')
  const projection = f.pipelines[0]?.[2]?.$project as Record<string, unknown>
  assert.equal(projection.command, undefined); assert.equal(projection.query, undefined)
  assert.equal((f.pipelines[0]?.[0]?.$currentOp as Record<string, unknown>).localOps, true)
  assert.match(JSON.stringify(f.pipelines[0]?.[1]), /exdb-activity-/)
  assert.equal((await executeMongoActivity(terminate(page, '42'), write, f.driver)).serverActivityOutcome?.state, 'submitted')
  assert.deepEqual(f.commands.at(-1), { killOp: 1, op: 42 })
})

test('B11 MongoDB local process restart, changed commands and system operations are protected', async () => {
  for (const change of ['restart', 'change'] as const) {
    const f = mongoFixture(), page = (await executeMongoActivity(list('mongodb'), read, f.driver)).serverActivity!
    f[change](); await assert.rejects(executeMongoActivity(terminate(page, '42'), write, f.driver), /EDIT_CONFLICT/)
    assert.equal(f.commands.some(command => command.killOp), false)
  }
  const f = mongoFixture(); f.driver.aggregate = async () => [f.doc(true)]
  const page = (await executeMongoActivity(list('mongodb'), read, f.driver)).serverActivity!
  assert.equal(page.rows[0]?.protection, 'system')
  await assert.rejects(executeMongoActivity(terminate(page, '42'), write, f.driver), /protected/)
})

test('B11 MongoDB routed replica-set activity remains inspectable but requires a fixed node for killOp', async () => {
  const f = mongoFixture(), command = f.driver.command
  f.driver.command = async input => ({ ...await command(input), ...(input.hello ? { setName: 'fixtureReplica', me: '127.0.0.1:27017' } : {}) })
  let page = (await executeMongoActivity(list('mongodb'), read, f.driver)).serverActivity!
  assert.equal(page.rows[0]?.canQuery, false)
  assert.equal(page.rows[0]?.protection, 'unsupported')
  await assert.rejects(executeMongoActivity(terminate(page, '42'), write, f.driver), /protected/)
  assert.equal(f.commands.some(value => value.killOp), false)
  f.driver.fixedEndpoint = true
  page = (await executeMongoActivity(list('mongodb'), read, f.driver)).serverActivity!
  assert.equal(page.rows[0]?.canQuery, true)
  assert.equal((await executeMongoActivity(terminate(page, '42'), write, f.driver)).serverActivityOutcome?.state, 'submitted')
})

test('B11 ClickHouse process cancellation keeps exact identity in native parameterized predicates', async () => {
  const calls: { sql: string; params: Record<string, unknown> }[] = []
  const maliciousId = "fixture' OR 1=1 --"
  let queryHash = hash
  const nativeRow = () => ({ observed_server_id: '12345678-1234-1234-1234-123456789012', query_id: maliciousId, user: 'app', address: '127.0.0.1', port: '45005', interface_id: 2, current_database: 'fixture', is_initial_query: 1, initial_query_id: maliciousId, elapsed: 6.25, memory_bytes: '4096', statement: "SELECT 'fixture-sensitive'", statement_hash: queryHash, is_cancelled: 0 })
  const driver: ClickHouseActivityDriver = { query: async sql => sql.includes('AS server_id') ? grid([{ server_id: '12345678-1234-1234-1234-123456789012', host: 'fixture', observer: 'app' }]) : grid([nativeRow()]), command: async (sql, params) => { calls.push({ sql, params }) } }
  const page = (await executeClickHouseActivity(list('clickhouse'), read, driver)).serverActivity!
  assert.equal(page.rows[0]?.statement, 'SELECT ?')
  assert.equal((await executeClickHouseActivity(terminate(page, maliciousId), write, driver)).serverActivityOutcome?.state, 'submitted')
  assert.equal(calls[0]?.sql.includes(maliciousId), false)
  assert.equal(calls[0]?.params.id, maliciousId)
  for (const predicate of ['query_id={id:String}', 'query_id != currentQueryID()', 'hex(SHA256(query))={hash:String}', 'is_initial_query=1', 'toString(serverUUID())={server:String}', 'ASYNC']) assert(calls[0]?.sql.includes(predicate))
  queryHash = 'b'.repeat(64)
  await assert.rejects(executeClickHouseActivity(terminate(page, maliciousId), write, driver), /EDIT_CONFLICT/)
  assert.equal(calls.length, 1)
})

test('B11 bounded activity pagination reports a continuation without loading an unbounded SQL result', async () => {
  const f = mysqlFixture(), page = (await executeMysqlActivity('mysql', { action: 'server.activityList', engine: 'mysql', limit: 2, offset: 10 }, read, f.driver)).serverActivity!
  assert.equal(page.rows.length, 2); assert.equal(page.nextOffset, 12); assert.equal(page.truncated, true)
  assert.match(f.calls.at(-1)!.sql, /LIMIT 3 OFFSET 10$/)
})
