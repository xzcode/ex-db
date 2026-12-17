import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { setTimeout as pause } from 'node:timers/promises'
import { SessionManager } from '../src/main/connections/manager'
import { createTransport } from '../src/main/connections/transport'
import { loadConnectionTls } from '../src/main/connections/tls-material'
import { newConnectionConfig } from '../src/shared/connection-form'
import { newBrowseFilter } from '../src/shared/browse-filter'
import { quoteExtendedIdentifier } from '../src/main/operations/extended-sql-policy'
import { ExtendedSqlMigrationEndpoint } from '../src/main/migration/extended-sql-endpoint'
import type { ConnectionConfig } from '../src/shared/types'

// An actual PostgreSQL fixture is required. Holding a private table lock makes
// cancellation deterministic without permitting pg_sleep in the SQL policy.
if (process.env.DBEX_NATIVE_KIND && process.env.DBEX_NATIVE_KIND !== 'postgresql') throw Error('This cancellation test requires an actual PostgreSQL fixture')
const supplied = process.env.DBEX_NATIVE_CONFIG_FILE ? readFileSync(process.env.DBEX_NATIVE_CONFIG_FILE, 'utf8') : process.env.DBEX_NATIVE_CONFIG
if (!supplied) throw Error('Set DBEX_NATIVE_CONFIG_FILE or DBEX_NATIVE_CONFIG for an isolated PostgreSQL database')
const config: ConnectionConfig = { ...newConnectionConfig('postgresql'), ...JSON.parse(supplied), kind: 'postgresql', name: 'B14 isolated cancellation fixture' }
const schema = config.sqlOptions?.schema || 'public'
const entity = 'dbex_b14_cancel_' + randomBytes(6).toString('hex')
const quote = (value: string) => quoteExtendedIdentifier('postgresql', value)
const target = quote(schema) + '.' + quote(entity)
const blockedSql = `SELECT ${quote('id')}, ${quote('note')} FROM ${target}`
const { Client } = createRequire(import.meta.url)('pg')
const manager = new SessionManager()
const transport = await createTransport({ ssh: config.ssh, proxy: config.proxy, timeoutMs: config.connectTimeoutMs })
const route = await transport.forward(config.host, config.port)
const material = await loadConnectionTls(config), identity = config.tls.servername || config.host
const locker = new Client({ host: route.host, port: route.port, user: config.username, password: config.password, database: config.database || 'postgres', application_name: 'EX DB B14 cancellation observer',
  connectionTimeoutMillis: config.connectTimeoutMs || 10000,
  ssl: config.tls.enabled ? { ...material, rejectUnauthorized: true, servername: isIP(identity) ? undefined : identity, checkServerIdentity: (_name: string, certificate: any) => checkServerIdentity(identity, certificate) } : false })
let sessionId: string | undefined, created = false, locking = false
let transferEndpoint: ExtendedSqlMigrationEndpoint | undefined
const transferController = new AbortController()
async function eventually(check: () => Promise<boolean>, label: string, milliseconds = 8000) {
  const end = Date.now() + milliseconds
  do { if (await check()) return; await pause(50) } while (Date.now() < end)
  throw Error('B14 cancellation assertion timed out: ' + label)
}
async function deadline<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('B14 query cancellation exceeded its deadline')), milliseconds) })]) }
  finally { clearTimeout(timer) }
}
const browse = () => manager.execute(sessionId!, { action: 'mysql.browse', database: schema, entity, filter: newBrowseFilter(), limit: 10 })
try {
  await locker.connect()
  await locker.query(`CREATE TABLE ${target} (${quote('id')} INTEGER PRIMARY KEY, ${quote('note')} TEXT NOT NULL)`)
  created = true
  await locker.query(`INSERT INTO ${target} VALUES ($1,$2)`, [1, 'original connection survives'])
  const session = await manager.connect(config); sessionId = session.id
  assert.equal((await browse()).rows[0]?.note, 'original connection survives')
  await locker.query('BEGIN'); locking = true
  await locker.query(`LOCK TABLE ${target} IN ACCESS EXCLUSIVE MODE`)
  const pending = manager.executeQuery(sessionId, { action: 'mysql.query', database: schema, sql: blockedSql })
    .then(result => ({ result, error: undefined }), error => ({ result: undefined, error: error as Error }))
  let blockedPid: number | undefined
  await eventually(async () => {
    // Statistics snapshots are retained for the locker transaction even though
    // normal table reads use READ COMMITTED. Refresh before observing a peer.
    await locker.query('SELECT pg_stat_clear_snapshot()')
    const active = await locker.query("SELECT pid FROM pg_stat_activity WHERE application_name='EX DB' AND wait_event_type='Lock' AND query=$1", [blockedSql])
    blockedPid = active.rows[0]?.pid
    return Number.isInteger(blockedPid)
  }, 'isolated query reaches a server lock wait')
  assert.equal(manager.cancelQuery(sessionId), true)
  const cancelled = await deadline(pending, 5000)
  assert.equal(cancelled.result, undefined)
  assert.match(cancelled.error?.message || '', /^CANCELLED:/)
  assert.equal(manager.info(sessionId).transaction, false)
  assert.equal((await manager.execute(sessionId, { action: 'mysql.query', sql: 'SELECT 1 AS still_connected' })).rows[0]?.still_connected, '1')
  await eventually(async () => {
    await locker.query('SELECT pg_stat_clear_snapshot()')
    return (await locker.query('SELECT 1 FROM pg_stat_activity WHERE pid=$1', [blockedPid])).rows.length === 0
  },
    'cancelled backend releases its transaction while the lock is still held', 5000)
  await locker.query('ROLLBACK'); locking = false
  assert.equal((await browse()).rows[0]?.note, 'original connection survives')
  assert.equal(manager.cancelQuery(sessionId), false)

  // The surviving original session still has working transaction rollback.
  await manager.setWriteAccess(sessionId, true)
  await manager.execute(sessionId, { action: 'mysql.begin', confirmed: true })
  await manager.execute(sessionId, { action: 'mysql.insert', database: schema, entity, values: { id: '2', note: 'must roll back' }, confirmed: true })
  assert.equal(manager.info(sessionId).transaction, true)
  await manager.setWriteAccess(sessionId, false)
  assert.equal(manager.info(sessionId).transaction, false)
  assert.deepEqual((await browse()).rows.map(row => row.id), ['1'])
  console.log('PostgreSQL native cancellation passed: lock wait cancelled, backend released, original browse and rollback preserved')

  transferEndpoint = await ExtendedSqlMigrationEndpoint.open(config, transferController.signal)
  await locker.query('BEGIN'); locking = true
  await locker.query(`LOCK TABLE ${target} IN ACCESS EXCLUSIVE MODE`)
  let transferDone = false, transferFailure: Error | undefined
  const transferring = (async () => {
    for await (const row of transferEndpoint!.fileRows(schema, entity)) void row
  })().then(() => { transferDone = true; return undefined }, error => { transferDone = true; transferFailure = error; return error as Error })
  let transferPid: number | undefined
  await eventually(async () => {
    if (transferDone) throw transferFailure || Error('Transfer unexpectedly finished while its table was locked')
    await locker.query('SELECT pg_stat_clear_snapshot()')
    // Native metadata can wait on the table before the SELECT itself; its
    // parameterized catalog query does not contain the literal object name.
    const active = await locker.query("SELECT pid FROM pg_stat_activity WHERE application_name='EX DB' AND wait_event_type='Lock' AND datname=current_database()")
    assert(active.rows.length <= 1)
    transferPid = active.rows[0]?.pid
    return Number.isInteger(transferPid)
  }, 'native transfer reaches a server lock wait')
  transferController.abort()
  assert.match((await deadline(transferring, 5000))?.message || '', /^(?:CANCELLED|SESSION_CLOSED):/)
  await transferEndpoint.close()
  await eventually(async () => {
    await locker.query('SELECT pg_stat_clear_snapshot()')
    return (await locker.query('SELECT 1 FROM pg_stat_activity WHERE pid=$1', [transferPid])).rows.length === 0
  }, 'cancelled transfer releases its server transaction before the blocking lock', 5000)
  await locker.query('ROLLBACK'); locking = false
  assert.equal((await browse()).rows[0]?.note, 'original connection survives')
  console.log('PostgreSQL native transfer cancellation passed: cancellation retained its authenticated route until the blocked backend was released')
} finally {
  if (locking) await locker.query('ROLLBACK').catch(() => {})
  await transferEndpoint?.close()
  await manager.closeAll()
  if (created) await locker.query('DROP TABLE ' + target)
  await locker.end().catch(() => {})
  await transport.close()
}
