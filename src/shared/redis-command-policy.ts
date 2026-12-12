const MAX_STRING=64*1024
const PAGE=100
const byteLength=(value:string)=>new TextEncoder().encode(value).length
const READ_COMMANDS = new Set(['PING', 'TYPE', 'TTL', 'PTTL', 'EXISTS', 'STRLEN', 'HLEN', 'LLEN', 'SCARD', 'ZCARD', 'XLEN', 'GET', 'GETRANGE', 'LRANGE', 'ZRANGE', 'SCAN', 'HSCAN', 'SSCAN', 'ZSCAN', 'XRANGE', 'HGET', 'HSTRLEN', 'HEXISTS', 'SISMEMBER', 'ZSCORE'])
export const MUTATIONS: Record<string, Set<string>> = {
  string: new Set(['APPEND', 'INCRBY', 'DECRBY', 'SETRANGE']),
  hash: new Set(['HSET', 'HDEL', 'HINCRBY']),
  list: new Set(['LPUSH', 'RPUSH', 'LSET', 'LREM', 'LTRIM', 'LPOP', 'RPOP']),
  set: new Set(['SADD', 'SREM']),
  zset: new Set(['ZADD', 'ZREM', 'ZINCRBY']),
  stream: new Set(['XADD', 'XDEL', 'XTRIM']),
}
const WRITE_COMMANDS = new Set(['SET', 'DEL', 'UNLINK', 'EXPIRE', 'PERSIST', ...Object.values(MUTATIONS).flatMap(x => [...x])])
export function redisCommandWrites(args: string[]): boolean { return !READ_COMMANDS.has(String(args?.[0] || '').toUpperCase()) }
function string(value: unknown, label: string, max = MAX_STRING): string {
  if (typeof value !== 'string' || byteLength(value) > max || value.includes('\0')) throw new Error(`${label}必须是限长 UTF-8 字符串`)
  return value
}
function key(value: unknown): string { return string(value, 'Key', 4096) }
function number(value: unknown, label: string, min: number, max: number): number {
  const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value
  if (!Number.isSafeInteger(n) || (n as number) < min || (n as number) > max) throw new Error(`${label}超出允许范围 ${min}–${max}`)
  return n as number
}
function cursor(value: unknown): string {
  const result = value === undefined ? '0' : String(value)
  if (!/^\d{1,20}$/.test(result) || BigInt(result) > 18446744073709551615n) throw new Error('SCAN 游标无效')
  return result
}
function args(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 202 || input.some(x => typeof x !== 'string' || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x) || byteLength(x) > MAX_STRING)) throw new Error('命令参数最多202项，每项不超过64 KiB')
  if (byteLength(JSON.stringify(input)) > 1024 * 1024) throw new Error('命令参数总量不能超过1 MiB')
  return input
}
function fields(values: string[], start: number): void { if (values.length < start + 2 || (values.length - start) % 2 !== 0) throw new Error('需要完整的字段/值参数对') }
/** Validate the complete command, not just the verb; prohibit server/admin/script/blocking commands. */
export function validateRedisCommand(input: unknown): string[] {
  const parts = args(input)
  if (!parts.length) throw new Error('请输入 Redis 命令')
  const command = parts[0].toUpperCase()
  if (!READ_COMMANDS.has(command) && !WRITE_COMMANDS.has(command)) throw new Error('命令未开放：不支持管理、脚本、订阅、阻塞、多命令事务或全量读取命令')
  const p = parts.slice(1)
  if (command === 'PING') { if (p.length > 1) throw new Error('PING 参数错误'); return [command, ...p] }
  if (['SCAN', 'HSCAN', 'SSCAN', 'ZSCAN'].includes(command)) {
    if (command !== 'SCAN') key(p[0])
    const index = command === 'SCAN' ? 0 : 1
    if(p[index]===undefined)throw new Error('SCAN 游标无效')
    cursor(p[index])
    const options = p.slice(index + 1)
    if (options.length % 2) throw new Error('SCAN 参数错误')
    const seen = new Set<string>()
    for (let i = 0; i < options.length; i += 2) {
      const name = options[i].toUpperCase()
      if (!['MATCH', 'COUNT'].includes(name) || seen.has(name)) throw new Error('SCAN 仅支持单个 MATCH / COUNT')
      seen.add(name)
      if (name === 'COUNT') number(options[i + 1], 'COUNT', 1, PAGE)
      else string(options[i + 1], 'MATCH', 1024)
    }
    return [command, ...p, ...(seen.has('COUNT') ? [] : ['COUNT', String(PAGE)])]
  }
  key(p[0])
  if (['HGET','HSTRLEN','HEXISTS','SISMEMBER','ZSCORE','APPEND'].includes(command)&&p.length!==2)throw new Error('命令参数数量错误')
  if (['TYPE', 'TTL', 'PTTL', 'STRLEN', 'HLEN', 'LLEN', 'SCARD', 'ZCARD', 'XLEN', 'GET', 'PERSIST'].includes(command) && p.length !== 1) throw new Error('命令只接收一个 Key')
  if (['EXISTS', 'DEL', 'UNLINK'].includes(command)) { if (p.length < 1 || p.length > 100) throw new Error('最多操作100个明确 Key'); p.forEach(key) }
  if (['GETRANGE', 'LRANGE', 'ZRANGE'].includes(command)) {
    if (p.length !== 3 && !(command === 'ZRANGE' && p.length === 4 && p[3].toUpperCase() === 'WITHSCORES')) throw new Error('范围命令参数错误')
    const start = number(p[1], '起始位置', 0, 1000000000)
    const end = number(p[2], '结束位置', start, start + (command === 'GETRANGE' ? MAX_STRING : PAGE) - 1)
    if (end < start) throw new Error('范围无效')
  }
  if (command === 'XRANGE') {
    if (p.length < 3 || p.length > 5 || (p.length === 5 && p[3].toUpperCase() !== 'COUNT')) throw new Error('XRANGE 格式为 key start end [COUNT n]')
    if (p.length === 4) throw new Error('XRANGE 参数错误')
    if (p.length === 5) number(p[4], 'COUNT', 1, PAGE)
    else return [command, ...p, 'COUNT', String(PAGE)]
  }
  if (command === 'SET') {
    if (p.length !== 2) throw new Error('命令台 SET 仅支持 key value；TTL 请使用专用面板')
    string(p[1], 'Value')
  }
  if (command === 'EXPIRE') { if (p.length !== 2) throw new Error('EXPIRE 参数错误'); number(p[1], 'TTL', 1, 2147483647) }
  if (['APPEND', 'INCRBY', 'DECRBY', 'HDEL', 'LPUSH', 'RPUSH', 'SADD', 'SREM', 'ZREM', 'XDEL'].includes(command) && p.length < 2) throw new Error('命令缺少参数')
  if (['INCRBY', 'DECRBY'].includes(command)) { if (p.length !== 2) throw new Error('整数变更参数错误'); if (!/^-?\d{1,19}$/.test(p[1])) throw new Error('请输入64位整数文本') }
  if (command === 'HSET') fields(p, 1)
  if (command === 'ZADD') { fields(p, 1); for (let i = 1; i < p.length; i += 2) if (!Number.isFinite(Number(p[i]))) throw new Error('ZADD score必须是数值') }
  if (command === 'XADD') { if (p[1] !== '*' && !/^\d+-\d+$/.test(p[1])) throw new Error('XADD 需要消息 ID 或 *'); fields(p, 2) }
  if (['HINCRBY', 'LSET', 'LREM', 'LTRIM', 'ZINCRBY', 'SETRANGE'].includes(command) && p.length !== 3) throw new Error('命令参数数量错误')
  if (command === 'SETRANGE') number(p[1], '偏移', 0, MAX_STRING)
  if (command === 'LSET') number(p[1], '索引', -1000000000, 1000000000)
  if (command === 'LREM') number(p[1], '数量', -1000, 1000)
  if (command === 'LTRIM') { number(p[1], '起始', -1000000000, 1000000000); number(p[2], '结束', -1000000000, 1000000000) }
  if (command === 'XTRIM' && (p.length !== 3 || p[1].toUpperCase() !== 'MAXLEN')) throw new Error('XTRIM仅支持 key MAXLEN n')
  if (command === 'XTRIM') number(p[2], 'MAXLEN', 0, 1000000000)
  if (['LPOP', 'RPOP'].includes(command)) { if (p.length > 2) throw new Error('POP参数错误'); if (p.length === 2) number(p[1], 'COUNT', 1, PAGE) }
  return [command, ...p]
}

export const redisCommandNames=[...READ_COMMANDS,...WRITE_COMMANDS].sort()
