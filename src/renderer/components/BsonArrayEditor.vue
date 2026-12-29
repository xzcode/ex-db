<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {parseTreeValue,editBsonArray,leafType,type ArrayChange} from '../../shared/bson-tree-edit'
const props=defineProps<{modelValue:string;readonly:boolean}>()
const emit=defineEmits<{'update:modelValue':[string]}>()
const rows=computed(()=>{try{const a=parseTreeValue(props.modelValue);return Array.isArray(a)?a:[]}catch{return []}})
const valid=computed(()=>{try{return Array.isArray(parseTreeValue(props.modelValue))}catch{return false}})
const selected=ref(-1),mode=ref<'add'|'set'>(),text=ref(''),initialText=ref(''),error=ref(''),page=ref(0)
const visible=computed(()=>rows.value.slice(page.value*100,page.value*100+100))
const pendingChanges=computed(()=>!!mode.value&&text.value!==initialText.value)
async function finishNavigation(){if(!commitPending())return false;await nextTick();return true}
async function select(index:number){if(index===selected.value)return true;if(!await finishNavigation())return false;selected.value=index;mode.value=undefined;error.value='';return true}
async function edit(index:number){if(await select(index))await start('set')}
async function changePage(next:number){if(!await finishNavigation())return;page.value=Math.max(0,Math.min(next,Math.ceil(rows.value.length/100)-1));selected.value=-1;mode.value=undefined;error.value=''}
async function start(next:'add'|'set'){if(props.readonly||!valid.value||mode.value===next||next==='set'&&selected.value<0)return;if(!await finishNavigation()||props.readonly||!valid.value||next==='set'&&selected.value<0)return;mode.value=next;text.value=next==='add'?'null':JSON.stringify(rows.value[selected.value],null,2);initialText.value=text.value;error.value=''}
function change(request:ArrayChange){
 if(props.readonly||!valid.value)return
 try{emit('update:modelValue',editBsonArray(props.modelValue,request));error.value='';mode.value=undefined
  if(request.action==='add'){selected.value=rows.value.length;page.value=Math.floor(selected.value/100)}
  else if(request.action==='move'){selected.value=request.index+request.delta;page.value=Math.floor(selected.value/100)}
  else if(request.action==='remove'){selected.value=Math.min(request.index,rows.value.length-2);page.value=Math.max(0,Math.floor(selected.value/100))}
 }catch(e){error.value=displayOperationError(e)}
}
function apply(){if(mode.value==='add')change({action:'add',value:text.value});else if(mode.value==='set')change({action:'set',index:selected.value,value:text.value})}
function commitPending(){if(!pendingChanges.value)return true;if(props.readonly)return false;apply();return !mode.value}
defineExpose({pendingChanges,commitPending})
watch(()=>props.readonly,v=>{if(v)mode.value=undefined})
watch(()=>rows.value.length,n=>{if(selected.value>=n)selected.value=-1;page.value=Math.max(0,Math.min(page.value,Math.ceil(n/100)-1))})
</script>
<template>
 <section class="bson-array-editor">
  <div class="editor-toolbar">
   <button class="btn secondary small" :disabled="readonly||!valid" @click="start('add')">{{t('新增元素')}}</button>
   <button class="btn secondary small" :disabled="readonly||selected<0" @click="start('set')">{{t('修改元素')}}</button>
   <button class="btn secondary small danger-text" :disabled="readonly||selected<0||!!mode" @click="change({action:'remove',index:selected})">{{t('删除元素')}}</button>
   <button class="btn secondary small" :disabled="readonly||selected<=0||!!mode" @click="change({action:'move',index:selected,delta:-1})">{{t('上移')}}</button>
   <button class="btn secondary small" :disabled="readonly||selected<0||selected>=rows.length-1||!!mode" @click="change({action:'move',index:selected,delta:1})">{{t('下移')}}</button>
   <span class="toolbar-spacer"/><span class="muted-text">{{rows.length}} {{t('个元素')}}</span>
  </div>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
  <div v-if="mode" class="array-edit-form"><label class="field">{{t('字段值')}}<textarea v-model="text" :aria-label="t('元素值')" rows="4" spellcheck="false"/></label><div class="editor-toolbar"><span class="muted-text">{{t('支持 BSON 构造语法和 EJSON。修改仅暂存在编辑器中。')}}</span><button class="btn secondary small" @click="mode=undefined">{{t('取消')}}</button><button class="btn primary small" @click="apply">{{t('暂存修改')}}</button></div></div>
  <div class="array-scroll"><table class="data-table"><thead><tr><th>#</th><th>{{t('类型')}}</th><th>{{t('字段值')}}</th></tr></thead><tbody>
   <tr v-for="(item,i) in visible" :key="page*100+i" :data-array-index="page*100+i" :class="{selected:selected===page*100+i}" @click="select(page*100+i)" @dblclick="edit(page*100+i)"><td>{{page*100+i}}</td><td>{{leafType(item)}}</td><td :title="JSON.stringify(item)">{{JSON.stringify(item)}}</td></tr>
  </tbody></table><p v-if="!rows.length" class="compact-help">{{t(valid?'暂无记录':'无法解析文档，请查看原始 EJSON。')}}</p></div>
  <div v-if="rows.length>100" class="editor-toolbar"><button class="btn secondary small" :disabled="page===0" @click="changePage(page-1)">{{t('上一页')}}</button><span>{{page+1}} / {{Math.ceil(rows.length/100)}}</span><button class="btn secondary small" :disabled="(page+1)*100>=rows.length" @click="changePage(page+1)">{{t('下一页')}}</button></div>
 </section>
</template>
<style scoped>.bson-array-editor{display:flex;flex-direction:column;min-height:0;height:100%;overflow:hidden}.array-scroll{flex:1;min-height:0;overflow:auto}.array-scroll .data-table{table-layout:fixed;width:100%}.array-scroll th:first-child{width:64px}.array-scroll th:nth-child(2){width:130px}.array-scroll td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.array-edit-form{flex:none;padding:8px 12px}.array-edit-form textarea{width:100%;font:12px monospace;resize:vertical;max-height:150px}</style>
