<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import type {SessionInfo} from '../../shared/types'
import {defaultMysqlRoutineArgument,mysqlRoutinePreview,type MysqlAdvancedEngine,type MysqlRoutineArgument,type MysqlRoutineArgumentKind,type MysqlRoutineCallResult,type MysqlRoutinePage,type MysqlRoutineSnapshot} from '../../shared/mysql-advanced'
import {displayOperationError,isConfirmationCancelled} from '../../shared/confirmation-cancel'
import {localize,t} from '../i18n'
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import ResultGrid from './ResultGrid.vue'

const props=defineProps<{session:SessionInfo;database:string;entity?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];changed:[];busyChange:[busy:boolean];disconnect:[]}>()
const engine=props.session.kind as MysqlAdvancedEngine,clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value))
const catalog=ref<MysqlRoutinePage>(),at=ref(0),baseline=ref<MysqlRoutineSnapshot>(),arguments_=ref<MysqlRoutineArgument[]>([]),initial=ref('[]')
const tab=ref<'parameters'|'preview'|'original'|'results'>('parameters'),result=ref<MysqlRoutineCallResult>(),setIndex=ref(0),limit=ref(100)
const busy=ref(false),running=ref(false),stopping=ref(false),requiresRefresh=ref(false),error=ref(''),message=ref(''),writable=ref(props.session.writable)
const sessionId=props.session.id,scopeDatabase=props.database
let disposed=false
const current=()=>!disposed&&props.session.id===sessionId&&props.database===scopeDatabase
const requested=ref('')
const kinds:MysqlRoutineArgumentKind[]=['text','integer','decimal','boolean','json','base64','null']
const labels:Record<MysqlRoutineArgumentKind,string>={text:'文本',integer:'整数',decimal:'精确数值',boolean:'布尔值',json:'JSON',base64:'Base64',null:'NULL'}
watch(()=>props.session.writable,v=>{writable.value=v})
const dirty=computed(()=>JSON.stringify(arguments_.value)!==initial.value)
const selectedSet=computed(()=>result.value?.sets[setIndex.value])
const preview=computed(()=>{
 if(!baseline.value)return {sql:'',error:''}
 try{return {sql:mysqlRoutinePreview(engine,{action:'mysql.routineCall',database:props.database,entity:baseline.value.name,baseline:baseline.value,arguments:arguments_.value}),error:''}}
 catch(e){return {sql:'',error:displayOperationError(e)}}
})
const canRun=computed(()=>!busy.value&&!!catalog.value&&!requiresRefresh.value&&writable.value&&!props.session.transaction&&!!baseline.value&&!!preview.value.sql&&Number.isInteger(limit.value)&&limit.value>=1&&limit.value<=500)
function discard(){return !dirty.value||window.confirm(t('切换存储过程将放弃当前输入参数。'))}
async function work(fn:()=>Promise<void>){
 if(busy.value||!current())return
 busy.value=true;emit('busyChange',true);error.value='';message.value=''
 try{await fn()}catch(e){if(current()&&!isConfirmationCancelled(e)){error.value=displayOperationError(e);if(/SESSION_CLOSED:|连接已断开/.test(error.value))emit('disconnect')}}
 finally{if(current()){busy.value=false;running.value=false;stopping.value=false;emit('busyChange',false)}}
}
async function list(){catalog.value=undefined;const r=await window.dbex.execute(sessionId,{action:'mysql.routineList',database:scopeDatabase,offset:at.value});if(!current())return;if(r.disconnected){emit('disconnect');return}if(!r.mysqlRoutines)throw Error('MYSQL_ADVANCED: 需要读取存储过程完整定义后才能执行');catalog.value=r.mysqlRoutines}
async function load(name:string){
 requested.value=name;requiresRefresh.value=true;result.value=undefined;setIndex.value=0
 const r=await window.dbex.execute(sessionId,{action:'mysql.routineLoad',database:scopeDatabase,entity:name})
 if(!current())return
 if(r.disconnected){emit('disconnect');return}
 if(!r.mysqlRoutine||r.mysqlRoutine.engine!==engine||r.mysqlRoutine.database!==scopeDatabase||r.mysqlRoutine.name!==name)throw Error('MYSQL_ADVANCED: 需要读取存储过程完整定义后才能执行')
 baseline.value=r.mysqlRoutine;arguments_.value=r.mysqlRoutine.parameters.map(defaultMysqlRoutineArgument);initial.value=JSON.stringify(arguments_.value);result.value=undefined;requiresRefresh.value=false;setIndex.value=0;tab.value='parameters'
}
function select(name:string){if(!busy.value&&discard())void work(()=>load(name))}
function page(next:number){if(busy.value)return;at.value=next;void work(list)}
function refresh(){if(!busy.value&&discard())void work(async()=>{await list();const name=requested.value||baseline.value?.name;if(name)await load(name)})}
function changeKind(index:number,kind:MysqlRoutineArgumentKind){
 if(busy.value||requiresRefresh.value||baseline.value?.parameters[index]?.mode==='OUT')return
 const previous=arguments_.value[index]
 arguments_.value[index]=kind==='null'?{kind}:{kind,value:kind==='boolean'?'false':kind==='json'?'null':kind==='integer'||kind==='decimal'?'0':previous?.kind==='text'||previous?.kind==='base64'?previous.value||'':''}
}
async function unlock(){if(props.session.transaction)return;await work(async()=>{const s=await window.dbex.setWriteAccess(sessionId,true);if(current()){writable.value=s.writable;emit('session',s)}})}
async function run(){
 if(!canRun.value||!baseline.value)return
 await work(async()=>{
  running.value=true;result.value=undefined
  const s=clone(baseline.value!)
  try{
   const response=await window.dbex.execute(sessionId,{action:'mysql.routineCall',database:scopeDatabase,entity:s.name,baseline:s,arguments:clone(arguments_.value),limit:limit.value,confirmed:true})
   if(!current())return
   if(response.disconnected){emit('disconnect');return}
   if(!response.mysqlRoutineResult)throw Error('MYSQL_ADVANCED: 无法读取存储过程执行结果')
   result.value=response.mysqlRoutineResult;setIndex.value=0;tab.value='results';message.value=t('存储过程已执行')
  }catch(e){if(!isConfirmationCancelled(e))requiresRefresh.value=true;throw e}
  finally{if(current()){running.value=false;emit('changed')}}
 })
}
async function stop(){
 if(!running.value||stopping.value)return
 stopping.value=true
 try{if(!await window.dbex.cancelQuery(sessionId)){stopping.value=false;message.value=t('当前执行已结束或尚未开始。')}}catch(e){error.value=displayOperationError(e);stopping.value=false}
}
function exactCell(row:number,field:string){const set=selectedSet.value,v=set?.rawRows?.[row]?.[field];return v===null?'NULL':v===undefined?set?.rows[row]?.[field]:String(v)}
function close(){if(!busy.value&&discard())emit('close')}
onMounted(()=>void work(async()=>{await list();if(current()&&props.entity)await load(props.entity)}))
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section v-designer-dialog class="dialog object-designer-dialog mysql-routine-dialog" role="dialog" aria-modal="true" :aria-label="t('执行存储过程')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('执行存储过程')}}<span v-if="baseline"> — {{baseline.name}}</span></h2></div><DesignerWindowControls/><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="routine-workspace">
   <aside class="routine-catalog" :aria-label="t('存储过程列表')"><div class="routine-tools"><strong>{{t('存储过程列表')}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" :aria-label="t('刷新存储过程列表')" @click="work(list)">↻</button></div><div class="routine-object-list"><button v-for="item in catalog?.items||[]" :key="item.name" class="routine-object" :class="{active:baseline?.name===item.name}" :disabled="busy" @click="select(item.name)"><span>{{item.name}}</span><small>{{item.security}} · {{item.dataAccess}}</small></button><p v-if="catalog&&!catalog.items.length" class="helper">{{t('此页没有存储过程。')}}</p></div><div class="routine-pager"><button class="btn secondary small" :disabled="busy||at===0" @click="page(Math.max(0,at-200))">{{t('上一页')}}</button><span>{{Math.floor(at/200)+1}}</span><button class="btn secondary small" :disabled="busy||catalog?.nextOffset===undefined" @click="page(catalog!.nextOffset!)">{{t('下一页')}}</button></div></aside>
   <main class="routine-main">
    <div class="object-designer-tabs"><button :class="{active:tab==='parameters'}" @click="tab='parameters'">{{t('输入参数')}}</button><button :disabled="!baseline" :class="{active:tab==='preview'}" @click="tab='preview'">{{t('执行预览')}}</button><button :disabled="!baseline" :class="{active:tab==='original'}" @click="tab='original'">{{t('原始 DDL')}}</button><button :disabled="!result" :class="{active:tab==='results'}" @click="tab='results'">{{t('执行结果')}}</button><span class="toolbar-spacer"/><button :disabled="busy" @click="refresh">{{t('刷新')}}</button></div>
    <div class="object-designer-body">
     <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="message" class="inline-message" role="status">{{message}}</p>
     <p class="helper">{{t('存储过程在独立连接上执行；已提交的修改立即生效，未提交事务在连接结束时回滚。')}}</p><p v-if="running" class="inline-message" role="status">{{t(stopping?'正在关闭调用连接…':'正在执行存储过程…')}}</p>
     <p v-if="requiresRefresh" class="inline-message">{{t('上次调用结果不确定；请检查服务端执行与数据，再刷新定义后重新运行。')}}</p>
     <p v-if="session.transaction" class="inline-message">{{t('当前已有未完成事务，请先提交或回滚。')}}</p>
     <div v-if="!writable" class="routine-tools"><span class="helper">{{t('执行存储过程可能修改数据，需要先启用写入。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
     <p v-if="!baseline" class="helper">{{t('请选择存储过程并核对定义与参数。')}}</p>
     <template v-else-if="tab==='parameters'">
      <div class="routine-context"><span>DEFINER: {{baseline.definer}}</span><span>{{t('安全模式')}}: {{baseline.security}}</span><span>{{t('数据访问')}}: {{baseline.dataAccess}}</span></div>
      <p class="helper">{{t('IN 和 INOUT 使用类型化绑定值；OUT 由服务器返回。NULL 与空文本分别处理。')}}</p>
      <div class="routine-parameter-table"><table><thead><tr><th>#</th><th>{{t('参数名称')}}</th><th>{{t('参数方向')}}</th><th>{{t('原生类型')}}</th><th>{{t('输入类型')}}</th><th>{{t('参数值')}}</th></tr></thead><tbody><tr v-for="(parameter,index) in baseline.parameters" :key="parameter.ordinal"><td>{{parameter.ordinal}}</td><th>{{parameter.name}}</th><td>{{parameter.mode}}</td><td>{{parameter.type}}</td><td><select :value="arguments_[index]?.kind" :disabled="busy||requiresRefresh||parameter.mode==='OUT'" :aria-label="t('输入类型')+' '+parameter.name" @change="changeKind(index,($event.target as HTMLSelectElement).value as MysqlRoutineArgumentKind)"><option v-for="kind in kinds" :key="kind" :value="kind">{{t(labels[kind])}}</option></select></td><td><span v-if="parameter.mode==='OUT'" class="helper">{{t('执行后返回')}}</span><span v-else-if="arguments_[index]?.kind==='null'" class="routine-null">NULL</span><select v-else-if="arguments_[index]?.kind==='boolean'" v-model="arguments_[index]!.value" :disabled="busy" :aria-label="t('参数值')+' '+parameter.name"><option value="true">true</option><option value="false">false</option></select><textarea v-else v-model="arguments_[index]!.value" rows="2" spellcheck="false" :disabled="busy" :aria-label="t('参数值')+' '+parameter.name"/></td></tr></tbody></table><p v-if="!baseline.parameters.length" class="helper">{{t('此存储过程没有参数。')}}</p></div>
      <p v-if="preview.error" class="inline-message error">{{localize(preview.error)}}</p>
      <label class="field routine-row-limit">{{t('每个结果集预览行数')}}<input v-model.number="limit" type="number" min="1" max="500" :disabled="busy" :aria-label="t('每个结果集预览行数')"/></label>
      <p class="helper">{{t('最多显示 20 个结果集、合计 500 行；达到预览上限后仍等待原生执行完成。')}}</p>
     </template>
     <template v-else-if="tab==='preview'"><p v-if="preview.error" class="inline-message error">{{localize(preview.error)}}</p><pre class="design-ddl routine-preview">{{preview.sql}}</pre><p class="helper">{{t('执行前将重新核对原生定义与参数，并单独请求原生确认。')}}</p></template>
     <pre v-else-if="tab==='original'" class="design-ddl routine-preview">{{baseline.definition}}</pre>
     <template v-else-if="result">
      <div class="routine-context"><span>{{t('结果集数量')}}: {{result.sets.length}}</span><span>{{t('原生影响行数')}}: {{result.affectedRows}}</span><span>{{t('原生警告数')}}: {{result.warningCount}}</span></div>
      <p v-if="result.truncated" class="inline-message">{{t('结果预览已截断；这不表示存储过程提前停止。')}}</p><p v-if="result.transactionRolledBack" class="inline-message">{{t('存储过程留下未提交事务，已随独立连接关闭而回滚。')}}</p>
      <section class="routine-output"><h3>{{t('OUT / INOUT 返回值')}}</h3><p v-if="!result.outputs.length" class="helper">{{t('没有输出参数。')}}</p><table v-else><thead><tr><th>{{t('参数名称')}}</th><th>{{t('参数方向')}}</th><th>{{t('原生类型')}}</th><th>{{t('返回值')}}</th></tr></thead><tbody><tr v-for="(output,index) in result.outputs" :key="index"><th>{{output.name}}</th><td>{{output.mode}}</td><td>{{output.type}}</td><td><span v-if="output.value===null" class="routine-null">NULL</span><template v-else><small v-if="output.encoding">Base64</small><pre>{{output.value}}</pre></template></td></tr></tbody></table></section>
      <div v-if="result.sets.length" class="routine-tools"><label>{{t('结果集')}} <select v-model.number="setIndex" :aria-label="t('结果集')"><option v-for="(set,index) in result.sets" :key="index" :value="index">{{index+1}} · {{set.rows.length}} {{t('行')}}{{set.truncated?' +':''}}</option></select></label></div>
      <div v-if="selectedSet" class="routine-results"><ResultGrid :columns="selectedSet.columns" :rows="selectedSet.rows" :column-types="selectedSet.columnTypes" :null-cells="selectedSet.nullCells" :binary-cells="selectedSet.binaryCells" :exact-cell="exactCell" :relational-kind="engine" :resize-all="true" :workspace-tools="true" :layout-scope="session.id+':routine:'+baseline.name+':'+setIndex"/></div><p v-else class="helper">{{t('存储过程没有返回结果集。')}}</p>
     </template>
    </div>
   </main>
  </div>
  <footer class="dialog-footer"><span class="helper routine-stop-note">{{t('取消或超时会结束等待并关闭临时连接；服务端可能继续执行，请核对结果后再运行。')}}</span><span class="toolbar-spacer"/><button v-if="running" class="btn danger-text" :disabled="stopping" @click="stop">{{t(stopping?'正在取消…':'取消等待')}}</button><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button><button class="btn primary" :disabled="!canRun" @click="run">{{t('执行存储过程')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.routine-workspace{display:flex;flex:1;min-height:0;overflow:hidden}.routine-catalog{display:flex;flex-direction:column;gap:8px;width:230px;min-width:160px;max-width:35%;padding:10px;resize:horizontal;overflow:auto;background:var(--panel-raised);border-right:1px solid var(--border)}.routine-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.routine-object-list{flex:1;overflow:auto;min-height:60px}.routine-object{display:flex;flex-direction:column;width:100%;padding:9px 8px;text-align:left;gap:3px;background:transparent;border:1px solid transparent;border-radius:2px}.routine-object span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.routine-object small{font-size:11px;color:var(--muted)}.routine-object.active{background:var(--selected);border-color:var(--accent)}.routine-object:hover{background:var(--panel)}.routine-pager{display:flex;align-items:center;justify-content:space-between;gap:4px;border-top:1px solid var(--border);padding-top:8px}.routine-main{display:flex;flex:1;min-width:0;flex-direction:column;overflow:hidden}.routine-context{display:flex;gap:12px;flex-wrap:wrap;font-size:12px}.routine-preview{min-height:180px;white-space:pre-wrap;overflow-wrap:anywhere;flex:1}.routine-parameter-table,.routine-output{max-width:100%;overflow:auto}.routine-parameter-table table,.routine-output table{border-collapse:collapse;width:100%;font-size:12px}.routine-parameter-table th,.routine-parameter-table td,.routine-output th,.routine-output td{padding:7px 8px;border:1px solid var(--border);text-align:left;vertical-align:top;overflow-wrap:anywhere}.routine-parameter-table textarea{width:100%;min-width:150px;min-height:52px;resize:vertical;font-family:var(--font-mono,monospace)}.routine-parameter-table select{max-width:140px}.routine-parameter-table th{max-width:150px}.routine-output h3{font-size:13px;margin:12px 0 8px}.routine-output pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:200px;overflow:auto;margin:0;font-size:12px}.routine-row-limit{max-width:220px}.routine-null{font-style:italic;color:var(--muted)}.routine-results{height:300px;min-height:180px;overflow:hidden;border:1px solid var(--border)}.routine-stop-note{max-width:50%;margin:0}.mysql-routine-dialog .dialog-footer{flex-wrap:wrap}.mysql-routine-dialog label,.routine-catalog,.routine-context{user-select:none}.mysql-routine-dialog textarea,.mysql-routine-dialog pre{user-select:text}@media(max-width:760px){.routine-catalog{width:160px;min-width:125px}.routine-stop-note{max-width:100%}}
</style>
