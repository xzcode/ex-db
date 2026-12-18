import type { DatabaseKind, DatabaseOperation, ExplorerNode, OperationResult, SqlValue } from './types'

/** Search is deliberately scoped by the user; neither catalog discovery nor
 * opening this dialog scans table data. All values travel as bound parameters
 * or MongoDB $literal expressions, never as SQL or regular expressions. */
export type DataSearchKind = Exclude<DatabaseKind, 'redis'>
export type DataSearchMode = 'exact' | 'contains' | 'null'
export const DATA_SEARCH_MAX_OBJECTS = 100
export const DATA_SEARCH_MAX_FIELDS = 50
export const DATA_SEARCH_MAX_ROWS = 1000
export const DATA_SEARCH_MAX_BYTES = 4 * 1024 * 1024
export const DATA_SEARCH_CELL_CHARS = 1000

export interface DataSearchField { name: string; type: string; supported: boolean }
export interface DataSearchTarget { node: ExplorerNode; fields: string[] }
export interface DataSearchOptions { mode: DataSearchMode; text: string; perObjectLimit: number }
export interface DataSearchObjectResult {
  target: DataSearchTarget
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'limited'
  columns: string[]
  rows: Record<string, string>[]
  nullCells: number[][]
  missingCells: number[][]
  truncated: boolean
  valuesTruncated: boolean
  error?: string
}
export interface DataSearchReport {
  state: 'running' | 'completed' | 'cancelled' | 'limited'
  results: DataSearchObjectResult[]
  processed: number
  rowCount: number
}
export interface DataSearchRunner {
  execute(operation: DatabaseOperation): Promise<OperationResult>
  signal?: AbortSignal
  progress?(report: DataSearchReport): void
}

const utf8 = new TextEncoder()
export function dataSearchSupported(kind: DatabaseKind): kind is DataSearchKind { return kind !== 'redis' }

function name(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw Error('DATA_SEARCH: 对象或字段名称无效')
  }
  return value
}

function identifier(kind: DataSearchKind, input: string): string {
  const value = name(input)
  if (kind === 'mysql' || kind === 'mariadb') {
    // The existing SQL policy refuses backslashes even inside identifiers.
    // Preserve that boundary instead of silently changing the requested name.
    if (value.includes('\\')) throw Error('DATA_SEARCH: 当前 SQL 策略不支持名称中的反斜杠')
    return '`' + value.replaceAll('`', '``') + '`'
  }
  if (kind === 'clickhouse') return '"' + value.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"'
  return '"' + value.replaceAll('"', '""') + '"'
}

export function validateDataSearch(options: DataSearchOptions): void {
  if (!['exact', 'contains', 'null'].includes(options.mode) || typeof options.text !== 'string' || utf8.encode(options.text).length > 4096) {
    throw Error('DATA_SEARCH: 搜索文本最多 4096 字节')
  }
  if (options.mode === 'contains' && !options.text.length) throw Error('DATA_SEARCH: 包含搜索请输入非空文本')
  if (!Number.isInteger(options.perObjectLimit) || options.perObjectLimit < 1 || options.perObjectLimit > 500) {
    throw Error('DATA_SEARCH: 每个对象的结果上限为 1–500 行')
  }
}

function targetFields(target: DataSearchTarget): string[] {
  name(target.node.database); name(target.node.entity)
  if (!['table', 'view', 'collection'].includes(target.node.kind)) throw Error('DATA_SEARCH: 请选择表、视图或集合')
  if (!Array.isArray(target.fields) || !target.fields.length || target.fields.length > DATA_SEARCH_MAX_FIELDS) {
    throw Error('DATA_SEARCH: 每个对象请选择 1–50 个字段')
  }
  const fields = target.fields.map(name)
  if (new Set(fields).size !== fields.length) throw Error('DATA_SEARCH: 字段不可重复')
  return fields
}

/** Text comparison uses each server's scalar-to-text representation. Binary
 * SQL comparisons / MongoDB code-point expressions keep case and trailing spaces
 * significant. Contains is literal: %, _, backslashes and regex metacharacters
 * never acquire wildcard meanings. Null is a separate mode, excluding missing. */
export function compileDataSearch(kind: DataSearchKind, target: DataSearchTarget, options: DataSearchOptions): DatabaseOperation {
  if (!dataSearchSupported(kind)) throw Error('DATA_SEARCH: Redis 请使用现有 SCAN 键搜索')
  validateDataSearch(options)
  const fields = targetFields(target), database = target.node.database!, entity = target.node.entity!
  if (kind === 'sqlite' && database !== 'main') throw Error('DATA_SEARCH: SQLite 仅支持 main 数据库')
  const { mode, text, perObjectLimit: limit } = options
  if (kind === 'mongodb') {
    const predicates = fields.map(field => {
      const value = { $getField: { field: { $literal: field }, input: '$$ROOT' } }
      const type = { $type: '$$value' }
      const converted = { $convert: { input: '$$value', to: 'string', onError: null, onNull: null } }
      const position = { $indexOfCP: [converted, { $literal: text }] }
      // Code-point operators do not use collation. Avoid overriding a view's
      // fixed collation while still keeping exact matching case-sensitive.
      const comparison = mode === 'exact'
        ? { $and: [{ $eq: [position, 0] }, { $eq: [{ $strLenCP: { $ifNull: [converted, ''] } }, [...text].length] }] }
        : { $gte: [position, 0] }
      return { $let: { vars: { value }, in: mode === 'null'
        ? { $eq: [type, 'null'] }
        : { $cond: [{ $in: [type, ['string', 'int', 'long', 'double', 'decimal', 'bool', 'date', 'objectId']] }, comparison, false] } } }
    })
    return { action: 'mongo.find', database, entity, filter: JSON.stringify({ $expr: { $or: predicates } }), limit,
      settings: { maxTimeMS: 25000, batchSize: Math.min(limit + 1, 50) } }
  }

  const columns = fields.map(field => identifier(kind, field))
  const table = identifier(kind, database) + '.' + identifier(kind, entity)
  const parameters: SqlValue[] = []
  const predicates = columns.map(column => {
    if (mode === 'null') return column + ' IS NULL'
    if (kind === 'clickhouse') {
      return mode === 'exact' ? 'toString(' + column + ') = {search:String}' : 'position(toString(' + column + '), {search:String}) > 0'
    }
    parameters.push(text)
    if (kind === 'sqlite') {
      const compare = mode === 'exact' ? 'CAST(' + column + ' AS TEXT) COLLATE BINARY = ? COLLATE BINARY' : 'instr(CAST(' + column + ' AS TEXT), ?) > 0'
      // SQLite columns can mix storage classes regardless of declared type.
      return "(typeof(" + column + ") IN ('text','integer','real') AND " + compare + ')'
    }
    const converted = 'CAST(CAST(' + column + ' AS CHAR) AS BINARY)'
    return mode === 'exact' ? converted + ' = CAST(? AS BINARY)' : 'INSTR(' + converted + ', CAST(? AS BINARY)) > 0'
  })
  // ClickHouse does not wrap arbitrary queries in a page limit. The extra row
  // lets every adapter report truncation without running an unbounded count.
  const sql = 'SELECT ' + columns.join(', ') + ' FROM ' + table + ' WHERE (' + predicates.join(') OR (') + ') LIMIT ' + (limit + 1)
  return kind === 'clickhouse'
    ? { action: 'clickhouse.query', database, sql, ...(mode !== 'null' ? { parameters: { search: text } } : {}), limit }
    : { action: 'mysql.query', database, sql, parameters, limit }
}

/** SQL metadata only; callers use an explicit, separately labelled sample for
 * MongoDB because collections do not have a complete fixed field catalog. */
export function dataSearchFields(kind: DataSearchKind, result: OperationResult): DataSearchField[] {
  if (kind === 'mongodb') {
    const seen = new Set<string>()
    return result.columns.filter(field => !seen.has(field) && !!seen.add(field)).map(field => ({ name: field, type: '', supported: true }))
  }
  const seen = new Set<string>()
  return result.rows.flatMap(row => {
    const field = kind === 'mysql' || kind === 'mariadb' ? row.Field ?? row.name : row.name ?? row.Field
    if (typeof field !== 'string' || !field.length || seen.has(field)) return []
    seen.add(field)
    const type = (row.Type ?? row.type ?? '').trim()
    let supported = true
    if (kind === 'mysql' || kind === 'mariadb') supported = !/^(?:binary|varbinary|tinyblob|blob|mediumblob|longblob|bit|json|geometry|point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection|vector)\b/i.test(type)
    if (kind === 'clickhouse') {
      let base = type
      for (let i = 0; i < 4 && /^(Nullable|LowCardinality)\(/.test(base); i++) base = base.slice(base.indexOf('(') + 1, -1)
      supported = /^(?:String|FixedString\(|U?Int(?:8|16|32|64|128|256)$|Float(?:32|64)$|Decimal(?:32|64|128|256)?\(|Bool$|Date(?:32|Time(?:64)?)?(?:\(|$)|UUID$|IPv[46]$|Enum(?:8|16)\()/.test(base)
    }
    return [{ name: field, type, supported }]
  })
}

export function dataSearchTargetKey(node: ExplorerNode): string { return JSON.stringify([node.database, node.entity]) }

/** Sequential execution preserves an understandable cancel boundary and avoids
 * saturating the connection. Each object's failure is independent. Hard total
 * budgets keep many small server pages from becoming an unbounded renderer. */
export async function runDataSearch(kind: DataSearchKind, targets: DataSearchTarget[], options: DataSearchOptions, runner: DataSearchRunner): Promise<DataSearchReport> {
  validateDataSearch(options)
  if (!targets.length || targets.length > DATA_SEARCH_MAX_OBJECTS || new Set(targets.map(target => dataSearchTargetKey(target.node))).size !== targets.length) {
    throw Error('DATA_SEARCH: 请选择 1–100 个不同对象')
  }
  const snapshot = targets.map(target => ({ node: { ...target.node }, fields: [...targetFields(target)] }))
  const report: DataSearchReport = {
    state: 'running', processed: 0, rowCount: 0,
    results: snapshot.map(target => ({ target, state: 'queued', columns: [...target.fields], rows: [], nullCells: [], missingCells: [], truncated: false, valuesTruncated: false })),
  }
  let bytes = 0
  const notify = () => runner.progress?.(report)
  notify()
  for (const result of report.results) {
    if (runner.signal?.aborted) { report.state = 'cancelled'; break }
    if (report.rowCount >= DATA_SEARCH_MAX_ROWS || bytes >= DATA_SEARCH_MAX_BYTES) { report.state = 'limited'; break }
    result.state = 'running'; notify()
    try {
      const remaining = Math.min(options.perObjectLimit, DATA_SEARCH_MAX_ROWS - report.rowCount)
      const operation = compileDataSearch(kind, result.target, { ...options, perObjectLimit: remaining })
      const response = await runner.execute(operation)
      if (runner.signal?.aborted) { result.state = 'cancelled'; report.state = 'cancelled'; break }
      if (response.disconnected) throw Error('DATA_SEARCH: 数据库连接已断开')
      result.truncated = !!response.truncated || response.nextOffset !== undefined || !!response.nextCursor || response.rows.length > remaining
      for (const [rowIndex, original] of response.rows.slice(0, remaining).entries()) {
        // The ordinary MongoDB grid has a 100-column display window. Canonical
        // documents retain selected top-level fields outside that window.
        const document = kind === 'mongodb' && response.documents?.[rowIndex]
          ? JSON.parse(response.documents[rowIndex]!) as Record<string, unknown> : undefined
        const source = document || original
        const row: Record<string, string> = Object.create(null), nulls: number[] = [], missing: number[] = []
        for (const [columnIndex, column] of result.columns.entries()) {
          if (!Object.hasOwn(source, column)) { missing.push(columnIndex); row[column] = ''; continue }
          const sourceColumn = response.columns.indexOf(column)
          if (document ? source[column] === null : sourceColumn >= 0 && response.nullCells?.[rowIndex]?.includes(sourceColumn) || response.bsonTypes?.[rowIndex]?.children[column] === 'Null') nulls.push(columnIndex)
          const raw = source[column]
          const value = document && raw !== null && typeof raw === 'object' ? JSON.stringify(raw) : String(raw ?? '')
          result.valuesTruncated ||= value.length > DATA_SEARCH_CELL_CHARS
          row[column] = value.slice(0, DATA_SEARCH_CELL_CHARS)
        }
        const size = utf8.encode(JSON.stringify(row)).length
        if (bytes + size > DATA_SEARCH_MAX_BYTES) { result.truncated = true; report.state = 'limited'; break }
        bytes += size; result.rows.push(row); result.nullCells.push(nulls); result.missingCells.push(missing); report.rowCount++
      }
      result.state = 'completed'
    } catch (error) {
      if (runner.signal?.aborted) { result.state = 'cancelled'; report.state = 'cancelled'; break }
      result.state = 'failed'; result.error = error instanceof Error ? error.message : String(error)
    }
    report.processed++; notify()
    if (report.state === 'limited') break
  }
  if (report.state === 'running') report.state = 'completed'
  for (const result of report.results) if (result.state === 'queued') result.state = report.state === 'cancelled' ? 'cancelled' : 'limited'
  notify()
  return report
}
