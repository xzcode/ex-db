import {executeRedisActivity} from './server-activity'
import {parseRedisClusterTopology,parseRedisReplicationTopology,type RedisTopologyConnection,type RedisTopologyMode} from '../../shared/redis-topology-inspection'
import {executeRedisAcl} from './redis-acl-admin'
import {redisConsoleReply} from '../../shared/redis-console'
import {MUTATIONS,validateRedisCommand,redisCommandWrites} from '../../shared/redis-command-policy'
export {validateRedisCommand,redisCommandWrites} from '../../shared/redis-command-policy'
import {REDIS_MEMORY_SAMPLES,redisMemoryBytes} from '../../shared/redis-memory-analysis'
import {redisKeyFilters,matchesRedisKey,normalizeRedisTtlBatch,summarizeRedisTtlBatch,type RedisTtlBatchResult} from '../../shared/redis-key-management'
import {redisKeyDefinition,redisRenameDefinition,redisMemberDefinition} from '../../shared/redis-design'
import {redisStringChange, type RedisBinaryPage} from '../../shared/redis-binary'
import {randomBytes} from 'node:crypto'
import type Redis from 'ioredis'
import type { Cluster } from 'ioredis'
import { TextDecoder } from 'node:util'
import type { OperationResult, RedisOperation } from '../../shared/types'
import { metric, metrics, redisTypeName, type ObjectInspection } from '../../shared/object-inspection'

type Client = Redis | Cluster
interface Context { writable: boolean; confirmed: boolean; signal?: AbortSignal }
const MAX_BYTES = 2 * 1024 * 1024
const MAX_STRING = 64 * 1024
const PAGE = 100
function string(value: unknown, label: string, max = MAX_STRING): string {
  if (typeof value !== 'string' || Buffer.byteLength(value) > max || value.includes('\0')) throw new Error(`${label}必须是限长 UTF-8 字符串`)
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
function result(rows: Record<string, string>[] = [], extra: Partial<OperationResult> = {}): OperationResult {
  let bytes = 0
  let truncated = Boolean(extra.truncated)
  const limited: Record<string, string>[] = []
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row))
    if (limited.length >= 500 || bytes + size > MAX_BYTES) { truncated = true; break }
    bytes += size; limited.push(row)
  }
  return { columns: [...new Set(limited.flatMap(r => Object.keys(r)))], rows: limited, ...extra, redisRowTypes: extra.redisRowTypes?.slice(0, limited.length), truncated }
}
/** COUNT is a hint and a native SCAN batch can exceed either response limit.
 * Replay its cursor with an in-batch offset until every returned row is shown;
 * no unbounded overflow buffer is retained. Like SCAN, this is not a snapshot
 * when the collection changes between requests. */
function scanContinuation(visible:OperationResult,current:string,next:string,start:number,total:number):OperationResult{
  const consumed=start+visible.rows.length
  if(consumed<total){
    if(!visible.rows.length)throw Error('REDIS_RESULT_LIMIT: 单个成员超过响应大小上限')
    return {...visible,nextCursor:current,nextOffset:consumed}
  }
  return {...visible,nextCursor:next==='0'?undefined:next,nextOffset:undefined}
}
function display(value: unknown): string {
  const s = typeof value === 'string' ? value : JSON.stringify(value)
  return (s || 'null').slice(0, MAX_STRING)
}
function writable(ctx: Context): void {
  if (!ctx.writable || !ctx.confirmed) throw new Error('WRITE_CONFIRMATION_REQUIRED: 请先解锁写入并确认本次操作')
}
function args(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 202 || input.some(x => typeof x !== 'string' || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x) || Buffer.byteLength(x) > MAX_STRING)) throw new Error('命令参数最多202项，每项不超过64 KiB')
  if (Buffer.byteLength(JSON.stringify(input)) > 1024 * 1024) throw new Error('命令参数总量不能超过1 MiB')
  return input
}
export class RedisOperations {
  constructor(private readonly client: Client,private readonly mode:RedisTopologyMode='nodes' in client?'cluster':client.options?.name?'sentinel':'standalone') {}
  private nodes(): Redis[] { return 'nodes' in this.client ? this.client.nodes('master') : [this.client] }
  private node(id?: string): Redis {
    const nodes = this.nodes()
    const selected = id ? nodes.find(x => `${x.options.host}:${x.options.port}` === id) : nodes[0]
    if (!selected) throw new Error('Redis节点不可用，请刷新拓扑')
    return selected
  }
  async execute(operation: RedisOperation, ctx: Context): Promise<OperationResult> {
    if (ctx.signal?.aborted) throw new Error('操作已取消')
    const started = performance.now()
    const output = await this.run(operation, ctx)
    return { ...output, durationMs: Math.round(performance.now() - started) }
  }
  private async run(op: RedisOperation, ctx: Context): Promise<OperationResult> {
    switch (op.action) {
      case 'server.activityList':case 'server.activityTerminate':{
        const selected=op.node===undefined?(this.nodes().find(n=>n.status==='ready')||this.nodes()[0]):this.node(op.node)
        if(!selected)throw Error('SERVER_ACTIVITY: 当前没有可用的 Redis 节点')
        if(selected.status==='wait')void selected.connect().catch(()=>{})
        const deadline=Date.now()+5000
        while(String(selected.status)!=='ready'&&['connecting','connect','reconnecting','wait'].includes(selected.status)&&Date.now()<deadline){
          if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
          await new Promise(resolve=>setTimeout(resolve,50))
        }
        if(String(selected.status)!=='ready')throw Error('SERVER_ACTIVITY: 当前没有可用的 Redis 节点')
        let disconnected=false
        const disconnectedSocket=()=>{disconnected=true};selected.on('close',disconnectedSocket)
        try{return await executeRedisActivity(op,ctx,{node:selected.options.host+':'+selected.options.port,call:(...parts)=>{
          if(disconnected||selected.status!=='ready')throw Error('SERVER_ACTIVITY: Redis 检查连接已变化，请刷新后继续')
          if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
          return selected.callBuffer(parts[0]!,...parts.slice(1))
        }})}finally{selected.off('close',disconnectedSocket)}
      }
      case 'redis.aclCatalog':case 'redis.aclDetail':case 'redis.aclChange':{
        const wanted=op.action==='redis.aclChange'?op.scope.node:op.node
        const selected=wanted===undefined?(this.nodes().find(n=>n.status==='ready')||this.nodes()[0]):this.node(wanted)
        if(!selected)throw Error('REDIS_ACL: 当前没有可用的 ACL 节点')
        if(selected.status==='wait')void selected.connect().catch(()=>{})
        const deadline=Date.now()+5000
        while(String(selected.status)!=='ready'&&['connecting','connect','reconnecting','wait'].includes(selected.status)&&Date.now()<deadline){
          if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
          await new Promise(resolve=>setTimeout(resolve,50))
        }
        if(String(selected.status)!=='ready')throw Error('REDIS_ACL: 当前没有可用的 ACL 节点')
        return executeRedisAcl(op,ctx,{node:selected.options.host+':'+selected.options.port,call:(...parts)=>selected.callBuffer(parts[0]!,...parts.slice(1))})
      }
      case 'redis.topology': {
        const masters=this.nodes()
        const selected=op.node===undefined?(masters.find(node=>node.status==='ready')||masters[0]):this.node(op.node)
        if(!selected)throw Error('REDIS_TOPOLOGY: 当前没有可用的拓扑读取节点')
        // ioredis discovers masters before opening all their sockets. Only
        // initialize an existing pool member, never dial an advertised URL.
        if(selected.status!=='ready'){
          if(selected.status==='wait')void selected.connect().catch(()=>{})
          const deadline=Date.now()+5000
          while(String(selected.status)!=='ready'&&['connecting','connect','reconnecting','wait'].includes(selected.status)&&Date.now()<deadline){
            if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
            await new Promise(resolve=>setTimeout(resolve,50))
          }
          if(String(selected.status)!=='ready')throw Error('REDIS_TOPOLOGY: 当前没有可用的拓扑读取节点')
        }
        const connected=(node:Redis,master:boolean):RedisTopologyConnection=>({endpoint:node.options.host+':'+node.options.port,host:node.options.host||'',port:node.options.port||0,status:node.status,master})
        const source=connected(selected,masters.includes(selected))
        const observedAt=new Date().toISOString()
        if('nodes' in this.client){
          const all=this.client.nodes('all')
          if(all.length>512)throw Error('REDIS_TOPOLOGY: 拓扑响应无效或超出安全预算')
          const connections=all.map(node=>connected(node,masters.includes(node)))
          const nodes=await selected.call('CLUSTER','NODES')
          if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
          const info=await selected.call('CLUSTER','INFO')
          if(typeof nodes!=='string'||typeof info!=='string')throw Error('REDIS_TOPOLOGY: 拓扑响应无效或超出安全预算')
          return result([],{redisTopology:parseRedisClusterTopology(nodes,info,source.endpoint,connections,observedAt),queryReadOnly:true})
        }
        const info=await selected.call('INFO','replication')
        if(typeof info!=='string')throw Error('REDIS_TOPOLOGY: 拓扑响应无效或超出安全预算')
        return result([],{redisTopology:parseRedisReplicationTopology(info,this.mode==='sentinel'?'sentinel':'standalone',source,observedAt),queryReadOnly:true})
      }
      case 'redis.nodes': return result(this.nodes().map(x => ({ id: `${x.options.host}:${x.options.port}`, host: x.options.host || '', port: String(x.options.port), role: 'master', status: x.status })))
      case 'redis.memoryScan':
      case 'redis.scan': {
        const memory=op.action==='redis.memoryScan'
        const limit=memory?number(op.limit??PAGE,'Key limit',1,PAGE):PAGE
        const client = this.node(op.node)
        const current=cursor(op.cursor),start=number(op.offset??0,'SCAN 偏移',0,1000000)
        const pattern = op.pattern === undefined ? '*' : string(op.pattern, 'Key匹配', 1024)
        const filters=redisKeyFilters(op.keyType,op.expiry)
        const [nextBuffer, encodedKeys] = await client.scanBuffer(current, 'MATCH', pattern, 'COUNT', PAGE)
        const next = nextBuffer.toString('ascii')
        const keys: string[] = []
        let skippedKeys = 0
        for (const bytes of encodedKeys) {
          try {
            const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
            key(decoded);keys.push(decoded)
          } catch { skippedKeys++ }
        }
        const unique = [...new Set(keys)]
        // COUNT is a hint. Replay the same native batch with a consumed-key
        // offset; filtering counts examined keys, not visible result rows.
        // Like native SCAN, this is a live traversal, never a snapshot.
        const rows: Record<string, string>[] = []
        let consumed=Math.min(start,unique.length)
        const end=Math.min(unique.length,consumed+500)
        while(consumed<end&&rows.length<limit){
          if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
          const chunk=unique.slice(consumed,Math.min(end,consumed+20))
          const metadata=await Promise.all(chunk.map(async item=>{
            const [type,ttl]=await Promise.all([client.type(item),client.ttl(item)])
            return {key:item,type,ttl}
          }))
          for(const item of metadata){
            consumed++
            if(matchesRedisKey(item.type,item.ttl,filters))rows.push({...item,ttl:String(item.ttl)})
            if(rows.length>=limit)break
          }
        }
        if(memory){
          for(let i=0;i<rows.length;i+=10){
            if(ctx.signal?.aborted)throw Error('CANCELLED: 操作已取消')
            await Promise.all(rows.slice(i,i+10).map(async row=>{
              try{
                const bytes=redisMemoryBytes(await client.call('MEMORY','USAGE',row.key,'SAMPLES',String(REDIS_MEMORY_SAMPLES)))
                row.memoryBytes=bytes===null?'':String(bytes)
              }catch(e){
                const message=e instanceof Error?e.message:''
                if(!/NOPERM|unknown command|unknown subcommand/i.test(message))throw e
                row.memoryBytes=''
              }
            }))
          }
        }
        const hasRemainder=consumed<unique.length
        return result(rows,{...(memory?{redisMemorySkippedUnsupported:skippedKeys>0}:{}),redisRowTypes:rows.map(row=>redisTypeName(row.type)),redisScanNode:`${client.options.host}:${client.options.port}`,
          nextCursor:hasRemainder?current:next==='0'?undefined:next,
          nextOffset:hasRemainder?consumed:undefined,
          message:`节点 ${client.options.host}:${client.options.port}；SCAN 可能重复或暂时返回空页${skippedKeys?`；跳过 ${skippedKeys} 个非UTF-8、含NUL或超长Key，防止错误解码后操作另一Key`:''}`})
      }
      case 'redis.inspect': {
        const name = key(op.key)
        const [type, ttl] = await Promise.all([this.client.type(name), this.client.ttl(name)])
        const inspection: ObjectInspection = { kind: 'key', metrics: metrics(metric('类型', type), metric('TTL（秒）', ttl)), definitionNote: 'Redis 没有 DDL；以下是只读 Key 检查命令，不是数据备份。' }
        const commands: Record<string, string> = { string: 'STRLEN', hash: 'HLEN', list: 'LLEN', set: 'SCARD', zset: 'ZCARD', stream: 'XLEN' }
        const command = Object.hasOwn(commands, type) ? commands[type] : undefined
        if (command) {
          try { inspection.metrics.push(...metrics(metric(type === 'string' ? '数据大小' : '元素数量', await this.client.call(command, name), type === 'string' ? 'bytes' : undefined))) } catch { inspection.infoNote = '部分元数据不可用或无读取权限。' }
        }
        if (type !== 'none') {
          try { inspection.metrics.push(...metrics(metric('内存占用', await this.client.call('MEMORY', 'USAGE', name, 'SAMPLES', '5'), 'bytes'))) } catch { inspection.infoNote = '部分元数据不可用或无读取权限。' }
          try { inspection.metrics.push(...metrics(metric('内部编码', await this.client.call('OBJECT', 'ENCODING', name)))) } catch { inspection.infoNote = '部分元数据不可用或无读取权限。' }
        }
        // JSON argv form is exact even for whitespace, quotes and unusual key names.
        inspection.definition = [['TYPE', name], ['TTL', name], ...(command ? [[command, name]] : []), ['MEMORY', 'USAGE', name, 'SAMPLES', '5'], ['OBJECT', 'ENCODING', name]].map(args => JSON.stringify(args)).join('\n')
        return { columns: [], rows: [], inspection }
      }
      case 'redis.get': {
        const data = await this.get(key(op.key), op.cursor, op.offset)
        return { ...data, redisRowTypes: data.rows.map(() => redisTypeName(data.redisType)) }
      }
      case 'redis.getBinary': return this.getBinary(key(op.key),op.cursor,op.offset,op.pattern)
      case 'redis.setBinary': {
        writable(ctx)
        const change=redisStringChange(op.key,op.value,op.expected)
        const script="local k=KEYS[1]; if redis.call('TYPE',k).ok~='string' or redis.call('STRLEN',k)~=tonumber(ARGV[1]) then return 0 end; local n=tonumber(ARGV[2]); local old=ARGV[3]; if redis.call('GETRANGE',k,n,n+#old-1)~=old then return 0 end; if ARGV[5]=='whole' then redis.call('SET',k,ARGV[4],'KEEPTTL') else redis.call('SETRANGE',k,n,ARGV[4]) end; return 1"
        const changed=await this.client.eval(script,1,change.key,String(change.length),String(change.offset),Buffer.from(change.expected,'base64'),Buffer.from(change.value,'base64'),change.whole?'whole':'range')
        if(changed!==1)throw Error('CONFLICT: Key或成员已存在、已删除或值已变化，请刷新后重试')
        return result([],{affectedRows:1,message:'String 已保存'})
      }
      case 'redis.createKey':{
        writable(ctx)
        const input=redisKeyDefinition(op.definition)
        key(input.key)
        const nativeArgs=input.args.map((value,index)=>input.binaryArguments?.includes(index)?Buffer.from(value,'base64'):value)
        // Existence check + native initial value + expiration is atomic.
        // A static application-owned script is used, not arbitrary user Lua.
        const script="if redis.call('EXISTS',KEYS[1])~=0 then return 0 end; local c=ARGV[1]; if c=='SET' then redis.call(c,KEYS[1],ARGV[3]) elseif c=='XADD' then local p={KEYS[1]}; for i=3,#ARGV do p[#p+1]=ARGV[i] end; redis.call(c,unpack(p)) else local stride=c=='HSET' or c=='ZADD'; for i=3,#ARGV,(stride and 2 or 1) do local r; if stride then r=redis.pcall(c,KEYS[1],ARGV[i],ARGV[i+1]) else r=redis.pcall(c,KEYS[1],ARGV[i]) end; if type(r)=='table' and r.err then return -2 end end end; if tonumber(ARGV[2])>0 then local e=redis.pcall('EXPIRE',KEYS[1],ARGV[2]); if type(e)=='table' and e.err then return -1 end end; return 1"
        const resultValue=await this.client.eval(script,1,input.key,input.command,String(input.ttl),...nativeArgs)
        if(resultValue===-1)throw Error('PARTIAL_WRITE: Key 已创建，但 TTL 设置失败，请刷新核对')
        if(resultValue===-2)throw Error('PARTIAL_WRITE: 部分成员可能已写入，请刷新核对')
        if(resultValue!==1)throw Error('CONFLICT: Key已存在、已删除或值已被修改，请刷新后重试')
        return result([],{affectedRows:1,message:'Key 已创建'})
      }
      case 'redis.designKey':{
        writable(ctx)
        const input=redisRenameDefinition(op.key,op.next,op.type,op.ttl)
        // RENAMENX preserves data and expiry, and never overwrites a target.
        // Cluster rejects cross-slot rename, rather than emulating it by
        // a non-atomic cross-node copy/delete.
        const script="local t=redis.call('TYPE',KEYS[1]).ok; if t~=ARGV[1] then return 0 end; local k=KEYS[1]; if KEYS[1]~=KEYS[2] then if redis.call('RENAMENX',KEYS[1],KEYS[2])~=1 then return 0 end; k=KEYS[2] end; local e=0; if ARGV[2]=='-1' then e=redis.pcall('PERSIST',k) elseif ARGV[2]~='keep' then e=redis.pcall('EXPIRE',k,ARGV[2]) end; if type(e)=='table' and e.err then return KEYS[1]~=KEYS[2] and -1 or -2 end; return 1"
        const changed=await this.client.eval(script,2,input.source,input.target,input.type,input.ttl===undefined?'keep':String(input.ttl))
        if(changed===-1)throw Error('PARTIAL_WRITE: Key 已重命名，但 TTL 设置失败，请刷新核对')
        if(changed===-2)throw Error('OBJECT_DESIGN: TTL 设置失败')
        if(changed!==1)throw Error('CONFLICT: Key已存在、已删除或值已被修改，请刷新后重试')
        return result([],{affectedRows:1,message:'Key 属性已保存'})
      }
      case 'redis.editMember':{
        writable(ctx)
        const edit=redisMemberDefinition(op.edit)
        key(edit.key)
        const nativeArgs=edit.args.map((value,index)=>edit.binaryArguments?.includes(index)?Buffer.from(value,'base64'):value)
        // Fixed, byte-preserving scripts compare the exact observed value in
        // the same atomic operation. Type checks prevent expired-key revival.
        const script=`
local k=KEYS[1]; local t=ARGV[1]; local m=ARGV[2]; local pos=ARGV[3]; local len=ARGV[4]; local marker=ARGV[5];
if redis.call('TYPE',k).ok~=t then return 0 end
local a={}; for i=6,#ARGV do a[#a+1]=ARGV[i] end
local function permitted(c,...) if redis.acl_check_cmd and not redis.acl_check_cmd(c,...) then error('NOPERM: Redis member change is not permitted') end end
local function restore(index,value) local r=redis.pcall('LSET',k,index,value); if type(r)=='table' and r.err then error('PARTIAL_WRITE: List marker could not be restored; reload the key') end end
if m=='add' then
 if t=='hash' then return redis.call('HSETNX',k,a[1],a[2])
 elseif t=='zset' then return redis.call('ZADD',k,'NX',a[1],a[2])
 elseif t=='set' then return redis.call('SADD',k,a[1])
 elseif t=='stream' then redis.call('XADD',k,'*',unpack(a)); return 1
 elseif t=='list' then
  if pos=='before' or pos=='after' then
   local index=tonumber(a[1]); if redis.call('LLEN',k)~=tonumber(len) or redis.call('LINDEX',k,index)~=a[2] then return 0 end
   if redis.call('LPOS',k,marker)~=false then return 0 end
   permitted('LSET',k,index,marker); permitted('LINSERT',k,pos=='before' and 'BEFORE' or 'AFTER',marker,a[3])
   redis.call('LSET',k,index,marker)
   local r=redis.pcall('LINSERT',k,pos=='before' and 'BEFORE' or 'AFTER',marker,a[3])
   if type(r)=='table' and r.err then restore(index,a[2]); return redis.error_reply(r.err) end
   restore(index+(pos=='before' and 1 or 0),a[2]); return 1
  end
  redis.call(pos=='prepend' and 'LPUSH' or 'RPUSH',k,a[1]); return 1
 end
elseif t=='hash' then
 if redis.call('HGET',k,a[1])~=a[2] then return 0 end
 if m=='delete' then return redis.call('HDEL',k,a[1]) end
 if a[4] and a[4]~=a[1] then
  if redis.call('HEXISTS',k,a[4])~=0 then return 0 end
  permitted('HSET',k,a[4],a[3]); permitted('HDEL',k,a[1]); redis.call('HSET',k,a[4],a[3]); redis.call('HDEL',k,a[1]); return 1
 end
 redis.call('HSET',k,a[1],a[3]); return 1
elseif t=='list' then
 local index=tonumber(a[1]); if redis.call('LINDEX',k,index)~=a[2] or len~='none' and redis.call('LLEN',k)~=tonumber(len) then return 0 end
 if m=='delete' then
  if redis.call('LPOS',k,marker)~=false then return 0 end
  permitted('LSET',k,index,marker); permitted('LREM',k,1,marker); redis.call('LSET',k,index,marker)
  local r=redis.pcall('LREM',k,1,marker)
  if type(r)=='table' and r.err then restore(index,a[2]); return redis.error_reply(r.err) end
  return r
 end
 redis.call('LSET',k,index,a[3]); return 1
elseif t=='zset' then
 if redis.call('ZSCORE',k,a[1])~=a[2] then return 0 end
 if m=='delete' then return redis.call('ZREM',k,a[1]) end
 if a[4] and a[4]~=a[1] then
  if redis.call('ZSCORE',k,a[4])~=false then return 0 end
  permitted('ZADD',k,a[3],a[4]); permitted('ZREM',k,a[1]); redis.call('ZADD',k,a[3],a[4]); redis.call('ZREM',k,a[1]); return 1
 end
 redis.call('ZADD',k,a[3],a[1]); return 1
elseif t=='set' then
 if redis.call('SISMEMBER',k,a[1])~=1 then return 0 end
 if m=='delete' then return redis.call('SREM',k,a[1]) end
 if a[1]==a[2] then return 1 end
 if redis.call('SISMEMBER',k,a[2])~=0 then return 0 end
 permitted('SADD',k,a[2]); permitted('SREM',k,a[1]); redis.call('SADD',k,a[2]); redis.call('SREM',k,a[1]); return 1
elseif t=='stream' and m=='delete' then
 if #a>1 then
  local entry=redis.call('XRANGE',k,a[1],a[1],'COUNT',1)
  if #entry~=1 or #entry[1][2]~=#a-1 then return 0 end
  for i=2,#a do if entry[1][2][i-1]~=a[i] then return 0 end end
 end
 return redis.call('XDEL',k,a[1])
end
return 0`
        const changed=await this.client.eval(script,1,edit.key,edit.type,edit.mode,edit.position,edit.expectedLength===undefined?'none':String(edit.expectedLength),Buffer.concat([Buffer.from([0]),Buffer.from('DBEX:'),randomBytes(24)]),...nativeArgs)
        if(changed!==1)throw Error('CONFLICT: Key或成员已存在、已删除或值已变化，请刷新后重试')
        return result([],{affectedRows:1,message:'Key 成员已保存'})
      }
      case 'redis.set': {
        writable(ctx)
        const name = key(op.key); const value = string(op.value, 'Value')
        const ttl = op.ttl === undefined ? -1 : number(op.ttl, 'TTL', -1, 2147483647)
        if (ttl === 0) throw new Error('TTL必须大于0或为-1（永久）')
        if (op.expected !== undefined) string(op.expected, '原Value')
        const script = `local old=redis.call('GET',KEYS[1]); if ARGV[1]=='new' then if old~=false then return 0 end else if old~=ARGV[2] then return 0 end end; redis.call('SET',KEYS[1],ARGV[3],'KEEPTTL'); if ARGV[4]=='clear' then redis.call('PERSIST',KEYS[1]) elseif ARGV[4]~='keep' then redis.call('EXPIRE',KEYS[1],tonumber(ARGV[4])) end; return 1`
        const expiry = op.ttl === undefined ? 'keep' : ttl === -1 ? 'clear' : String(ttl)
        const changed = await this.client.eval(script, 1, name, op.expected === undefined ? 'new' : 'update', op.expected || '', value, expiry)
        if (changed !== 1) throw new Error('CONFLICT: Key已存在、已删除或值已被修改，请刷新后重试')
        return result([], { affectedRows: 1, message: 'String 已保存' })
      }
      case 'redis.mutate': {
        writable(ctx)
        const name = key(op.key)
        const command = string(op.command, '命令', 24).toUpperCase()
        if (!MUTATIONS[op.type]?.has(command)) throw new Error('此数据类型不支持该变更命令')
        const input = validateRedisCommand([command, name, ...args(op.args)])
        const actual = await this.client.type(name)
        if (actual !== 'none' && actual !== op.type) throw new Error('Key类型已改变，请刷新')
        return this.reply(await this.call(input), true)
      }
      case 'redis.ttl': {
        writable(ctx); const name = key(op.key); const ttl = number(op.ttl, 'TTL', -1, 2147483647)
        if (ttl === 0) throw new Error('删除Key请使用删除操作；TTL必须大于0或为-1')
        const changed = ttl === -1 ? await this.client.persist(name) : await this.client.expire(name, ttl)
        return result([], { affectedRows: changed, message: changed ? 'TTL已更新' : 'Key不存在或TTL未变化' })
      }
      case 'redis.ttlBatch': {
        writable(ctx)
        const {keys,ttl,policy}=normalizeRedisTtlBatch(op.keys,op.ttl,op.policy)
        const rows:RedisTtlBatchResult['rows']=[]
        // One fixed, internal script per explicit key; works across cluster
        // slots and classifies missing/persistent/expiring atomically per key.
        const script=`local old=redis.call('PTTL',KEYS[1]);if old==-2 then return 2 end;if ARGV[2]=='persistent' and old~=-1 or ARGV[2]=='expiring' and old<0 then return 0 end;if ARGV[1]=='-1' then return redis.call('PERSIST',KEYS[1]) end;return redis.call('EXPIRE',KEYS[1],tonumber(ARGV[1]))`
        let stopped=false
        for(const item of keys){
          if(stopped||ctx.signal?.aborted){rows.push({key:item,outcome:'not-run'});stopped=true;continue}
          try{
            const reply=await this.client.eval(script,1,item,String(ttl),policy)
            if(reply!==0&&reply!==1&&reply!==2)throw Error('unexpected reply')
            rows.push({key:item,outcome:reply===1?'changed':reply===2?'missing':'unchanged'})
          }catch{rows.push({key:item,outcome:'uncertain'});stopped=true}
        }
        const batch=summarizeRedisTtlBatch(rows)
        return result([],{redisTtlBatch:batch,affectedRows:batch.changed,message:batch.uncertain||batch.notRun?'REDIS_KEY_MANAGEMENT: 批量 TTL 未全部完成，请刷新核对':'批量 TTL 操作已完成'})
      }
      case 'redis.delete': {
        writable(ctx)
        if (!Array.isArray(op.keys) || !op.keys.length || op.keys.length > 100) throw new Error('每次最多删除100个明确选择的Key')
        const keys = [...new Set(op.keys.map(key))]
        // Per-key routing works across Redis Cluster slots; never issue cross-slot DEL.
        let count = 0
        try { for (const item of keys) { if (ctx.signal?.aborted) throw new Error('cancelled'); count += await this.client.unlink(item) } }
        catch { throw new Error(`PARTIAL_WRITE: 已确认删除 ${count} 个Key；后续操作失败或结果未知，请刷新核对。批量删除不是跨Key事务`) }
        return result([], { affectedRows: count, message: `已删除 ${count} 个Key` })
      }
      case 'redis.command': {
        const input = validateRedisCommand(op.args)
        if (redisCommandWrites(input)) writable(ctx)
        if(op.nativeReply===true){
          if(input[0]==='GET'){
            const name=input[1],type=await this.client.type(name)
            if(type==='none')return result([],{redisConsoleReply:redisConsoleReply(null),queryReadOnly:true})
            if(type!=='string')throw Error('WRONGTYPE Operation against a key holding the wrong kind of value')
            const length=await this.client.strlen(name),bytes=await this.client.getrangeBuffer(name,0,MAX_STRING-1)
            const reply=redisConsoleReply(bytes,bytes.length<length)
            return result([],{redisConsoleReply:reply,queryReadOnly:true,truncated:reply.truncated})
          }
          if(input[0]==='SCAN'){
            const node=this.node()
            const reply=redisConsoleReply(await node.callBuffer(input[0],...input.slice(1)))
            return result([],{redisConsoleReply:{...reply,node:`${node.options.host}:${node.options.port}`},queryReadOnly:true,truncated:reply.truncated})
          }
          if(['DEL','UNLINK','EXISTS'].includes(input[0])){
            let count=0
            try{for(const name of input.slice(1)){if(ctx.signal?.aborted)throw Error('cancelled');count+=Number(await this.client.call(input[0],name))}}
            catch{if(input[0]==='EXISTS')throw Error('DATABASE_ERROR: Key存在性查询失败');throw Error(`PARTIAL_WRITE: 已确认删除 ${count} 个Key，后续结果未知，请刷新核对`)}
            return result([],{redisConsoleReply:redisConsoleReply(count),queryReadOnly:input[0]==='EXISTS'})
          }
          const reply=redisConsoleReply(await this.client.callBuffer(input[0],...input.slice(1)))
          return result([],{redisConsoleReply:reply,queryReadOnly:!redisCommandWrites(input),truncated:reply.truncated})
        }
        if (input[0] === 'GET') return this.get(input[1])
        if (input[0] === 'SCAN') {
          const p = input.slice(2); const at = p.findIndex(x => x.toUpperCase() === 'MATCH')
          return this.run({ action: 'redis.scan', cursor: input[1], pattern: at >= 0 ? p[at + 1] : '*' }, ctx)
        }
        if (['DEL', 'UNLINK', 'EXISTS'].includes(input[0])) {
          let count = 0
          try { for (const item of input.slice(1)) { if (ctx.signal?.aborted) throw new Error('cancelled'); count += Number(await this.client.call(input[0], item)) } }
          catch { if (input[0] === 'EXISTS') throw new Error('DATABASE_ERROR: Key存在性查询失败'); throw new Error(`PARTIAL_WRITE: 已确认删除 ${count} 个Key，后续结果未知，请刷新核对`) }
          return this.reply(count, redisCommandWrites(input))
        }
        return this.reply(await this.call(input), redisCommandWrites(input))
      }
      default: throw new Error('未知 Redis 操作')
    }
  }
  private call(parts: string[]): Promise<unknown> { return this.client.call(parts[0], ...parts.slice(1)) }
  private reply(value: unknown, write = false): OperationResult {
    const values = Array.isArray(value) ? value : [value]
    return result(values.slice(0, 500).map((item, index) => ({ index: String(index), value: display(item) })), { truncated: values.length > 500 || values.some(x => Buffer.byteLength(typeof x === 'string' ? x : JSON.stringify(x) || '') > MAX_STRING), message: write ? '命令已执行' : undefined })
  }
  private async getBinary(name: string, scanCursor?: string, offset = 0, pattern?: string): Promise<OperationResult> {
    const [type, ttl] = await Promise.all([this.client.type(name),this.client.ttl(name)])
    const meta={redisType:type,ttl}
    const page:RedisBinaryPage={encoding:'base64',rows:[],rowTruncated:[]}
    const byte=(value:Buffer,row:number)=>{if(value.length>MAX_STRING&&!page.rowTruncated.includes(row))page.rowTruncated.push(row);return value.subarray(0,MAX_STRING).toString('base64')}
    const finish=(extra:Partial<OperationResult>={})=>{
      const visible=result(page.rows,{...meta,...extra})
      page.rows=page.rows.slice(0,visible.rows.length)
      page.rowTruncated=page.rowTruncated.filter(i=>i<page.rows.length)
      return {...visible,redisBinary:page}
    }
    if(type==='none')return finish({message:'Key不存在或已过期'})
    if(type==='string'){
      const start=number(offset,'偏移',0,536870911),length=await this.client.strlen(name)
      const bytes=await this.client.getrangeBuffer(name,start,start+MAX_STRING-1)
      page.value=bytes.toString('base64');page.offset=start
      return finish({length,value:page.value,nextOffset:start+bytes.length<length?start+bytes.length:undefined})
    }
    if(['hash','set','zset'].includes(type)){
      const match=pattern===undefined||pattern===''?'*':string(pattern,'MATCH',1024)
      const command=type==='hash'?'HSCAN':type==='set'?'SSCAN':'ZSCAN'
      const current=cursor(scanCursor),start=number(offset,'偏移',0,Number.MAX_SAFE_INTEGER),stride=type==='set'?1:2
      const [next,values]=await this.client.callBuffer(command,name,current,'MATCH',match,'COUNT',PAGE) as [Buffer,Buffer[]]
      for(let i=start*stride;i<Math.min(values.length,(start+500)*stride);i+=stride){
        const row=page.rows.length
        page.rows.push(type==='hash'?{field:byte(values[i],row),value:byte(values[i+1],row)}:type==='set'?{member:byte(values[i],row)}:{member:byte(values[i],row),score:values[i+1].toString('ascii')})
      }
      const length=type==='hash'?await this.client.hlen(name):type==='set'?await this.client.scard(name):await this.client.zcard(name)
      return scanContinuation(finish({length,truncated:values.length/stride-start>500}),current,next.toString('ascii'),start,values.length/stride)
    }
    if(type==='list'){
      const start=number(offset,'偏移',0,Number.MAX_SAFE_INTEGER)
      const values=await this.client.lrangeBuffer(name,start,start+PAGE-1),length=await this.client.llen(name)
      page.rows=values.map((value,i)=>({index:String(start+i),value:byte(value,i)}))
      const visible=finish({length}),delivered=visible.rows.length
      return {...visible,nextOffset:delivered&&start+delivered<length?start+delivered:undefined}
    }
    if(type==='stream'){
      const start=scanCursor?string(scanCursor,'Stream ID',64):'-'
      if(start!=='-'&&!/^\(\d+-\d+$/.test(start))throw Error('Stream游标无效')
      const entries=await this.client.xrangeBuffer(name,start,'+','COUNT',PAGE+1)
      page.rows=entries.slice(0,PAGE).map(([id,values],index)=>{
        const encoded=values.map(value=>byte(value,index))
        // A complete entry is the CAS original for deletion. Keep oversized
        // entries inspection-only even when individual fields fit the page.
        if(Buffer.byteLength(JSON.stringify(encoded))>MAX_STRING&&!page.rowTruncated.includes(index))page.rowTruncated.push(index)
        return {id:id.toString('ascii'),fields:JSON.stringify(encoded).slice(0,MAX_STRING)}
      })
      const visible=finish({length:await this.client.xlen(name)}),delivered=visible.rows.length
      return {...visible,nextCursor:delivered&&entries.length>delivered?`(${visible.rows[delivered-1].id}`:undefined}
    }
    return finish({message:'此Redis模块数据类型暂不支持编辑'})
  }
  private async get(name: string, scanCursor?: string, offset = 0): Promise<OperationResult> {
    const [type, ttl] = await Promise.all([this.client.type(name), this.client.ttl(name)])
    const meta = { redisType: type, ttl }
    if (type === 'none') return result([], { ...meta, message: 'Key不存在或已过期' })
    if (type === 'string') {
      const length = await this.client.strlen(name)
      const buffer = await this.client.getrangeBuffer(name, 0, MAX_STRING - 1)
      let value: string; let binary = false
      try { value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer) } catch { value = buffer.toString('base64'); binary = true }
      return result([{ key: name, type, ttl: String(ttl), bytes: String(length) }], { ...meta, length, value, truncated: length > MAX_STRING || binary, message: binary ? '二进制内容以Base64预览，文本编辑已禁用' : length > MAX_STRING ? '仅预览前64 KiB；禁止用截断值覆盖原值' : undefined })
    }
    let rows: Record<string, string>[] = []; let length: number | undefined
    if (['hash', 'set', 'zset'].includes(type)) {
      const current=cursor(scanCursor),start=number(offset,'偏移',0,Number.MAX_SAFE_INTEGER),stride=type==='set'?1:2
      const [next, values] = await this.client.call(`${type === 'hash' ? 'H' : type === 'set' ? 'S' : 'Z'}SCAN`, name, current, 'COUNT', PAGE) as [string, string[]]
      const valuesPage=values.slice(start*stride,(start+500)*stride)
      if (type === 'set') rows = valuesPage.map(value => ({ member: display(value) }))
      else for (let i = 0; i < valuesPage.length; i += 2) rows.push(type === 'hash' ? { field: display(valuesPage[i]), value: display(valuesPage[i + 1]) } : { member: display(valuesPage[i]), score: valuesPage[i + 1] })
      length = type === 'hash' ? await this.client.hlen(name) : type === 'set' ? await this.client.scard(name) : await this.client.zcard(name)
      const visible=result(rows,{...meta,length,truncated:valuesPage.some(v=>Buffer.byteLength(v)>MAX_STRING)||values.length/stride-start>500})
      return scanContinuation(visible,current,next,start,values.length/stride)
    }
    if (type === 'list') {
      const start = number(offset, '偏移', 0, 1000000000)
      const values = await this.client.lrange(name, start, start + PAGE - 1)
      length = await this.client.llen(name)
      rows = values.map((value, i) => ({ index: String(start + i), value: display(value) }))
      const visible=result(rows,{...meta,length,truncated:values.some(v=>Buffer.byteLength(v)>MAX_STRING)}),delivered=visible.rows.length
      return {...visible,nextOffset:delivered&&start+delivered<length?start+delivered:undefined}
    }
    if (type === 'stream') {
      const start = scanCursor ? string(scanCursor, 'Stream ID', 64) : '-'
      if (start !== '-' && !/^\(\d+-\d+$/.test(start)) throw new Error('Stream游标无效')
      const entries = await this.client.xrange(name, start, '+', 'COUNT', PAGE + 1)
      const page = entries.slice(0, PAGE)
      rows = page.map(([id, values]) => ({ id, fields: display(values) }))
      length = await this.client.xlen(name)
      const visible=result(rows,{...meta,length,truncated:page.some(([, value])=>Buffer.byteLength(JSON.stringify(value))>MAX_STRING)}),delivered=visible.rows.length
      return {...visible,nextCursor:delivered&&entries.length>delivered?`(${visible.rows[delivered-1].id}`:undefined}
    }
    return result([], { ...meta, message: '此Redis模块数据类型暂不支持编辑' })
  }
}
