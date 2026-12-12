import test from 'node:test'
import assert from 'node:assert/strict'
import type {Redis,Cluster} from 'ioredis'
import {parseRedisClusterTopology,parseRedisReplicationTopology,redisTopologyEndpoint,type RedisTopologyConnection} from '../src/shared/redis-topology-inspection'
import {RedisOperations} from '../src/main/operations/redis'
const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40),d='d'.repeat(40)
const connections:RedisTopologyConnection[]=[{endpoint:'127.0.0.1:7000',host:'127.0.0.1',port:7000,status:'ready',master:true}]
const info='cluster_state:fail\r\ncluster_slots_assigned:15001\r\ncluster_slots_pfail:1\r\ncluster_current_epoch:9007199254740993\r\n'
const raw=[
 a+' 127.0.0.1:7000@17000,local-a myself,master - 0 0 1 connected 0-9000 [42->-'+b+']',
 b+' [2001:db8::2]:7001@17001 master,fail? - 10 20 2 disconnected 8999-15000 [42-<-'+a+']',
 c+' 127.0.0.1:7002@17002 slave '+a+' 0 3 1 connected',
 d+' :0@0 noaddr,fail - 0 0 0 disconnected'
].join('\n')
test('B6 cluster topology distinguishes slots, overlap, migration, replicas and connection status',()=>{
 const view=parseRedisClusterTopology(raw,info,connections[0]!.endpoint,connections,'fixture')
 assert.equal(view.cluster?.covered,15001)
 assert.equal(view.cluster?.unassigned,1383)
 assert.equal(view.cluster?.conflicting,2)
 assert.equal(view.cluster?.transitions,2)
 assert.equal(view.cluster?.metrics.cluster_current_epoch,'9007199254740993')
 assert.equal(view.nodes[0]?.scanNode,'127.0.0.1:7000')
 assert.equal(view.nodes[0]?.hostname,'local-a')
 assert.equal(view.nodes[1]?.endpoint,'[2001:db8::2]:7001')
 assert.equal(view.nodes[1]?.health,'warning')
 assert.equal(view.nodes[2]?.role,'replica');assert.equal(view.nodes[2]?.masterId,a)
 assert.equal(view.nodes[2]?.health,'healthy');assert.equal(view.nodes[2]?.clientStatus,undefined)
 assert.equal(view.nodes[2]?.scanNode,undefined)
 assert.equal(view.nodes[3]?.health,'failed')
 assert.equal(redisTopologyEndpoint('::1',6379),'[::1]:6379')
})
test('B6 cluster topology rejects malformed ranges, duplicate IDs and oversize input',()=>{
 for(const input of [raw.replace('0-9000','0-16384'),raw.replace('0-9000','9000-0'),raw.replace('0-9000','0-9000 1'),raw+'\n'+raw.split('\n')[0],raw.replace('127.0.0.1:7000','127.0.0.1:99999'),'x'.repeat(1024*1024+1)])assert.throws(()=>parseRedisClusterTopology(input,info,'fixture',[],'fixture'),/REDIS_TOPOLOGY/)
 assert.throws(()=>parseRedisClusterTopology(raw,'cluster_state:unknown','fixture',[],'fixture'),/REDIS_TOPOLOGY/)
})
test('B6 Sentinel replication snapshot preserves offsets and actual upstream role',()=>{
 const source=connections[0]!
 const primary=parseRedisReplicationTopology('role:master\r\nconnected_slaves:1\r\nmaster_repl_offset:9007199254740993\r\nslave0:ip=127.0.0.1,port=6381,state=online,offset=9007199254740992,lag=0\r\n','sentinel',source,'fixture')
 assert.equal(primary.replication?.offset,'9007199254740993')
 assert.equal(primary.nodes[1]?.role,'replica')
 assert.equal(primary.nodes[1]?.replicationOffset,'9007199254740992')
 assert.equal(primary.nodes[1]?.masterId,source.endpoint)
 assert.equal(primary.nodes[1]?.clientStatus,undefined)
 const replica=parseRedisReplicationTopology('role:slave\nmaster_host:127.0.0.1\nmaster_port:6380\nmaster_link_status:down\nslave_repl_offset:123\n','standalone',source,'fixture')
 assert.equal(replica.nodes[0]?.role,'replica');assert.equal(replica.nodes[0]?.health,'warning')
 assert.equal(replica.nodes[0]?.scanNode,undefined);assert.equal(replica.connections[0]?.master,false)
 assert.equal(replica.nodes[1]?.endpoint,'127.0.0.1:6380')
})
test('B6 topology uses only already-connected masters and fixed read-only metadata commands',async()=>{
 const calls:string[][]=[]
 const master={options:{host:'127.0.0.1',port:7000},status:'ready',call:async(...args:string[])=>{calls.push(args);return args[1]==='NODES'?raw:info}}
 const replica={options:{host:'127.0.0.1',port:7002},status:'wait'}
 const client={nodes:(role:string)=>role==='master'?[master]:[master,replica]} as unknown as Cluster
 const operations=new RedisOperations(client)
 const view=await operations.execute({action:'redis.topology'}, {writable:false,confirmed:false})
 assert.equal(view.queryReadOnly,true)
 assert.deepEqual(calls,[['CLUSTER','NODES'],['CLUSTER','INFO']])
 assert.equal(view.redisTopology?.connections.length,2)
 assert.equal(view.redisTopology?.nodes.find(n=>n.id===c)?.clientStatus,'wait')
 await assert.rejects(operations.execute({action:'redis.topology',node:'arbitrary.invalid:7000'},{writable:false,confirmed:false}))
 assert.equal(calls.length,2)
})

test('B7 topology observer initializes an existing lazy master before reading',async()=>{
 const calls:string[][]=[]
 const master={options:{host:'127.0.0.1',port:7000},status:'wait',connect:async()=>{master.status='connecting';await new Promise(resolve=>setTimeout(resolve,15));master.status='ready'},call:async(...args:string[])=>{calls.push(args);return args[1]==='NODES'?raw:info}}
 const client={nodes:()=>[master]} as unknown as Cluster
 const view=await new RedisOperations(client).execute({action:'redis.topology',node:'127.0.0.1:7000'},{writable:false,confirmed:false})
 assert.equal(view.redisTopology?.source,'127.0.0.1:7000')
 assert.deepEqual(calls,[['CLUSTER','NODES'],['CLUSTER','INFO']])
})
