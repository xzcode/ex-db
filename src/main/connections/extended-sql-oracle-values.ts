import { SqlDriverError } from './extended-sql-values'

/** node-oracledb 26.1 Thin converts even VARCHAR fetch requests for temporal
 * columns through JavaScript Date. Intercept only its TTC temporal reader in
 * this isolated worker, before milliseconds and original offsets are lost.
 * The pinned driver's own BaseBuffer defines the 7/11/13-byte representation:
 * https://github.com/oracle/node-oracledb/blob/v26.1.0/lib/impl/datahandlers/buffer.js
 */
export type OracleTemporalKind = 'DATE' | 'TIMESTAMP' | 'TIMESTAMP_TZ' | 'TIMESTAMP_LTZ'
interface OracleCapabilities { dbTzOffset?: number | null; dbTzRegion?: string | null }
class OracleTemporalValue {
  constructor(readonly bytes: Buffer, readonly databaseZone: boolean, readonly databaseOffset?: number) {}
}
const invalid = (reason = 'Invalid Oracle temporal encoding'): never => { throw new SqlDriverError('UNSUPPORTED_TYPE: ' + reason + '; use an explicit TO_CHAR projection') }
const pad = (value: number, length = 2) => String(value).padStart(length, '0')

export function readOracleTemporal(bytes: Buffer, databaseZone = false, capabilities?: OracleCapabilities): unknown {
  if (![7, 11, 13].includes(bytes.length)) return invalid()
  const year = (bytes[0] - 100) * 100 + bytes[1] - 100
  if (year < 1 || year > 9999 || bytes[2] < 1 || bytes[2] > 12 || bytes[3] < 1 || bytes[3] > 31 || bytes[4] < 1 || bytes[4] > 24 || bytes[5] < 1 || bytes[5] > 60 || bytes[6] < 1 || bytes[6] > 60) return invalid('Oracle BC or out-of-range temporal value')
  if (bytes.length >= 11 && bytes.readUInt32BE(7) > 999999999) return invalid()
  if (databaseZone && (capabilities?.dbTzRegion || !Number.isInteger(capabilities?.dbTzOffset))) return invalid('Oracle LOCAL TIME ZONE requires a known fixed database timezone')
  return new OracleTemporalValue(Buffer.from(bytes), databaseZone, databaseZone ? capabilities!.dbTzOffset! : undefined)
}

function calendar(bytes: Buffer, shiftMinutes = 0): string {
  const year = (bytes[0] - 100) * 100 + bytes[1] - 100
  // Date is used only for exact whole-second calendar arithmetic. Nanoseconds
  // never pass through it, and years 1..99 avoid Date.UTC's 1900-year shortcut.
  const date = new Date(0)
  date.setUTCFullYear(year, bytes[2] - 1, bytes[3])
  date.setUTCHours(bytes[4] - 1, bytes[5] - 1, bytes[6] - 1, 0)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== bytes[2] - 1 || date.getUTCDate() !== bytes[3]) return invalid()
  date.setTime(date.getTime() + shiftMinutes * 60000)
  if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return invalid()
  return date.toISOString().slice(0, 19).replace('T', ' ')
}

export function oracleTemporalString(value: unknown, kind: OracleTemporalKind): string | null {
  if (value === null) return null
  if (!(value instanceof OracleTemporalValue)) return invalid('Oracle temporal decoder contract changed')
  const bytes = value.bytes
  const fraction = pad(bytes.length >= 11 ? bytes.readUInt32BE(7) : 0, 9)
  if (kind === 'DATE') return calendar(bytes)
  if (kind === 'TIMESTAMP') return calendar(bytes) + '.' + fraction
  if (kind === 'TIMESTAMP_LTZ') {
    if (!value.databaseZone || value.databaseOffset === undefined) return invalid()
    // The worker fixes SESSIONTIMEZONE to UTC. TTC LTZ fields are expressed
    // in DBTIMEZONE, so normalize whole seconds to that stable session zone.
    return calendar(bytes, -value.databaseOffset) + '.' + fraction
  }
  if (bytes.length !== 13 || (bytes[11] & 0x80) !== 0) return invalid('Oracle timezone region encoding is not supported')
  const hours = bytes[11] - 20, minutes = bytes[12] - 60, offset = hours * 60 + minutes
  if (Math.abs(minutes) > 59 || offset < -720 || offset > 840 || hours && minutes && Math.sign(hours) !== Math.sign(minutes)) return invalid()
  // TTC TIMESTAMP WITH TIME ZONE carries a UTC calendar plus the stored offset.
  const suffix = (offset < 0 ? '-' : '+') + pad(Math.floor(Math.abs(offset) / 60)) + ':' + pad(Math.abs(offset) % 60)
  return calendar(bytes, offset) + '.' + fraction + ' ' + suffix
}

let installed = false
export function installExactOracleValues(requireDriver: NodeRequire): void {
  if (installed) return
  if (requireDriver('oracledb/package.json').version !== '26.1.0') throw new SqlDriverError('DRIVER_VERSION: Exact Oracle temporal decoding requires the verified node-oracledb 26.1.0 build')
  const { BaseBuffer } = requireDriver('oracledb/lib/impl/datahandlers/buffer')
  if (typeof BaseBuffer?.prototype?.readOracleDate !== 'function' || typeof BaseBuffer.prototype.readBytesWithLength !== 'function') throw new SqlDriverError('DRIVER_VERSION: Oracle temporal reader contract changed')
  BaseBuffer.prototype.readOracleDate = function (_useLocalTime: boolean, useDbTz = false): unknown {
    const bytes = this.readBytesWithLength()
    return bytes === null ? null : readOracleTemporal(bytes, useDbTz, this.caps)
  }
  installed = true
}
