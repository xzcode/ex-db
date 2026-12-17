import type { SqlValue } from '../../shared/types'
import type { NativeSqlColumn, NativeSqlRequest, NativeSqlResult } from './extended-sql-contract'

export const SQL_VALUE_BYTES = 512 * 1024
/** Only locally constructed diagnostics may cross the privileged IPC boundary.
 * Native database error messages can contain passwords or arbitrary SQL data. */
export class SqlDriverError extends Error {}
export function oracleIntervalString(value: unknown, family: 'YM' | 'DS'): string | null {
  if (value === null) return null
  const fields = family === 'YM' ? ['years', 'months'] : ['days', 'hours', 'minutes', 'seconds', 'fseconds']
  const components = fields.map(field => (value as Record<string, unknown>)?.[field])
  if (!components.every(component => typeof component === 'number' && Number.isSafeInteger(component))) throw new SqlDriverError('UNSUPPORTED_TYPE: Invalid Oracle interval')
  const n = components.map(component => BigInt(component as number))
  const total = family === 'YM' ? n[0] * 12n + n[1] : (((n[0] * 24n + n[1]) * 60n + n[2]) * 60n + n[3]) * 1000000000n + n[4]
  const sign = total < 0n ? '-' : '+', magnitude = total < 0n ? -total : total
  const two = (number: bigint) => number.toString().padStart(2, '0')
  if (family === 'YM') return `${sign}${magnitude / 12n}-${two(magnitude % 12n)}`
  const seconds = magnitude / 1000000000n
  return `${sign}${seconds / 86400n} ${two(seconds / 3600n % 24n)}:${two(seconds / 60n % 60n)}:${two(seconds % 60n)}.${(magnitude % 1000000000n).toString().padStart(9, '0')}`
}
export class SqlResultBudget {
  readonly result: NativeSqlResult = { columns: [], rows: [] }
  readonly maxRows: number
  readonly maxBytes: number
  private bytes = 0
  constructor(request: NativeSqlRequest) {
    this.maxRows = limit(request.maxRows, 500, 1, 10000)
    this.maxBytes = limit(request.maxBytes, 2 * 1024 * 1024, 1024, 16 * 1024 * 1024)
  }
  columns(columns: NativeSqlColumn[]): void {
    if (columns.length > 1000) throw new SqlDriverError('LIMIT_EXCEEDED: Too many SQL result columns')
    this.result.columns = columns
    this.bytes = Buffer.byteLength(JSON.stringify(columns))
    if (this.bytes > this.maxBytes) throw new SqlDriverError('LIMIT_EXCEEDED: SQL result metadata exceeds the result budget')
  }
  add(input: unknown[]): boolean {
    if (this.result.rows.length >= this.maxRows) { this.result.truncated = true; return false }
    const row: (SqlValue | Buffer)[] = []
    let bytes = 2
    for (const value of input) {
      const normalized = sqlValue(value)
      const size = Buffer.isBuffer(normalized) ? normalized.length : Buffer.byteLength(JSON.stringify(normalized))
      if (size > SQL_VALUE_BYTES || this.bytes + bytes + size > this.maxBytes) { this.result.truncated = true; return false }
      row.push(normalized); bytes += size + 1
    }
    this.bytes += bytes
    this.result.rows.push(row)
    return true
  }
}
function limit(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new SqlDriverError('INVALID_INPUT: Invalid SQL result limit')
  return value
}
export function sqlValue(value: unknown): SqlValue | Buffer {
  if (value === null || value === undefined) return null
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value)
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) throw new SqlDriverError('UNSUPPORTED_TYPE: Driver returned an imprecise integer')
    return value
  }
  // Native date paths are configured for strings; an unexpected Date would lose
  // timezone and sub-millisecond information, so fail instead of fabricating it.
  throw new SqlDriverError('UNSUPPORTED_TYPE: Convert this database value explicitly to text or binary in the query')
}

export function safeDriverError(error: unknown, engine: string): string {
  const e = error as { message?: unknown; code?: unknown; errorNum?: unknown; number?: unknown; errCode?: unknown }
  const text = typeof e?.message === 'string' ? e.message : ''
  if (error instanceof SqlDriverError) return text.slice(0, 400)
  const rawCode = e?.code ?? e?.errorNum ?? e?.number ?? e?.errCode
  const code = typeof rawCode === 'number' && Number.isSafeInteger(rawCode) ? String(rawCode) : typeof rawCode === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(rawCode) ? rawCode : 'DRIVER_ERROR'
  // Native messages may echo SQL literals, credentials, paths or connection URIs.
  return `DATABASE_ERROR: ${engine} (${code}); check connection settings, SQL syntax and server privileges`
}
