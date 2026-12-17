import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { ExtendedSqlClient, openExtendedSql } from '../src/main/connections/extended-sql-client'
import { SqlResultBudget, sqlValue, safeDriverError, SqlDriverError, SQL_VALUE_BYTES, oracleIntervalString } from '../src/main/connections/extended-sql-values'
import { readTdsExactValue, installExactTdsValues, TdsIncomplete } from '../src/main/connections/extended-sql-tds-values'
import { readOracleTemporal, oracleTemporalString, installExactOracleValues } from '../src/main/connections/extended-sql-oracle-values'
import type { SqliteProcess } from '../src/main/operations/sqlite-client'

class ProcessFixture implements SqliteProcess {
  sent: any[] = []
  kills = 0
  message: (message: any) => void = () => {}
  exit: () => void = () => {}
  error: () => void = () => {}
  send(message: any): void { this.sent.push(message) }
  onMessage(handler: (message: any) => void): void { this.message = handler }
  onExit(handler: () => void): void { this.exit = handler }
  onError(handler: () => void): void { this.error = handler }
  kill(): void { this.kills++; this.exit() }
  respond(value: unknown): void { this.message({ id: this.sent.at(-1).id, ok: true, value }) }
}

test('SQL worker hard cancellation discards the session and ignores late rows', async () => {
  const child = new ProcessFixture(), client = new ExtendedSqlClient('dm', child), controller = new AbortController()
  const pending = client.query({ sql: 'SELECT long_running()', signal: controller.signal, timeoutMs: 1000 })
  assert.equal(child.sent[0].request.signal, undefined)
  const rejected = assert.rejects(pending, /CANCELLED.*committed changes are not undone/)
  controller.abort(); await rejected
  assert.equal(child.kills, 1)
  assert.equal(client.disconnected(), true)
  child.respond({ columns: [{ name: 'secret', type: 'varchar' }], rows: [['late']] })
  await assert.rejects(client.query({ sql: 'SELECT 1' }), /SESSION_CLOSED/)
  assert.equal(child.sent.length, 1)
})

test('SQL worker timeout never replays a write; graceful close waits for reply', async () => {
  const child = new ProcessFixture(), client = new ExtendedSqlClient('postgresql', child)
  await assert.rejects(client.query({ sql: 'UPDATE t SET n=n+1', timeoutMs: 10 }), /TIMEOUT.*verify any write outcome/)
  assert.equal(child.kills, 0)
  assert.equal(child.sent[1].kind, 'cancel')
  child.respond(undefined)
  assert.equal(child.kills, 1)
  assert.equal(child.sent.filter(message => message.kind === 'query').length, 1)
  const healthy = new ProcessFixture(), next = new ExtendedSqlClient('oracle', healthy)
  const close = next.close()
  assert.equal(healthy.sent[0].kind, 'close')
  assert.equal(healthy.kills, 0)
  healthy.respond(undefined); await close
  assert.equal(healthy.kills, 1)
})

test('PostgreSQL busy close awaits cancellation before termination and still has a hard deadline', async () => {
  const child = new ProcessFixture(), client = new ExtendedSqlClient('postgresql', child)
  const query = client.query({ sql: 'SELECT blocked_table', timeoutMs: 10000 })
  const rejected = assert.rejects(query, /SESSION_CLOSED/)
  const close = client.close()
  await rejected
  assert.equal(child.sent[1].kind, 'cancel')
  assert.equal(child.kills, 0)
  child.message({ id: child.sent[0].id, ok: true, value: { columns: [], rows: [] } })
  assert.equal(child.kills, 0)
  child.respond(undefined)
  await close
  assert.equal(child.kills, 1)
  assert.equal(client.disconnected(), true)

  const blocked = new ProcessFixture(), stuck = new ExtendedSqlClient('postgresql', blocked)
  const started = Date.now()
  await stuck.cancel()
  assert.equal(blocked.kills, 1)
  assert(Date.now() - started < 1500)
  assert.equal(blocked.sent[0].kind, 'cancel')
})

test('SQL worker serialization preserves typed binary cells and rejects concurrent commands', async () => {
  const child = new ProcessFixture(), client = new ExtendedSqlClient('sqlserver', child)
  const result = client.query({ sql: 'SELECT binary_value' })
  await assert.rejects(client.begin(), /SESSION_BUSY/)
  child.respond({ columns: [{ name: 'v', type: 'VarBinary', binary: true }], rows: [[new Uint8Array([0, 1, 255])]] })
  assert.deepEqual((await result).rows[0][0], Buffer.from([0, 1, 255]))
  child.exit()
  assert.equal(client.disconnected(), true)
})

test('unsupported TLS configurations fail before opening any network route', async () => {
  let routes = 0, processes = 0
  const context = (kind: string, routed = false): any => ({ config: { kind, host: 'db.example', port: 1688, tls: { enabled: true }, ssh: { enabled: routed }, proxy: { enabled: false } },
    transport: { forward: async () => { routes++; return { host: '127.0.0.1', port: 1 } } }, tls: {}, sqliteProcessFactory: () => { processes++; return new ProcessFixture() } })
  await assert.rejects(openExtendedSql(context('dm')), /TLS_UNSUPPORTED/)
  await assert.rejects(openExtendedSql(context('yashandb')), /TLS_UNSUPPORTED/)
  await assert.rejects(openExtendedSql(context('oracle', true)), /TLS_UNSUPPORTED/)
  const wrongIdentity = context('oracle'); wrongIdentity.config.tls.servername = 'another.example'
  await assert.rejects(openExtendedSql(wrongIdentity), /TLS_UNSUPPORTED/)
  assert.equal(routes, 0); assert.equal(processes, 0)
})

test('result budgets retain complete rows, exact integers and metadata without silent value truncation', () => {
  const rows = new SqlResultBudget({ sql: '', maxRows: 1, maxBytes: 1024 })
  rows.columns([{ name: 'n', type: 'bigint' }])
  assert(rows.add([9223372036854775807n])); assert.equal(rows.result.rows[0][0], '9223372036854775807')
  assert.equal(rows.add([1]), false); assert.equal(rows.result.truncated, true)
  const bytes = new SqlResultBudget({ sql: '', maxBytes: 1024 })
  bytes.columns([{ name: 'a', type: 'text' }, { name: 'b', type: 'text' }])
  assert.equal(bytes.add(['complete', '中'.repeat(400)]), false)
  assert.deepEqual(bytes.result.rows, [])
  const scalar = new SqlResultBudget({ sql: '' })
  assert.equal(scalar.add([Buffer.alloc(SQL_VALUE_BYTES + 1)]), false)
  assert.throws(() => sqlValue(9223372036854775807), /imprecise integer/)
  assert.throws(() => sqlValue(new Date()), /UNSUPPORTED_TYPE/)
  assert.throws(() => new SqlResultBudget({ sql: '', maxRows: 10001 }), /INVALID_INPUT/)
})

test('native driver errors cannot smuggle credentials through trusted diagnostic prefixes', () => {
  const secret = 'password=private_value; SELECT private_literal'
  for (const prefix of ['', 'INVALID_INPUT: ', 'TLS_UNSUPPORTED: ']) {
    const error = Object.assign(new Error(prefix + secret), { code: '28P01' })
    const message = safeDriverError(error, 'postgresql')
    assert(!message.includes('private')); assert(message.includes('28P01'))
  }
  assert.equal(safeDriverError(new SqlDriverError('JAVA_MISSING: Install Java'), 'yashandb'), 'JAVA_MISSING: Install Java')
  assert.match(safeDriverError({ errCode: -6001, message: secret }, 'dm'), /-6001/)
})

test('Oracle interval conversion preserves nanoseconds beyond safe JS integer totals', () => {
  assert.equal(oracleIntervalString({ years: 999999999, months: 11 }, 'YM'), '+999999999-11')
  assert.equal(oracleIntervalString({ days: -999999999, hours: -23, minutes: -59, seconds: -59, fseconds: -999999999 }, 'DS'), '-999999999 23:59:59.999999999')
  assert.equal(oracleIntervalString(null, 'DS'), null)
})

test('installed Oracle TTC reader preserves date boundaries, compressed timestamps, nanos and offsets', () => {
  const requireDriver = createRequire(import.meta.url), db = requireDriver('oracledb')
  installExactOracleValues(requireDriver)
  const { BaseBuffer } = requireDriver('oracledb/lib/impl/datahandlers/buffer')
  const ResultSet = requireDriver('oracledb/lib/impl/resultset')
  const vector = (calendar: number[], nanos?: number, zone?: number[]) => {
    const bytes = Buffer.alloc(zone ? 13 : nanos === undefined ? 7 : 11)
    Buffer.from(calendar).copy(bytes)
    if (nanos !== undefined) bytes.writeUInt32BE(nanos, 7)
    if (zone) Buffer.from(zone).copy(bytes, 11)
    return bytes
  }
  const read = (bytes: Buffer, type: any, name: 'DATE' | 'TIMESTAMP' | 'TIMESTAMP_TZ' | 'TIMESTAMP_LTZ', caps?: any) => {
    const buffer = new BaseBuffer(Buffer.concat([Buffer.from([bytes.length]), bytes]), caps)
    const value = buffer.readOracleDate(name === 'DATE' || name === 'TIMESTAMP', name === 'TIMESTAMP_LTZ')
    // Exercise the installed resultset conversion path, rather than only our
    // formatter. A VARCHAR handler would reintroduce Date.toString here.
    const metadata: any = { dbType: type, name: 'value' }
    new ResultSet()._determineFetchType(metadata, { fetchTypeHandler: () => ({ type, converter: (v: unknown) => oracleTemporalString(v, name) }) }, [metadata])
    return metadata.converter(value)
  }
  const parts = [120, 126, 12, 17, 13, 35, 57]
  assert.equal(read(vector(parts), db.DB_TYPE_DATE, 'DATE'), '2026-12-17 12:34:56')
  assert.equal(read(vector(parts), db.DB_TYPE_TIMESTAMP, 'TIMESTAMP'), '2026-12-17 12:34:56.000000000')
  assert.equal(read(vector(parts, 123456789), db.DB_TYPE_TIMESTAMP, 'TIMESTAMP'), '2026-12-17 12:34:56.123456789')
  assert.equal(read(vector([100, 101, 1, 1, 1, 1, 1]), db.DB_TYPE_DATE, 'DATE'), '0001-01-01 00:00:00')
  assert.equal(read(vector([199, 199, 12, 31, 24, 60, 60], 999999999), db.DB_TYPE_TIMESTAMP, 'TIMESTAMP'), '9999-12-31 23:59:59.999999999')
  assert.equal(read(vector([120, 126, 12, 17, 24, 60, 60], 999999999, [28, 60]), db.DB_TYPE_TIMESTAMP_TZ, 'TIMESTAMP_TZ'), '2026-12-18 07:59:59.999999999 +08:00')
  assert.equal(read(vector([120, 126, 12, 17, 1, 1, 1], 1, [17, 30]), db.DB_TYPE_TIMESTAMP_TZ, 'TIMESTAMP_TZ'), '2026-12-16 20:30:00.000000001 -03:30')
  assert.equal(read(vector(parts, 123456789), db.DB_TYPE_TIMESTAMP_LTZ, 'TIMESTAMP_LTZ', { dbTzOffset: 330 }), '2026-12-17 07:04:56.123456789')
  assert.equal(new BaseBuffer(Buffer.from([0])).readOracleDate(true), null)
  assert.throws(() => read(vector(parts, 1, [0x80, 0]), db.DB_TYPE_TIMESTAMP_TZ, 'TIMESTAMP_TZ'), /timezone region encoding/)
  assert.throws(() => read(vector(parts, 1), db.DB_TYPE_TIMESTAMP_LTZ, 'TIMESTAMP_LTZ', { dbTzRegion: 'America/New_York' }), /fixed database timezone/)
  assert.throws(() => readOracleTemporal(vector(parts, 1000000000)), /UNSUPPORTED_TYPE/)
  assert.throws(() => oracleTemporalString(new Date(), 'TIMESTAMP'), /decoder contract changed/)
})

function unsigned(value: bigint, size: number): Buffer {
  const buffer = Buffer.alloc(size)
  for (let i = 0; i < size; i++) { buffer[i] = Number(value & 255n); value >>= 8n }
  return buffer
}
const decimal = (value: bigint): Buffer => Buffer.concat([Buffer.from([17, value < 0n ? 0 : 1]), unsigned(value < 0n ? -value : value, 16)])
const read = (bytes: Buffer, type: string, scale?: number) => readTdsExactValue(bytes, 0, { type: { name: type }, scale })?.value

test('TDS DECIMAL(38), MONEY extrema and nullable representations preserve every digit', () => {
  assert.equal(read(decimal(99999999999999999999999999999999999999n), 'DecimalN', 9), '99999999999999999999999999999.999999999')
  assert.equal(read(decimal(-12345678901234567890123456789012345678n), 'NumericN', 38), '-0.12345678901234567890123456789012345678')
  assert.equal(read(Buffer.from([0]), 'NumericN', 5), null)
  const money = Buffer.alloc(8); money.writeInt32LE(-2147483648, 0)
  assert.equal(read(money, 'Money'), '-922337203685477.5808')
  const small = Buffer.alloc(5); small[0] = 4; small.writeInt32LE(2147483647, 1)
  assert.equal(read(small, 'MoneyN'), '214748.3647')
})

test('TDS temporal values retain 100 ns fractions, original UTC offset and day rollover', () => {
  const days = (Date.parse('2026-12-17T00:00:00Z') + 62135596800000) / 86400000
  const ticks = (23n * 3600n + 59n * 60n + 59n) * 10000000n + 9999999n
  assert.equal(read(Buffer.concat([Buffer.from([5]), unsigned(ticks, 5)]), 'Time', 7), '23:59:59.9999999')
  assert.equal(read(Buffer.concat([Buffer.from([8]), unsigned(ticks, 5), unsigned(BigInt(days), 3)]), 'DateTime2', 7), '2026-12-17 23:59:59.9999999')
  const offset = Buffer.alloc(2); offset.writeInt16LE(480)
  assert.equal(read(Buffer.concat([Buffer.from([10]), unsigned(ticks, 5), unsigned(BigInt(days), 3), offset]), 'DateTimeOffset', 7), '2026-12-18 07:59:59.9999999 +08:00')
  offset.writeInt16LE(-480)
  assert.equal(read(Buffer.concat([Buffer.from([10]), unsigned(1n, 5), unsigned(BigInt(days), 3), offset]), 'DateTimeOffset', 7), '2026-12-16 16:00:00.0000001 -08:00')
  assert.equal(read(Buffer.from([3, 0, 0, 0]), 'Date'), '0001-01-01')
  const datetime = Buffer.alloc(8); datetime.writeUInt32LE(1, 4)
  assert.equal(read(datetime, 'DateTime'), '1900-01-01 00:00:00.003')
})

test('exact TDS decoder works through the installed Tedious row reader across split packets', () => {
  const require = createRequire(import.meta.url)
  installExactTdsValues(require)
  const { ColumnValuesReader } = require('tedious/lib/token/row-token-parser')
  const { NotEnoughDataError } = require('tedious/lib/token/helpers')
  const packet = decimal(12345678901234567890123456789012345678n)
  const parser = { buffer: packet.subarray(0, 7), position: 0, options: {}, colMetadata: [{ type: { name: 'DecimalN' }, scale: 9, precision: 38 }] }
  const reader = new ColumnValuesReader()
  assert.throws(() => reader.readColumns(parser), (error: unknown) => error instanceof NotEnoughDataError)
  assert.equal(parser.position, 0)
  parser.buffer = packet; reader.readColumns(parser)
  assert.equal(reader.columns[0].value, '12345678901234567890123456789.012345678')
  assert.equal(parser.position, packet.length)
  for (let length = 0; length < packet.length; length++) assert.throws(() => readTdsExactValue(packet.subarray(0, length), 0, { type: { name: 'DecimalN' } }), (error: unknown) => error instanceof TdsIncomplete)
  assert.equal(require('tedious/lib/value-parser').readValue(Buffer.from([7, 0, 0, 0]), 0, { type: { name: 'Int' } }, {}).value, 7)
})

test('SQL Server MAX and legacy LOB budgets stop oversized packets before buffering payloads', () => {
  const require = createRequire(import.meta.url)
  installExactTdsValues(require)
  const { PLPReader, readValue } = require('tedious/lib/value-parser')
  const announced = Buffer.alloc(8); announced.writeBigUInt64LE(BigInt(SQL_VALUE_BYTES + 1))
  assert.throws(() => new PLPReader({ type: { name: 'NVarChar' } }).read({ buffer: announced, position: 0 }), /LIMIT_EXCEEDED/)
  const unknown = Buffer.alloc(12); unknown.writeBigUInt64LE(0xfffffffffffffffen); unknown.writeUInt32LE(SQL_VALUE_BYTES + 1, 8)
  assert.throws(() => new PLPReader({ type: { name: 'Xml' } }).read({ buffer: unknown, position: 0 }), /LIMIT_EXCEEDED/)
  const text = Buffer.alloc(1 + 16 + 8 + 4); text[0] = 16; text.writeUInt32LE(SQL_VALUE_BYTES + 1, 25)
  assert.throws(() => readValue(text, 0, { type: { name: 'Text' } }, {}), /LIMIT_EXCEEDED/)
  const value = Buffer.from('精度不丢失', 'utf16le'), length = Buffer.alloc(12)
  length.writeBigUInt64LE(BigInt(value.length)); length.writeUInt32LE(value.length, 8)
  const reader = new PLPReader({ type: { name: 'NVarChar' } }), parser = { buffer: Buffer.concat([length, value.subarray(0, 3)]), position: 0 }
  assert.throws(() => reader.read(parser), (error: any) => typeof error.byteCount === 'number')
  parser.buffer = Buffer.concat([value.subarray(3), Buffer.alloc(4)]); parser.position = 0
  assert.equal(reader.read(parser), '精度不丢失')
})
