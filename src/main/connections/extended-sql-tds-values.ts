import { createRequire } from 'node:module'
import { SQL_VALUE_BYTES, SqlDriverError } from './extended-sql-values'
/** Tedious 20.6.0 converts DECIMAL/MONEY to doubles and temporal values to Date.
 * This worker-local extension reads their documented MS-TDS representations
 * before those lossy conversions. It is guarded by an exact driver version and
 * tested with split packets, 38-digit decimals and 100 ns timestamps.
 * Protocol: https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-tds/786f5b8a-f87d-4980-9070-b9b7274c681d
 */
interface TdsMetadata { type: { name: string }; scale?: number; precision?: number; dataLength?: number }
interface TdsValue { value: unknown; offset: number }
const handled = new Set(['DecimalN', 'NumericN', 'Money', 'SmallMoney', 'MoneyN', 'Date', 'Time', 'DateTime2', 'DateTimeOffset', 'DateTime', 'SmallDateTime', 'DateTimeN'])
const DAY_MS = 86400000
const EPOCH_YEAR_ONE = -62135596800000
export function tdsColumnType(metadata: TdsMetadata): string {
  const name = metadata.type.name
  if (name === 'NumericN' || name === 'DecimalN') return `${name === 'NumericN' ? 'numeric' : 'decimal'}(${metadata.precision || 38},${metadata.scale || 0})`
  if (name === 'IntN') return metadata.dataLength === 1 ? 'tinyint' : metadata.dataLength === 2 ? 'smallint' : metadata.dataLength === 8 ? 'bigint' : 'int'
  if (name === 'FloatN') return metadata.dataLength === 4 ? 'real' : 'float'
  if (name === 'MoneyN') return metadata.dataLength === 4 ? 'smallmoney' : 'money'
  if (name === 'DateTimeN') return metadata.dataLength === 4 ? 'smalldatetime' : 'datetime'
  if (name === 'BitN') return 'bit'
  if (['Time', 'DateTime2', 'DateTimeOffset'].includes(name)) return `${name.toLowerCase()}(${metadata.scale || 0})`
  return name.toLowerCase()
}
export class TdsIncomplete { constructor(readonly byteCount: number) {} }
const unsigned = (buffer: Buffer, start: number, length: number): bigint => {
  let value = 0n
  for (let index = length - 1; index >= 0; index--) value = (value << 8n) | BigInt(buffer[start + index])
  return value
}
function decimal(value: bigint, scale: number): string {
  const negative = value < 0n
  let digits = (negative ? -value : value).toString().padStart(scale + 1, '0')
  if (scale) digits = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
  return (negative ? '-' : '') + digits
}
const calendar = (days: number): string => new Date(EPOCH_YEAR_ONE + days * DAY_MS).toISOString().slice(0, 10)
function clock(ticks: bigint, scale: number): string {
  const unit = 10n ** BigInt(scale)
  const seconds = ticks / unit, fraction = ticks % unit
  const pad = (v: bigint) => v.toString().padStart(2, '0')
  return `${pad(seconds / 3600n)}:${pad(seconds / 60n % 60n)}:${pad(seconds % 60n)}${scale ? '.' + fraction.toString().padStart(scale, '0') : ''}`
}
export function readTdsExactValue(buffer: Buffer, start: number, metadata: TdsMetadata): TdsValue | undefined {
  const type = metadata.type.name
  if (!handled.has(type)) return undefined
  let offset = start
  const need = (n: number) => { if (buffer.length < offset + n) throw new TdsIncomplete(offset + n) }
  let length: number
  if (['Money', 'DateTime'].includes(type)) length = 8
  else if (['SmallMoney', 'SmallDateTime'].includes(type)) length = 4
  else { need(1); length = buffer[offset++]; if (length === 0) return { value: null, offset } }
  need(length)
  const end = offset + length
  if (type === 'DecimalN' || type === 'NumericN') {
    const scale = metadata.scale || 0
    if (![5, 9, 13, 17].includes(length) || scale < 0 || scale > 38 || ![0, 1].includes(buffer[offset])) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server decimal encoding')
    const magnitude = unsigned(buffer, offset + 1, length - 1)
    return { value: decimal(buffer[offset] ? magnitude : -magnitude, scale), offset: end }
  }
  if (type === 'Money' || type === 'SmallMoney' || type === 'MoneyN') {
    if (![4, 8].includes(length)) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server money encoding')
    const value = length === 4 ? BigInt(buffer.readInt32LE(offset)) : (BigInt(buffer.readInt32LE(offset)) << 32n) + BigInt(buffer.readUInt32LE(offset + 4))
    return { value: decimal(value, 4), offset: end }
  }
  if (type === 'DateTime' || type === 'SmallDateTime' || type === 'DateTimeN') {
    if (![4, 8].includes(length)) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server datetime encoding')
    const days = length === 4 ? buffer.readUInt16LE(offset) : buffer.readInt32LE(offset)
    const millis = length === 4 ? buffer.readUInt16LE(offset + 2) * 60000 : Math.round(buffer.readUInt32LE(offset + 4) * 1000 / 300)
    return { value: new Date(Date.UTC(1900, 0, 1) + days * DAY_MS + millis).toISOString().replace('T', ' ').replace('Z', ''), offset: end }
  }
  if (type === 'Date') {
    if (length !== 3) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server date encoding')
    return { value: calendar(buffer.readUIntLE(offset, 3)), offset: end }
  }
  const scale = metadata.scale || 0
  if (!Number.isInteger(scale) || scale < 0 || scale > 7) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server time scale')
  const timeLength = scale <= 2 ? 3 : scale <= 4 ? 4 : 5
  const expected = timeLength + (type === 'DateTime2' ? 3 : type === 'DateTimeOffset' ? 5 : 0)
  if (length !== expected) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server time encoding')
  let ticks = unsigned(buffer, offset, timeLength)
  if (type === 'Time') return { value: clock(ticks, scale), offset: end }
  let days = buffer.readUIntLE(offset + timeLength, 3)
  let suffix = ''
  if (type === 'DateTimeOffset') {
    const minutes = buffer.readInt16LE(offset + timeLength + 3)
    if (Math.abs(minutes) > 840) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server timezone offset')
    // DATETIMEOFFSET carries UTC clock/date followed by the original offset.
    const day = 86400n * 10n ** BigInt(scale)
    ticks += BigInt(minutes * 60) * 10n ** BigInt(scale)
    if (ticks < 0n) { ticks += day; days-- }
    if (ticks >= day) { ticks -= day; days++ }
    suffix = ` ${minutes < 0 ? '-' : '+'}${Math.floor(Math.abs(minutes) / 60).toString().padStart(2, '0')}:${(Math.abs(minutes) % 60).toString().padStart(2, '0')}`
  }
  return { value: `${calendar(days)} ${clock(ticks, scale)}${suffix}`, offset: end }
}

let installed = false
export function installExactTdsValues(requireDriver: NodeRequire): void {
  if (installed) return
  if (requireDriver('tedious/package.json').version !== '20.6.0') throw new SqlDriverError('DRIVER_VERSION: Exact SQL Server decoding requires the verified Tedious 20.6.0 build')
  const parser = requireDriver('tedious/lib/value-parser'), helpers = requireDriver('tedious/lib/token/helpers')
  if (typeof parser.readValue !== 'function' || typeof helpers.NotEnoughDataError !== 'function') throw new SqlDriverError('DRIVER_VERSION: SQL Server value parser contract changed')
  const original = parser.readValue
  parser.readValue = (buffer: Buffer, offset: number, metadata: TdsMetadata, options: unknown): TdsValue => {
    try {
      // Legacy LOBs carry a length after their text pointer and timestamp. Reject
      // an oversized value before the native parser accumulates its full body.
      if (['Text', 'NText', 'Image'].includes(metadata.type.name) && buffer.length > offset) {
        const pointer = buffer[offset]
        const lengthAt = offset + 1 + pointer + 8
        if (pointer && buffer.length >= lengthAt + 4 && buffer.readUInt32LE(lengthAt) > SQL_VALUE_BYTES) throw new SqlDriverError('LIMIT_EXCEEDED: SQL Server value exceeds the preview budget')
      }
      return readTdsExactValue(buffer, offset, metadata) || original(buffer, offset, metadata, options)
    }
    catch (error) { if (error instanceof TdsIncomplete) throw new helpers.NotEnoughDataError(error.byteCount); throw error }
  }
  const iconv = createRequire(requireDriver.resolve('tedious'))('iconv-lite')
  // TDS MAX/XML values use a chunked representation. Bound both the declared
  // length and unknown-length streams before retaining their byte payloads.
  parser.PLPReader = class {
    private expected: bigint | undefined
    private length = 0
    private remaining = 0
    private chunks: Buffer[] = []
    constructor(private metadata: TdsMetadata & { collation?: { codepage?: string } }) {}
    read(input: { buffer: Buffer; position: number }): unknown {
      const requireBytes = (size: number) => { if (input.buffer.length < input.position + size) throw new helpers.NotEnoughDataError(input.position + size) }
      if (this.expected === undefined) {
        requireBytes(8); this.expected = input.buffer.readBigUInt64LE(input.position); input.position += 8
        if (this.expected !== 0xffffffffffffffffn && this.expected !== 0xfffffffffffffffen && this.expected > BigInt(SQL_VALUE_BYTES)) throw new SqlDriverError('LIMIT_EXCEEDED: SQL Server value exceeds the preview budget')
      }
      if (this.expected === 0xffffffffffffffffn) return null
      for (;;) {
        if (this.remaining === 0) {
          requireBytes(4); this.remaining = input.buffer.readUInt32LE(input.position); input.position += 4
          if (!this.remaining) break
          if (this.length + this.remaining > SQL_VALUE_BYTES) throw new SqlDriverError('LIMIT_EXCEEDED: SQL Server value exceeds the preview budget')
        }
        requireBytes(1)
        const count = Math.min(this.remaining, input.buffer.length - input.position)
        this.chunks.push(input.buffer.subarray(input.position, input.position + count))
        this.length += count; this.remaining -= count; input.position += count
      }
      if (this.expected !== 0xfffffffffffffffen && this.expected !== BigInt(this.length)) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid SQL Server large value length')
      const data = Buffer.concat(this.chunks, this.length)
      if (this.metadata.type.name === 'NVarChar' || this.metadata.type.name === 'Xml') return data.toString('utf16le')
      if (this.metadata.type.name === 'VarChar') return iconv.decode(data, this.metadata.collation?.codepage || 'utf8')
      return data
    }
  }
  installed = true
}
