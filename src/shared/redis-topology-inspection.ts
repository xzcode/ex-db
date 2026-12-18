export type RedisTopologyMode='cluster'|'sentinel'|'standalone'
export interface RedisSlotRange{start:number;end:number}
export interface RedisSlotTransition{slot:number;direction:'migrating'|'importing';peer:string}
export interface RedisTopologyConnection{endpoint:string;host:string;port:number;status:string;master:boolean}
export interface RedisTopologyNode{
 id:string;endpoint:string;host:string;port:number;busPort?:number;hostname?:string;role:'master'|'replica'|'unknown';masterId?:string
 flags:string[];link:string;health:'healthy'|'warning'|'failed'|'unknown';self:boolean
 epoch?:string;pingSent?:string;pongReceived?:string;replicationOffset?:string;lag?:string
 slots:RedisSlotRange[];transitions:RedisSlotTransition[];slotCount:number;clientStatus?:string;scanNode?:string
}
export interface RedisTopologySnapshot{
 mode:RedisTopologyMode;source:string;observedAt:string;nodes:RedisTopologyNode[];connections:RedisTopologyConnection[]
 cluster?:{state:string;covered:number;unassigned:number;conflicting:number;transitions:number;metrics:Record<string,string>}
 replication?:{role:string;masterEndpoint?:string;masterLink?:string;connectedReplicas?:string;offset?:string}
}
const bad=()=>Error('REDIS_TOPOLOGY: 拓扑响应无效或超出安全预算')
const NODE_LIMIT=512, SLOT_COUNT=16384, TEXT_LIMIT=1024*1024
const nodeId=/^[0-9a-f]{40}$/i
function uint(value:string,max:number){if(!/^\d+$/.test(value))throw bad();const n=Number(value);if(!Number.isSafeInteger(n)||n>max)throw bad();return n}
function numberText(value:string|undefined){return value!==undefined&&/^\d{1,20}$/.test(value)?value:undefined}
function lines(text:string){if(typeof text!=='string'||new TextEncoder().encode(text).length>TEXT_LIMIT)throw bad();return text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean)}
function fields(text:string){
 const map=new Map<string,string>()
 for(const line of lines(text)){if(line.startsWith('#'))continue;const i=line.indexOf(':');if(i>0)map.set(line.slice(0,i),line.slice(i+1))}
 return map
}
export function redisTopologyEndpoint(host:string,port:number){return (host.includes(':')&&!host.startsWith('[')?'['+host+']':host)+':'+port}
function parseAddress(raw:string){
 const [address,hostname]=raw.split(',')
 const at=address!.lastIndexOf('@'),endpoint=at<0?address!:address!.slice(0,at),colon=endpoint.lastIndexOf(':')
 if(colon<0)throw bad()
 const host=endpoint.slice(0,colon).replace(/^\[|\]$/g,''),port=uint(endpoint.slice(colon+1),65535)
 if(host.length>253||/[\s\u0000]/.test(host)||hostname&&hostname.length>253)throw bad()
 return {host,port,endpoint:redisTopologyEndpoint(host,port),...(at<0?{}:{busPort:uint(address!.slice(at+1),65535)}),...(hostname&&hostname!=='?'?{hostname}:{})}
}
function connectionFor(node:RedisTopologyNode,connections:RedisTopologyConnection[]){
 const match=connections.find(c=>c.port===node.port&&(c.host===node.host||c.host===node.hostname))
 if(match){node.clientStatus=match.status;if(match.master&&node.role==='master'&&match.status==='ready'&&node.health!=='failed')node.scanNode=match.endpoint}
}
function health(flags:string[],link:string):RedisTopologyNode['health']{
 if(flags.some(f=>['fail','noaddr'].includes(f)))return 'failed'
 if(link==='disconnected'||flags.some(f=>['fail?','handshake'].includes(f)))return 'warning'
 return link==='connected'?'healthy':'unknown'
}
/** CLUSTER NODES is a server-side observation, not a client probe of every peer. */
export function parseRedisClusterTopology(text:string,info:string,source:string,connections:RedisTopologyConnection[],observedAt:string):RedisTopologySnapshot{
 const raw=lines(text);if(!raw.length||raw.length>NODE_LIMIT)throw bad()
 const ids=new Set<string>(),owners=new Uint16Array(SLOT_COUNT),nodes:RedisTopologyNode[]=[]
 let rangeBudget=0,transitionCount=0
 for(const line of raw){
  const p=line.split(/\s+/),id=p[0]!
  if(p.length<8||!nodeId.test(id)||ids.has(id))throw bad()
  ids.add(id)
  const address=parseAddress(p[1]!),flags=p[2]!.split(','),master=p[3]!,link=p[7]!
  if(flags.length>32||flags.some(f=>f.length>40)||link.length>32||master!=='-'&&!nodeId.test(master))throw bad()
  const role=flags.includes('master')?'master':flags.includes('slave')||flags.includes('replica')?'replica':'unknown'
  const node:RedisTopologyNode={id,...address,flags,role,masterId:master==='-'?undefined:master,link,health:health(flags,link),self:flags.includes('myself'),epoch:numberText(p[6]),pingSent:numberText(p[4]),pongReceived:numberText(p[5]),slots:[],transitions:[],slotCount:0}
  const assigned=new Uint8Array(SLOT_COUNT)
  for(const token of p.slice(8)){
   if(++rangeBudget>32768)throw bad()
   const transition=/^\[(\d+)(->-|-<-)([0-9a-f]{40})\]$/i.exec(token)
   if(transition){
    node.transitions.push({slot:uint(transition[1]!,SLOT_COUNT-1),direction:transition[2]==='->-'?'migrating':'importing',peer:transition[3]!})
    transitionCount++;continue
   }
   const range=/^(\d+)(?:-(\d+))?$/.exec(token);if(!range)throw bad()
   const start=uint(range[1]!,SLOT_COUNT-1),end=uint(range[2]||range[1]!,SLOT_COUNT-1)
   if(end<start)throw bad()
   for(let slot=start;slot<=end;slot++){
    if(assigned[slot])throw bad()
    assigned[slot]=1;node.slotCount++
    if(role==='master')owners[slot]++
   }
   node.slots.push({start,end})
  }
  connectionFor(node,connections);nodes.push(node)
 }
 // Preserve each replica/master ID relationship and surface slot overlap.
 const covered=owners.reduce((n,v)=>n+(v>0?1:0),0),conflicting=owners.reduce((n,v)=>n+(v>1?1:0),0)
 const meta=fields(info),metrics:Record<string,string>={}
 for(const key of ['cluster_slots_assigned','cluster_slots_ok','cluster_slots_pfail','cluster_slots_fail','cluster_known_nodes','cluster_size','cluster_current_epoch','cluster_my_epoch']){const value=numberText(meta.get(key));if(value!==undefined)metrics[key]=value}
 const state=meta.get('cluster_state')
 if(!state||!['ok','fail'].includes(state))throw bad()
 return {mode:'cluster',source,observedAt,nodes,connections,cluster:{state,covered,unassigned:SLOT_COUNT-covered,conflicting,transitions:transitionCount,metrics}}
}
/** Observe the connected data node only; do not dial advertised replica or Sentinel addresses. */
export function parseRedisReplicationTopology(text:string,mode:'standalone'|'sentinel',source:RedisTopologyConnection,observedAt:string):RedisTopologySnapshot{
 const info=fields(text),role=info.get('role')
 if(!role||!['master','slave','replica'].includes(role))throw bad()
 const master=role==='master',upstream=info.get('master_host'),masterPort=info.get('master_port')
 const masterEndpoint=upstream&&masterPort?redisTopologyEndpoint(upstream,uint(masterPort,65535)):undefined
 const masterLink=info.get('master_link_status')
 const self:RedisTopologyNode={id:source.endpoint,endpoint:redisTopologyEndpoint(source.host,source.port),host:source.host,port:source.port,role:master?'master':'replica',masterId:master?undefined:masterEndpoint,flags:[],link:master?source.status:masterLink||'unknown',health:source.status!=='ready'||!master&&masterLink==='down'?'warning':master||masterLink==='up'?'healthy':'unknown',self:true,slots:[],transitions:[],slotCount:0,clientStatus:source.status,scanNode:master&&source.status==='ready'?source.endpoint:undefined,replicationOffset:numberText(info.get(master?'master_repl_offset':'slave_repl_offset'))}
 const nodes=[self],connections=[{...source,master}]
 if(masterEndpoint&&!master)nodes.push({id:masterEndpoint,endpoint:masterEndpoint,host:upstream!,port:Number(masterPort),role:'master',flags:[],link:masterLink||'unknown',health:masterLink==='down'?'warning':'unknown',self:false,slots:[],transitions:[],slotCount:0})
 for(const [key,value] of info){
  if(!/^slave\d+$/.test(key))continue
  if(nodes.length>=NODE_LIMIT)throw bad()
  const props=new Map(value.split(',').map(v=>{const i=v.indexOf('=');return [v.slice(0,i),v.slice(i+1)]}))
  const host=props.get('ip'),portText=props.get('port')
  if(!host||host.length>253||!portText)throw bad()
  const port=uint(portText,65535),endpoint=redisTopologyEndpoint(host,port),link=props.get('state')||'unknown'
  nodes.push({id:endpoint,endpoint,host,port,role:'replica',masterId:self.id,flags:[],link,health:link==='online'?'healthy':'warning',self:false,slots:[],transitions:[],slotCount:0,replicationOffset:numberText(props.get('offset')),lag:numberText(props.get('lag'))})
 }
 return {mode,source:source.endpoint,observedAt,nodes,connections,replication:{role:master?'master':'replica',masterEndpoint,masterLink,connectedReplicas:numberText(info.get('connected_slaves')),offset:self.replicationOffset}}
}
