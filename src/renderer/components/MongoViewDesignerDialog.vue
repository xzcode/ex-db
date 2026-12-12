<script setup lang="ts">
import {computed,onMounted,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {validateManagedCollection} from '../../shared/database-admin'
import {normalizeMongoView,mongoViewChanged,mongoViewCommand,type MongoViewDraft,type MongoViewSnapshot} from '../../shared/mongo-view-design'
import {splitPipeline} from '../../shared/mongo-pipeline-designer'
import type {SessionInfo,OperationResult} from '../../shared/types'
import MongoPipelineDesigner from './MongoPipelineDesigner.vue'
import ResultGrid from './ResultGrid.vue'
const props=defineProps<{session:SessionInfo;database:string;entity?:string;mode:'create'|'edit'|'drop';initialSource?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];changed:[name:string,dropped:boolean]}>()
const name=ref(props.entity||''),draft=ref<MongoViewDraft>({source:props.initialSource||'',pipeline:'[]',collation:'{"locale":"simple"}'})
const snapshot=ref<MongoViewSnapshot>(),sources=ref<string[]>([]),busy=ref(false),loaded=ref(false),writable=ref(props.session.writable),error=ref('')
const pipelineOpen=ref(false),result=ref<OperationResult>(),confirmName=ref('')
const title=computed(()=>props.mode==='drop'?'删除视图':props.mode==='edit'?'设计视图':'新建视图')
const normalized=computed(()=>{try{return normalizeMongoView(validateManagedCollection(name.value),draft.value)}catch{return undefined}})
const changed=computed(()=>{try{return !!normalized.value&&(props.mode==='create'||!!snapshot.value?.editable&&mongoViewChanged(snapshot.value,normalized.value))}catch{return false}})
const canDesign=computed(()=>loaded.value&&props.mode!=='drop'&&(props.mode==='create'||snapshot.value?.editable===true))
const canPreview=computed(()=>canDesign.value&&!!normalized.value&&!busy.value)
const canSave=computed(()=>loaded.value&&!busy.value&&writable.value&&(props.mode==='drop'?!!snapshot.value&&confirmName.value===name.value:changed.value))
const command=computed(()=>{try{return props.mode==='drop'?JSON.stringify({drop:name.value},null,2):normalized.value?mongoViewCommand(name.value,normalized.value,props.mode==='edit'):''}catch{return ''}})
const initial=ref('')
const fingerprint=()=>JSON.stringify({name:name.value,draft:draft.value})
watch([name,draft],()=>{result.value=undefined},{deep:true})
function fail(e:unknown){error.value=displayOperationError(e)}
async function work(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';try{await fn()}catch(e){fail(e)}finally{busy.value=false}}
async function load(){
 if(props.entity){
  const data=await window.dbex.execute(props.session.id,{action:'mongo.viewDesign',database:props.database,entity:props.entity})
  if(!data.mongoView)throw Error('MONGO_VIEW: 无法完整读取视图定义')
  snapshot.value=data.mongoView;draft.value={...data.mongoView.definition}
 }
 if(props.mode!=='drop'){
  const collections=await window.dbex.children(props.session.id,props.database,'collections')
  const views=await window.dbex.children(props.session.id,props.database,'views')
  sources.value=[...new Set([...collections,...views].map(n=>n.entity||'').filter(n=>{try{return n!==props.entity&&!!validateManagedCollection(n)}catch{return false}}))].sort((a,b)=>a.localeCompare(b))
  if(draft.value.source&&!sources.value.includes(draft.value.source))sources.value.unshift(draft.value.source)
 }
 loaded.value=true;initial.value=fingerprint()
}
async function unlock(){await work(async()=>{const session=await window.dbex.setWriteAccess(props.session.id,true);writable.value=session.writable;emit('session',session)})}
async function previewPipeline(pipeline:string):Promise<OperationResult>{
 if(!canDesign.value||busy.value)throw Error('INVALID_OPERATION: 不支持的操作')
 const entity=validateManagedCollection(name.value),definition=normalizeMongoView(entity,{...draft.value,pipeline})
 busy.value=true
 try{return await window.dbex.executeQuery(props.session.id,{action:'mongo.previewView',database:props.database,entity,definition})}
 finally{busy.value=false}
}
async function preview(){if(!canPreview.value)return;error.value='';try{result.value=await previewPipeline(draft.value.pipeline)}catch(e){fail(e)}}
function openPipeline(){if(!canDesign.value||busy.value)return;try{splitPipeline(draft.value.pipeline);pipelineOpen.value=true}catch(e){fail(e)}}
function applyPipeline(text:string){draft.value.pipeline=text;pipelineOpen.value=false}
async function save(){
 if(!canSave.value)return
 await work(async()=>{
  const entity=validateManagedCollection(name.value),base={database:props.database,entity,confirmed:true as const}
  if(props.mode==='drop'){
   if(!snapshot.value)return
   await window.dbex.execute(props.session.id,{action:'mongo.dropView',...base,baseline:JSON.parse(JSON.stringify(snapshot.value))})
  }else if(props.mode==='edit'){
   if(!snapshot.value||!normalized.value)return
   await window.dbex.execute(props.session.id,{action:'mongo.alterView',...base,baseline:JSON.parse(JSON.stringify(snapshot.value)),definition:normalized.value})
  }else{
   if(!normalized.value)return
   await window.dbex.execute(props.session.id,{action:'mongo.createView',...base,definition:normalized.value})
  }
  emit('changed',entity,props.mode==='drop')
 })
}
function close(){if(!busy.value&&!pipelineOpen.value&&(props.mode==='drop'||!loaded.value||fingerprint()===initial.value||window.confirm(t('关闭将放弃未保存的视图定义。'))))emit('close')}
onMounted(()=>void work(load))
</script>
<template>
 <Teleport to="body"><div v-show="!pipelineOpen" class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog mongo-view-designer" role="dialog" aria-modal="true" :aria-label="t(title)">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · MongoDB</span><h2>{{t(title)}}<template v-if="entity"> — {{entity}}</template></h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
  <div class="dialog-body view-body">
   <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
   <div v-if="!writable" class="editor-toolbar"><span>{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
   <p v-if="!loaded&&busy">{{t('正在加载资源…')}}</p>
   <template v-if="loaded">
    <p class="compact-help">{{t('视图为只读虚拟集合；定义会公开显示，不应包含敏感值。')}}</p>
    <template v-if="mode==='drop'">
     <p class="inline-message error">{{t('仅删除视图定义，不删除来源数据。')}}</p>
     <label class="field">{{t('输入视图名称以确认删除')}}<input v-model="confirmName" :aria-label="t('输入视图名称以确认删除')" :disabled="busy" :placeholder="name"/></label>
    </template>
    <template v-else>
     <div class="view-fields"><label class="field">{{t('视图名称')}}<input v-model="name" :aria-label="t('视图名称')" :disabled="busy||mode==='edit'" maxlength="200"/></label>
      <label class="field">{{t('来源集合或视图')}}<select v-model="draft.source" :aria-label="t('来源集合或视图')" :disabled="busy||!canDesign"><option value="">{{t('请选择目标集合或视图。')}}</option><option v-for="source in sources.filter(s=>s!==name)" :key="source" :value="source">{{source}}</option></select></label></div>
     <label class="field">{{t('排序规则')}} (EJSON)<textarea v-model="draft.collation" :aria-label="t('视图排序规则')" :disabled="busy||mode==='edit'||!canDesign" rows="2" spellcheck="false"/></label>
     <p v-if="mode==='edit'" class="compact-help">{{t('已有视图的排序规则不可修改。')}}</p>
     <div class="editor-toolbar"><strong>{{t('聚合管道')}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!canDesign||busy" @click="openPipeline">{{t('聚合管道设计器')}}</button><button class="btn secondary small" :disabled="!canPreview" @click="preview">{{t('预览视图数据')}}</button></div>
     <label class="field"><textarea v-model="draft.pipeline" :aria-label="t('视图聚合管道')" :disabled="busy||!canDesign" rows="7" spellcheck="false" dir="ltr"/></label>
     <p v-if="snapshot&&!snapshot.editable" class="inline-message error">{{t('当前视图仅支持查看原始定义')}}</p>
     <div v-if="result" class="view-result"><div class="editor-toolbar"><strong>{{t('预览视图数据')}} · {{result.rows.length}}</strong><span class="muted-text">{{t('最多返回 50 条；预览不保存视图。')}}</span></div><div class="view-grid"><ResultGrid :columns="result.columns" :rows="result.rows" :documents="result.documents" :bson-types="result.bsonTypes"/></div></div>
    </template>
    <details v-if="command"><summary>{{t('命令预览')}}</summary><pre>{{command}}</pre></details>
    <details v-if="snapshot"><summary>{{t('原始 EJSON')}}</summary><pre>{{snapshot.raw}}</pre></details>
   </template>
  </div>
  <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="close">{{t('取消')}}</button><button :class="['btn',mode==='drop'?'danger':'primary']" :disabled="!canSave" @click="save">{{t(mode==='drop'?'删除视图':mode==='edit'?'审阅并保存':'审阅并创建')}}</button></footer>
 </section></div></Teleport>
 <MongoPipelineDesigner v-if="pipelineOpen" :source="session.name+' / '+database+' / '+draft.source" :pipeline="draft.pipeline" :busy="busy" :entity="draft.source" :preview="previewPipeline" @apply="applyPipeline" @close="pipelineOpen=false"/>
</template>
<style scoped>
.mongo-view-designer{width:min(1000px,94vw);max-height:92vh;display:flex;flex-direction:column;overflow:hidden}.view-body{display:flex;flex-direction:column;gap:9px;min-height:0;overflow:auto}.view-fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}.view-body textarea,.view-body pre{font:12px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.view-result{height:220px;min-height:160px;display:flex;flex-direction:column;border:1px solid var(--border)}.view-grid{flex:1;min-height:0;overflow:auto}
</style>
