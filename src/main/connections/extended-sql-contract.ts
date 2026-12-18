import type { ExtendedSqlKind } from '../../shared/extended-sql'
import type { SqlValue } from '../../shared/types'

export interface NativeSqlColumn { name: string; type: string; binary?: boolean }
export interface NativeSqlResult {
  columns: NativeSqlColumn[]
  rows: (SqlValue | Buffer)[][]
  affectedRows?: number
  truncated?: boolean
}
export interface NativeSqlRequest {
  sql: string
  parameters?: SqlValue[]
  maxRows?: number
  maxBytes?: number
  timeoutMs?: number
  signal?: AbortSignal
}
/** Driver bindings are native: $n (PostgreSQL/Gauss), :n (Oracle), @pn (SQL Server), ? (DM/Yashan). */
export interface NativeSqlConnection {
  kind: ExtendedSqlKind
  serverVersion: string
  query(request: NativeSqlRequest): Promise<NativeSqlResult>
  begin(readOnly?: boolean): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
  close(): Promise<void>
  cancel(): Promise<void>
  disconnected(): boolean
}
