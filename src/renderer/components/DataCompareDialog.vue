<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,onMounted,onBeforeUnmount,reactive,ref} from 'vue'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import CompareSyncPanel from './CompareSyncPanel.vue'
import {t,localize} from '../i18n'
import {isExtendedSql} from '../../shared/extended-sql'
import {migrationObjectEligible,nativeMigration} from '../migration-ui'
import type {SavedConnection} from '../../shared/types'
import type {MigrationCatalog,MigrationField} from '../../shared/migration'
import {compareSupported,comparePairSupported,type CompareRequest,type CompareJob,type CompareFilter,type ComparePage,type CompareDetail,type CompareKind,type ComparePreset,type SyncPlan,type SyncJob,type CompareSelection} from '../../shared/data-compare'
const props=defineProps<{connections:SavedConnection[];sourceId?:string;database?:string;entity?:string}>()
const emit=defineEmits<{close:[]}>()
const root=ref<HTMLElement>()
useDialogFocus(root,()=>root.value?.querySelector<HTMLSelectElement>('.compare-endpoint select:not(:disabled)')||undefined)
type End={id:string;database:string;entity:string;catalog?:MigrationCatalog;catalogScope?:string;catalogFailed?:boolean}
const ends=reactive<{source:End;target:End}>({source:{id:props.sourceId||'',database:props.database||'',entity:props.entity||''},target:{id:'',database:'',entity:''}})
const profiles=computed(()=>props.connections.filter(c=>!c.locked&&compareSupported(c.kind)))
const kind=computed(()=>profiles.value.find(c=>c.id===ends.source.id)?.kind)
const targets=computed(()=>profiles.value.filter(c=>!kind.value||comparePairSupported(kind.value,c.kind)))
const manual=ref(false),keys=ref<string[]>([]),fields=ref<MigrationField[]>([]),pattern=ref('')
const busy=ref(false),error=ref(''),job=ref<CompareJob>(),page=ref<ComparePage>(),detail=ref<CompareDetail>()
const jobs=ref<CompareJob[]>([]),queue=ref<CompareRequest[]>([]),presets=ref<ComparePreset[]>([]),presetId=ref(''),presetName=ref('')
const selection=ref<Record<string,{id:number;kind:CompareKind}[]>>({}),consumed=ref<string[]>([])
const plan=ref<SyncPlan>(),sync=ref<SyncJob>(),history=ref<SyncJob[]>([]),showHistory=ref(false)
const currentSelected=computed(()=>job.value?selection.value[job.value.id]||[]:[])
const syncJobs=computed(()=>jobs.value.filter(j=>!isExtendedSql(j.kind)&&!nativeMigration(...[j.request.source.connectionId,j.request.target.connectionId].map(id=>profiles.value.find(c=>c.id===id)?.kind))))
const nativePair=computed(()=>nativeMigration(...[ends.source.id,ends.target.id].map(id=>profiles.value.find(c=>c.id===id)?.kind)))
const resultNativePair=computed(()=>job.value?isExtendedSql(job.value.kind)||nativeMigration(...[job.value.request.source.connectionId,job.value.request.target.connectionId].map(id=>profiles.value.find(c=>c.id===id)?.kind)):nativePair.value)
const syncing=computed(()=>sync.value?.state==='running')
const cancelComparePending=ref(false),cancelSyncPending=ref(false),clock=ref(Date.now())
const planExpired=computed(()=>!!plan.value&&clock.value>=plan.value.expiresAt)
const selectable=computed(()=>!!job.value&&syncJobs.value.some(j=>j.id===job.value?.id)&&!consumed.value.includes(job.value.id))
const describe=(req:CompareRequest)=>{
 const side=(l:CompareRequest['source'])=>(profiles.value.find(c=>c.id===l.connectionId)?.name||l.connectionId)+' / '+l.database+(l.entity?' / '+l.entity:'')
 return side(req.source)+' → '+side(req.target)+(req.redisPattern?' · '+req.redisPattern:'')
}
const pageLoading=ref(false),detailLoading=ref(false),pageFailed=ref(false),detailFailed=ref(false),detailMode=ref<'fields'|'records'>('fields')
const fieldSearch=ref('')
const displayedFields=computed(()=>{const query=fieldSearch.value.trim().toLocaleLowerCase();return (detail.value?.fieldPreviews||[]).filter(f=>!query||f.name.toLocaleLowerCase().includes(query))})
const filter=ref<CompareFilter>('all'),limit=ref(50),offset=ref(0),closing=ref(false)
const running=computed(()=>jobs.value.some(j=>j.state==='running'||j.state==='queued')||job.value?.state==='running'),disabled=computed(()=>busy.value||running.value||syncing.value||closing.value)
const isRedis=computed(()=>kind.value==='redis'),isMongo=computed(()=>kind.value==='mongodb')
const needsManual=computed(()=>kind.value==='clickhouse'||manual.value)
const canStart=computed(()=>!disabled.value&&!!kind.value&&!!ends.source.id&&!!ends.target.id&&targets.value.some(c=>c.id===ends.target.id)&&!!ends.source.database&&!!ends.target.database&&catalogReady(ends.source)&&catalogReady(ends.target)&&(isRedis.value?!!pattern.value.trim():!!ends.source.entity&&!!ends.target.entity&&(!needsManual.value||keys.value.length>0))&&!(ends.source.id===ends.target.id&&ends.source.database===ends.target.database&&(isRedis.value||ends.source.entity===ends.target.entity)))
const statuses:Record<string,string>={'source-only':'仅源端存在','target-only':'仅目标端存在',changed:'内容不同',same:'相同记录'}
const phases:Record<string,string>={checking:'检查结构',source:'读取源端',target:'读取目标端',matching:'汇总差异',finished:'已结束'}
const comparedScope=computed(()=>{
 const req=job.value?.request
 if(!req)return ''
 const describe=(side:CompareRequest['source'])=>(profiles.value.find(c=>c.id===side.connectionId)?.name||side.connectionId)+' / '+side.database+(side.entity?' / '+side.entity:'')
 return describe(req.source)+' → '+describe(req.target)+(req.redisPattern?' · '+req.redisPattern:'')+(job.value?.keys.length?' · '+job.value.keys.join(', '):'')
})
const states:Record<string,string>={queued:'已排队',running:'正在比较',completed:'比较完成',cancelled:'已取消',failed:'失败'}
let timer:ReturnType<typeof setInterval>|undefined,disposed=false,polling=false,revision=0,epoch=0
function catalogReady(end:End){return !!end.catalog&&!end.catalogFailed&&end.catalogScope===JSON.stringify([end.id,isRedis.value?'':end.database])}
function report(e:unknown){if(!disposed)error.value=displayOperationError(e)}
async function act(work:()=>Promise<void>){if(disabled.value)return;busy.value=true;error.value='';try{await work()}catch(e){report(e)}finally{busy.value=false}}
function endpointKind(end:End){return profiles.value.find(c=>c.id===end.id)?.kind}
function objects(end:End){return (catalogReady(end)?end.catalog?.objects||[]:[]).filter(o=>migrationObjectEligible(endpointKind(end),o))}
function clearFields(){fields.value=[];keys.value=[];manual.value=false}
async function clearResult(){epoch++;revision++;pageLoading.value=false;detailLoading.value=false;pageFailed.value=false;detailFailed.value=false;cancelComparePending.value=false;cancelSyncPending.value=false;job.value=undefined;jobs.value=[];page.value=undefined;detail.value=undefined;offset.value=0;filter.value='all';selection.value={};consumed.value=[];plan.value=undefined;sync.value=undefined;await window.dbex.closeDataCompare()}
function queueCurrent(){if(!canStart.value)return;const r=request();if(!queue.value.some(v=>JSON.stringify(v)===JSON.stringify(r)))queue.value=[...queue.value,r]}
async function pickResult(id:string){
 const selected=jobs.value.find(j=>j.id===id);if(!selected||busy.value||closing.value||syncing.value||job.value?.id===id)return
 revision++;pageLoading.value=false;detailLoading.value=false;pageFailed.value=false;detailFailed.value=false;job.value=selected;page.value=undefined;detail.value=undefined;offset.value=0;filter.value='all'
 if(selected.state==='completed')await getPage()
}
function mark(row:{id:number;kind:CompareKind},checked:boolean){
 if(!job.value||!selectable.value||disabled.value||pageLoading.value||!page.value?.items.some(r=>r.id===row.id&&r.kind===row.kind))return
 const list=currentSelected.value.filter(r=>r.id!==row.id)
 selection.value={...selection.value,[job.value.id]:checked?[...list,{id:row.id,kind:row.kind}]:list}
}
function markPage(checked:boolean){
 if(!job.value||!selectable.value||!page.value||disabled.value||pageLoading.value)return
 const visible=new Set(page.value.items.map(row=>row.id)),other=currentSelected.value.filter(row=>!visible.has(row.id))
 selection.value={...selection.value,[job.value.id]:checked?[...other,...page.value.items.map(({id,kind})=>({id,kind}))]:other}
}
async function reloadPresets(){presets.value=await window.dbex.listComparePresets()}
async function savePreset(update=false){await act(async()=>{
 const requests=queue.value.length?JSON.parse(JSON.stringify(queue.value)):[request()]
 if(!requests.length||!presetName.value.trim())return
 const saved=await window.dbex.saveComparePreset({name:presetName.value,requests},update?presetId.value:undefined)
 await reloadPresets();presetId.value=saved.id
})}
async function loadPreset(){await act(async()=>{const p=presets.value.find(v=>v.id===presetId.value);if(p){queue.value=JSON.parse(JSON.stringify(p.requests));presetName.value=p.name}})}
async function removePreset(){await act(async()=>{if(!presetId.value)return;await window.dbex.removeComparePreset(presetId.value);presetId.value='';presetName.value='';await reloadPresets()})}
async function prepareSync(selections:CompareSelection[]){await act(async()=>{plan.value=undefined;const input=JSON.parse(JSON.stringify(selections)) as CompareSelection[];const next=await window.dbex.prepareDataSync({selections:input});if(!disposed){clock.value=Date.now();plan.value=next}})}
function validPlan(id:string){return !!plan.value&&plan.value.id===id&&Date.now()<plan.value.expiresAt&&!plan.value.entries.some(e=>consumed.value.includes(e.comparisonId))}
async function applySync(id:string){await act(async()=>{
 if(!validPlan(id)||!plan.value?.writable){clock.value=Date.now();return}
 const ids=plan.value.entries.map(e=>e.comparisonId)
 const next=await window.dbex.applyDataSync(id);if(disposed)return;sync.value=next;cancelSyncPending.value=false
 consumed.value=[...new Set([...consumed.value,...ids])];plan.value=undefined
})}
async function exportPlan(id:string){await act(async()=>{if(!validPlan(id)){clock.value=Date.now();return}await window.dbex.exportDataSyncPlan(id)})}
async function cancelSync(){const id=sync.value?.id;if(!id||!syncing.value||cancelSyncPending.value||disposed)return;cancelSyncPending.value=true;try{await window.dbex.cancelDataSync(id)}catch(e){if(sync.value?.id===id){cancelSyncPending.value=false;report(e)}}}
async function openHistory(){await act(async()=>{history.value=await window.dbex.listDataSyncHistory();showHistory.value=true})}
async function removeHistory(id:string){await act(async()=>{await window.dbex.removeDataSyncHistory(id);history.value=await window.dbex.listDataSyncHistory()})}

async function load(side:'source'|'target',database=false){
 const end=ends[side],id=end.id,db=database&&!isRedis.value?end.database:undefined
 if(!id||disposed)return
 // Retain only the database chooser while reading another object's catalog.
 const prior=end.catalog
 end.catalog=prior?{kind:prior.kind,databases:[...prior.databases],objects:[]}:undefined
 end.catalogScope=undefined;end.catalogFailed=false
 try{
  const result=await window.dbex.migrationCatalog(id,db)
  if(disposed||end.id!==id||(database&&!isRedis.value&&end.database!==db))return
  end.catalog=result
  if(!result.databases.includes(end.database)){end.database='';end.entity=''}
  if(!database&&end.database&&!isRedis.value){await load(side,true);return}
  end.catalogScope=JSON.stringify([id,isRedis.value?'':end.database])
  if(!objects(end).some(o=>o.name===end.entity))end.entity=''
 }catch(e){end.catalogFailed=true;end.catalogScope=undefined;end.entity='';throw e}
}
function retryCatalog(side:'source'|'target'){void act(async()=>{await load(side,!!ends[side].database)})}
function changeProfile(side:'source'|'target'){void act(async()=>{
 const end=ends[side];end.database='';end.entity='';end.catalog=undefined;end.catalogScope=undefined;end.catalogFailed=false;if(side==='source')clearFields()
 if(side==='source'&&!targets.value.some(c=>c.id===ends.target.id))Object.assign(ends.target,{id:'',database:'',entity:'',catalog:undefined,catalogScope:undefined,catalogFailed:false})
 await load(side)
})}
function changeDatabase(side:'source'|'target'){void act(async()=>{ends[side].entity='';if(side==='source')clearFields();await load(side,true)})}
function changeEntity(side:'source'|'target'){void act(async()=>{if(side==='source')clearFields();if(side==='source'&&ends.source.entity&&!isMongo.value&&!isRedis.value)fields.value=await window.dbex.migrationFields(ends.source.id,ends.source.database,ends.source.entity)})}
async function loadFields(){await act(async()=>{fields.value=[];keys.value=[];fields.value=await window.dbex.migrationFields(ends.source.id,ends.source.database,ends.source.entity)})}
function request():CompareRequest{
 const location=(end:End)=>({connectionId:end.id,database:end.database,...(!isRedis.value?{entity:end.entity}:{})})
 return {source:location(ends.source),target:location(ends.target),...(isRedis.value?{redisPattern:pattern.value}:!isMongo.value&&needsManual.value?{keys:[...keys.value]}:{})}
}
async function getPage(at=0){
 const id=job.value?.id;if(!id||job.value?.state!=='completed'||disposed||closing.value)return
 const ticket=++revision,requestedFilter=filter.value,requestedLimit=limit.value
 detail.value=undefined;detailLoading.value=false;detailFailed.value=false;pageLoading.value=true;pageFailed.value=false;page.value=undefined;offset.value=at;error.value=''
 try{const result=await window.dbex.listDataDifferences(id,requestedFilter,at,requestedLimit);if(!disposed&&ticket===revision&&job.value?.id===id){page.value=result;offset.value=result.offset}}
 catch(e){if(ticket===revision&&!disposed){pageFailed.value=true;report(e)}}finally{if(ticket===revision)pageLoading.value=false}
}
async function select(id:number){
 const jobId=job.value?.id;if(pageLoading.value||!jobId||job.value?.state!=='completed'||!page.value?.items.some(row=>row.id===id)||disposed)return
 const ticket=++revision;detail.value=undefined;detailLoading.value=true;detailFailed.value=false;fieldSearch.value='';error.value=''
 try{const result=await window.dbex.getDataDifference(jobId,id);if(ticket===revision&&!disposed&&job.value?.id===jobId&&result.id===id){detail.value=result}}
 catch(e){if(ticket===revision&&!disposed){detailFailed.value=true;report(e)}}finally{if(ticket===revision)detailLoading.value=false}
}
async function poll(){
 if(polling||disposed||closing.value||busy.value)return
 if(!running.value&&!syncing.value)return
 polling=true;const ticket=epoch
 try{
  if(running.value){
   const result=await window.dbex.listComparisons()
   if(disposed||closing.value||ticket!==epoch)return
   // Read the selection at response time, not when the poll was initiated.
   const previous=job.value
   jobs.value=result
   const next=result.find(j=>j.id===previous?.id)||result[0]
   job.value=next
   if(!running.value)cancelComparePending.value=false
   if(next?.state==='completed'&&(previous?.state!=='completed'||previous.id!==next.id))await getPage()
  }
  const id=sync.value?.id
  if(syncing.value&&id){
   const result=await window.dbex.getDataSync(id)
   if(!disposed&&!closing.value&&ticket===epoch&&sync.value?.id===id&&result.id===id){sync.value=result;if(result.state!=='running')cancelSyncPending.value=false}
  }
 }catch(e){if(ticket===epoch&&!closing.value)report(e)}finally{polling=false}
}
async function start(batch=false){
 if(disabled.value||(batch?!queue.value.length:!canStart.value))return
 const input=batch?JSON.parse(JSON.stringify(queue.value)):[request()]
 await act(async()=>{
  await clearResult();if(disposed)return
  if(batch)jobs.value=await window.dbex.startCompareBatch(input)
  else jobs.value=[await window.dbex.startDataCompare(input[0])]
  job.value=jobs.value[0]
  if(job.value?.state==='completed')await getPage()
 })
}
async function cancel(){const active=jobs.value.find(j=>j.state==='running'||j.state==='queued');if(!active||cancelComparePending.value||closing.value)return;const ticket=epoch;cancelComparePending.value=true;try{await window.dbex.cancelDataCompare(active.id)}catch(e){if(ticket===epoch){cancelComparePending.value=false;report(e)}}}
async function close(){
 if(closing.value||syncing.value||busy.value)return
 closing.value=true;epoch++;revision++
 try{await window.dbex.closeDataCompare();emit('close')}catch(e){report(e);closing.value=false}
}
onMounted(async()=>{
 if(!profiles.value.some(c=>c.id===ends.source.id))ends.source.id=''
 if(ends.source.id)await act(async()=>{await load('source');if(!disposed&&ends.source.entity&&!isRedis.value&&!isMongo.value)fields.value=await window.dbex.migrationFields(ends.source.id,ends.source.database,ends.source.entity)})
 try{await reloadPresets()}catch(e){report(e)}
 if(!disposed)timer=setInterval(()=>{clock.value=Date.now();void poll()},500)
})
onBeforeUnmount(()=>{disposed=true;if(timer)clearInterval(timer);if(!closing.value)void window.dbex.closeDataCompare().catch(()=>{})})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop"><section ref="root" class="dialog compare-dialog" role="dialog" @keydown.esc.stop="!$event.isComposing&&close()" aria-modal="true" :aria-label="t('数据差异比较')">
 <header class="dialog-header"><UiIcon name="compare"/><h2>{{t('数据差异比较')}}</h2><UiToolButton icon="close" :label="t('关闭')" compact variant="quiet" :disabled="busy||closing||syncing" @click="close"/></header>
 <div class="compare-body">
  <div class="compare-options"><button class="btn secondary small" :disabled="disabled" @click="showHistory?showHistory=false:openHistory()">{{t(showHistory?'返回比较':'同步历史')}}</button><label class="field">{{t('比较配置')}}<select v-model="presetId" :disabled="disabled" :aria-label="t('比较配置')"><option value="">{{t('选择配置')}}</option><option v-for="p in presets" :key="p.id" :value="p.id">{{p.name}}</option></select></label><input v-model="presetName" :placeholder="t('配置名称')" :aria-label="t('配置名称')" :disabled="disabled"/><button class="btn secondary small" :disabled="disabled||!presetName.trim()||(!queue.length&&!canStart)" @click="savePreset()">{{t('另存当前配置')}}</button><button class="btn secondary small" :disabled="disabled||!presetId||!presetName.trim()||(!queue.length&&!canStart)" @click="savePreset(true)">{{t('更新配置')}}</button><button class="btn secondary small" :disabled="disabled||!presetId" @click="loadPreset">{{t('载入配置')}}</button><button class="btn secondary small" :disabled="disabled||!presetId" @click="removePreset">{{t('删除配置')}}</button></div>
  <p v-if="showHistory&&error" role="alert" class="inline-message error">{{localize(error)}}</p><section v-if="showHistory" class="compare-history"><article v-for="item in history" :key="item.id"><header><strong>{{new Date(item.startedAt).toLocaleString()}}</strong> · {{t(({completed:'已完成',partial:'部分提交',uncertain:'结果不确定',running:'正在执行',failed:'失败',cancelled:'已取消'} as Record<string,string>)[item.state]||item.state)}} · {{item.committed}} / {{item.total}}<button class="btn secondary small" :disabled="item.state==='running'" @click="removeHistory(item.id)">{{t('删除任务记录')}}</button></header><p v-for="o in item.objects" :key="o.comparisonId">{{describe(o.request)}} · {{o.committed}} · {{localize(o.error||'')}}</p></article><p v-if="!history.length" class="compare-hint">{{t('没有任务记录')}}</p></section>
  <div v-show="!showHistory" class="compare-workspace">
  <div class="compare-endpoints">
   <section v-for="side in (['source','target'] as const)" :key="side" class="compare-endpoint">
    <strong class="compare-endpoint-title"><UiIcon :name="side==='source'?'export':'import'"/>{{t(side==='source'?'源数据库':'目标数据库')}}</strong>
    <label class="field">{{t('连接名称')}}<select v-model="ends[side].id" :aria-label="t(side==='source'?'源连接':'目标连接')" :disabled="disabled" @change="changeProfile(side)"><option value="">{{t('请选择连接')}}</option><option v-for="c in (side==='source'?profiles:targets)" :key="c.id" :value="c.id">{{c.name}} · {{c.kind}}</option></select></label>
    <label class="field">{{t(isExtendedSql(endpointKind(ends[side]))?'模式 / 所有者':'数据库')}}<select v-model="ends[side].database" :aria-label="t(isExtendedSql(endpointKind(ends[side]))?(side==='source'?'源模式 / 所有者':'目标模式 / 所有者'):(side==='source'?'源数据库':'目标数据库'))" :disabled="disabled||!ends[side].catalog" @change="changeDatabase(side)"><option value="">{{t(isExtendedSql(endpointKind(ends[side]))?'选择模式 / 所有者':'请选择数据库')}}</option><option v-for="db in ends[side].catalog?.databases||[]" :key="db" :value="db">{{db}}</option></select></label>
    <label v-if="!isRedis" class="field">{{t('对象')}}<select v-model="ends[side].entity" :aria-label="t(side==='source'?'源对象':'目标对象')" :disabled="disabled||!ends[side].database||!catalogReady(ends[side])" @change="changeEntity(side)"><option value="">{{t('未选择对象')}}</option><option v-for="o in objects(ends[side])" :key="o.name" :value="o.name">{{o.name}}</option></select></label>
    <button v-if="ends[side].catalogFailed" class="btn secondary small" :disabled="disabled" @click="retryCatalog(side)">{{t('重新加载目录')}}</button>
   </section>
  </div>
  <div v-if="isRedis" class="compare-options"><label class="field">{{t('Key 匹配模式')}}<input v-model="pattern" :disabled="disabled" placeholder="app:*" maxlength="1024"/></label><p class="compare-hint">{{t('Redis 比较原生序列化内容，过期时间不参与匹配。')}}</p></div>
  <div v-else class="compare-options">
   <template v-if="isMongo"><span>{{t('比较键')}}：_id</span></template>
   <template v-else-if="kind"><label class="compare-check"><input type="checkbox" :checked="needsManual" @change="manual=($event.target as HTMLInputElement).checked" :disabled="disabled||kind==='clickhouse'"/>{{t('自定义比较键')}}</label><span v-if="!needsManual">{{t('自动使用主键')}}</span><button v-if="needsManual" class="btn secondary" :disabled="disabled||!ends.source.entity" @click="loadFields">{{t('加载字段')}}</button><div v-if="needsManual" class="compare-fields"><label v-for="f in fields" :key="f.name" class="compare-check"><input v-model="keys" type="checkbox" :value="f.name" :disabled="disabled"/>{{f.name}} <small>{{f.type}}</small></label></div></template>
  </div>
  <p class="compare-hint">{{t('只读比较选定对象的全部记录。两端读取不是同一时刻的全局快照；比较键必须唯一且非空。')}}</p>
  <div class="compare-action"><button class="btn primary" :disabled="!canStart" @click="start(false)">{{t('开始比较')}}</button><button class="btn secondary" :disabled="!canStart" @click="queueCurrent">{{t('加入批量比较')}}</button><button v-if="running" class="btn secondary" :disabled="cancelComparePending||closing" @click="cancel">{{t(cancelComparePending?'正在取消任务':'取消任务')}}</button><span v-if="job">{{t(states[job.state]||job.state)}} · {{t(phases[job.phase]||job.phase)}}</span><span v-if="job" class="compare-progress">{{t('源端已读取')}} {{job.sourceRead.toLocaleString()}} · {{t('目标端已读取')}} {{job.targetRead.toLocaleString()}}</span></div>
  <section v-if="queue.length" class="compare-queue"><div class="compare-options"><strong>{{t('批量比较')}} · {{queue.length}}</strong><button class="btn primary small" :disabled="disabled" @click="start(true)">{{t('执行批量比较')}}</button><button class="btn secondary small" :disabled="disabled" @click="queue=[]">{{t('清空队列')}}</button></div><div v-for="(r,i) in queue" :key="i" class="compare-queue-item"><span>{{describe(r)}}</span><button class="btn secondary small" :disabled="disabled" @click="queue.splice(i,1)">{{t('移除')}}</button></div></section>
  <div v-if="jobs.length>1" class="compare-queue"><div v-for="j in jobs" :key="j.id" class="compare-queue-item" :class="{active:job?.id===j.id}"><button class="btn secondary small"  :disabled="busy||syncing||closing" :aria-pressed="job?.id===j.id" @click="pickResult(j.id)">{{describe(j.request)}}</button><span>{{t(states[j.state]||j.state)}} · {{j.counts.sourceOnly}} / {{j.counts.changed}} / {{j.counts.targetOnly}} / {{j.counts.same}}</span></div></div>
  <p v-if="error||job?.error" role="alert" class="inline-message error">{{localize(error||job?.error||'')}}</p>
  <template v-if="job">
   <p class="compare-hint compare-scope">{{t('比较范围')}}: {{comparedScope}}</p>
   <div class="compare-counts">
    <button v-for="item in ([['source-only',job.counts.sourceOnly],['target-only',job.counts.targetOnly],['changed',job.counts.changed],['same',job.counts.same]] as const)" :key="item[0]" :class="{active:filter===item[0]}" :disabled="job.state!=='completed'||item[0]==='same'" @click="filter=item[0]==='same'?'all':item[0];getPage()"><small>{{t(statuses[item[0]]!)}}</small><strong>{{item[1].toLocaleString()}}</strong></button>
   </div>
  </template>
  <template v-if="job?.state==='completed'">
   <div class="compare-result-head"><label class="field">{{t('差异筛选')}}<select v-model="filter" @change="getPage()"><option value="all">{{t('全部差异')}}</option><option v-for="k in (['source-only','target-only','changed'] as const)" :key="k" :value="k">{{t(statuses[k]!)}}</option></select></label><span v-if="page">{{page.total.toLocaleString()}} {{t('条差异')}}</span><div class="compare-pagination" v-if="page"><button class="btn secondary" :disabled="pageLoading||offset===0" @click="getPage(Math.max(0,offset-limit))">‹</button><span>{{page.total?offset+1:0}}–{{Math.min(offset+limit,page.total)}}</span><button class="btn secondary" :disabled="pageLoading||offset+limit>=page.total" @click="getPage(offset+limit)">›</button><select v-model.number="limit" :aria-label="t('每页数量')" @change="getPage()"><option :value="50">50</option><option :value="100">100</option><option :value="200">200</option></select></div></div>
   <div v-if="pageLoading" class="compare-empty" role="status">{{t('正在加载差异记录')}}</div><div v-else-if="pageFailed" class="compare-empty"><button class="btn secondary small" @click="getPage(offset)">{{t('重试加载差异')}}</button></div>
   <div v-if="selectable&&page" class="compare-selection"><span>{{t('选中记录')}} {{currentSelected.length.toLocaleString()}} · {{t('跨页保留选择')}}</span><button class="btn secondary small" :disabled="disabled||!currentSelected.length" @click="job&&(selection={...selection,[job.id]:[]})">{{t('清除记录选择')}}</button></div>
   <div v-if="page" class="compare-table"><table><thead><tr><th><input type="checkbox" :aria-label="t('选择当前页')" :disabled="disabled||pageLoading||!page.items.length||!selectable" :checked="page.items.length>0&&page.items.every(r=>currentSelected.some(x=>x.id===r.id))" @change="markPage(($event.target as HTMLInputElement).checked)"/></th><th>{{t('状态')}}</th><th>{{t('比较键')}}</th></tr></thead><tbody><tr v-for="row in page.items" :key="row.id" :class="{selected:detail?.id===row.id}" tabindex="0" @click="select(row.id)" @keydown.enter="select(row.id)"><td><input type="checkbox" :aria-label="t('选中记录')+' '+row.id" :disabled="disabled||pageLoading||!selectable" :checked="currentSelected.some(r=>r.id===row.id)" @click.stop @change="mark(row,($event.target as HTMLInputElement).checked)"/></td><td :class="'compare-'+row.kind">{{t(statuses[row.kind]!)}}</td><td><code>{{row.key}}</code></td></tr></tbody></table><div v-if="!page.items.length" class="compare-empty">{{t('没有差异记录')}}</div></div>
   <div v-if="detailLoading" class="compare-empty" role="status">{{t('正在加载差异详情')}}</div>
   <p v-else-if="detailFailed" class="compare-hint">{{t('请重新选择记录查看详情。')}}</p>
   <template v-if="detail">
    <div class="compare-detail-heading"><strong>{{t('差异详情')}}</strong><code class="compare-detail-key">{{detail.key}}</code><span v-if="detail.changedFields.length">{{t('变化字段')}}: {{detail.changedFields.join(', ')}}</span><span v-else-if="detail.kind==='changed'">{{t('原生数据表示不同')}}</span></div>
    <div v-if="detail.fieldPreviews?.length" class="compare-detail-tools"><button class="btn secondary small" :aria-pressed="detailMode==='fields'" @click="detailMode='fields'">{{t('字段对照')}}</button><button class="btn secondary small" :aria-pressed="detailMode==='records'" @click="detailMode='records'">{{t('原始记录')}}</button><input v-if="detailMode==='fields'" v-model="fieldSearch" :aria-label="t('查找差异字段')" :placeholder="t('查找差异字段')"/></div>
    <div v-if="detailMode==='fields'&&detail.fieldPreviews?.length" class="compare-field-table"><table><thead><tr><th>{{t('变化字段')}}</th><th>{{t('源记录')}}</th><th>{{t('目标记录')}}</th></tr></thead><tbody><tr v-for="f in displayedFields" :key="f.name"><th scope="row">{{f.name}}</th><td :class="{missing:f.source===undefined}"><pre>{{f.source??t('字段不存在')}}</pre><small v-if="f.sourceTruncated">{{t('预览已截断')}}</small></td><td :class="{missing:f.target===undefined}"><pre>{{f.target??t('字段不存在')}}</pre><small v-if="f.targetTruncated">{{t('预览已截断')}}</small></td></tr></tbody></table><p v-if="!displayedFields.length" class="compare-empty">{{t('没有匹配的差异字段')}}</p><p v-if="detail.fieldsTruncated" class="compare-hint">{{t('字段预览仅显示部分差异，可查看原始记录预览或导出完整审核文件。')}}</p></div>
    <div v-else class="compare-detail"><section><header>{{t('源记录')}}<small v-if="detail.sourceTruncated">{{t('预览已截断')}}</small></header><pre>{{detail.source??'—'}}</pre></section><section><header>{{t('目标记录')}}<small v-if="detail.targetTruncated">{{t('预览已截断')}}</small></header><pre>{{detail.target??'—'}}</pre></section></div>
   </template>
  </template>
  <div v-else-if="!job||running" class="compare-empty">{{running?t('正在读取并比较数据'):t('选择源端和目标端后开始比较。')}}</div>
  <CompareSyncPanel v-if="syncJobs.some(j=>j.state==='completed')||sync" v-model="plan" :jobs="syncJobs" :selection="selection" :sync="sync" :busy="disabled" :expired="planExpired" :cancelling="cancelSyncPending" :consumed="consumed" :describe="describe" @prepare="prepareSync" @apply="applySync" @export="exportPlan" @cancel="cancelSync"/>
  </div>
 </div>
 <footer class="dialog-footer"><span class="compare-hint">{{t(resultNativePair?'原生数据库当前仅提供只读差异比较，不支持差异回写。':'比较为只读操作。同步必须单独确认，关闭后清理临时比较结果。')}}</span><button class="btn secondary" :disabled="busy||closing||syncing" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.compare-dialog .dialog-header{gap:9px;padding:13px 16px}.compare-dialog .dialog-header h2{flex:1;font-size:16px}.compare-dialog{width:min(1160px,calc(100vw - 32px));height:min(850px,calc(100vh - 32px));max-width:none;display:flex;flex-direction:column}
.compare-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto;padding:14px 16px;gap:11px}
.compare-workspace{display:flex;flex-direction:column;gap:11px;flex:none;min-width:0}.compare-endpoint-title,.compare-selection,.compare-detail-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.compare-selection{justify-content:space-between;font-size:12px;color:var(--muted);padding:5px 8px;border:1px solid var(--border);background:var(--panel-raised)}.compare-detail-key{overflow-wrap:anywhere;max-width:100%}.compare-field-table{max-height:260px;overflow:auto;border:1px solid var(--border)}.compare-field-table table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:12px}.compare-field-table th,.compare-field-table td{padding:7px 9px;text-align:start;vertical-align:top;border-bottom:1px solid var(--border-soft);overflow-wrap:anywhere}.compare-field-table thead th{position:sticky;top:0;background:var(--panel-raised)}.compare-field-table th:first-child{width:22%}.compare-field-table pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:12px ui-monospace,monospace}.compare-field-table .missing{color:var(--muted);font-style:italic}.compare-field-table small{color:var(--muted)}.compare-detail-tools button[aria-pressed=true]{border-color:var(--accent)}.compare-endpoints,.compare-detail{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.compare-endpoint{display:grid;gap:8px;background:var(--panel-raised);padding:12px;border:1px solid var(--border);min-width:0}
.compare-endpoint strong{font-size:13px}.compare-endpoint .field,.compare-options .field{display:flex;flex-direction:column;gap:4px}
.compare-options,.compare-action,.compare-result-head,.compare-detail-heading{display:flex;align-items:center;flex-wrap:wrap;gap:9px}
.compare-check{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.compare-fields{display:flex;flex-wrap:wrap;gap:8px;max-height:110px;overflow:auto}.compare-fields small,.compare-hint{font-size:12px;color:var(--muted)}
.compare-hint{margin:0}.compare-progress,.compare-pagination{margin-inline-start:auto}.compare-pagination{display:flex;align-items:center;gap:6px}
.compare-counts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.compare-counts button{display:flex;flex-direction:column;align-items:start;gap:4px;background:var(--panel-raised);border:1px solid var(--border);padding:9px 12px;text-align:start;color:var(--text)}.compare-counts button.active{border-color:var(--accent)}.compare-counts button:disabled{opacity:1}.compare-counts small{font-size:11px;color:var(--muted)}.compare-counts strong{font-size:20px;font-variant-numeric:tabular-nums}
.compare-table{min-height:105px;max-height:240px;overflow:auto;border:1px solid var(--border)}.compare-table table{border-collapse:collapse;width:100%;text-align:start;font-size:12px}.compare-table th,.compare-table td{text-align:start;padding:7px 10px;border-bottom:1px solid var(--border-soft);vertical-align:top}.compare-table th{position:sticky;top:0;background:var(--panel-raised)}.compare-table tr{cursor:pointer}.compare-table tr.selected{background:var(--selected)}.compare-table td:first-child{width:32px}.compare-table td:nth-child(2){width:135px}.compare-table code{white-space:pre-wrap;overflow-wrap:anywhere}.compare-changed{color:var(--warning)}
.compare-empty{padding:20px;text-align:center;color:var(--muted);font-size:12px}.compare-detail{min-height:170px;flex:1}.compare-detail section{min-width:0;border:1px solid var(--border);display:flex;flex-direction:column;background:var(--input)}.compare-detail header{padding:8px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;background:var(--panel-raised);font-size:12px}.compare-detail pre{white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;flex:1;min-height:80px;max-height:240px;margin:0;padding:10px;font:12px ui-monospace,monospace}.compare-detail-heading span{color:var(--muted);font-size:12px;overflow-wrap:anywhere}.dialog-footer .compare-hint{margin-inline-end:auto}
.compare-queue,.compare-history{flex:none;border:1px solid var(--border);padding:8px;max-height:220px;overflow:auto}.compare-queue-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 2px;font-size:12px;border-bottom:1px solid var(--border-soft)}.compare-queue-item.active{background:var(--panel-raised)}.compare-queue-item span{overflow-wrap:anywhere}.compare-history{max-height:none}.compare-history article{padding:8px;border-bottom:1px solid var(--border)}.compare-history header{display:flex;align-items:center;gap:7px}.compare-history header button{margin-inline-start:auto}.compare-history p{font-size:12px;color:var(--muted)}
</style>
