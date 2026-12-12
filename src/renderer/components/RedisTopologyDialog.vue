<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import type {SessionInfo} from '../../shared/types'
import type {RedisTopologySnapshot,RedisTopologyNode} from '../../shared/redis-topology-inspection'
const props=defineProps<{session:SessionInfo;active:boolean;masters:string[];initialNode:string}>()
const emit=defineEmits<{close:[];busyChange:[busy:boolean];browse:[node:string,masters:string[]]}>()
const snapshot=ref<RedisTopologySnapshot>(),busy=ref(false),saving=ref(false),error=ref(''),source=ref(props.session.redisMode==='cluster'?props.initialNode:''),search=ref(''),onlyIssues=ref(false),selected=ref('')
let disposed=false
const healthLabels={healthy:'正常',warning:'待检查',failed:'故障',unknown:'未知'}
const roleLabels={master:'主节点',replica:'副本节点',unknown:'未知'}
const availableMasters=computed(()=>[...new Set([...props.masters,...(snapshot.value?.connections.filter(c=>c.master).map(c=>c.endpoint)||[])])])
const nodeMap=computed(()=>new Map(snapshot.value?.nodes.map(n=>[n.id,n])||[]))
const nodes=computed(()=>{
 const match=search.value.trim().toLowerCase()
 return (snapshot.value?.nodes||[]).filter(n=>(!onlyIssues.value||n.health!=='healthy')&&(!match||[n.id,n.endpoint,n.hostname||'',n.masterId||'',...n.flags].some(s=>s.toLowerCase().includes(match))))
})
const selectedNode=computed(()=>nodes.value.find(n=>n.id===selected.value))
const readyMasters=computed(()=>snapshot.value?.connections.filter(c=>c.master&&c.status==='ready').map(c=>c.endpoint)||[])
const counts=computed(()=>({masters:snapshot.value?.nodes.filter(n=>n.role==='master').length||0,replicas:snapshot.value?.nodes.filter(n=>n.role==='replica').length||0,issues:snapshot.value?.nodes.filter(n=>n.health==='failed'||n.health==='warning').length||0}))
const clusterMetrics:Record<string,string>={cluster_slots_assigned:'服务端已分配槽',cluster_slots_ok:'服务端正常槽',cluster_slots_pfail:'服务端疑似故障槽',cluster_slots_fail:'服务端故障槽',cluster_known_nodes:'服务端已知节点',cluster_size:'服务端分片数',cluster_current_epoch:'当前纪元',cluster_my_epoch:'观察节点纪元'}
function ranges(node:RedisTopologyNode){return node.slots.map(r=>r.start===r.end?String(r.start):r.start+'–'+r.end).join(', ')}
function masterName(node:RedisTopologyNode){return node.masterId?nodeMap.value.get(node.masterId)?.endpoint||node.masterId:'—'}
async function refresh(){
 if(busy.value||saving.value)return
 busy.value=true;error.value='';emit('busyChange',true)
 try{
  const next=await window.dbex.execute(props.session.id,{action:'redis.topology',...(props.session.redisMode==='cluster'&&source.value?{node:source.value}:{})})
  if(disposed)return
  if(!next.redisTopology)throw Error('REDIS_TOPOLOGY: 拓扑响应无效或超出安全预算')
  snapshot.value=next.redisTopology
  if(!next.redisTopology.nodes.some(n=>n.id===selected.value))selected.value=next.redisTopology.nodes.find(n=>n.self)?.id||next.redisTopology.nodes[0]?.id||''
 }catch(e){if(!disposed)error.value=displayOperationError(e)}
 finally{if(!disposed){busy.value=false;emit('busyChange',false)}}
}
async function exportReport(){
 if(!snapshot.value||busy.value||saving.value||error.value)return
 saving.value=true;emit('busyChange',true)
 try{await window.dbex.exportFile('redis-topology.json',JSON.stringify(snapshot.value,null,2),'json')}
 catch(e){if(!disposed)error.value=displayOperationError(e)}
 finally{if(!disposed){saving.value=false;emit('busyChange',false)}}
}
function browse(){
 const node=selectedNode.value
 if(!node?.scanNode||busy.value||saving.value||error.value||!readyMasters.value.includes(node.scanNode))return
 emit('browse',node.scanNode,readyMasters.value)
}
function close(){if(!busy.value&&!saving.value)emit('close')}
onMounted(()=>void refresh())
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
</script>
<template>
 <Teleport to="body"><div v-show="active" class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog redis-topology-dialog" role="dialog" aria-modal="true" :aria-label="t('Redis 节点拓扑')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} · {{session.redisMode||'standalone'}}</span><h2>{{t('Redis 节点拓扑')}}</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy||saving" @click="close">×</button></header>
  <div class="dialog-body topology-body">
   <p class="compact-help">{{t('拓扑为观察节点报告的只读快照；客户端未连接不等于服务端故障。')}}</p>
   <div class="editor-toolbar topology-tools"><label v-if="session.redisMode==='cluster'" class="inline-field">{{t('观察节点')}}<select v-model="source" :aria-label="t('观察节点')" :disabled="busy||saving"><option value="">{{t('自动选择主节点')}}</option><option v-for="master in availableMasters" :key="master" :value="master">{{master}}</option></select></label><button class="btn primary small" :disabled="busy||saving" @click="refresh">{{t('刷新拓扑')}}</button><span v-if="busy" class="muted-text">{{t('正在加载资源…')}}</span><span class="toolbar-spacer"/><input v-model="search" :aria-label="t('搜索节点')" :placeholder="t('搜索节点')"/><label class="inline-field"><input v-model="onlyIssues" type="checkbox"/>{{t('仅异常节点')}}</label></div>
   <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}<template v-if="snapshot"> · {{t('刷新失败，以下为上次快照。')}}</template></p>
   <template v-if="snapshot">
    <p class="compact-help">{{t('观察节点')}}: {{snapshot.source}} · {{t('采集时间')}}: {{new Date(snapshot.observedAt).toLocaleString()}}</p>
    <div class="topology-metrics"><div><span>{{t('主节点')}}</span><strong>{{counts.masters}}</strong></div><div><span>{{t('副本节点')}}</span><strong>{{counts.replicas}}</strong></div><div><span>{{t('异常节点')}}</span><strong>{{counts.issues}}</strong></div><div v-if="snapshot.cluster"><span>{{t('集群状态')}}</span><strong :class="snapshot.cluster.state==='fail'?'topology-failed':''">{{snapshot.cluster.state.toUpperCase()}}</strong></div><div v-else><span>{{t('当前节点角色')}}</span><strong>{{t(snapshot.replication?.role==='master'?'主节点':'副本节点')}}</strong></div></div>
    <section v-if="snapshot.cluster" class="topology-slot-summary"><div class="editor-toolbar"><strong>{{t('哈希槽分布')}} · {{snapshot.cluster.covered}} / 16384</strong><span class="toolbar-spacer"/><span>{{t('未覆盖槽')}}: {{snapshot.cluster.unassigned}} · {{t('冲突槽')}}: {{snapshot.cluster.conflicting}} · {{t('迁移标记')}}: {{snapshot.cluster.transitions}}</span></div><progress :value="snapshot.cluster.covered" max="16384" :aria-label="t('哈希槽覆盖率')"/><div class="topology-slot-list"><span v-for="node in snapshot.nodes.filter(n=>n.role==='master'&&n.slotCount>0)" :key="node.id">{{node.endpoint}} · {{node.slotCount}} · {{ranges(node)}}</span></div><details><summary>{{t('服务端集群指标')}}</summary><div class="topology-meta"><span v-for="(value,key) in snapshot.cluster.metrics" :key="key">{{t(clusterMetrics[key]||key)}}: {{value}}</span></div></details></section>
    <p v-else class="compact-help">{{t('复制拓扑仅来自当前连接的数据节点，不代表 Sentinel 仲裁状态。')}}<template v-if="snapshot.replication?.offset"> · {{t('复制偏移')}}: {{snapshot.replication.offset}}</template><template v-if="snapshot.replication?.masterLink"> · {{t('主节点链路')}}: {{snapshot.replication.masterLink}}</template></p>
    <div class="topology-node-grid"><table><thead><tr><th>{{t('节点地址')}}</th><th>{{t('角色')}}</th><th>{{t('所属主节点')}}</th><th>{{t('状态')}}</th><th>{{t('集群链路')}}</th><th>{{t('哈希槽数量')}}</th><th>{{t('客户端连接')}}</th></tr></thead><tbody><tr v-for="node in nodes" :key="node.id" tabindex="0" :aria-selected="selected===node.id" :class="{selected:selected===node.id}" @click="selected=node.id" @keydown.enter="selected=node.id"><td>{{node.endpoint}} <span v-if="node.self" class="muted-text">· {{t('观察节点')}}</span></td><td>{{t(roleLabels[node.role])}}</td><td>{{masterName(node)}}</td><td :class="'topology-'+node.health">{{t(healthLabels[node.health])}}</td><td>{{node.link}}</td><td>{{snapshot.cluster?node.slotCount:'—'}}</td><td>{{node.clientStatus||t('未观察到连接')}}</td></tr></tbody></table><div v-if="!nodes.length" class="empty-state">{{t('没有匹配的节点')}}</div></div>
    <div v-if="selectedNode" class="topology-selected"><div class="editor-toolbar"><strong>{{t('节点详情')}} · {{selectedNode.endpoint}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||saving||!!error||!selectedNode.scanNode" @click="browse">{{t('浏览此节点 Key')}}</button></div><div class="topology-meta"><span>ID: {{selectedNode.id}}</span><span v-if="selectedNode.hostname">Hostname: {{selectedNode.hostname}}</span><span v-if="selectedNode.busPort!==undefined">Bus port: {{selectedNode.busPort}}</span><span>Flags: {{selectedNode.flags.join(', ')||'—'}}</span><span v-if="selectedNode.epoch">Epoch: {{selectedNode.epoch}}</span><span v-if="selectedNode.replicationOffset">{{t('复制偏移')}}: {{selectedNode.replicationOffset}}</span><span v-if="selectedNode.lag!==undefined">Lag: {{selectedNode.lag}} s</span><span v-if="snapshot.cluster">{{t('哈希槽分布')}}: {{ranges(selectedNode)||'—'}}</span><span v-for="(transition,i) in selectedNode.transitions" :key="i">{{transition.slot}} · {{transition.direction}} · {{nodeMap.get(transition.peer)?.endpoint||transition.peer}}</span></div></div>
    <details><summary>{{t('客户端连接列表')}} · {{snapshot.connections.length}}</summary><div class="topology-meta"><span v-for="conn in snapshot.connections" :key="conn.endpoint">{{conn.endpoint}} · {{t(conn.master?'主节点':'副本节点')}} · {{conn.status}}</span></div></details>
   </template>
  </div>
  <footer class="dialog-footer"><span class="muted-text">{{t('只读命令')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy||saving||!snapshot||!!error" @click="exportReport">{{t('导出拓扑报告')}}</button><button class="btn primary" :disabled="busy||saving" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.redis-topology-dialog{width:min(1200px,96vw);height:min(900px,94vh);display:flex;flex-direction:column;overflow:hidden}.topology-body{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:8px}.topology-tools{flex-wrap:wrap}.topology-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.topology-metrics>div{display:flex;flex-direction:column;gap:5px;border:1px solid var(--border);padding:10px}.topology-metrics strong{font-size:20px}.topology-metrics span{font-size:12px;color:var(--muted)}.topology-slot-summary,.topology-selected{border:1px solid var(--border);padding:8px}.topology-slot-summary progress{width:100%;height:8px}.topology-slot-list,.topology-meta{display:flex;flex-wrap:wrap;gap:6px 14px;padding:6px;font-size:12px;overflow-wrap:anywhere;user-select:text}.topology-slot-list span{border:1px solid var(--border);padding:4px 6px;max-width:100%}.topology-node-grid{flex:1;min-height:175px;overflow:auto;border:1px solid var(--border)}.topology-node-grid table{width:100%;border-collapse:collapse;font-size:12px}.topology-node-grid th,.topology-node-grid td{padding:7px;text-align:start;max-width:240px;overflow-wrap:anywhere;border-bottom:1px solid var(--border)}.topology-node-grid th{position:sticky;top:0;background:var(--toolbar-bg)}.topology-node-grid tr.selected{background:var(--selected)}.topology-node-grid tbody tr{cursor:pointer}.topology-failed{color:var(--danger,#dc2626);font-weight:600}.topology-warning{color:var(--warning,#b45309);font-weight:600}
@media(max-width:760px){.topology-metrics{grid-template-columns:1fr 1fr}}
</style>
