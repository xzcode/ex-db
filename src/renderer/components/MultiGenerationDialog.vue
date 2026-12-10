<script setup lang="ts">
import {computed,onMounted,ref,shallowRef,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import type {DataToolProfile} from '../../shared/data-tool-profile'
import type {ForeignKeyReference} from '../../shared/foreign-key'
import type {OperationResult} from '../../shared/types'
import {previewGenerationTables,type GenerationTable,type GenerationInput} from '../../shared/multi-generation'
const props=defineProps<{sessionId:string;database:string;entity:string;writable:boolean;busy:boolean;readStructure:(entity:string)=>Promise<OperationResult>;readForeign:(reference:ForeignKeyReference)=>Promise<OperationResult>;submit:(tables:GenerationTable[])=>Promise<number>}>()
const emit=defineEmits<{close:[refresh:boolean]}>()
interface Item{entity:string;profiles:DataToolProfile[];profile:string}
const tables=ref<string[]>([]),items=ref<Item[]>([]),choice=ref(''),error=ref(''),notice=ref(''),working=ref(false),attempted=ref(false),preview=shallowRef<GenerationTable[]>(),tab=ref('')
const locked=computed(()=>props.busy||working.value||attempted.value)
const available=computed(()=>tables.value.filter(name=>!items.value.some(t=>t.entity===name)))
const active=computed(()=>preview.value?.find(t=>t.entity===tab.value)||preview.value?.[0])
const fields=computed(()=>[...new Set((active.value?.rows||[]).flatMap(r=>Object.keys(r)))])
watch(items,()=>{preview.value=undefined;error.value='';notice.value=''},{deep:true,flush:'sync'})
async function add(entity=choice.value){
 if(!entity||locked.value||items.value.length>=10||items.value.some(t=>t.entity===entity))return
 working.value=true;error.value=''
 try{
  const profiles=await window.dbex.listDataToolProfiles(props.sessionId,props.database,entity,'generation')
  items.value.push({entity,profiles,profile:profiles.length===1?profiles[0]!.id:''});choice.value=''
 }catch(e){error.value=displayOperationError(e)}finally{working.value=false}
}
onMounted(async()=>{
 working.value=true
 try{const nodes=await window.dbex.children(props.sessionId,props.database);tables.value=[...new Set(nodes.filter(n=>n.kind==='table'&&!n.readOnly&&n.entity).map(n=>n.entity!))]}
 catch(e){error.value=displayOperationError(e)}
 finally{working.value=false}
 // The current table is selected initially; use its saved generator recipe.
 if(tables.value.includes(props.entity))await add(props.entity)
})
const ready=computed(()=>items.value.length>0&&items.value.every(t=>!!t.profile))
async function generate(){
 if(locked.value||!ready.value)return
 working.value=true;error.value='';notice.value='';preview.value=undefined
 try{
  const inputs:GenerationInput[]=[]
  for(const item of items.value){
   const profile=item.profiles.find(p=>p.id===item.profile)
   if(!profile||profile.tool!=='generation')throw Error('INVALID_INPUT: 多表生成配置无效')
   const structure=await props.readStructure(item.entity)
   if(!structure.foreignKeys||structure.foreignKeysComplete!==true)throw Error('INVALID_INPUT: 多表生成配置无效')
   inputs.push({entity:item.entity,structure,settings:profile.settings,references:structure.foreignKeys})
  }
  preview.value=await previewGenerationTables(props.database,inputs,props.readForeign);tab.value=preview.value[0]?.entity||''
 }catch(e){error.value=displayOperationError(e)}finally{working.value=false}
}
async function save(){
 if(!preview.value||!props.writable||locked.value)return
 working.value=true;attempted.value=true;error.value=''
 try{notice.value=t('已新增 {0} 条记录',[await props.submit(preview.value)])}
 catch(e){error.value=displayOperationError(e);notice.value=t('请检查写入结果，关闭窗口后重新开始。')}
 finally{working.value=false}
}
async function exportBatch(){if(!preview.value||working.value)return;try{await window.dbex.exportFile('multi-table-generated.json',JSON.stringify(preview.value,null,2),'json')}catch(e){error.value=displayOperationError(e)}}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!working&&!busy&&emit('close',attempted)"><section class="dialog multi-generation-dialog" role="dialog" :aria-label="t('多表数据生成')">
  <header class="dialog-header"><div><h2>{{t('多表数据生成')}}</h2><span class="muted-text">{{database}} · {{t('按外键依赖排序，使用已保存的单表生成配置。')}}</span></div><button class="icon-button" :disabled="busy||working" :aria-label="t('关闭')" @click="emit('close',attempted)">×</button></header>
  <div class="editor-toolbar"><select v-model="choice" :aria-label="t('选择数据表')" :disabled="locked"><option value="">{{t('选择数据表')}}</option><option v-for="name in available" :key="name">{{name}}</option></select><button class="btn secondary small" :disabled="locked||!choice||items.length>=10" @click="add()">{{t('添加数据表')}}</button><span class="toolbar-spacer"/><button class="btn primary small" :disabled="locked||!ready" @click="generate">{{t('生成预览')}}</button></div>
  <p class="compact-help">{{t('先为各表保存数据生成配置。若子表引用本批父表，父表必须显式生成被引用键。')}}</p>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="notice" class="compact-help">{{notice}}</p>
  <div class="multi-body"><div class="multi-tables"><table class="data-table"><thead><tr><th>{{t('数据表')}}</th><th>{{t('规则配置')}}</th><th>{{t('生成记录数')}}</th><th></th></tr></thead><tbody><tr v-for="item in items" :key="item.entity"><td>{{item.entity}}</td><td><select v-model="item.profile" :aria-label="t('规则配置')+' '+item.entity" :disabled="locked"><option value="">{{t(item.profiles.length?'选择配置':'请先保存生成配置')}}</option><option v-for="p in item.profiles" :key="p.id" :value="p.id">{{p.name}}</option></select></td><td>{{(item.profiles.find(p=>p.id===item.profile&&p.tool==='generation')?.settings as import('../../shared/data-tool-profile').GenerationSettings|undefined)?.count||'—'}}</td><td><button class="btn secondary small danger-text" :disabled="locked" @click="items=items.filter(i=>i.entity!==item.entity)">{{t('移除')}}</button></td></tr></tbody></table></div>
  <div class="multi-preview"><div v-if="preview" class="editor-toolbar"><strong>{{t('执行顺序')}}</strong><button v-for="(item,i) in preview" :key="item.entity" class="btn secondary small" :class="{selected:active?.entity===item.entity}" @click="tab=item.entity">{{i+1}}. {{item.entity}} ({{item.rows.length}})</button></div><table v-if="active" class="data-table"><thead><tr><th>#</th><th v-for="f in fields" :key="f">{{f}}</th></tr></thead><tbody><tr v-for="(row,i) in active.rows.slice(0,20)" :key="i"><td>{{i+1}}</td><td v-for="f in fields" :key="f">{{Object.hasOwn(row,f)?row[f]===null?'NULL':row[f]:'DEFAULT'}}</td></tr></tbody></table></div></div>
  <footer class="dialog-footer"><span class="muted-text">{{t('每批最多 10 张表、500 条记录、2 MiB；仅追加至 InnoDB。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy||working" @click="emit('close',attempted)">{{t('关闭')}}</button><button class="btn secondary" :disabled="!preview||working" @click="exportBatch">{{t('导出 JSON')}}</button><button class="btn primary" :disabled="!preview||!writable||locked" @click="save">{{t('确认新增')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.multi-generation-dialog{width:min(1000px,95vw);height:min(700px,90vh);display:flex;flex-direction:column}.multi-body{display:grid;grid-template-rows:minmax(0,1fr) minmax(0,1.2fr);flex:1;min-height:0;overflow:hidden}.multi-tables,.multi-preview{overflow:auto;min-height:0}.multi-preview{border-top:1px solid var(--border)}.multi-preview .editor-toolbar{flex-wrap:wrap}.multi-body table{width:100%}.multi-body td{white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis}.multi-tables select{min-width:160px}</style>
