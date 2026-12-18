<script setup lang="ts">
import {computed,ref,watch,onMounted,onBeforeUnmount} from 'vue'
import {t,localize} from '../i18n'
import {foreignKeyFilter,foreignKeyTuple,type ForeignKeyReference} from '../../shared/foreign-key'
import type {DatabaseOperation,OperationResult,SqlRow} from '../../shared/types'
const props=defineProps<{references:ForeignKeyReference[];field:string;run:(operation:DatabaseOperation)=>Promise<OperationResult|null>;busy:boolean;canSelectReference:(reference:ForeignKeyReference)=>boolean}>()
const emit=defineEmits<{choose:[reference:ForeignKeyReference,row:SqlRow];close:[]}>()
const selectedRef=ref(0),reference=computed(()=>props.references[selectedRef.value]!)
const structure=ref<OperationResult>(),result=ref<OperationResult>(),loading=ref(false),error=ref('')
const search=ref(''),searchField=ref(''),sortField=ref(''),direction=ref<1|-1>(1),offset=ref(0),previous=ref<number[]>([]),selected=ref(-1),hidden=ref<string[]>([]),columnsOpen=ref(false)
let epoch=0
const selectable=computed(()=>!!reference.value&&props.canSelectReference(reference.value))
const columns=computed(()=>result.value?.columns||[])
const visible=computed(()=>columns.value.filter(f=>!hidden.value.includes(f)))
const fields=computed(()=>structure.value?.rows||[])
const name=(row:Record<string,string>)=>row.name||row.Field||''
const fieldType=(field:string)=>fields.value.find(r=>name(r)===field)?.type||''
const searchable=computed(()=>fields.value.map(name).filter(f=>f&&!/^(?:BLOB|TINYBLOB|MEDIUMBLOB|LONGBLOB|BINARY|VARBINARY|GEOMETRY|POINT|POLYGON|LINESTRING|BIT)\b/i.test(fieldType(f))))
function canChoose(index:number){if(!selectable.value)return false;try{const row=result.value?.rawRows?.[index];if(!row)return false;foreignKeyTuple(reference.value,row);return true}catch{return false}}
function choose(index:number){if(loading.value||props.busy||!canChoose(index))return;emit('choose',reference.value,result.value!.rawRows![index]!)}
async function load(position=0,reset=false){
 if(loading.value||props.busy||!reference.value)return
 loading.value=true;error.value='';selected.value=-1
 const current=reference.value,version=++epoch
 try{
  if(reset||!structure.value){
   const next=await props.run({action:'mysql.structure',database:current.database,entity:current.entity})
   if(version!==epoch)return
   if(!next)throw Error('无法读取关联表')
   structure.value=next;searchField.value=current.parentColumns[0]||searchable.value[0]||'';sortField.value=current.parentColumns[0]||'';hidden.value=[];search.value='';previous.value=[]
  }
  const filter=foreignKeyFilter(current,searchField.value,search.value,fieldType(searchField.value),sortField.value,direction.value)
  const next=await props.run({action:'mysql.browse',database:current.database,entity:current.entity,filter,offset:position,limit:100})
  if(version!==epoch)return
  if(!next)throw Error('无法读取关联表')
  result.value=next;offset.value=position
 }catch(e){error.value=e instanceof Error?e.message:String(e);result.value=undefined}
 finally{if(version===epoch)loading.value=false}
}
function refresh(){previous.value=[];void load(0)}
async function nextPage(){const next=result.value?.nextOffset;if(next===undefined)return;previous.value=[...previous.value,offset.value];await load(next)}
async function prevPage(){if(!previous.value.length)return;const next=previous.value.at(-1)!;previous.value=previous.value.slice(0,-1);await load(next)}
watch(selectedRef,()=>{structure.value=undefined;result.value=undefined;direction.value=1;void load(0,true)})
onMounted(()=>void load(0,true))
onBeforeUnmount(()=>{epoch++})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!loading&&!busy&&emit('close')"><section class="dialog foreign-key-dialog" role="dialog" :aria-label="t('选择外键关联值')">
  <header class="dialog-header"><div><h2>{{t('选择外键关联值')}} · {{field}}</h2><span class="muted-text">{{reference.database}}.{{reference.entity}} · {{reference.columns.join(', ')}} → {{reference.parentColumns.join(', ')}}</span></div><button class="icon-button" :aria-label="t('关闭')" :disabled="loading||busy" @click="emit('close')">×</button></header>
  <div class="editor-toolbar fk-toolbar"><select v-if="references.length>1" v-model.number="selectedRef" :aria-label="t('外键')" :disabled="loading||busy"><option v-for="(fk,i) in references" :key="fk.name" :value="i">{{fk.name}}</option></select>
   <select v-model="searchField" :aria-label="t('筛选字段')" :disabled="loading||busy"><option v-for="f in searchable" :key="f">{{f}}</option></select><input v-model="search" :aria-label="t('搜索关联记录')" :placeholder="t('搜索关联记录')" :disabled="loading||busy" @keydown.enter.prevent="refresh"/><button class="btn secondary small" :disabled="loading||busy" @click="refresh">{{t('查询')}}</button>
   <button class="btn secondary small" :disabled="loading||busy" @click="search='';refresh()">{{t('刷新')}}</button><button class="btn secondary small" @click="columnsOpen=!columnsOpen">{{t('列管理')}}</button><span class="toolbar-spacer"/><select v-model="sortField" :aria-label="t('排序字段')" :disabled="loading||busy" @change="refresh"><option v-for="f in columns" :key="f">{{f}}</option></select><select v-model.number="direction" :aria-label="t('排序方式')" :disabled="loading||busy" @change="refresh"><option :value="1">{{t('升序')}}</option><option :value="-1">{{t('降序')}}</option></select>
  </div>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="loading" class="compact-help">{{t('正在执行')}}</p>
  <div class="fk-body"><aside v-if="columnsOpen" class="fk-columns"><label v-for="f in columns" :key="f" class="inline-field"><input type="checkbox" :checked="!hidden.includes(f)" :disabled="reference.parentColumns.includes(f)" @change="hidden=hidden.includes(f)?hidden.filter(v=>v!==f):[...hidden,f]"/>{{f}}</label></aside>
  <div class="fk-grid"><table class="data-table"><thead><tr><th v-for="f in visible" :key="f" :title="f">{{reference.parentColumns.includes(f)?'◆ ':''}}{{f}}</th></tr></thead><tbody><tr v-for="(row,i) in result?.rows||[]" :key="i" :class="{selected:i===selected}" :data-fk-row="i" @click="selected=i" @dblclick="choose(i)"><td v-for="f in visible" :key="f" :title="row[f]">{{row[f]}}</td></tr></tbody></table><p v-if="!loading&&!result?.rows.length" class="compact-help">{{t('暂无记录')}}</p></div></div>
  <footer class="dialog-footer"><span class="muted-text">{{result?.rows.length?offset+1:0}}–{{offset+(result?.rows.length||0)}} · {{t(selectable?'选择后仅暂存关联字段，不直接写入。':'当前仅可预览关联记录。')}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="loading||busy||!previous.length" @click="prevPage">{{t('上一页')}}</button><button class="btn secondary small" :disabled="loading||busy||result?.nextOffset===undefined" @click="nextPage">{{t('下一页')}}</button><button class="btn secondary" :disabled="loading||busy" @click="emit('close')">{{t('取消')}}</button><button class="btn primary" :disabled="loading||busy||!canChoose(selected)" @click="choose(selected)">{{t('选择关联记录')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.foreign-key-dialog{width:min(1000px,94vw);height:min(640px,86vh);display:flex;flex-direction:column}.fk-toolbar{flex-wrap:wrap}.fk-body{display:flex;flex:1;min-height:0;overflow:hidden}.fk-columns{flex:0 0 190px;overflow:auto;padding:8px;border-inline-end:1px solid var(--border)}.fk-columns label{display:flex;gap:5px;padding:4px}.fk-grid{flex:1;overflow:auto;min-width:0}.fk-grid table{width:max-content;min-width:100%}.fk-grid td{max-width:250px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style>
