<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {maintenanceModes,normalizeMaintenance,maintenanceWrites,maintenancePreview,type MaintenanceMode,type Maintenance,type MaintenanceReport} from '../../shared/database-maintenance'
import type {SessionInfo,ExplorerNode} from '../../shared/types'
const props=defineProps<{session:SessionInfo;database:string}>()
const emit=defineEmits<{close:[];session:[SessionInfo];busyChange:[value:boolean];disconnect:[]}>()
const kind=computed(()=>props.session.kind as keyof typeof maintenanceModes),modes=computed<readonly MaintenanceMode[]>(()=>maintenanceModes[kind.value]||[])
const mode=ref<MaintenanceMode>(modes.value[0]||'check'),objects=ref<ExplorerNode[]>([]),selected=ref<string[]>([]),search=ref(''),busy=ref(false),error=ref(''),report=ref<MaintenanceReport>(),stale=ref(false)
let disposed=false
const labels:Record<MaintenanceMode,string>={check:'检查表',analyze:'分析统计信息',optimize:'优化数据库',repair:'修复表',quickCheck:'快速完整性检查',integrityCheck:'完整性检查',foreignKeyCheck:'外键一致性检查',vacuum:'VACUUM 回收空间',validate:'验证集合',validateFull:'完整验证集合',compact:'压缩集合存储'}
const states={ok:'通过',warning:'警告',failed:'失败',uncertain:'结果不确定'}
const visible=computed(()=>objects.value.filter(n=>n.entity&&n.label.toLowerCase().includes(search.value.toLowerCase())))
const request=computed<Maintenance|undefined>(()=>{try{return normalizeMaintenance({action:kind.value==='sqlite'?'sqlite.maintenance':kind.value==='mongodb'?'mongo.maintenance':'mysql.maintenance',database:props.database,mode:mode.value,tables:selected.value,collections:selected.value,confirmed:true})}catch{return undefined}})
const writing=computed(()=>request.value?maintenanceWrites(request.value):false),preview=computed(()=>request.value?maintenancePreview(request.value):'')
async function task(fn:()=>Promise<void>){if(busy.value||disposed)return;busy.value=true;error.value='';emit('busyChange',true);try{await fn()}catch(e){if(!disposed)error.value=displayOperationError(e)}finally{if(!disposed){busy.value=false;emit('busyChange',false)}}}
async function load(){await task(async()=>{selected.value=[];report.value=undefined;stale.value=false;if(kind.value==='sqlite')return;objects.value=[];const result=await window.dbex.children(props.session.id,props.database,kind.value==='mongodb'?'collections':undefined,true);if(!disposed)objects.value=result.filter(n=>!!n.entity&&!n.readOnly&&!n.objectType&&(kind.value==='mongodb'?n.kind==='collection'&&!n.maintenanceRestricted:n.kind==='table'))})}
async function unlock(){await task(async()=>{const info=await window.dbex.setWriteAccess(props.session.id,true);if(!disposed)emit('session',info)})}
async function run(){const op=request.value;if(!op||stale.value||props.session.transaction||writing.value&&!props.session.writable)return;await task(async()=>{try{const result=await window.dbex.execute(props.session.id,JSON.parse(JSON.stringify(op)));if(disposed)return;if(!result.maintenance)throw Error('MAINTENANCE: 无法完整读取维护结果');report.value=result.maintenance;stale.value=true;if(result.disconnected)emit('disconnect')}catch(e){if(displayOperationError(e)){stale.value=true;throw e}}})}
function close(){if(!busy.value)emit('close')}
onMounted(()=>void load())
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
</script>
<template>
<Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog maintenance-dialog" role="dialog" aria-modal="true" :aria-label="t('数据库维护')">
<header class="dialog-header"><div><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('数据库维护')}} · {{database}}</h2></div><button class="icon-button" :disabled="busy" @click="close">×</button></header>
<div class="editor-toolbar"><label class="inline-field">{{t('操作：')}}<select v-model="mode" :aria-label="t('维护操作')" :disabled="busy||stale"><option v-for="item in modes" :key="item" :value="item">{{t(labels[item])}}</option></select></label><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="load">{{t('刷新')}}</button><button v-if="writing&&!session.writable" class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
<p class="compact-help">{{t('维护可能锁定对象或占用大量资源；取消不保证回滚。')}}</p><p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="stale" class="inline-message notice">{{t('请刷新对象后继续')}}</p>
<div class="maintenance-body" :class="{single:kind==='sqlite'}">
<section v-if="kind!=='sqlite'" class="maintenance-list"><input v-model="search" :aria-label="t('搜索')" :disabled="busy"/><p class="compact-help">{{t('已选择')}} {{selected.length}}</p><div class="maintenance-objects"><label v-for="obj in visible" :key="obj.id"><input type="checkbox" v-model="selected" :value="obj.entity" :aria-label="obj.label" :disabled="busy||stale||selected.length>=100&&!selected.includes(obj.entity!)"/><span>{{obj.label}}</span><small>{{obj.metrics?.find(m=>m.label==='存储引擎')?.value}}</small></label></div></section>
<section class="maintenance-details"><p v-if="kind==='sqlite'">{{t('维护范围：整个 SQLite 数据库。')}}</p><h3>{{t('原生操作预览')}}</h3><pre v-if="preview">{{preview}}</pre><p v-else>{{t('请选择有效的维护对象。')}}</p><p v-if="mode==='repair'" class="inline-message notice">{{t('REPAIR 仅支持 MyISAM / Aria，不会对 InnoDB 执行。')}}</p><p v-if="mode==='vacuum'||mode==='compact'" class="compact-help">{{t('空间回收可能耗时，并需要额外磁盘空间。')}}</p>
<template v-if="report"><h3>{{t('维护结果')}} · {{report.items.length}} / {{report.total}}</h3><section v-for="item in report.items" :key="item.target" class="maintenance-result"><strong>{{item.target}} · {{t(states[item.state])}}</strong><pre>{{item.messages.join('\n')}}</pre></section><p v-if="report.remaining.length">{{t('未执行对象')}}: {{report.remaining.join(', ')}}</p></template></section></div>
<footer class="dialog-footer"><span class="muted-text">{{t('不自动重试失败或结果不确定的操作。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button><button class="btn primary" :disabled="busy||stale||!request||session.transaction||writing&&!session.writable" @click="run">{{t('确认执行')}}</button></footer>
</section></div></Teleport>
</template>
<style scoped>
.maintenance-dialog{width:min(1100px,94vw);height:min(780px,92vh);display:flex;flex-direction:column;overflow:hidden}.maintenance-body{display:grid;grid-template-columns:34% minmax(0,1fr);min-height:0;flex:1;overflow:hidden}.maintenance-body.single{grid-template-columns:1fr}.maintenance-list{display:flex;min-height:0;flex-direction:column;border-inline-end:1px solid var(--border);padding:4px 8px}.maintenance-objects{overflow:auto;flex:1}.maintenance-objects label{display:flex;align-items:center;gap:8px;padding:8px 2px;border-bottom:1px solid var(--border);font-size:12px}.maintenance-objects span{flex:1;overflow-wrap:anywhere}.maintenance-details{overflow:auto;padding:8px 12px;min-width:0}.maintenance-details pre{background:var(--input);white-space:pre-wrap;overflow-wrap:anywhere;padding:8px;max-height:220px;overflow:auto;font-size:12px;user-select:text}.maintenance-details h3{font-size:13px;margin:8px 0}.maintenance-result{border:1px solid var(--border);padding:8px;margin:6px 0;font-size:12px}
</style>
