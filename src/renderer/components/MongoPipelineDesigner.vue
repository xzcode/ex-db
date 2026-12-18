<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {buildPipeline,mongoReadStages,newPipelineStage,pipelineStageName,splitPipeline,type PipelineStageDraft} from '../../shared/mongo-pipeline-designer'
import type {OperationResult} from '../../shared/types'
import ResultGrid from './ResultGrid.vue'
const props=defineProps<{source:string;pipeline:string;busy:boolean;entity?:string;entities?:string[];preview:(pipeline:string,entity:string)=>Promise<OperationResult>}>()
const emit=defineEmits<{apply:[pipeline:string,entity:string];close:[]}>()
const stages=ref<PipelineStageDraft[]>(splitPipeline(props.pipeline))
const initial=JSON.stringify(stages.value)
const target=ref(props.entity||'')
const hasTarget=computed(()=>!props.entities||props.entities.includes(target.value))
const selected=ref(stages.value.length?0:-1),operator=ref<string>('$match')
const running=ref(false),error=ref(''),result=ref<OperationResult>(),previewLabel=ref('')
const locked=computed(()=>running.value||props.busy)
const current=computed(()=>stages.value[selected.value])
const dirty=computed(()=>JSON.stringify(stages.value)!==initial)
const activeCount=computed(()=>stages.value.filter(s=>s.enabled).length)
const disabledCount=computed(()=>stages.value.length-activeCount.value)
const generated=computed(()=>{try{return {text:buildPipeline(stages.value),valid:true}}catch{return {text:'',valid:false}}})
watch([stages,target],()=>{result.value=undefined;previewLabel.value='';error.value=''},{deep:true,flush:'sync'})
function add(){if(locked.value||stages.value.length>=100)return;stages.value.splice(selected.value+1,0,newPipelineStage(operator.value));selected.value++}
function move(delta:number){const i=selected.value,j=i+delta;if(locked.value||i<0||j<0||j>=stages.value.length)return;const [stage]=stages.value.splice(i,1);stages.value.splice(j,0,stage!);selected.value=j}
function duplicate(){if(locked.value||!current.value||stages.value.length>=100)return;stages.value.splice(selected.value+1,0,{...current.value});selected.value++}
function remove(){if(locked.value||!current.value)return;stages.value.splice(selected.value,1);selected.value=Math.min(selected.value,stages.value.length-1)}
async function preview(through:boolean){
 if(locked.value||!hasTarget.value||through&&!current.value)return
 error.value='';result.value=undefined;previewLabel.value=''
 try{
  const text=buildPipeline(stages.value,through?selected.value:undefined)
  running.value=true
  result.value=await props.preview(text,target.value)
  previewLabel.value=through?t('预览至阶段 {0}',[selected.value+1]):t('完整管道预览')
 }catch(e){error.value=displayOperationError(e)}finally{running.value=false}
}
function apply(){if(locked.value||!hasTarget.value||!generated.value.valid)return;emit('apply',dirty.value?generated.value.text:props.pipeline,target.value)}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop"><section class="dialog pipeline-designer" role="dialog" aria-modal="true" :aria-label="t('聚合管道设计器')">
  <header class="dialog-header"><div><span class="eyebrow">{{source}}</span><h2>{{t('聚合管道设计器')}}</h2></div></header>
  <p class="compact-help">{{t('仅在应用时修改原编辑器；预览是只读查询，最多返回 50 条。禁用的阶段在应用时省略。')}}</p>
  <div v-if="entities" class="editor-toolbar"><label class="inline-field">{{t('目标集合或视图')}}<select v-model="target" :disabled="locked" :aria-label="t('目标集合或视图')"><option value="">{{t('请选择目标集合或视图。')}}</option><option v-for="name in entities" :key="name" :value="name">{{name}}</option></select></label></div>
  <div class="pipeline-workspace">
   <aside class="pipeline-list">
    <div class="editor-toolbar"><select v-model="operator" :disabled="locked" :aria-label="t('聚合阶段类型')"><option v-for="stage in mongoReadStages" :key="stage" :value="stage">{{stage}}</option></select><button class="btn primary small" :disabled="locked||stages.length>=100" @click="add">{{t('添加阶段')}}</button></div>
    <div class="pipeline-stage-list"><div v-for="(stage,i) in stages" :key="i" :class="['pipeline-stage',{selected:selected===i,disabled:!stage.enabled}]">
     <input type="checkbox" v-model="stage.enabled" :disabled="locked" :aria-label="t('启用阶段 {0}',[i+1])"/>
     <button type="button" :disabled="locked" :aria-pressed="selected===i" @click="selected=i"><span>{{i+1}}.</span> {{pipelineStageName(stage.text)}}</button>
    </div></div>
    <div class="editor-toolbar pipeline-order"><button class="btn secondary small" :aria-label="t('上移阶段')" :disabled="locked||selected<=0" @click="move(-1)">↑</button><button class="btn secondary small" :aria-label="t('下移阶段')" :disabled="locked||selected<0||selected>=stages.length-1" @click="move(1)">↓</button><button class="btn secondary small" :disabled="locked||!current||stages.length>=100" @click="duplicate">{{t('复制阶段')}}</button><button class="btn danger-text small" :disabled="locked||!current" @click="remove">{{t('删除阶段')}}</button></div>
   </aside>
   <div class="pipeline-edit">
    <label v-if="current" class="field">{{t('当前阶段 EJSON')}}<textarea v-model="current.text" :aria-label="t('当前阶段 EJSON')" :disabled="locked" spellcheck="false" dir="ltr" /></label>
    <div v-else class="empty-state">{{t('添加一个阶段开始设计。')}}</div>
    <label class="field">{{t('完整管道预览')}}<textarea :value="generated.text" :aria-label="t('完整管道预览')" readonly spellcheck="false" dir="ltr"/></label>
    <p v-if="!generated.valid" class="inline-message error">{{t('MONGO_PIPELINE: 管道阶段或 Extended JSON 无效')}}</p>
   </div>
  </div>
  <div class="editor-toolbar"><button class="btn secondary small" :disabled="locked||!hasTarget||!current" @click="preview(true)">{{t('预览当前及之前阶段')}}</button><button class="btn secondary small" :disabled="locked||!hasTarget||!generated.valid" @click="preview(false)">{{t('预览完整管道')}}</button><span v-if="running" class="muted-text">{{t('正在执行')}}</span><span class="toolbar-spacer"/><span>{{t('已启用 {0} / {1} 个阶段',[activeCount,stages.length])}}</span></div>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
  <div class="pipeline-preview" v-if="result"><div class="editor-toolbar"><strong>{{previewLabel}} · {{result.rows.length}}</strong><span v-if="result.truncated" class="muted-text">{{t('预览仅包含部分结果。')}}</span></div><div class="pipeline-grid"><ResultGrid :columns="result.columns" :rows="result.rows" :documents="result.documents" :bson-types="result.bsonTypes"/></div></div>
  <footer class="dialog-footer"><span v-if="disabledCount" class="muted-text">{{t('应用将省略 {0} 个禁用阶段。',[disabledCount])}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="locked" @click="emit('close')">{{t(dirty?'放弃管道更改':'取消')}}</button><button class="btn primary" :disabled="locked||!hasTarget||!generated.valid" @click="apply">{{t('应用到查询编辑器')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.pipeline-designer{width:min(1100px,96vw);height:min(850px,94vh);display:flex;flex-direction:column;min-height:0;overflow:hidden}.pipeline-workspace{display:grid;grid-template-columns:minmax(250px,32%) minmax(0,1fr);flex:1;min-height:160px;gap:12px;padding:8px 12px}.pipeline-list,.pipeline-edit{min-width:0;min-height:0;display:flex;flex-direction:column;gap:6px}.pipeline-list{border:1px solid var(--border)}.pipeline-list .editor-toolbar{flex-wrap:wrap}.pipeline-stage-list{flex:1;overflow:auto}.pipeline-stage{display:flex;gap:8px;align-items:center;padding:4px 8px;border-bottom:1px solid var(--border)}.pipeline-stage.selected{border-inline-start:3px solid var(--accent);background:var(--surface-hover,var(--surface))}.pipeline-stage.disabled{opacity:.65}.pipeline-stage button{flex:1;text-align:start;background:none;color:inherit;border:0;padding:6px;overflow:hidden;text-overflow:ellipsis;cursor:pointer}.pipeline-edit .field{flex:1;display:flex;min-height:0;flex-direction:column}.pipeline-edit textarea{flex:1;min-height:52px;resize:none;font:12px ui-monospace,monospace;user-select:text}.pipeline-preview{height:32%;min-height:105px;display:flex;flex-direction:column;border-top:1px solid var(--border)}.pipeline-grid{flex:1;min-height:0;overflow:auto}.pipeline-order{border-top:1px solid var(--border)}
</style>
