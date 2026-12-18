import { createRequire } from 'node:module'
import { isIP } from 'node:net'
import { isAbsolute, join, relative } from 'node:path'
import { readFileSync, realpathSync } from 'node:fs'
import { checkServerIdentity } from 'node:tls'
import type { ExtendedSqlKind, ExtendedSqlOptions } from '../../shared/extended-sql'
import type { NativeSqlRequest, NativeSqlResult } from './extended-sql-contract'
import { SqlResultBudget, safeDriverError, SQL_VALUE_BYTES, SqlDriverError, oracleIntervalString } from './extended-sql-values'
import { installExactTdsValues, tdsColumnType } from './extended-sql-tds-values'
import { installExactOracleValues, oracleTemporalString, type OracleTemporalKind } from './extended-sql-oracle-values'
import { JdbcProcessClient } from './extended-sql-jdbc'

// The executable worker is unpacked, while pure JS dependencies remain in the
// app archive. Resolve them from the archive's matching module location.
const driverModulePath = (typeof __filename === 'string' ? __filename : import.meta.url).replace(/([\\/])app\.asar\.unpacked([\\/])/, '$1app.asar$2')
const requireDriver = createRequire(driverModulePath)
export interface DriverConfig {
  kind: ExtendedSqlKind; host: string; port: number; identity: string
  username: string; password: string; database: string; options: ExtendedSqlOptions
  timeoutMs: number; tls: { enabled: boolean; ca?: string; cert?: string; key?: string }
  jdbcDirectory: string
}
interface Driver {
  version: string
  query(request: NativeSqlRequest): Promise<NativeSqlResult>
  begin(readOnly: boolean): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
  close(): Promise<void>
  cancel?(): Promise<void>
}
function load(name: string): any {
  try { return requireDriver(name) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') throw new SqlDriverError(`DRIVER_MISSING: ${name}`); throw error }
}
const pgNames: Record<number, string> = { 16: 'boolean', 17: 'bytea', 18: 'char', 19: 'name', 20: 'bigint', 21: 'smallint', 23: 'integer', 25: 'text', 26: 'oid', 114: 'json', 700: 'real', 701: 'double precision', 790: 'money', 1042: 'char', 1043: 'varchar', 1082: 'date', 1083: 'time', 1114: 'timestamp', 1184: 'timestamptz', 1186: 'interval', 1266: 'timetz', 1700: 'numeric', 2950: 'uuid', 3802: 'jsonb' }
async function postgres(config: DriverConfig): Promise<Driver> {
  const moduleName = config.kind === 'gaussdb' ? 'gaussdb-nodejs' : 'pg'
  const db = load(moduleName), Cursor = load(config.kind === 'gaussdb' ? 'gaussdb-nodejs-cursor' : 'pg-cursor')
  const types = { getTypeParser: (oid: number) => oid === 17 ? db.types.getTypeParser(17, 'text') : oid === 16 ? (value: string) => value === 't' : (value: string) => value }
  const clientOptions = {
    host: config.host, port: config.port, user: config.username, password: config.password,
    database: config.database || 'postgres', connectionTimeoutMillis: config.timeoutMs,
    application_name: 'EX DB', types, ...(config.kind === 'gaussdb' ? { sha256Iterations: 'server' } : {}),
    ssl: config.tls.enabled ? { ca: config.tls.ca, cert: config.tls.cert, key: config.tls.key, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      servername: isIP(config.identity) ? undefined : config.identity,
      checkServerIdentity: (_name: string, certificate: any) => checkServerIdentity(config.identity, certificate) } : false
  }
  const client = new db.Client(clientOptions)
  client.on('error', () => { process.exitCode = 1; process.exit(1) })
  await client.connect()
  try {
    await client.query("SET DateStyle TO ISO")
    if (config.options.schema) await client.query('SELECT pg_catalog.set_config(\'search_path\', $1, false)', ['pg_catalog, "' + config.options.schema.replaceAll('"', '""') + '"'])
    const versionResult = await client.query({ text: 'SELECT pg_catalog.version()', rowMode: 'array', types })
    const version = String(versionResult.rows[0]?.[0] || config.kind).slice(0, 500)
    const query = async (request: NativeSqlRequest): Promise<NativeSqlResult> => {
      const budget = new SqlResultBudget(request)
      const cursor = client.query(new Cursor(request.sql, request.parameters || [], { rowMode: 'array', types }))
      try {
        for (;;) {
          const rows: unknown[][] = await cursor.read(1)
          if (!budget.result.columns.length && cursor._result?.fields) budget.columns(cursor._result.fields.map((field: any) => ({ name: field.name, type: pgNames[field.dataTypeID] || `oid:${field.dataTypeID}`, binary: field.dataTypeID === 17 })))
          if (!rows.length) break
          if (!budget.add(rows[0])) break
        }
        if (typeof cursor._result?.rowCount === 'number') budget.result.affectedRows = cursor._result.rowCount
        return budget.result
      } finally { await cursor.close() }
    }
    return {
      version, query,
      begin: async readOnly => { await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN') },
      commit: async () => { await client.query('COMMIT') }, rollback: async () => { await client.query('ROLLBACK') },
      cancel: async () => {
        // GaussDB wire backend keys are not proven to be SQL thread IDs,
        // particularly with server thread pooling. Never guess that mapping.
        if (config.kind !== 'postgresql') return
        if (!Number.isInteger(client.processID) || client.processID < 1) return
        // pg's wire CancelRequest uses a separate unauthenticated plain socket.
        // An ordinary official Client instead retains the original verified
        // TLS identity, route and authentication; it cancels only our own PID.
        const cancellation = new db.Client({ ...clientOptions, application_name: 'EX DB cancellation', connectionTimeoutMillis: 1000, query_timeout: 1000 })
        cancellation.on('error', () => {})
        try { await cancellation.connect(); await cancellation.query('SELECT pg_catalog.pg_cancel_backend($1)', [client.processID]) }
        finally { await cancellation.end().catch(() => {}) }
      },
      close: async () => { await client.end() }
    }
  } catch (error) { await client.end().catch(() => {}); throw error }
}

async function lobValue(value: any): Promise<unknown> {
  if (value === null || typeof value !== 'object' || Buffer.isBuffer(value)) return value
  if (typeof value[Symbol.asyncIterator] !== 'function') throw new SqlDriverError('UNSUPPORTED_TYPE: Convert database objects explicitly to text')
  const chunks: Buffer[] = []; let bytes = 0, text = false
  try {
    for await (const chunk of value) {
      text ||= typeof chunk === 'string'
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      bytes += buffer.length
      if (bytes > SQL_VALUE_BYTES) throw new SqlDriverError('LIMIT_EXCEEDED: SQL large object exceeds the per-value preview budget')
      chunks.push(buffer)
    }
    const buffer = Buffer.concat(chunks)
    return text ? buffer.toString('utf8') : buffer
  } finally { if (typeof value.destroy === 'function') value.destroy() }
}
function oracleToken(value: string, field: string): string {
  if (!value || value.length > 255 || /[\s()=\0]/.test(value)) throw new SqlDriverError(`INVALID_INPUT: Invalid Oracle ${field}`)
  return value
}
async function oracle(config: DriverConfig): Promise<Driver> {
  const db = load('oracledb')
  installExactOracleValues(requireDriver)
  const service = oracleToken(config.options.serviceName || config.database, 'service name')
  const host = oracleToken(config.host, 'host')
  const connectString = `(DESCRIPTION=(CONNECT_TIMEOUT=${Math.max(1, Math.ceil(config.timeoutMs / 1000))})(RETRY_COUNT=0)(ADDRESS=(PROTOCOL=${config.tls.enabled ? 'TCPS' : 'TCP'})(HOST=${host})(PORT=${config.port}))(CONNECT_DATA=(${config.options.oracleSid ? 'SID' : 'SERVICE_NAME'}=${service})))`
  const connection = await db.getConnection({ user: config.username, password: config.password, connectString, sslServerDNMatch: true, sslAllowWeakDNMatch: false,
    ...(config.tls.enabled && (config.tls.ca || config.tls.cert || config.tls.key) ? { walletContent: [config.tls.ca, config.tls.cert, config.tls.key].filter(Boolean).join('\n') } : {}) })
  let transaction = false
  const stringTypes = new Set([db.DB_TYPE_NUMBER, db.DB_TYPE_BINARY_FLOAT, db.DB_TYPE_BINARY_DOUBLE, db.DB_TYPE_JSON])
  const temporalTypes = new Map<any, OracleTemporalKind>([[db.DB_TYPE_DATE, 'DATE'], [db.DB_TYPE_TIMESTAMP, 'TIMESTAMP'], [db.DB_TYPE_TIMESTAMP_TZ, 'TIMESTAMP_TZ'], [db.DB_TYPE_TIMESTAMP_LTZ, 'TIMESTAMP_LTZ']])
  try {
    for (const [key, value] of [['NLS_DATE_FORMAT', 'YYYY-MM-DD HH24:MI:SS'], ['NLS_TIMESTAMP_FORMAT', 'YYYY-MM-DD HH24:MI:SS.FF9'], ['NLS_TIMESTAMP_TZ_FORMAT', 'YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM'], ['NLS_NUMERIC_CHARACTERS', '.,']]) await connection.execute(`ALTER SESSION SET ${key}='${value}'`)
    await connection.execute("ALTER SESSION SET TIME_ZONE='+00:00'")
    if (config.options.schema) await connection.execute('ALTER SESSION SET CURRENT_SCHEMA = "' + config.options.schema.replaceAll('"', '""') + '"')
    const query = async (request: NativeSqlRequest): Promise<NativeSqlResult> => {
      const budget = new SqlResultBudget(request)
      connection.callTimeout = request.timeoutMs || 30000
      const result = await connection.execute(request.sql, request.parameters || [], { resultSet: true, outFormat: db.OUT_FORMAT_ARRAY, autoCommit: !transaction, fetchArraySize: 1, prefetchRows: 0,
        fetchTypeHandler: (metadata: any) => temporalTypes.has(metadata.dbType) ? { type: metadata.dbType, converter: (value: unknown) => oracleTemporalString(value, temporalTypes.get(metadata.dbType)!) }
          : stringTypes.has(metadata.dbType) ? { type: db.DB_TYPE_VARCHAR }
          : metadata.dbType === db.DB_TYPE_INTERVAL_DS ? { converter: (value: unknown) => oracleIntervalString(value, 'DS') }
          : metadata.dbType === db.DB_TYPE_INTERVAL_YM ? { converter: (value: unknown) => oracleIntervalString(value, 'YM') }
          : metadata.dbType === db.DB_TYPE_VECTOR ? { type: db.DB_TYPE_CLOB } : undefined })
      const rs = result.resultSet
      try {
        budget.columns((result.metaData || rs?.metaData || []).map((column: any) => ({ name: column.name, type: column.dbTypeName || column.dbType?.name || 'unknown', binary: [db.DB_TYPE_BLOB, db.DB_TYPE_RAW, db.DB_TYPE_LONG_RAW].includes(column.dbType) })))
        if (rs) for (;;) {
          const row = await rs.getRow()
          if (!row) break
          const values = []
          for (const value of row) values.push(await lobValue(value))
          if (!budget.add(values)) break
        }
        if (Number.isSafeInteger(result.rowsAffected)) budget.result.affectedRows = result.rowsAffected
        return budget.result
      } finally { if (rs) await rs.close() }
    }
    return { version: String(connection.oracleServerVersionString || connection.oracleServerVersion || 'Oracle'), query,
      begin: async readOnly => { await connection.execute(readOnly ? 'SET TRANSACTION READ ONLY' : 'SET TRANSACTION READ WRITE'); transaction = true },
      commit: async () => { await connection.commit(); transaction = false }, rollback: async () => { await connection.rollback(); transaction = false },
      cancel: async () => { await connection.break() }, close: async () => { await connection.rollback(); await connection.close() } }
  } catch (error) { await connection.close().catch(() => {}); throw error }
}

async function dameng(config: DriverConfig): Promise<Driver> {
  if (config.tls.enabled) throw new SqlDriverError('TLS_UNSUPPORTED: DM hostname verification is unavailable')
  // The vendor license explicitly prohibits redistribution. Never fall back to
  // a bundled or automatically downloaded copy; users select an official local
  // installation, and portable connection imports drop this executable path.
  let db: any
  try {
    if (!config.options.dmDriverPath || !isAbsolute(config.options.dmDriverPath)) throw Error('Missing local driver')
    const directory = realpathSync(config.options.dmDriverPath)
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    if (manifest.name !== 'dmdb' || manifest.version !== '1.0.52452') throw new SqlDriverError('DRIVER_VERSION: Select the official dmdb 1.0.52452 package directory')
    const entry = realpathSync(requireDriver.resolve(directory)), inside = relative(directory, entry)
    if (inside.startsWith('..') || isAbsolute(inside)) throw Error('Invalid local driver entry')
    db = requireDriver(entry)
    if (typeof db.getConnection !== 'function') throw Error('Invalid driver interface')
  } catch (error) {
    if (error instanceof SqlDriverError) throw error
    throw new SqlDriverError('DRIVER_MISSING: Select the locally installed official dmdb package directory with its dependencies')
  }
  db.fetchAsString = [db.NUMBER, db.DATE]
  db.parseJson = false
  const host = config.host.includes(':') ? `[${config.host}]` : config.host
  const connection = await db.getConnection({ connectString: `${host}:${config.port}`, user: config.username, password: config.password, schema: config.options.schema,
    autoCommit: true, alwaysAllowCommit: true, connectTimeout: config.timeoutMs, socketTimeout: 30000, doSwitch: 0, switchTimes: 0, rwSeparate: 0, logLevel: 'off', enRsCache: false })
  let transaction = false
  const query = async (request: NativeSqlRequest): Promise<NativeSqlResult> => {
    const budget = new SqlResultBudget(request)
    const result = await connection.execute(request.sql, request.parameters || [], { resultSet: true, outFormat: db.OUT_FORMAT_ARRAY, extendedMetaData: true, autoCommit: !transaction })
    const rs = result.resultSet
    try {
      budget.columns((result.metaData || rs?.metaData || []).map((column: any) => ({ name: column.name, type: String(column.dbTypeName || column.dbType || column.fetchType || 'unknown'), binary: /^(?:BLOB|BINARY|VARBINARY|IMAGE|RAW)$/i.test(column.dbTypeName || '') })))
      if (rs) for (;;) {
        const row = await rs.getRow()
        if (!row) break
        const values = []
        for (const value of row) values.push(await lobValue(value))
        if (!budget.add(values)) break
      }
      if (Number.isSafeInteger(result.rowsAffected)) budget.result.affectedRows = result.rowsAffected
      return budget.result
    } finally { if (rs) await rs.close() }
  }
  try {
    for (const [key, value] of [['NLS_DATE_FORMAT', 'YYYY-MM-DD HH24:MI:SS'], ['NLS_TIMESTAMP_FORMAT', 'YYYY-MM-DD HH24:MI:SS.FF9'], ['NLS_TIMESTAMP_TZ_FORMAT', 'YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM'], ['NLS_NUMERIC_CHARACTERS', '.,']]) await connection.execute(`ALTER SESSION SET ${key}='${value}'`)
    const version = await query({ sql: 'SELECT BANNER FROM V$VERSION', maxRows: 5 })
    return { version: String(version.rows[0]?.[0] || 'DM'), query,
      begin: async readOnly => { await connection.execute(readOnly ? 'SET TRANSACTION READ ONLY' : 'SET TRANSACTION READ WRITE', [], { autoCommit: false }); transaction = true },
      commit: async () => { await connection.commit(); transaction = false }, rollback: async () => { await connection.rollback(); transaction = false },
      close: async () => { await connection.rollback(); await connection.close() } }
  } catch (error) { await connection.close().catch(() => {}); throw error }
}

async function sqlserver(config: DriverConfig): Promise<Driver> {
  const db = load('tedious')
  installExactTdsValues(requireDriver)
  const connection = new db.Connection({ server: config.host, authentication: { type: 'default', options: { userName: config.username, password: config.password } }, options: {
    port: config.port, database: config.database || 'master', encrypt: config.tls.enabled, trustServerCertificate: false, serverName: config.identity,
    cryptoCredentialsDetails: { ca: config.tls.ca, cert: config.tls.cert, key: config.tls.key, minVersion: 'TLSv1.2' },
    connectTimeout: config.timeoutMs, requestTimeout: 30000, cancelTimeout: 2000, maxRetriesOnTransientErrors: 0,
    rowCollectionOnDone: false, rowCollectionOnRequestCompletion: false, useColumnNames: false, useUTC: true, appName: 'EX DB'
  } })
  let connected = false
  connection.on('error', () => { if (connected) process.exit(1) })
  await new Promise<void>((resolve, reject) => { connection.once('connect', (error: unknown) => error ? reject(error) : resolve()); connection.connect() })
  connected = true
  let active: any, previewCancellationAllowed = false
  const query = async (input: NativeSqlRequest): Promise<NativeSqlResult> => {
    const budget = new SqlResultBudget(input)
    let limited = false, cancelledForPreview = false, seenResult = false, failure: unknown
    return new Promise((resolve, reject) => {
      const request = new db.Request(input.sql, (error: any, count: number) => {
        active = undefined
        if (failure) { reject(failure); return }
        if (error && !(cancelledForPreview && error.code === 'ECANCEL')) { reject(error); return }
        if (Number.isSafeInteger(count)) budget.result.affectedRows = count
        resolve(budget.result)
      })
      active = request
      request.setTimeout(input.timeoutMs || 30000)
      request.on('columnMetadata', (columns: any[]) => {
        try {
          if (seenResult && columns.length) throw new SqlDriverError('UNSUPPORTED_TYPE: Multiple SQL Server result sets require separate queries')
          seenResult = columns.length > 0
          if (columns.some(column => ['Variant', 'UDT', 'Vector'].includes(column.type.name))) throw new SqlDriverError('UNSUPPORTED_TYPE: Explicitly cast SQL Server variant/CLR/vector values to text or binary')
          budget.columns(columns.map(column => ({ name: column.colName, type: tdsColumnType(column), binary: /Binary|Image/.test(column.type.name) })))
        } catch (error) { failure = error; request.cancel() }
      })
      request.on('row', (columns: any[]) => {
        if (limited || failure) return
        try {
          if (!budget.add(columns.map(column => typeof column.value === 'number' && /^(?:Real|Float|FloatN)$/.test(column.metadata.type.name) ? String(column.value) : column.value))) {
            limited = true
            // OUTPUT rows may arrive before a write has completed. Truncating
            // its preview must never send Attention and commit partial work.
            // Drain a write's remaining rows without retaining them instead.
            if (previewCancellationAllowed) { cancelledForPreview = true; request.cancel() }
          }
        }
        catch (error) { failure = error; request.cancel() }
      })
      for (const [index, value] of (input.parameters || []).entries()) {
        const type = value === null || typeof value === 'string' ? db.TYPES.NVarChar : typeof value === 'boolean' ? db.TYPES.Bit : Number.isInteger(value) ? db.TYPES.BigInt : db.TYPES.Float
        request.addParameter(`p${index + 1}`, type, value, typeof value === 'string' ? { length: Infinity } : undefined)
      }
      connection.execSql(request)
    })
  }
  const transaction = (method: string): Promise<void> => new Promise((resolve, reject) => connection[method]((error: unknown) => error ? reject(error) : resolve()))
  try {
    const version = await query({ sql: 'SELECT CONVERT(nvarchar(256), SERVERPROPERTY(\'ProductVersion\')) AS version', maxRows: 1 })
    return { version: String(version.rows[0]?.[0] || 'SQL Server'), query,
      // SQL Server has no server-side read-only transaction. The operation layer
      // enforces conservative read SQL and write permission independently.
      begin: async readOnly => { await transaction('beginTransaction'); previewCancellationAllowed = readOnly },
      commit: async () => { await transaction('commitTransaction'); previewCancellationAllowed = false },
      rollback: async () => { await transaction('rollbackTransaction'); previewCancellationAllowed = false },
      cancel: async () => { active?.cancel() }, close: async () => { connection.close() } }
  } catch (error) { connection.close(); throw error }
}

async function open(config: DriverConfig): Promise<Driver> {
  if (config.kind === 'postgresql' || config.kind === 'gaussdb') return postgres(config)
  if (config.kind === 'oracle') return oracle(config)
  if (config.kind === 'dm') return dameng(config)
  if (config.kind === 'sqlserver') return sqlserver(config)
  if (config.kind === 'yashandb') return JdbcProcessClient.open(config)
  throw new SqlDriverError('INVALID_INPUT: Unsupported SQL driver')
}

interface Request { id: number; kind: string; config?: DriverConfig; request?: NativeSqlRequest; readOnly?: boolean }
const utilityPort = (process as NodeJS.Process & { parentPort?: { postMessage(value: unknown): void; on(event: 'message', handler: (event: { data: Request }) => void): void } }).parentPort
const send = (message: unknown) => utilityPort ? utilityPort.postMessage(message) : process.send?.(message as object)
let driver: Driver | undefined, busy = false, engine = 'SQL'
async function receive(message: Request): Promise<void> {
  if (!Number.isSafeInteger(message?.id)) return
  if (message.kind === 'cancel') { await driver?.cancel?.().catch(() => {}); send({ id: message.id, ok: true }); return }
  if (busy) { send({ id: message.id, ok: false, error: 'SESSION_BUSY: SQL' }); return }
  busy = true
  try {
    let value: unknown
    if (message.kind === 'init') {
      if (driver || !message.config) throw new SqlDriverError('INVALID_INPUT: SQL driver initialization')
      engine = message.config.kind; driver = await open(message.config); value = driver.version
      // No retained bootstrap object containing the password is sent back.
    } else {
      if (!driver) throw new SqlDriverError('SESSION_CLOSED: SQL driver')
      if (message.kind === 'query' && message.request) value = await driver.query(message.request)
      else if (message.kind === 'begin') await driver.begin(message.readOnly === true)
      else if (message.kind === 'commit') await driver.commit()
      else if (message.kind === 'rollback') await driver.rollback()
      else if (message.kind === 'close') await driver.close()
      else throw new SqlDriverError('INVALID_INPUT: Unknown SQL driver operation')
    }
    send({ id: message.id, ok: true, value })
  } catch (error) { send({ id: message.id, ok: false, error: safeDriverError(error, engine) }) }
  finally { busy = false }
}
if (utilityPort) utilityPort.on('message', event => { void receive(event.data) })
else { process.on('message', message => { void receive(message as Request) }); process.on('disconnect', () => process.exit(0)) }
