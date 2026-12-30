<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {maintenanceModes,supportsMysqlMaintenance,normalizeMaintenance,maintenanceWrites,maintenancePreview,type MaintenanceMode,type MysqlMaintenance,type Maintenance,type MaintenanceReport} from '../../shared/database-maintenance'
import type {SessionInfo,ExplorerNode} from '../../shared/types'
const props=defineProps<{session:SessionInfo;database:string}>()
const emit=defineEmits<{close:[];session:[SessionInfo];busyChange:[value:boolean];disconnect:[]}>()
const kind=computed(()=>props.session.kind as keyof typeof maintenanceModes),modes=computed<readonly MaintenanceMode[]>(()=>maintenanceModes[kind.value]||[])
const mode=ref<MaintenanceMode>(modes.value[0]||'check'),objects=ref<ExplorerNode[]>([]),selected=ref<string[]>([]),search=ref(''),busy=ref(false),error=ref(''),report=ref<MaintenanceReport>(),stale=ref(false)
let disposed=false
const root=ref<HTMLElement>(),sessionId=props.session.id,scopeDatabase=props.database
useDialogFocus(root,()=>root.value?.querySelector<HTMLSelectElement>('select:not(:disabled)')||undefined)
const current=()=>!disposed&&props.session.id===sessionId&&props.database===scopeDatabase
const catalogReady=ref(false)
const labels:Record<MaintenanceMode,string>={check:'检查表',analyze:'分析统计信息',optimize:'优化数据库',repair:'修复表',quickCheck:'快速完整性检查',integrityCheck:'完整性检查',foreignKeyCheck:'外键一致性检查',vacuum:'VACUUM 回收空间',validate:'验证集合',validateFull:'完整验证集合',compact:'压缩集合存储'}
const states={ok:'通过',warning:'警告',failed:'失败',uncertain:'结果不确定'}
const objectEngine=(n:ExplorerNode)=>n.metrics?.find(m=>m.label==='存储引擎')?.value||''
const eligible=computed(()=>objects.value.filter(n=>{
 if(kind.value!=='mysql'&&kind.value!=='mariadb')return true
 const engine=objectEngine(n)
 return engine?supportsMysqlMaintenance(kind.value,mode.value as MysqlMaintenance['mode'],engine):mode.value!=='repair'
}))
const visible=computed(()=>eligible.value.filter(n=>n.entity&&n.label.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())))
const hiddenSelected=computed(()=>selected.value.filter(name=>!visible.value.some(n=>n.entity===name)).length)
const selectedVisible=computed(()=>visible.value.filter(n=>selected.value.includes(n.entity!)).length)
const canSelect=computed(()=>!busy.value&&!stale.value&&catalogReady.value)
function selectVisible(checked:boolean){if(!canSelect.value)return;const ids=visible.value.map(n=>n.entity!);selected.value=checked?[...new Set([...selected.value,...ids])].slice(0,100):selected.value.filter(n=>!ids.includes(n))}
watch(mode,()=>{selected.value=selected.value.filter(name=>eligible.value.some(n=>n.entity===name))},{flush:'sync'})
const request=computed<Maintenance|undefined>(()=>{if(!catalogReady.value||selected.value.some(name=>!eligible.value.some(n=>n.entity===name)))return;try{return normalizeMaintenance({action:kind.value==='sqlite'?'sqlite.maintenance':kind.value==='mongodb'?'mongo.maintenance':'mysql.maintenance',database:props.database,mode:mode.value,tables:selected.value,collections:selected.value,confirmed:true})}catch{return undefined}})
const writing=computed(()=>request.value?maintenanceWrites(request.value):false),preview=computed(()=>request.value?maintenancePreview(request.value):'')
async function task(fn:()=>Promise<void>){if(busy.value||!current())return;busy.value=true;error.value='';emit('busyChange',true);try{await fn()}catch(e){if(current())error.value=displayOperationError(e)}finally{if(current()){busy.value=false;emit('busyChange',false)}}}
async function load(){await task(async()=>{selected.value=[];report.value=undefined;catalogReady.value=false;stale.value=true;objects.value=[];if(kind.value==='sqlite'){catalogReady.value=true;stale.value=false;return}const result=await window.dbex.children(sessionId,scopeDatabase,kind.value==='mongodb'?'collections':undefined,true);if(current()){objects.value=result.filter(n=>!!n.entity&&!n.readOnly&&!n.objectType&&(kind.value==='mongodb'?n.kind==='collection'&&!n.maintenanceRestricted:n.kind==='table'));catalogReady.value=true;stale.value=false}})}
async function unlock(){if(props.session.transaction)return;await task(async()=>{const info=await window.dbex.setWriteAccess(sessionId,true);if(current())emit('session',info)})}
async function run(){const op=request.value;if(!op||stale.value||props.session.transaction||writing.value&&!props.session.writable)return;await task(async()=>{try{const result=await window.dbex.execute(sessionId,JSON.parse(JSON.stringify(op)));if(!current())return;if(!result.maintenance||result.maintenance.mode!==op.mode)throw Error('MAINTENANCE: 无法完整读取维护结果');report.value=result.maintenance;stale.value=true;if(result.disconnected)emit('disconnect')}catch(e){if(displayOperationError(e)){stale.value=true;throw e}}})}
function close(){if(!busy.value)emit('close')}
onMounted(()=>void load())
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
</script>
<template>
<Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section ref="root" class="dialog maintenance-dialog" role="dialog" aria-modal="true" :aria-label="t('数据库维护')">
<header class="dialog-header"><UiIcon name="settings"/><div class="maintenance-title"><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('数据库维护')}} · {{database}}</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
<div class="editor-toolbar"><label class="inline-field">{{t('操作：')}}<select v-model="mode" :aria-label="t('维护操作')" :disabled="busy||stale"><option v-for="item in modes" :key="item" :value="item">{{t(labels[item])}}</option></select></label><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="load">{{t('刷新')}}</button><button v-if="writing&&!session.writable" class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{t('启用写入')}}</button></div>
<p class="compact-help">{{t('维护可能锁定对象或占用大量资源；取消不保证回滚。')}}</p><p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="stale" class="inline-message notice">{{t('请刷新对象后继续')}}</p>
<div class="maintenance-body" :class="{single:kind==='sqlite'}">
<section v-if="kind!=='sqlite'" class="maintenance-list"><input v-model="search" :aria-label="t('搜索')" :placeholder="t('搜索维护对象')" :disabled="busy"/><div class="maintenance-selection"><span>{{t('已选择')}} {{selected.length}} / {{eligible.length}}</span><span v-if="hiddenSelected">{{t('筛选隐藏 {0} 个已选对象',[hiddenSelected])}}</span><label class="inline-field"><input type="checkbox" :aria-label="t('选择可见对象')" :checked="!!visible.length&&selectedVisible===visible.length" :indeterminate.prop="selectedVisible>0&&selectedVisible<visible.length" :disabled="!canSelect||!visible.length" @change="selectVisible(($event.target as HTMLInputElement).checked)"/>{{t('选择可见对象')}}</label><button class="btn secondary small" :disabled="!canSelect||!selected.length" @click="selected=[]">{{t('清除选择')}}</button></div><div class="maintenance-objects"><label v-for="obj in visible" :key="obj.id"><input type="checkbox" v-model="selected" :value="obj.entity" :aria-label="obj.label" :disabled="busy||stale||selected.length>=100&&!selected.includes(obj.entity!)"/><span>{{obj.label}}</span><small>{{objectEngine(obj)}}</small></label><p v-if="!visible.length" class="compact-help">{{t(catalogReady?'没有匹配的维护对象':'请刷新对象后继续')}}</p></div></section>
<section class="maintenance-details"><p v-if="kind==='sqlite'">{{t('维护范围：整个 SQLite 数据库。')}}</p><h3>{{t('原生操作预览')}}</h3><pre v-if="preview">{{preview}}</pre><p v-else>{{t('请选择有效的维护对象。')}}</p><p v-if="mode==='repair'" class="inline-message notice">{{t('REPAIR 仅支持 MyISAM / Aria，不会对 InnoDB 执行。')}}</p><p v-if="mode==='vacuum'||mode==='compact'" class="compact-help">{{t('空间回收可能耗时，并需要额外磁盘空间。')}}</p>
<template v-if="report"><h3>{{t('维护结果')}} · {{report.items.length}} / {{report.total}}</h3><div class="maintenance-metrics"><span v-for="(label,key) in states" :key="key">{{t(label)}} <strong>{{report.items.filter(i=>i.state===key).length}}</strong></span></div><section v-for="item in report.items" :key="item.target" class="maintenance-result"><strong>{{item.target}} · {{t(states[item.state])}}</strong><pre>{{item.messages.join('\n')}}</pre></section><p v-if="report.remaining.length">{{t('未执行对象')}}: {{report.remaining.join(', ')}}</p></template></section></div>
<footer class="dialog-footer"><span class="muted-text">{{t('不自动重试失败或结果不确定的操作。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button><button class="btn primary" :disabled="busy||stale||!request||session.transaction||writing&&!session.writable" @click="run">{{t('确认执行')}}</button></footer>
</section></div></Teleport>
</template>
<style scoped>
.maintenance-dialog .dialog-header{padding:12px 16px;gap:8px;background:var(--panel-raised)}.maintenance-title{flex:1;min-width:0}.maintenance-title h2{font-size:16px}.maintenance-selection{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;padding:7px 0}.maintenance-selection>span{color:var(--muted)}.maintenance-metrics{display:flex;flex-wrap:wrap;gap:12px;padding:8px;background:var(--panel-raised);border:1px solid var(--border);font-size:12px}.maintenance-dialog{width:min(1100px,94vw);height:min(780px,92vh);display:flex;flex-direction:column;overflow:hidden}.maintenance-body{display:grid;grid-template-columns:34% minmax(0,1fr);min-height:0;flex:1;overflow:hidden}.maintenance-body.single{grid-template-columns:1fr}.maintenance-list{display:flex;min-height:0;flex-direction:column;border-inline-end:1px solid var(--border);padding:4px 8px}.maintenance-objects{overflow:auto;flex:1}.maintenance-objects label{display:flex;align-items:center;gap:8px;padding:8px 2px;border-bottom:1px solid var(--border);font-size:12px}.maintenance-objects span{flex:1;overflow-wrap:anywhere}.maintenance-details{overflow:auto;padding:8px 12px;min-width:0}.maintenance-details pre{background:var(--input);white-space:pre-wrap;overflow-wrap:anywhere;padding:8px;max-height:220px;overflow:auto;font-size:12px;user-select:text}.maintenance-details h3{font-size:13px;margin:8px 0}.maintenance-result{border:1px solid var(--border);padding:8px;margin:6px 0;font-size:12px}
</style>
