<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import type {SessionInfo} from '../../shared/types'
import {mysqlAdvancedPreview,mysqlEventIntervals,newMysqlEventDraft,type MysqlAdvancedEngine,type MysqlEventDraft,type MysqlEventPage,type MysqlEventSnapshot} from '../../shared/mysql-advanced'
import {displayOperationError,isConfirmationCancelled} from '../../shared/confirmation-cancel'
import {localize,t} from '../i18n'
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import CodeEditor from './CodeEditor.vue'
const props=defineProps<{session:SessionInfo;database:string;entity?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];changed:[];busyChange:[busy:boolean];disconnect:[]}>()
const engine=props.session.kind as MysqlAdvancedEngine,clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value))
const catalog=ref<MysqlEventPage>(),at=ref(0),baseline=ref<MysqlEventSnapshot>(),draft=ref<MysqlEventDraft>(newMysqlEventDraft()),initial=ref(JSON.stringify(draft.value)),tab=ref<'properties'|'body'|'preview'|'original'>('properties')
const busy=ref(false),error=ref(''),message=ref(''),typedName=ref(''),writable=ref(props.session.writable)
watch(()=>props.session.writable,v=>{writable.value=v})
const dirty=computed(()=>JSON.stringify(draft.value)!==initial.value)
const plan=computed(()=>{try{return {sql:mysqlAdvancedPreview(engine,{action:'mysql.eventSave',database:props.database,draft:draft.value,baseline:baseline.value,timeZone:catalog.value?.timeZone}),error:''}}catch(e){return {sql:'',error:displayOperationError(e)}}})
const editable=computed(()=>!busy.value&&(!baseline.value||baseline.value.editable))
const canWrite=computed(()=>!busy.value&&writable.value&&!props.session.transaction)
const canSave=computed(()=>canWrite.value&&!!plan.value.sql&&(baseline.value?dirty.value:!!catalog.value?.timeZone))
const timeZone=computed(()=>baseline.value?.context.timeZone||catalog.value?.timeZone||'—')
function discard(){return !dirty.value||window.confirm(t('切换事件将放弃尚未保存的修改。'))}
async function work(fn:()=>Promise<void>){
 if(busy.value)return
 busy.value=true;emit('busyChange',true);error.value='';message.value=''
 try{await fn()}catch(e){if(!isConfirmationCancelled(e)){error.value=displayOperationError(e);if(/SESSION_CLOSED:|连接已断开/.test(error.value))emit('disconnect')}}finally{busy.value=false;emit('busyChange',false)}
}
async function list(){const r=await window.dbex.execute(props.session.id,{action:'mysql.eventList',database:props.database,offset:at.value});catalog.value=r.mysqlEvents}
async function load(name:string){
 const r=await window.dbex.execute(props.session.id,{action:'mysql.eventLoad',database:props.database,entity:name})
 if(!r.mysqlEvent)throw Error('MYSQL_ADVANCED: 无法完整读取事件原始定义')
 baseline.value=r.mysqlEvent;draft.value=clone(r.mysqlEvent.draft||{...newMysqlEventDraft(),name});initial.value=JSON.stringify(draft.value);typedName.value='';tab.value=r.mysqlEvent.editable?'properties':'original'
}
function select(name:string){if(!busy.value&&discard())void work(()=>load(name))}
function create(){if(busy.value||!discard())return;baseline.value=undefined;draft.value=newMysqlEventDraft();initial.value=JSON.stringify(draft.value);typedName.value='';tab.value='properties';error.value='';message.value=''}
function changeSchedule(kind:string){if(!editable.value)return;draft.value.schedule=kind==='once'?{kind:'once',at:''}:{kind:'recurring',value:'1',unit:'DAY',starts:'',ends:''}}
function datetime(value:string){return value?value.replace('T',' ')+(value.length===16?':00':''):''}
function setTime(key:'at'|'starts'|'ends',event:Event){const v=datetime((event.target as HTMLInputElement).value);if(draft.value.schedule.kind==='once'&&key==='at')draft.value.schedule.at=v;else if(draft.value.schedule.kind==='recurring'&&key!=='at')draft.value.schedule[key]=v}
async function unlock(){await work(async()=>{const s=await window.dbex.setWriteAccess(props.session.id,true);writable.value=s.writable;emit('session',s)})}
async function save(){if(!canSave.value)return;await work(async()=>{
 const name=draft.value.name
 await window.dbex.execute(props.session.id,{action:'mysql.eventSave',database:props.database,draft:clone(draft.value),...(baseline.value?{baseline:clone(baseline.value)}:{timeZone:catalog.value?.timeZone}),confirmed:true})
 emit('changed');initial.value=JSON.stringify(draft.value);await list();await load(name);message.value=t('事件已保存')
})}
async function changeStatus(){if(!canWrite.value||!baseline.value?.manageable||!discard())return;await work(async()=>{
 const s=clone(baseline.value!)
 await window.dbex.execute(props.session.id,{action:'mysql.eventStatus',database:props.database,entity:s.name,enabled:s.status!=='ENABLED',baseline:s,confirmed:true})
 emit('changed');await list();await load(s.name);message.value=t('事件状态已更新')
})}
async function drop(){if(!canWrite.value||!baseline.value?.manageable||typedName.value!==baseline.value.name||!discard())return;await work(async()=>{
 const s=clone(baseline.value!)
 await window.dbex.execute(props.session.id,{action:'mysql.eventDrop',database:props.database,entity:s.name,baseline:s,typedName:typedName.value,confirmed:true})
 emit('changed');baseline.value=undefined;draft.value=newMysqlEventDraft();initial.value=JSON.stringify(draft.value);typedName.value='';tab.value='properties';await list();message.value=t('事件已删除')
})}
function refresh(){if(!busy.value&&discard())void work(async()=>{await list();if(baseline.value)await load(baseline.value.name)})}
function page(next:number){if(busy.value)return;at.value=next;void work(list)}
function close(){if(!busy.value&&discard())emit('close')}
onMounted(()=>void work(async()=>{await list();if(props.entity)await load(props.entity)}))
onBeforeUnmount(()=>emit('busyChange',false))
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section v-designer-dialog class="dialog object-designer-dialog mysql-event-dialog" role="dialog" aria-modal="true" :aria-label="t('事件管理')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('事件管理')}}<span v-if="baseline"> — {{baseline.name}}</span></h2></div><DesignerWindowControls/><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="advanced-workspace">
   <aside class="advanced-catalog" :aria-label="t('事件列表')"><div class="advanced-tools"><button class="btn secondary small" :disabled="busy" @click="create">＋ {{t('新建事件')}}</button><button class="btn secondary small" :disabled="busy" :aria-label="t('刷新事件列表')" @click="work(list)">↻</button></div><div class="advanced-object-list"><button v-for="item in catalog?.items||[]" :key="item.name" class="advanced-object" :class="{active:baseline?.name===item.name}" :disabled="busy" @click="select(item.name)"><span>{{item.name}}</span><small>{{item.status}} · {{item.eventType}}</small></button><p v-if="catalog&&!catalog.items.length" class="helper">{{t('此页没有事件。')}}</p></div><div class="advanced-pager"><button class="btn secondary small" :disabled="busy||at===0" @click="page(Math.max(0,at-200))">{{t('上一页')}}</button><span>{{Math.floor(at/200)+1}}</span><button class="btn secondary small" :disabled="busy||catalog?.nextOffset===undefined" @click="page(catalog!.nextOffset!)">{{t('下一页')}}</button></div></aside>
   <main class="advanced-main">
    <div class="object-designer-tabs"><button :class="{active:tab==='properties'}" @click="tab='properties'">{{t('事件属性')}}</button><button :class="{active:tab==='body'}" @click="tab='body'">{{t('SQL 正文')}}</button><button :class="{active:tab==='preview'}" @click="tab='preview'">{{t('SQL 预览')}}</button><button v-if="baseline" :class="{active:tab==='original'}" @click="tab='original'">{{t('原始 DDL')}}</button><span class="toolbar-spacer"/><button :disabled="busy" @click="refresh">{{t('刷新')}}</button></div>
    <div class="object-designer-body">
     <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="message" class="inline-message" role="status">{{message}}</p>
     <div class="advanced-context"><span>{{t('事件调度器')}}: <strong>{{catalog?.scheduler||'—'}}</strong></span><span>{{t('计划时区')}}: <strong>{{timeZone}}</strong></span><span v-if="catalog?.serverTime">{{t('服务器当前时间')}}: {{catalog.serverTime}}</span></div>
     <p class="helper">{{t('事件时间按显示的数据库时区解释。此面板不会开启全局事件调度器。')}}</p>
     <p v-if="baseline?.reason" class="inline-message">{{localize(baseline.reason)}}</p><p v-if="session.transaction" class="inline-message">{{t('当前已有未完成事务，请先提交或回滚。')}}</p>
     <div v-if="!writable" class="advanced-tools"><span class="helper">{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
     <template v-if="tab==='properties'">
      <div class="design-property-grid">
       <label class="field">{{t('事件名称')}}<input v-model="draft.name" :disabled="!editable||!!baseline" maxlength="64" :aria-label="t('事件名称')"/></label>
       <label class="field">{{t('执行计划')}}<select :value="draft.schedule.kind" :disabled="!editable" :aria-label="t('执行计划')" @change="changeSchedule(($event.target as HTMLSelectElement).value)"><option value="once">{{t('执行一次')}}</option><option value="recurring">{{t('定期执行')}}</option></select></label>
       <label v-if="draft.schedule.kind==='once'" class="field design-full">{{t('执行时间')}}<input type="datetime-local" step="1" :value="draft.schedule.at.replace(' ','T')" :disabled="!editable" :aria-label="t('执行时间')" @input="setTime('at',$event)"/></label>
       <template v-else>
        <label class="field">{{t('间隔数值')}}<input v-model="draft.schedule.value" :disabled="!editable" :aria-label="t('间隔数值')" placeholder="1"/></label><label class="field">{{t('间隔单位')}}<select v-model="draft.schedule.unit" :disabled="!editable" :aria-label="t('间隔单位')"><option v-for="unit in mysqlEventIntervals" :key="unit">{{unit}}</option></select></label>
        <label class="field">{{t('开始时间（可选）')}}<input type="datetime-local" step="1" :value="draft.schedule.starts.replace(' ','T')" :disabled="!editable" :aria-label="t('开始时间（可选）')" @input="setTime('starts',$event)"/></label><label class="field">{{t('结束时间（可选）')}}<input type="datetime-local" step="1" :value="draft.schedule.ends.replace(' ','T')" :disabled="!editable" :aria-label="t('结束时间（可选）')" @input="setTime('ends',$event)"/></label>
       </template>
       <label class="field">{{t('执行结束后')}}<select v-model="draft.completion" :disabled="!editable"><option value="PRESERVE">{{t('保留事件定义')}}</option><option value="NOT PRESERVE">{{t('由服务器自动删除')}}</option></select></label><label class="field">{{t('注释')}}<input v-model="draft.comment" :disabled="!editable" maxlength="2048"/></label>
      </div>
      <p v-if="draft.schedule.kind==='recurring'&&draft.schedule.unit.includes('_')" class="helper">{{t('复合间隔使用原生格式，例如 YEAR_MONTH 为 1-2，DAY_SECOND 为 1 02:03:04。')}}</p>
      <p v-if="!baseline" class="helper">{{t('新事件保存为停用状态；核对计划和正文后再单独启用。')}}</p><p v-else-if="baseline.status==='ENABLED'" class="inline-message">{{t('当前事件已启用。保存后新定义会继续按计划执行；需要暂停时请先停用事件。')}}</p>
      <div v-if="baseline" class="design-record-grid"><table><tbody><tr><th>{{t('状态')}}</th><td>{{baseline.status}}</td></tr><tr><th>DEFINER</th><td>{{baseline.definer.user}}@{{baseline.definer.host}}</td></tr><tr><th>{{t('最近执行时间')}}</th><td>{{baseline.lastExecuted||'—'}}</td></tr><tr v-for="(value,key) in baseline.context" :key="key"><th>{{key}}</th><td>{{value||'—'}}</td></tr></tbody></table></div>
     </template>
     <template v-else-if="tab==='body'"><p class="helper">{{t('输入事件执行语句或 BEGIN END 正文，无需 DO 或 DELIMITER。')}}</p><div class="advanced-code"><CodeEditor v-model="draft.body" :readonly="!editable" :sql-dialect="engine" :server-version="session.serverVersion"/></div></template>
     <template v-else-if="tab==='preview'"><p v-if="plan.error" class="inline-message error">{{localize(plan.error)}}</p><pre class="design-ddl advanced-preview">{{plan.sql}}</pre><p class="helper">{{t('保存、启停和删除均需原生确认；修改前重新核对事件定义。')}}</p></template>
     <pre v-else class="design-ddl advanced-preview">{{baseline?.definition}}</pre>
    </div>
   </main>
  </div>
  <footer class="dialog-footer"><template v-if="baseline?.manageable"><button class="btn secondary" :disabled="!canWrite" @click="changeStatus">{{t(baseline.status==='ENABLED'?'停用事件':'启用事件')}}</button><input v-model="typedName" class="advanced-drop-name" :disabled="busy" :aria-label="t('输入事件名称确认删除')" :placeholder="t('输入事件名称确认删除')"/><button class="btn danger-text" :disabled="!canWrite||typedName!==baseline.name" @click="drop">{{t('删除事件')}}</button></template><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button><button class="btn primary" :disabled="!canSave" @click="save">{{t('保存事件')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.advanced-workspace{display:flex;flex:1;min-height:0;overflow:hidden}.advanced-catalog{display:flex;flex-direction:column;gap:8px;width:230px;min-width:160px;max-width:35%;padding:10px;resize:horizontal;overflow:auto;background:var(--panel-raised);border-right:1px solid var(--border)}.advanced-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.advanced-object-list{flex:1;overflow:auto;min-height:60px}.advanced-object{display:flex;flex-direction:column;width:100%;padding:9px 8px;text-align:left;gap:3px;background:transparent;border:1px solid transparent;border-radius:2px}.advanced-object span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.advanced-object small{font-size:11px;color:var(--muted)}.advanced-object.active{background:var(--selected);border-color:var(--accent)}.advanced-object:hover{background:var(--panel)}.advanced-pager{display:flex;align-items:center;justify-content:space-between;gap:4px;border-top:1px solid var(--border);padding-top:8px}.advanced-main{display:flex;flex:1;min-width:0;flex-direction:column;overflow:hidden}.advanced-context{display:flex;gap:12px;flex-wrap:wrap;font-size:12px}.advanced-code{height:320px;min-height:180px;flex:1;border:1px solid var(--border);overflow:hidden}.advanced-code :deep(.code-editor){height:100%}.advanced-preview{min-height:180px;white-space:pre-wrap;overflow-wrap:anywhere;flex:1}.advanced-drop-name{width:170px;min-width:100px;padding:6px}.mysql-event-dialog .dialog-footer{flex-wrap:wrap}.mysql-event-dialog label,.advanced-catalog,.advanced-context{user-select:none}.mysql-event-dialog input,.mysql-event-dialog pre{user-select:text}@media(max-width:760px){.advanced-catalog{width:160px;min-width:125px}.mysql-event-dialog .design-property-grid{grid-template-columns:1fr}.advanced-drop-name{width:125px}}
</style>
