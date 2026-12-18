<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {migrationConversions,type MigrationField,type MigrationConversion} from '../../shared/migration'
import {maskTransferKind,type MaskTransferField,type MaskTransferPlan} from '../../shared/masked-transfer'
import type {MaskRule} from '../../shared/data-masking'
import type {SavedConnection} from '../../shared/types'
const props=defineProps<{sessionId:string;sourceConnectionId?:string;sourceDatabase:string;sourceEntity:string;sourceMongo:boolean;rows?:Record<string,unknown>[];rules:Record<string,MaskRule>;types:Record<string,{type?:string}>;reviewed:boolean;disabled:boolean}>()
const emit=defineEmits<{busy:[value:boolean]}>()
const connections=ref<SavedConnection[]>([]),targetId=ref(''),database=ref(''),entity=ref(''),databases=ref<string[]>([]),objects=ref<string[]>([]),targetFields=ref<MigrationField[]>([]),fields=ref<MaskTransferField[]>([])
const plan=shallowRef<MaskTransferPlan>(),busy=ref(false),confirmed=ref(false),attempted=ref(false),error=ref(''),notice=ref('')
const locked=computed(()=>busy.value||props.disabled||attempted.value)
const destination=computed(()=>connections.value.find(c=>c.id===targetId.value))
const mappingsValid=computed(()=>fields.value.length>0&&fields.value.every(f=>!!f.target.trim())&&new Set(fields.value.map(f=>f.target.trim().toLowerCase())).size===fields.value.length)
const ready=computed(()=>!!props.rows?.length&&props.reviewed&&!!destination.value&&!!database.value.trim()&&!!entity.value.trim()&&mappingsValid.value)
let disposed=false
function clearPlan(){
 const old=plan.value;plan.value=undefined;confirmed.value=false
 if(old)void window.dbex.discardMaskedTransfer(props.sessionId,old.id).catch(()=>{})
}
function resetMapping(){
 clearPlan()
 const names=[...new Set((props.rows||[]).flatMap(row=>Object.keys(row)))]
 fields.value=names.map(source=>{const mode=props.rules[source]?.mode;return {source,target:source,sourceType:props.sourceMongo?'BSON':mode==='substitute'||mode==='hash'||mode==='empty'?'TEXT':props.types[source]?.type||'TEXT',conversion:'auto'}})
}
watch(()=>props.rows,resetMapping,{immediate:true})
watch([targetId,database,entity,fields],clearPlan,{deep:true,flush:'sync'})
watch(targetId,()=>{database.value='';entity.value='';databases.value=[];objects.value=[];targetFields.value=[]})
watch(database,()=>{entity.value='';objects.value=[];targetFields.value=[]})
watch(entity,()=>{targetFields.value=[]})
watch(()=>props.reviewed,value=>{if(!value)clearPlan()})
onBeforeUnmount(()=>{disposed=true;clearPlan()})
async function perform(work:()=>Promise<void>){
 if(locked.value)return
 busy.value=true;emit('busy',true);error.value='';notice.value=''
 try{await work()}catch(e){error.value=displayOperationError(e)}finally{busy.value=false;emit('busy',false)}
}
onMounted(async()=>{try{const values=await window.dbex.listConnections();if(!disposed)connections.value=values.filter(c=>maskTransferKind(c.kind)&&!c.locked&&c.id!==props.sourceConnectionId)}catch(e){error.value=displayOperationError(e)}})
async function readDatabases(){
 if(!destination.value)return
 await perform(async()=>{const data=await window.dbex.migrationCatalog(targetId.value);databases.value=data.databases})
}
async function readObjects(){
 if(!destination.value||!database.value.trim())return
 await perform(async()=>{const data=await window.dbex.migrationCatalog(targetId.value,database.value.trim());objects.value=(data.objects||[]).filter(o=>destination.value?.kind==='mongodb'?o.type==='collection':o.type==='BASE TABLE'&&o.engine?.toLowerCase()==='innodb').map(o=>o.name)})
}
async function readFields(){
 if(!destination.value||destination.value.kind==='mongodb'||!database.value.trim()||!entity.value.trim())return
 await perform(async()=>{targetFields.value=await window.dbex.migrationFields(targetId.value,database.value.trim(),entity.value.trim())})
}
async function preview(){
 if(!ready.value||locked.value)return
 clearPlan()
 await perform(async()=>{
  const request={sourceDatabase:props.sourceDatabase,sourceEntity:props.sourceEntity,targetConnectionId:targetId.value,targetDatabase:database.value.trim(),targetEntity:entity.value.trim(),fields:fields.value.map(f=>({...f,target:f.target.trim()})),rows:props.rows!}
  const result=await window.dbex.previewMaskedTransfer(props.sessionId,JSON.parse(JSON.stringify(request)))
  if(disposed){void window.dbex.discardMaskedTransfer(props.sessionId,result.id).catch(()=>{});return}
  plan.value=result
 })
}
async function transfer(){
 if(!plan.value||!confirmed.value||!ready.value||locked.value)return
 const id=plan.value.id
 // Both successful and uncertain writes consume the preview. Never blindly retry.
 await perform(async()=>{
  attempted.value=true
  try{const count=await window.dbex.runMaskedTransfer(props.sessionId,id);notice.value=t('已向目标追加 {0} 条脱敏记录',[count])}
  catch(e){notice.value=t('请检查目标数据库；本窗口不再重试传输。');throw e}
  finally{clearPlan()}
 })
}
function cell(row:Record<string,unknown>,field:string){if(!Object.hasOwn(row,field))return 'MISSING';const v=row[field];return v===null?'NULL':typeof v==='string'?v:JSON.stringify(v)}
const conversionLabels:Record<MigrationConversion,string>={auto:'自动',text:'文本',integer:'整数',decimal:'小数',double:'Double',boolean:'布尔值',binary:'二进制',ejson:'EJSON',objectId:'ObjectId'}
</script>
<template>
 <section class="cross-mask-transfer">
  <p class="compact-help">{{t('选择独立目标连接；源连接可保持只读。只追加已脱敏的数据，不自动建表。')}}</p>
  <div class="editor-toolbar cross-target">
   <select v-model="targetId" :aria-label="t('目标连接')" :disabled="locked"><option value="">{{t('请选择目标连接')}}</option><option v-for="c in connections" :key="c.id" :value="c.id">{{c.name}} · {{c.kind}} · {{c.host}}:{{c.port}}</option></select>
   <input v-model="database" list="mask-target-databases" :aria-label="t('目标数据库')" :placeholder="t('目标数据库')" :disabled="locked||!targetId"/><datalist id="mask-target-databases"><option v-for="name in databases" :key="name" :value="name"/></datalist>
   <button class="btn secondary small" :disabled="locked||!targetId" @click="readDatabases">{{t('读取目标数据库')}}</button>
   <input v-model="entity" list="mask-target-objects" :aria-label="t('目标表或集合')" :placeholder="t('目标表或集合')" :disabled="locked||!database.trim()"/><datalist id="mask-target-objects"><option v-for="name in objects" :key="name" :value="name"/></datalist>
   <button class="btn secondary small" :disabled="locked||!database.trim()" @click="readObjects">{{t('读取目标对象')}}</button>
   <button v-if="destination&&destination.kind!=='mongodb'" class="btn secondary small" :disabled="locked||!entity.trim()" @click="readFields">{{t('读取目标字段')}}</button>
  </div>
  <div v-if="fields.length" class="cross-mapping"><table class="data-table"><thead><tr><th>{{t('源字段')}}</th><th>{{t('目标字段')}}</th><th>{{t('类型转换')}}</th></tr></thead><tbody><tr v-for="field in fields" :key="field.source"><td>{{field.source}} <small class="muted-text">{{field.sourceType}}</small></td><td><input v-model="field.target" :aria-label="t('目标字段')+' '+field.source" :disabled="locked" list="mask-target-fields"/></td><td><select v-model="field.conversion" :aria-label="t('类型转换')+' '+field.source" :disabled="locked"><option v-for="mode in migrationConversions" :key="mode" :value="mode">{{t(conversionLabels[mode])}}</option></select></td></tr></tbody></table><datalist id="mask-target-fields"><option v-for="f in targetFields" :key="f.name" :value="f.name">{{f.type}}</option></datalist></div>
  <div class="editor-toolbar"><button class="btn secondary small" :disabled="locked||!ready" @click="preview">{{t('预览目标转换')}}</button><span v-if="plan" class="muted-text">{{plan.targetLabel}} · {{plan.count}} {{t('条记录')}} · {{t('预览有效期 10 分钟')}}</span><span class="toolbar-spacer"/><label class="inline-field"><input v-model="confirmed" type="checkbox" :disabled="locked||!plan||!reviewed"/>{{t('确认目标和转换结果')}}</label><button class="btn primary small" :disabled="locked||!plan||!confirmed||!ready" @click="transfer">{{t('传输脱敏数据')}}</button></div>
  <div v-if="plan" class="cross-converted"><table class="data-table"><thead><tr><th>#</th><th v-for="field in plan.fields" :key="field">{{field}}</th></tr></thead><tbody><tr v-for="(row,i) in plan.sample" :key="i"><td>{{i+1}}</td><td v-for="f in plan.fields" :key="f" :title="cell(row,f)">{{cell(row,f)}}</td></tr></tbody></table></div>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="notice" class="compact-help">{{notice}}</p>
 </section>
</template>
<style scoped>.cross-mask-transfer{flex:none;max-height:46vh;overflow:auto;border-top:1px solid var(--border)}.cross-target{flex-wrap:wrap}.cross-target input{max-width:150px}.cross-target select{max-width:320px}.cross-mapping,.cross-converted{max-height:140px;overflow:auto}.cross-mapping table,.cross-converted table{width:100%;table-layout:fixed}.cross-mapping input,.cross-mapping select{width:100%}.cross-converted td,.cross-mapping td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style>
