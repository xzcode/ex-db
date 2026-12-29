<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,ref,watch,onBeforeUnmount} from 'vue'
import type {DatabaseKind} from '../../shared/types'
import {migrationConversions,type MigrationObjectMap,type MigrationField} from '../../shared/migration'
import {compileSqlBrowsePredicate} from '../../shared/sql-browse-predicate'
import {t,localize} from '../i18n'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
const props=defineProps<{sourceId:string;sourceDb:string;targetId:string;targetDb:string;sourceKind:DatabaseKind;targetKind:DatabaseKind;targetObjects:string[];busy:boolean;allowFilters:boolean}>()
const maps=defineModel<MigrationObjectMap[]>({required:true})
const emit=defineEmits<{ready:[boolean];busyChange:[boolean]}>()
const selected=ref(''),sourceFields=ref<MigrationField[]>([]),targetFields=ref<MigrationField[]>([]),loading=ref(false),error=ref('')
const paramsDraft=ref('[]'),paramsValid=ref(true),paramsError=ref('')
let closed=false,fieldRevision=0
const current=computed(()=>maps.value.find(m=>m.source===selected.value))
const fieldError=computed(()=>current.value&&new Set(current.value.fields.map(f=>f.target.toLowerCase())).size!==current.value.fields.length?'MIGRATION_MAPPING: 目标字段重复':'')
const relational=computed(()=>['mysql','mariadb','sqlite'].includes(props.sourceKind))
const redis=computed(()=>props.sourceKind==='redis')
const valid=computed(()=>!loading.value&&paramsValid.value&&maps.value.length>0&&maps.value.every(m=>{
 if(!m.target||!redis.value&&props.targetKind!=='mongodb'&&!props.targetObjects.includes(m.target)||!redis.value&&(!m.fields.length||m.fields.some(f=>!f.source||!f.target)))return false
 if(new Set(m.fields.map(f=>f.target.toLowerCase())).size!==m.fields.length)return false
 if(m.predicate){try{compileSqlBrowsePredicate(m.predicate,props.sourceKind==='sqlite'?'sqlite':'mysql')}catch{return false}}
 if(m.mongoFilter){try{const value=JSON.parse(m.mongoFilter);if(!value||typeof value!=='object'||Array.isArray(value))return false}catch{return false}}
 return true
})&&new Set(maps.value.map(m=>m.target.toLowerCase())).size===maps.value.length)
watch(valid,v=>emit('ready',v),{immediate:true})
watch(loading,v=>emit('busyChange',v),{flush:'sync'})
watch(()=>maps.value.map(m=>m.source).join('\0'),()=>{if(!maps.value.some(m=>m.source===selected.value))selected.value=maps.value[0]?.source||''},{immediate:true})
watch([selected,()=>current.value?.target,()=>props.sourceId,()=>props.targetId,()=>props.sourceDb,()=>props.targetDb],()=>{
 fieldRevision++;sourceFields.value=[];targetFields.value=[];error.value=''
},{immediate:true})
// Parameters belong to the source predicate. A target rename must not replace
// an unfinished JSON draft with the last successfully parsed parameter array.
watch([selected,()=>props.sourceId,()=>props.sourceDb],()=>{
 paramsDraft.value=JSON.stringify(current.value?.predicate?.parameters||[]);paramsValid.value=true;paramsError.value=''
},{immediate:true})
watch(()=>props.allowFilters,value=>{if(!value){for(const m of maps.value){delete m.predicate;delete m.mongoFilter}paramsDraft.value='[]';paramsValid.value=true;paramsError.value=''}})
onBeforeUnmount(()=>{closed=true;fieldRevision++;emit('busyChange',false);emit('ready',false)})
async function loadFields(auto=false){
 const m=current.value;if(!m||loading.value||props.busy||redis.value)return
 if(!m.target){error.value=t('请选择目标对象');return}
 const identity=[props.sourceId,props.sourceDb,props.targetId,props.targetDb,m.source,m.target].join('\0')
 const source={id:props.sourceId,db:props.sourceDb,name:m.source},target={id:props.targetId,db:props.targetDb,name:m.target,kind:props.targetKind,exists:props.targetObjects.includes(m.target)}
 const revision=++fieldRevision,currentRequest=()=>!closed&&revision===fieldRevision&&identity===[props.sourceId,props.sourceDb,props.targetId,props.targetDb,current.value?.source,current.value?.target].join('\0')
 loading.value=true;error.value=''
 try{
  // MigrationService serializes native work for the owning window. Read both
  // endpoints in order, using the captured source/target throughout.
  const from=await window.dbex.migrationFields(source.id,source.db,source.name)
  if(!currentRequest())return
  const to=target.kind==='mongodb'&&!target.exists?[]:await window.dbex.migrationFields(target.id,target.db,target.name)
  if(!currentRequest())return
  sourceFields.value=from;targetFields.value=to
  if(auto||!m.fields.length)m.fields=from.filter(f=>props.targetKind==='mongodb'||to.some(c=>c.name===f.name)).map(f=>({source:f.name,target:f.name,conversion:'auto'}))
 }catch(e){if(currentRequest())error.value=displayOperationError(e)}finally{if(!closed)loading.value=false}
}
function changeTarget(value:string){if(props.busy||loading.value)return;const m=current.value;if(m&&m.target!==value){m.target=value;m.fields=[]}}
function decimalKey(text:string){
 const match=/^(-?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text)
 if(!match)return text
 const coefficient=match[2]!+(match[3]||''),significant=coefficient.replace(/^0+/,'').replace(/0+$/,'')
 if(!significant)return match[1]+'0'
 const trailing=coefficient.length-coefficient.replace(/0+$/,'').length
 return match[1]+significant+'e'+(Number(match[4]||0)-(match[3]?.length||0)+trailing)
}
function parseParams(text:string){
 const value:unknown=JSON.parse(text)
 if(!Array.isArray(value)||value.length>1000||value.some(v=>v!==null&&!['string','number','boolean'].includes(typeof v)))throw Error('参数 JSON 无效，请修正后继续。')
 for(const token of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g)){
  if(token[1]===undefined)continue
  const number=Number(token[1])
  if(!Number.isFinite(number)||Number.isInteger(number)&&!Number.isSafeInteger(number)||decimalKey(token[1])!==decimalKey(String(number)))throw Error('数值无法无损表示，请将精确数字作为字符串参数')
 }
 return value
}
function validateParams(text:string){
 try{const value=parseParams(text);paramsValid.value=true;paramsError.value='';return value}
 catch(e){paramsValid.value=false;paramsError.value=e instanceof SyntaxError?'参数 JSON 无效，请修正后继续。':displayOperationError(e)}
}
function setPredicate(text:string){
 if(props.busy||loading.value)return
 const m=current.value;if(!m)return
 if(!text.trim()){delete m.predicate;return}
 let parameters=m.predicate?.parameters||[]
 const parsed=validateParams(paramsDraft.value);if(parsed)parameters=parsed
 m.predicate={text,parameters}
}
function setParams(text:string){
 if(props.busy||loading.value)return
 paramsDraft.value=text
 const value=validateParams(text);if(value&&current.value?.predicate)current.value.predicate.parameters=value
}
function setMongoFilter(value:string){if(props.busy||loading.value)return;if(current.value){if(value.trim())current.value.mongoFilter=value;else delete current.value.mongoFilter}}
const conversionLabels:Record<string,string>={auto:'自动（保留类型）',text:'文本',integer:'整数',decimal:'精确小数',double:'浮点数',boolean:'布尔值',binary:'二进制',ejson:'JSON / EJSON',objectId:'ObjectId'}
</script>
<template>
 <section class="migration-mapping">
  <div class="migration-map-head"><UiIcon name="columns"/><strong>{{t('对象及字段映射')}}</strong><span class="muted-text">{{maps.length}} {{t('对象')}}</span></div>
  <div v-if="current" class="migration-map-controls" role="toolbar" :aria-label="t('迁移映射工具栏')">
   <label class="field">{{t('源对象')}}<select v-model="selected" :disabled="busy||loading||!paramsValid" :aria-label="t('源对象')"><option v-for="m in maps" :key="m.source" :value="m.source">{{m.source}}{{m.target&&m.target!==m.source?' → '+m.target:''}}</option></select></label>
   <label class="field">{{t('目标对象')}}<input v-if="redis||targetKind==='mongodb'" :list="redis?undefined:'migration-mongo-target-objects'" :value="current.target" :disabled="busy||loading" :aria-label="t('目标对象')" @input="changeTarget(($event.target as HTMLInputElement).value)"/><select v-else :value="current.target" :disabled="busy||loading" :aria-label="t('目标对象')" @change="changeTarget(($event.target as HTMLSelectElement).value)"><option value="">{{t('请选择目标对象')}}</option><option v-for="name in targetObjects" :key="name" :value="name">{{name}}</option></select><datalist v-if="targetKind==='mongodb'" id="migration-mongo-target-objects"><option v-for="name in targetObjects" :key="name" :value="name"/></datalist></label>
   <template v-if="!redis"><UiToolButton icon="refresh" :label="t('加载字段')" :disabled="busy||loading||!current.target" @click="loadFields()"/><UiToolButton icon="link" :label="t('按同名字段匹配')" :disabled="busy||loading||!current.target" @click="loadFields(true)"/><UiToolButton icon="add" :label="t('添加字段映射')" :disabled="busy||loading" @click="current.fields.push({source:'',target:'',conversion:'auto'})"/></template>
  </div>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
  <p v-if="fieldError" class="inline-message error" role="alert">{{localize(fieldError)}}</p>
  <div v-if="current&&!redis" class="migration-map-table">
   <datalist id="migration-source-fields"><option v-for="f in sourceFields" :key="f.name" :value="f.name">{{f.type}}</option></datalist><datalist id="migration-target-fields"><option v-for="f in targetFields" :key="f.name" :value="f.name">{{f.type}}</option></datalist>
   <table><thead><tr><th>{{t('源字段')}}</th><th>{{t('目标字段')}}</th><th>{{t('类型转换')}}</th><th></th></tr></thead><tbody><tr v-for="(f,i) in current.fields" :key="i"><td><input v-model="f.source" list="migration-source-fields" :aria-label="t('源字段')+' '+(i+1)" :disabled="busy||loading"/><small>{{sourceFields.find(c=>c.name===f.source)?.type||''}}</small></td><td><input v-model="f.target" list="migration-target-fields" :aria-label="t('目标字段')+' '+(i+1)" :disabled="busy||loading"/><small>{{targetFields.find(c=>c.name===f.target)?.type||''}}</small></td><td><select v-model="f.conversion" :aria-label="t('类型转换')+' '+(i+1)" :disabled="busy||loading"><option v-for="c in migrationConversions" :key="c" :value="c">{{t(conversionLabels[c]||c)}}</option></select></td><td><button class="btn secondary small" :disabled="busy||loading" :aria-label="t('删除')+' '+(i+1)" @click="current.fields.splice(i,1)">×</button></td></tr></tbody></table>
  </div>
  <template v-if="current&&!redis&&allowFilters">
   <div v-if="relational" class="migration-map-filters"><label class="field">{{t('SQL 条件')}}<textarea :value="current.predicate?.text||''" :disabled="busy||loading" :aria-label="t('SQL 条件')" placeholder="id >= ? AND status = 'active'" rows="2" @input="setPredicate(($event.target as HTMLTextAreaElement).value)"/></label><label class="field">{{t('SQL 参数 JSON 数组')}}<textarea :value="paramsDraft" :disabled="busy||loading" :aria-label="t('SQL 参数 JSON 数组')" rows="2" @input="setParams(($event.target as HTMLTextAreaElement).value)"/></label></div>
   <label v-else-if="sourceKind==='mongodb'" class="field">{{t('MongoDB EJSON 筛选')}}<textarea :value="current.mongoFilter||''" :disabled="busy||loading" :aria-label="t('MongoDB EJSON 筛选')" rows="2" placeholder='{"status":"active"}' @input="setMongoFilter(($event.target as HTMLTextAreaElement).value)"/></label>
   <p v-if="paramsError" class="inline-message error" role="alert">{{localize(paramsError)}}</p>
  </template>
  <p class="compact-help">{{t(redis?'映射 Key 名称，不修改原始数据类型和绝对过期时间。':targetKind==='mongodb'?'MongoDB 目标集合不存在时可创建。自动转换不会静默丢失精度。':'仅映射现有目标对象。自动模式不做可能丢失精度的转换；显式类型转换失败时停止当前对象。')}}</p>
 </section>
</template>
<style scoped>
.migration-mapping{border:1px solid var(--border);padding:10px;display:flex;flex-direction:column;gap:9px;flex:none}.migration-map-head,.migration-map-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.migration-map-head strong{flex:1}.migration-map-controls .field{display:flex;gap:6px;align-items:center}.migration-map-controls select{max-width:180px}.migration-map-table{max-height:240px;overflow:auto;border:1px solid var(--border)}table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:5px 8px;text-align:start;border-bottom:1px solid var(--border-soft)}th{position:sticky;top:0;background:var(--panel-raised)}td input{width:100%;min-width:90px}td small{display:block;color:var(--muted);margin-top:3px}.migration-map-filters{display:grid;grid-template-columns:2fr 1fr;gap:8px}.migration-map-filters label,.migration-mapping>label{display:flex;flex-direction:column;gap:4px}.migration-mapping textarea{resize:vertical;font:12px ui-monospace,monospace}
.migration-map-head{font-size:12px;padding-bottom:7px;border-bottom:1px solid var(--border-soft)}.migration-map-head>.ui-icon{width:16px;height:16px;color:var(--muted)}.migration-map-controls{gap:6px}.migration-map-controls .field{font-size:12px;min-width:0}.migration-map-controls .field input{max-width:180px;min-width:0}.migration-map-controls .field select{min-width:0}.migration-mapping .inline-message{margin:0}.migration-map-table tbody tr:focus-within{background:var(--selected)}
@media(max-width:760px){.migration-map-controls .field{flex:1 1 200px}.migration-map-controls select,.migration-map-controls .field input{max-width:none;flex:1}.migration-map-filters{grid-template-columns:1fr}.migration-map-table table{min-width:540px}}
</style>
