import { createHash, randomUUID } from 'node:crypto'
import { TextDecoder } from 'node:util'
import type { Document } from 'mongodb'
import { activityId, activityMatches, normalizeServerActivity, redactActivitySql, type ServerActivityEngine, type ServerActivityOperation, type ServerActivityRow, type ServerActivitySnapshot, type ServerActivityOutcome } from '../../shared/server-activity'
import type { OperationResult, SqlRow } from '../../shared/types'
import { checkAborted, emptyResult, MAX_BYTES, requireWrite, type OperationContext } from './common'

type ActivityResult = OperationResult & { serverActivity?: ServerActivitySnapshot; serverActivityOutcome?: ServerActivityOutcome }
type List = Extract<ServerActivityOperation, { action: 'server.activityList' }>
type Terminate = Extract<ServerActivityOperation, { action: 'server.activityTerminate' }>
const bad = () => Error('SERVER_ACTIVITY: Native activity metadata is incomplete or exceeds the safe budget')
const stale = () => Error('EDIT_CONFLICT: Server activity has changed; refresh before trying again')
const protectedTarget = () => Error('SERVER_ACTIVITY: This observer, system task, or unsupported target is protected')
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const decoder = new TextDecoder('utf-8', { fatal: true })
function text(value: unknown, max = 4096): string {
  if (value === null || value === undefined) return ''
  const v = Buffer.isBuffer(value) ? decoder.decode(value) : value
  if (typeof v !== 'string' || Buffer.byteLength(v) > max || v.includes('\0')) throw bad()
  return v
}
function decimal(value: unknown): string {
  const v = typeof value === 'bigint' ? value.toString() : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : Buffer.isBuffer(value) ? decoder.decode(value) : value && typeof value === 'object' && '_bsontype' in value && value._bsontype === 'Long' ? String(value) : value
  if (typeof v !== 'string' || !/^(?:0|[1-9][0-9]{0,19})$/.test(v)) throw bad()
  return v
}
function seconds(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const n = Number(decimalOrFloat(value))
  if (!Number.isFinite(n) || n < 0) throw bad()
  return n
}
function decimalOrFloat(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return String(value)
  if (typeof value === 'string' && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return value
  return decimal(value)
}
const flag = (v: unknown) => v === true || v === 1 || v === '1'
function nativeCode(e: unknown): string { const x = e as { code?: unknown; codeName?: unknown }; return String(x?.codeName ?? x?.code ?? 'UNKNOWN').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) }
async function native<T>(ctx: OperationContext, task: () => Promise<T>, writing = false): Promise<T> {
  checkAborted(ctx.signal)
  try { return await task() }
  catch (e) {
    if (writing) throw Error('SERVER_ACTIVITY_UNCERTAIN: Native termination was not acknowledged (' + nativeCode(e) + '); refresh and do not retry automatically')
    checkAborted(ctx.signal)
    throw Error('SERVER_ACTIVITY: Native activity inspection failed (' + nativeCode(e) + '); check server permissions and version')
  }
}
function request(input: ServerActivityOperation, engine: ServerActivityEngine, ctx: OperationContext) {
  const op = normalizeServerActivity(input)
  if (!activityMatches(engine, op)) throw Error('SERVER_ACTIVITY: Activity engine does not match the connected server')
  if (op.action === 'server.activityTerminate') requireWrite(ctx)
  checkAborted(ctx.signal)
  return op
}
function snapshot(op: List, rows: ServerActivityRow[], scope: string, extra: Partial<Pick<ServerActivitySnapshot, 'node' | 'currentId' | 'visibility'>> = {}, driverTruncated = false): ActivityResult {
  const limit = op.limit!, offset = op.offset!, truncated = driverTruncated || rows.length > limit
  const page: ServerActivitySnapshot = { engine: op.engine, scope, observedAt: new Date().toISOString(), visibility: 'permitted', rows: rows.slice(0, limit), offset, truncated, ...(truncated ? { nextOffset: offset + Math.min(rows.length, limit) } : {}), ...extra }
  if (Buffer.byteLength(JSON.stringify(page)) > MAX_BYTES) throw bad()
  return { ...emptyResult(''), queryReadOnly: true, serverActivity: page }
}
function outcome(op: Terminate, state: ServerActivityOutcome['state'] = 'submitted'): ActivityResult {
  return { ...emptyResult(state === 'gone' ? 'Target is no longer active; no termination command was sent.' : state === 'not-matched' ? 'The native command terminated no matching eligible client. Refresh to inspect its current state.' : 'Termination request acknowledged. Refresh to inspect the current state; committed effects are not undone.'), serverActivityOutcome: { id: op.target.id, mode: op.mode, state } }
}
function verify(op: Terminate, row: ServerActivityRow, scope: string) {
  if (scope !== op.scope || row.id !== op.target.id || row.revision !== op.target.revision) throw stale()
  if (op.mode === 'query' ? !row.canQuery : !row.canConnection) throw protectedTarget()
}

export interface MysqlActivityDriver {
  transactionActive: boolean
  query(sql: string, parameters: string[], limit: number, prepared: boolean): Promise<{ rows: SqlRow[]; truncated?: boolean }>
}
const MYSQL_COLUMNS = 'CAST(ID AS CHAR) AS id,USER AS user,HOST AS host,DB AS db,COMMAND AS command,TIME AS seconds,STATE AS state,LEFT(INFO,4096) AS statement,SHA2(COALESCE(INFO,\'\'),256) AS statement_hash'
export async function executeMysqlActivity(kind: 'mysql' | 'mariadb', input: ServerActivityOperation, ctx: OperationContext, driver: MysqlActivityDriver): Promise<ActivityResult> {
  const op = request(input, kind, ctx)
  if (op.action === 'server.activityTerminate' && driver.transactionActive) throw Error('TRANSACTION_ACTIVE: Finish the current transaction before terminating server activity')
  const query = async (sql: string, params: string[] = [], limit = 201, prepared = true) => native(ctx, () => driver.query(sql, params, limit, prepared))
  const identity = await query('SELECT CAST(CONNECTION_ID() AS CHAR) AS current_id,@@hostname AS server_host,CAST(@@port AS CHAR) AS server_port,CAST(@@server_id AS CHAR) AS server_id,VERSION() AS version' + (kind === 'mysql' ? ',@@server_uuid AS server_uuid' : ''), [], 1, false)
  if (identity.truncated || identity.rows.length !== 1) throw bad()
  const who = identity.rows[0]!, currentId = activityId(kind, decimal(who.current_id))
  const scope = sha([kind, currentId, text(who.server_host), decimal(who.server_port), decimal(who.server_id), text(who.version), text(who.server_uuid)])
  if (op.action === 'server.activityTerminate' && op.scope !== scope) throw stale()
  function row(r: SqlRow): ServerActivityRow {
    const id = activityId(kind, decimal(r.id)), user = text(r.user, 512), host = text(r.host, 1024), database = text(r.db, 512), command = text(r.command, 128), state = text(r.state, 1024), hash = text(r.statement_hash, 64)
    if (!/^[a-fA-F0-9]{64}$/.test(hash)) throw bad()
    const own = id === currentId, system = !user || !host || ['system user', 'event_scheduler', 'unauthenticated user', 'mysql.session', 'mysql.sys'].includes(user.toLowerCase()) || /binlog|daemon|connect out/i.test(command)
    const normal = ['sleep', 'query', 'execute', 'fetch', 'field list', 'init db', 'ping'].includes(command.toLowerCase())
    const canConnection = !own && !system && normal
    return { id, user, host, database, command, state, elapsedSeconds: seconds(r.seconds), statement: redactActivitySql(r.statement), canConnection, canQuery: canConnection && ['query', 'execute', 'fetch'].includes(command.toLowerCase()), ...(own ? { protection: 'current' as const } : system ? { protection: 'system' as const } : !normal ? { protection: 'unsupported' as const } : {}), revision: sha([scope, id, user, host, database, command, hash.toLowerCase()]) }
  }
  if (op.action === 'server.activityList') {
    const data = await query('SELECT ' + MYSQL_COLUMNS + ' FROM information_schema.PROCESSLIST ORDER BY ID LIMIT ' + (op.limit! + 1) + ' OFFSET ' + op.offset, [], op.limit! + 1)
    return snapshot(op, data.rows.map(row), scope, { currentId }, data.truncated)
  }
  if (op.target.id === currentId || op.target.id === '0') throw protectedTarget()
  const data = await query('SELECT ' + MYSQL_COLUMNS + ' FROM information_schema.PROCESSLIST WHERE ID=? LIMIT 2', [op.target.id], 2)
  if (data.truncated || data.rows.length > 1) throw bad()
  if (!data.rows.length) return outcome(op, 'gone')
  verify(op, row(data.rows[0]!), scope)
  // MySQL KILL addresses a connection, not an atomic statement generation.
  // Review is rechecked immediately; native completion can still race the command.
  await native(ctx, () => driver.query('KILL ' + op.mode.toUpperCase() + ' ' + op.target.id, [], 1, false), true)
  return outcome(op)
}

export interface MongoActivityDriver {
  /** A direct client cannot silently move a local opid to another replica. */
  fixedEndpoint?: boolean
  aggregate(pipeline: Document[], comment: string, limit: number): Promise<Document[]>
  command(command: Document): Promise<Document>
}
function processId(value: unknown): string {
  if (value && typeof value === 'object' && '_bsontype' in value && value._bsontype === 'ObjectId') return String(value)
  if (typeof value === 'string' && /^[a-fA-F0-9]{24}$/.test(value)) return value
  throw Error('SERVER_ACTIVITY: This MongoDB endpoint does not expose a stable local process identity')
}
const MONGO_PROJECTION: Document = {
  _id: 0, opid: 1, type: 1, op: 1, host: 1, client: 1, connectionId: 1, ns: 1, desc: 1, active: 1, secs_running: 1, waitingForLock: 1, effectiveUsers: 1, runBy: 1,
  commandName: { $arrayElemAt: [{ $map: { input: { $objectToArray: { $ifNull: ['$command', {}] } }, as: 'part', in: '$$part.k' } }, 0] },
}
export async function executeMongoActivity(input: ServerActivityOperation, ctx: OperationContext, driver: MongoActivityDriver): Promise<ActivityResult> {
  const op = request(input, 'mongodb', ctx)
  let movableEndpoint = false
  async function serverScope() {
    const hello = await native(ctx, () => driver.command({ hello: 1 }))
    if (hello.ok !== 1) throw bad()
    movableEndpoint = !!hello.setName || hello.msg === 'isdbgrid'
    return sha(['mongodb', processId((hello.topologyVersion as Document | undefined)?.processId), text(hello.me), text(hello.setName)])
  }
  const scope = await serverScope()
  if (op.action === 'server.activityTerminate' && scope !== op.scope) throw stale()
  const marker = 'exdb-activity-' + randomUUID()
  let visibility: ServerActivitySnapshot['visibility'] = 'permitted'
  async function inspect(allUsers: boolean): Promise<Document[]> {
    const match: Document = { type: 'op', active: true, 'command.comment': { $ne: marker } }
    if (op.action === 'server.activityTerminate') match.opid = Number(op.target.id)
    const pipeline: Document[] = [{ $currentOp: { allUsers, idleConnections: false, idleSessions: false, idleCursors: false, localOps: true } }, { $match: match }, { $project: MONGO_PROJECTION }, { $sort: { opid: 1 } }]
    if (op.action === 'server.activityList' && op.offset) pipeline.push({ $skip: op.offset })
    const limit = op.action === 'server.activityList' ? op.limit! + 1 : 2
    pipeline.push({ $limit: limit })
    checkAborted(ctx.signal)
    const docs = await driver.aggregate(pipeline, marker, limit)
    if (!Array.isArray(docs) || docs.length > limit || Buffer.byteLength(JSON.stringify(docs)) > MAX_BYTES) throw bad()
    return docs
  }
  let docs: Document[]
  try { docs = await inspect(true) }
  catch (e) {
    if (nativeCode(e) !== 'Unauthorized' && nativeCode(e) !== '13') { checkAborted(ctx.signal); throw Error('SERVER_ACTIVITY: MongoDB activity inspection requires a supported local endpoint and native permissions') }
    visibility = 'currentUser'
    docs = await native(ctx, () => inspect(false))
  }
  function row(r: Document): ServerActivityRow {
    const id = activityId('mongodb', decimal(r.opid)), host = text(r.client, 1024), database = text(r.ns, 1024), command = text(r.commandName || r.op, 128), connection = decimal(r.connectionId ?? 0), description = text(r.desc, 256)
    const effective = Array.isArray(r.effectiveUsers) ? r.effectiveUsers : [], runBy = Array.isArray(r.runBy) ? r.runBy : []
    if (effective.length > 100 || runBy.length > 100) throw bad()
    const users = effective.map(x => { if (!x || typeof x !== 'object') throw bad(); return text(x.db, 256) + '.' + text(x.user, 256) }).sort()
    const user = users.join(', '), systemIdentity = [...effective, ...runBy].some(x => x && typeof x === 'object' && (x.user === '__system' || x.db === 'local'))
    const system = !host || connection === '0' || !/^conn\d+/.test(description) || systemIdentity || /^(?:hello|isMaster|ismaster|saslStart|saslContinue|authenticate|replSet|killOp|killSessions|_)/.test(command)
    const local = !movableEndpoint || driver.fixedEndpoint === true, canQuery = local && !system && r.active === true && r.type === 'op'
    return { id, user, host, database, command, state: r.waitingForLock ? 'waitingForLock' : 'active', elapsedSeconds: seconds(r.secs_running), statement: '', canQuery, canConnection: false, ...(system ? { protection: 'system' as const } : !canQuery ? { protection: 'unsupported' as const } : {}), revision: sha([scope, id, host, database, command, connection, description, users]) }
  }
  if (op.action === 'server.activityList') return snapshot(op, docs.map(row), scope, { visibility })
  if (docs.length > 1) throw bad()
  if (!docs.length) return outcome(op, 'gone')
  verify(op, row(docs[0]!), scope)
  if (await serverScope() !== scope) throw stale()
  const reply = await native(ctx, () => driver.command({ killOp: 1, op: Number(op.target.id) }), true)
  if (reply.ok !== 1 || reply.writeConcernError) throw Error('SERVER_ACTIVITY_UNCERTAIN: MongoDB did not acknowledge termination; refresh before taking further action')
  return outcome(op)
}

export interface RedisActivityDriver { node: string; call(...args: string[]): Promise<unknown> }
function redisClients(value: unknown): Record<string, string>[] {
  const raw = text(value, MAX_BYTES)
  const result: Record<string, string>[] = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    const row: Record<string, string> = Object.create(null)
    for (const token of line.trim().split(' ')) {
      const at = token.indexOf('=')
      if (at < 1) throw bad()
      const key = token.slice(0, at)
      if (Object.hasOwn(row, key)) throw bad()
      row[key] = token.slice(at + 1)
    }
    if (result.length >= 10000) throw bad()
    result.push(row)
  }
  return result
}
export async function executeRedisActivity(input: ServerActivityOperation, ctx: OperationContext, driver: RedisActivityDriver): Promise<ActivityResult> {
  const op = request(input, 'redis', ctx)
  if (op.node && op.node !== driver.node) throw stale()
  const call = (...args: string[]) => native(ctx, () => driver.call(...args))
  const server = text(await call('INFO', 'server'), MAX_BYTES), runId = /^run_id:([a-f0-9]{40})\r?$/m.exec(server)?.[1], version = /^redis_version:(\d+)\.(\d+)/m.exec(server)
  if (!runId || !version || Number(version[1]) < 6 || Number(version[1]) === 6 && Number(version[2]) < 2) throw Error('SERVER_ACTIVITY: Redis client inspection requires Redis 6.2 or later')
  const currentId = activityId('redis', decimal(await call('CLIENT', 'ID'))), scope = sha(['redis', driver.node, runId, currentId])
  if (op.action === 'server.activityTerminate' && scope !== op.scope) throw stale()
  function row(r: Record<string, string>): ServerActivityRow {
    const id = activityId('redis', r.id), user = text(r.user, 512), host = text(r.addr, 1024), flags = text(r.flags, 64), name = text(r.name, 512), local = text(r.laddr, 1024), fd = text(r.fd, 32)
    const own = id === currentId, system = !host || /[MSOgo]/.test(flags), unsupported = !/^[AbcdeiruUxtTRBN]+$/.test(flags)
    const canConnection = !own && !system && !unsupported
    // Client identity survives ordinary command, idle-time and transaction flag changes.
    return { id, user, host, database: text(r.db, 32), command: text(r.cmd, 128), state: flags, elapsedSeconds: seconds(r.age), memoryBytes: r['tot-mem'] === undefined ? undefined : decimal(r['tot-mem']), statement: '', canConnection, canQuery: false, ...(own ? { protection: 'current' as const } : system ? { protection: 'system' as const } : unsupported ? { protection: 'unsupported' as const } : {}), revision: sha([scope, id, host, local, fd, user, name, system, unsupported]) }
  }
  const clients = redisClients(await call('CLIENT', 'LIST', ...(op.action === 'server.activityTerminate' ? ['ID', op.target.id] : ['TYPE', 'NORMAL'])))
  if (op.action === 'server.activityList') {
    const sorted = clients.sort((a, b) => { const left = BigInt(decimal(a.id)), right = BigInt(decimal(b.id)); return left < right ? -1 : left > right ? 1 : 0 })
    return snapshot(op, sorted.slice(op.offset!, op.offset! + op.limit! + 1).map(row), scope, { currentId, node: driver.node })
  }
  if (clients.length > 1) throw bad()
  if (!clients.length) return outcome(op, 'gone')
  verify(op, row(clients[0]!), scope)
  const reply = await native(ctx, () => driver.call('CLIENT', 'KILL', 'ID', op.target.id, 'TYPE', 'NORMAL', 'SKIPME', 'YES'), true)
  if (reply === 0 || Buffer.isBuffer(reply) && decoder.decode(reply) === '0') return outcome(op, 'not-matched')
  if (reply !== 1 && !(Buffer.isBuffer(reply) && decoder.decode(reply) === '1')) throw Error('SERVER_ACTIVITY_UNCERTAIN: Redis termination was not acknowledged; refresh before taking further action')
  return outcome(op)
}

export interface ClickHouseActivityDriver {
  query(sql: string, parameters: Record<string, unknown>, limit: number): Promise<OperationResult>
  command(sql: string, parameters: Record<string, unknown>): Promise<unknown>
}
const CH_COLUMNS = 'toString(serverUUID()) AS observed_server_id,query_id,user,toString(address) AS address,toString(port) AS port,toUInt8(interface) AS interface_id,current_database,is_initial_query,initial_query_id,elapsed,toString(memory_usage) AS memory_bytes,leftUTF8(query,4096) AS statement,hex(SHA256(query)) AS statement_hash,is_cancelled'
export async function executeClickHouseActivity(input: ServerActivityOperation, ctx: OperationContext, driver: ClickHouseActivityDriver): Promise<ActivityResult> {
  const op = request(input, 'clickhouse', ctx)
  const query = async (sql: string, params: Record<string, unknown> = {}, limit = 201) => native(ctx, () => driver.query(sql, params, limit))
  const identity = await query('SELECT toString(serverUUID()) AS server_id,hostName() AS host,currentUser() AS observer', {}, 1)
  const who = identity.rawRows?.[0]
  if (identity.truncated || identity.rawRows?.length !== 1 || !who) throw bad()
  const serverId = text(who.server_id, 64), serverHost = text(who.host, 256), observer = text(who.observer, 512)
  if (!/^[a-f0-9-]{36}$/i.test(serverId)) throw bad()
  const scope = sha(['clickhouse', serverId, serverHost, observer])
  if (op.action === 'server.activityTerminate' && scope !== op.scope) throw stale()
  function row(r: SqlRow): ServerActivityRow {
    if (text(r.observed_server_id, 64) !== serverId) throw stale()
    const id = activityId('clickhouse', r.query_id), user = text(r.user, 512), address = text(r.address, 512), port = decimal(r.port), clientInterface = decimal(r.interface_id), host = address + ':' + port, database = text(r.current_database, 512), hash = text(r.statement_hash, 64), initial = text(r.initial_query_id, 256)
    if (!/^[a-fA-F0-9]{64}$/.test(hash)) throw bad()
    const system = !flag(r.is_initial_query) || !user || !address || port === '0' || !['1', '2', '3', '4', '5'].includes(clientInterface), cancelled = flag(r.is_cancelled)
    return { id, user, host, database, command: 'query', state: cancelled ? 'cancelling' : 'active', elapsedSeconds: seconds(r.elapsed), memoryBytes: decimal(r.memory_bytes), statement: redactActivitySql(r.statement), canQuery: !system && !cancelled, canConnection: false, ...(system ? { protection: 'system' as const } : cancelled ? { protection: 'unsupported' as const } : {}), revision: sha([scope, id, user, host, clientInterface, database, initial, hash.toLowerCase()]) }
  }
  const where = 'query_id != currentQueryID()' + (op.action === 'server.activityTerminate' ? ' AND query_id={id:String}' : '')
  const data = await query('SELECT ' + CH_COLUMNS + ' FROM system.processes WHERE ' + where + ' ORDER BY query_id LIMIT ' + (op.action === 'server.activityList' ? op.limit! + 1 : 2) + (op.action === 'server.activityList' ? ' OFFSET ' + op.offset : ''), op.action === 'server.activityTerminate' ? { id: op.target.id } : {}, op.action === 'server.activityList' ? op.limit! + 1 : 2)
  if (!data.rawRows) throw bad()
  if (op.action === 'server.activityList') return snapshot(op, data.rawRows.map(row), scope, {}, data.truncated)
  if (data.truncated || data.rawRows.length > 1) throw bad()
  if (!data.rawRows.length) return outcome(op, 'gone')
  const nativeRow = data.rawRows[0]!, selected = row(nativeRow)
  verify(op, selected, scope)
  // ClickHouse's native WHERE is evaluated by KILL itself, retaining the reviewed
  // identity predicates in the command instead of broadening to a user or cluster.
  const sql = 'KILL QUERY WHERE query_id={id:String} AND query_id != currentQueryID() AND user={user:String} AND initial_query_id={initial:String} AND hex(SHA256(query))={hash:String} AND toString(address)={address:String} AND toString(port)={port:String} AND toUInt8(interface)={interface:UInt8} AND is_initial_query=1 AND elapsed>={minElapsed:Float64} AND toString(serverUUID())={server:String} ASYNC'
  await native(ctx, () => driver.command(sql, { id: op.target.id, user: selected.user, initial: text(nativeRow.initial_query_id, 256), hash: text(nativeRow.statement_hash, 64), address: text(nativeRow.address, 512), port: decimal(nativeRow.port), interface: decimal(nativeRow.interface_id), minElapsed: Math.max(0, (selected.elapsedSeconds ?? 0) - 0.25), server: serverId }), true)
  return outcome(op)
}
