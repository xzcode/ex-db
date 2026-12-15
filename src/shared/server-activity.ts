/** Native server activity is separate from the SQL/command editor allowlist. */
export const serverActivityEngines = ['mysql', 'mariadb', 'mongodb', 'redis', 'clickhouse'] as const
export type ServerActivityEngine = typeof serverActivityEngines[number]
export type ServerActivityMode = 'query' | 'connection'
export const serverActivityActions = ['server.activityList', 'server.activityTerminate'] as const
export const ACTIVITY_PAGE_SIZE = 100
export const ACTIVITY_MAX_PAGE_SIZE = 200

export interface ServerActivityTarget { id: string; revision: string }
export interface ServerActivityRow extends ServerActivityTarget {
  user: string
  host: string
  database: string
  command: string
  state: string
  elapsedSeconds?: number
  memoryBytes?: string
  /** SQL literals/comments are removed; MongoDB documents and Redis arguments are never returned. */
  statement: string
  canQuery: boolean
  canConnection: boolean
  protection?: 'current' | 'system' | 'unsupported'
}
export interface ServerActivitySnapshot {
  engine: ServerActivityEngine
  /** Opaque identity of the observed server and, where available, observer connection. */
  scope: string
  node?: string
  currentId?: string
  observedAt: string
  visibility: 'permitted' | 'currentUser'
  rows: ServerActivityRow[]
  offset: number
  nextOffset?: number
  truncated: boolean
}
export interface ServerActivityOutcome {
  id: string
  mode: ServerActivityMode
  /** Native acknowledgement is not a claim that all side effects have rolled back. */
  state: 'submitted' | 'gone' | 'not-matched'
}
export type ServerActivityOperation =
  | { action: 'server.activityList'; engine: ServerActivityEngine; node?: string; limit?: number; offset?: number }
  | { action: 'server.activityTerminate'; engine: ServerActivityEngine; node?: string; scope: string; target: ServerActivityTarget; mode: ServerActivityMode; typedId: string; confirmed?: boolean }

const invalid = () => Error('SERVER_ACTIVITY: Invalid activity request')
const plain = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid()
  return v as Record<string, unknown>
}
function text(v: unknown, max = 256): string {
  if (typeof v !== 'string' || !v || new TextEncoder().encode(v).length > max || /[\u0000-\u001f\u007f]/.test(v)) throw invalid()
  return v
}
function digest(v: unknown): string { if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) throw invalid(); return v }
export function activityEngine(value: unknown): ServerActivityEngine {
  if (!serverActivityEngines.includes(value as ServerActivityEngine)) throw invalid()
  return value as ServerActivityEngine
}
export function activityId(engine: ServerActivityEngine, value: unknown): string {
  const id = text(value)
  if (engine === 'clickhouse') return id
  // A local mongod/mongos opid is numeric. Shard-qualified IDs are intentionally inspection-only.
  if (!/^(?:0|[1-9][0-9]{0,19})$/.test(id) || BigInt(id) > (engine === 'mongodb' ? BigInt(Number.MAX_SAFE_INTEGER) : 18_446_744_073_709_551_615n)) throw invalid()
  return id
}
export function normalizeServerActivity(input: unknown): ServerActivityOperation {
  const x = plain(input), engine = activityEngine(x.engine)
  const node = x.node === undefined ? undefined : text(x.node, 512)
  if (node !== undefined && engine !== 'redis') throw invalid()
  if (x.action === 'server.activityList') {
    const limit = x.limit ?? ACTIVITY_PAGE_SIZE, offset = x.offset ?? 0
    if (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > ACTIVITY_MAX_PAGE_SIZE || !Number.isSafeInteger(offset) || (offset as number) < 0 || (offset as number) > 1_000_000) throw invalid()
    return { action: x.action, engine, ...(node ? { node } : {}), limit: limit as number, offset: offset as number }
  }
  if (x.action !== 'server.activityTerminate') throw invalid()
  const target = plain(x.target), id = activityId(engine, target.id), mode = x.mode
  if (mode !== 'query' && mode !== 'connection' || engine === 'redis' && mode !== 'connection' || (engine === 'mongodb' || engine === 'clickhouse') && mode !== 'query' || x.typedId !== id) throw invalid()
  if (engine === 'redis' && !node) throw invalid()
  return { action: x.action, engine, ...(node ? { node } : {}), scope: digest(x.scope), target: { id, revision: digest(target.revision) }, mode, typedId: id, confirmed: x.confirmed === true }
}
export function isServerActivity(v: { action: string }): v is ServerActivityOperation { return (serverActivityActions as readonly string[]).includes(v.action) }
export function activityWrites(input: ServerActivityOperation): boolean { return normalizeServerActivity(input).action === 'server.activityTerminate' }
export function activityMatches(kind: string, input: ServerActivityOperation): boolean { return normalizeServerActivity(input).engine === kind }
export function serverActivityPreview(input: unknown): string {
  const op = normalizeServerActivity(input)
  if (op.action === 'server.activityList') return 'Native activity · ' + op.engine
  const id = op.target.id
  const command = op.engine === 'mysql' || op.engine === 'mariadb'
    ? 'KILL ' + op.mode.toUpperCase() + ' ' + id
    : op.engine === 'redis'
      ? 'CLIENT KILL ID ' + id + ' TYPE NORMAL SKIPME YES'
      : op.engine === 'mongodb'
        ? JSON.stringify({ killOp: 1, op: Number(id) }, null, 2)
        : 'KILL QUERY WHERE query_id = {id:String} AND <reviewed identity predicates> ASYNC\n' + JSON.stringify({ id }, null, 2)
  return [op.engine + (op.node ? ' · ' + op.node : ''), command, 'Snapshot: ' + op.target.revision, 'The target is rechecked before submission. Termination does not undo committed effects.'].join('\n')
}

/** Only a display helper; never a SQL parser, authorizer, or executable query. */
export function redactActivitySql(value: unknown): string {
  if (typeof value !== 'string' || !value) return ''
  // Server statements may contain connection strings or bare credentials in dialect extensions.
  if (value.length > 4096 || value.includes('$') || /\b(?:password|identified|credential|secret|token|access_key|secret_key|accesskey|backup|restore|s3|azure|remote|jdbc|odbc|url)\b/i.test(value) || /[a-z][a-z0-9+.-]*:\/\//i.test(value)) return ''
  let out = ''
  for (let i = 0; i < value.length;) {
    const ch = value[i]!
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++
      let closed = false
      while (i < value.length) {
        if (value[i] === '\\') { i += 2; continue }
        if (value[i] === quote) {
          if (value[i + 1] === quote) { i += 2; continue }
          i++; closed = true; break
        }
        i++
      }
      // Quoted identifiers are also hidden: ANSI_QUOTES / SQL modes differ by server.
      out += '?'
      if (!closed) break
      continue
    }
    if (ch === '#' || ch === '-' && value[i + 1] === '-') {
      while (i < value.length && value[i] !== '\n' && value[i] !== '\r') i++
      out += ' '; continue
    }
    if (ch === '/' && value[i + 1] === '*') {
      let depth = 1
      i += 2
      while (i < value.length && depth) {
        if (value[i] === '/' && value[i + 1] === '*') { depth++; i += 2 }
        else if (value[i] === '*' && value[i + 1] === '/') { depth--; i += 2 }
        else i++
      }
      out += ' '; continue
    }
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z_$0-9]/.test(value[i - 1]!))) {
      const number = /^(?:0x[0-9a-f]+|0b[01]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?)/i.exec(value.slice(i))!
      i += number[0].length; out += '?'; continue
    }
    out += /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(ch) ? ' ' : ch
    i++
  }
  return out.replace(/\s+/g, ' ').trim().slice(0,4096)
}
