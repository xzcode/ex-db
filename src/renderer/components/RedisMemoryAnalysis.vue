<script setup lang="ts">
import {computed,onBeforeUnmount,ref,shallowRef} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {redisMemorySampleLimits,REDIS_MEMORY_SAMPLES,REDIS_MEMORY_MAX_PAGES,REDIS_MEMORY_MAX_MS,readRedisMemoryRows,summarizeRedisMemory,formatRedisMemoryBytes,type RedisMemoryRow,type RedisMemoryStatus} from '../../shared/redis-memory-analysis'
import type {RedisKeyTypeFilter,RedisExpiryFilter} from '../../shared/redis-key-management'
import type {SessionInfo} from '../../shared/types'
import ResultGrid from './ResultGrid.vue'
const props=defineProps<{session:SessionInfo;database:string;active:boolean;scope:{pattern:string;node:string;keyType:RedisKeyTypeFilter;expiry:RedisExpiryFilter}}>()
const emit=defineEmits<{close:[];busyChange:[busy:boolean];open:[key:string]}>()
const limit=ref<number>(1000),usedLimit=ref(1000),status=ref<RedisMemoryStatus>(),pages=ref(0),node=ref(props.scope.node),error=ref(''),skipped=ref(false),duplicates=ref(0),started=ref(''),ended=ref('')
const rows=shallowRef<RedisMemoryRow[]>([]),selected=ref(-1),saving=ref(false),stopRequested=ref(false)
const running=computed(()=>status.value==='running')
const summary=computed(()=>summarizeRedisMemory(rows.value))
const ranking=computed(()=>summary.value.topKeys.map(row=>({key:row.key,type:row.type,ttl:row.ttl===-1?t('永久'):String(row.ttl),bytes:formatRedisMemoryBytes(row.bytes!),rawBytes:String(row.bytes)})))
const expiryLabels={persistent:'永久',underHour:'不足 1 小时',underDay:'1–24 小时',longer:'24 小时及以上'}
const statusLabels={running:'正在分析',complete:'已遍历匹配范围',limit:'达到采样数量',budget:'达到扫描预算',stopped:'已停止',failed:'分析中断'}
let disposed=false
async function start(){
 if(running.value||saving.value)return
 const seen=new Set<string>(),positions=new Set<string>(),collected:RedisMemoryRow[]=[]
 const scope={...props.scope},sampleLimit=limit.value
 usedLimit.value=sampleLimit
 rows.value=[];pages.value=0;node.value=scope.node;selected.value=-1;error.value='';skipped.value=false;duplicates.value=0;stopRequested.value=false;started.value=new Date().toISOString();ended.value=''
 status.value='running';emit('busyChange',true)
 const begin=performance.now()
 let cursor='0',offset:number|undefined
 try{
  while(!disposed){
   if(stopRequested.value){status.value='stopped';break}
   if(pages.value>=REDIS_MEMORY_MAX_PAGES||performance.now()-begin>=REDIS_MEMORY_MAX_MS){status.value='budget';break}
   const position=JSON.stringify([cursor,offset])
   if(positions.has(position))throw Error('REDIS_MEMORY: 扫描游标未推进')
   positions.add(position)
   const data=await window.dbex.execute(props.session.id,{action:'redis.memoryScan',...scope,node:node.value||undefined,cursor,offset,limit:Math.min(100,sampleLimit-collected.length)})
   if(disposed)return
   if(!data.redisScanNode||node.value&&data.redisScanNode!==node.value||data.truncated)throw Error('REDIS_MEMORY: 内存分析响应无效')
   node.value=data.redisScanNode;pages.value++;skipped.value=skipped.value||!!data.redisMemorySkippedUnsupported
   for(const row of readRedisMemoryRows(data.rows)){
    if(seen.has(row.key)){duplicates.value++;continue}
    if(collected.length>=sampleLimit)throw Error('REDIS_MEMORY: 内存分析响应无效')
    seen.add(row.key);collected.push(row)
   }
   rows.value=[...collected];selected.value=-1
   if(data.nextCursor===undefined){status.value='complete';break}
   if(collected.length>=sampleLimit){status.value='limit';break}
   cursor=data.nextCursor;offset=data.nextOffset
   await new Promise(resolve=>setTimeout(resolve,30))
  }
 }catch(e){if(!disposed){error.value=displayOperationError(e);status.value='failed'}}
 finally{if(!disposed){ended.value=new Date().toISOString();emit('busyChange',false)}}
}
async function exportReport(){
 if(running.value||saving.value||!status.value)return
 saving.value=true;error.value=''
 try{
  const report={version:1,kind:'redis-memory-sample',database:props.database,scope:{...props.scope,node:node.value},status:status.value,startedAt:started.value,endedAt:ended.value,sampleLimit:usedLimit.value,nestedSamples:REDIS_MEMORY_SAMPLES,pages:pages.value,duplicates:duplicates.value,unsupportedKeysEncountered:skipped.value,...summary.value}
  await window.dbex.exportFile('redis-memory-analysis.json',JSON.stringify(report,null,2),'json')
 }catch(e){error.value=displayOperationError(e)}finally{saving.value=false}
}
function close(){if(!running.value&&!saving.value)emit('close')}
onBeforeUnmount(()=>{disposed=true;stopRequested.value=true;emit('busyChange',false)})
</script>
<template>
 <Teleport to="body"><div v-show="active" class="modal-backdrop"><section class="dialog redis-memory-dialog" role="dialog" aria-modal="true" :aria-label="t('Redis 内存分析')">
 <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}}</span><h2>{{t('Redis 内存分析')}}</h2></div><button class="icon-button" :disabled="running||saving" :aria-label="t('关闭')" @click="close">×</button></header>
 <div class="dialog-body memory-body">
 <p class="compact-help">{{t('只读 SCAN 与 MEMORY USAGE 采样；不读取完整值。结果不是全库内存或随机抽样。')}}</p>
 <div class="memory-scope"><span> MATCH: {{scope.pattern}}</span><span>{{t('类型')}}: {{scope.keyType}}</span><span>TTL: {{scope.expiry}}</span><span>{{t('节点')}}: {{node||t('默认节点')}}</span></div>
 <div class="editor-toolbar"><label class="inline-field">{{t('分析 Key 数量')}}<select v-model.number="limit" :disabled="running||saving" :aria-label="t('分析 Key 数量')"><option v-for="n in redisMemorySampleLimits" :key="n" :value="n">{{n}}</option></select></label><button class="btn primary small" :disabled="running||saving" @click="start">{{t(status?'重新分析':'开始分析')}}</button><button v-if="running" class="btn secondary small" :disabled="stopRequested" @click="stopRequested=true">{{t('停止分析')}}</button><span v-if="status" class="muted-text">{{t(statusLabels[status])}} · {{pages}} {{t('批次')}} · {{summary.sampled}} / {{usedLimit}}</span></div>
 <progress v-if="running" :value="summary.sampled" :max="usedLimit" :aria-label="t('分析进度')"/>
 <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
 <p v-if="skipped" class="inline-message error">{{t('扫描遇到不支持的 Key 编码，报告不包含这些 Key。')}}</p>
 <div v-if="status" class="memory-metrics"><div><span>{{t('已分析 Key')}}</span><strong>{{summary.sampled}}</strong></div><div><span>{{t('估算 Key 内存合计')}}</span><strong>{{summary.known||!summary.sampled?formatRedisMemoryBytes(summary.estimatedBytes):'—'}}</strong></div><div><span>{{t('内存数据不可用')}}</span><strong>{{summary.unknown}}</strong></div><div><span>{{t('重复 Key 已忽略')}}</span><strong>{{duplicates}}</strong></div></div>
 <p v-if="status&&summary.unknown" class="compact-help">{{t('内存不可用的 Key 不计入内存合计；可能缺少权限或 Key 已变化。')}}</p>
 <div v-if="status" class="memory-distribution"><section><h3>{{t('数据类型分布')}}</h3><table><thead><tr><th>{{t('类型')}}</th><th>Key</th><th>{{t('内存占用')}}</th></tr></thead><tbody><tr v-for="type in summary.types" :key="type.type"><td>{{type.type}}</td><td>{{type.count}}</td><td>{{type.known?formatRedisMemoryBytes(type.estimatedBytes):'—'}} <span class="muted-text">({{type.known}}/{{type.count}})</span></td></tr></tbody></table></section><section><h3>{{t('过期时间分布')}}</h3><div v-for="(count,bucket) in summary.expiry" :key="bucket" class="memory-bar"><span>{{t(expiryLabels[bucket])}}</span><div class="memory-track"><div :style="{width:(summary.sampled?100*count/summary.sampled:0)+'%'}"/></div><span>{{count}}</span></div></section></div>
 <section v-if="status" class="memory-ranking"><div class="editor-toolbar"><strong>{{t('大 Key 排行（前 100）')}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="running||saving||selected<0||!summary.topKeys[selected]" @click="emit('open',summary.topKeys[selected]!.key)">{{t('打开选中 Key')}}</button></div><div class="memory-grid"><ResultGrid :columns="['key','type','ttl','bytes','rawBytes']" :rows="ranking" :selected="selected" :active="active" @select="i=>selected=i"/></div></section>
 </div><footer class="dialog-footer"><span class="muted-text">MEMORY USAGE · SAMPLES {{REDIS_MEMORY_SAMPLES}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="running||saving||!status" @click="exportReport">{{t('导出分析报告')}}</button><button class="btn primary" :disabled="running||saving" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.redis-memory-dialog{width:min(1120px,96vw);height:min(850px,94vh);display:flex;flex-direction:column;overflow:hidden}.memory-body{min-height:0;flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px}.memory-body progress{width:100%;height:8px}.memory-scope{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12px;overflow-wrap:anywhere}.memory-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.memory-metrics>div{border:1px solid var(--border);padding:8px;display:flex;flex-direction:column;gap:4px}.memory-metrics span{font-size:12px;color:var(--muted)}.memory-metrics strong{font-size:20px;overflow-wrap:anywhere}.memory-distribution{display:grid;grid-template-columns:1fr 1fr;gap:12px}.memory-distribution section{border:1px solid var(--border);padding:8px;min-width:0}.memory-distribution h3{font-size:13px;margin:0 0 8px}.memory-distribution table{width:100%;border-collapse:collapse;font-size:12px}.memory-distribution td,.memory-distribution th{text-align:left;padding:4px;border-bottom:1px solid var(--border)}.memory-bar{display:grid;grid-template-columns:120px minmax(0,1fr) 36px;align-items:center;gap:6px;font-size:12px;margin:7px 0}.memory-track{height:7px;background:var(--border);overflow:hidden}.memory-track div{height:100%;background:var(--accent)}.memory-ranking{flex:1;min-height:180px;display:flex;flex-direction:column}.memory-grid{flex:1;min-height:0;overflow:auto}
@media(max-width:760px){.memory-metrics{grid-template-columns:1fr 1fr}.memory-distribution{grid-template-columns:1fr}}
</style>
