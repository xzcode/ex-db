<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,nextTick,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import BsonArrayEditor from './BsonArrayEditor.vue'
import {treeNodes,editBsonTree,type TreeChange} from '../../shared/bson-tree-edit'
const props=defineProps<{modelValue:string;readonly:boolean;rootField?:string}>()
const emit=defineEmits<{'update:modelValue':[string]}>()
const expanded=ref(new Set(['[]',...(props.rootField?[JSON.stringify([props.rootField])]:[])])),selected=ref<string[]>(props.rootField?[props.rootField]:[])
const error=ref(''),mode=ref<'set'|'add'|'rename'|'array'>(),name=ref(''),value=ref('')
const initialName=ref(''),initialValue=ref(''),arrayEditor=ref<InstanceType<typeof BsonArrayEditor>>()
const rows=computed(()=>{try{return treeNodes(props.modelValue,expanded.value).filter(r=>!props.rootField||r.path[0]===props.rootField)}catch{return []}})
const current=computed(()=>rows.value.find(r=>JSON.stringify(r.path)===JSON.stringify(selected.value)))
const writable=computed(()=>!!current.value&&!props.readonly&&selected.value[0]!=='_id')
const parent=computed(()=>rows.value.find(r=>JSON.stringify(r.path)===JSON.stringify(selected.value.slice(0,-1))))
const canDelete=computed(()=>writable.value&&selected.value.length>(props.rootField?1:0))
const pendingChanges=computed(()=>!!mode.value&&(name.value!==initialName.value||value.value!==initialValue.value||mode.value==='array'&&!!arrayEditor.value?.pendingChanges))
async function finishNavigation(){if(!commitPending())return false;await nextTick();return true}
async function select(path:string[]){if(JSON.stringify(path)===JSON.stringify(selected.value))return true;if(!await finishNavigation())return false;selected.value=path;mode.value=undefined;error.value='';return true}
async function edit(path:string[]){if(await select(path)&&path.length)await start('set')}
function toggle(path:string[]){const next=new Set(expanded.value),id=JSON.stringify(path);if(next.has(id))next.delete(id);else next.add(id);expanded.value=next}
async function start(next:'set'|'add'|'rename'|'array'){
 if(!writable.value||!current.value||mode.value===next)return
 if(!await finishNavigation()||!writable.value||!current.value)return
 mode.value=next;name.value=next==='rename'?current.value.key:'';value.value=next==='set'||next==='array'?JSON.stringify(current.value.value,null,2):'null';initialName.value=name.value;initialValue.value=value.value;error.value=''
}
async function showArray(){if(mode.value==='array'||!await finishNavigation()||current.value?.type!=='Array')return;mode.value='array';name.value=initialName.value='';value.value=initialValue.value=JSON.stringify(current.value.value,null,2);error.value=''}
function closeArray(){if(pendingChanges.value&&!window.confirm(t('关闭将放弃尚未暂存的字段修改。')))return;mode.value=undefined}
function apply(change:TreeChange){
 if(!writable.value||props.rootField&&(change.path[0]!==props.rootField||change.path.length===1&&['remove','rename'].includes(change.action)))return
 try{const text=editBsonTree(props.modelValue,change);emit('update:modelValue',text);if(change.action==='add')expanded.value=new Set([...expanded.value,JSON.stringify(change.path)]);if(change.action==='remove'||change.action==='rename')selected.value=change.path.slice(0,-1);mode.value=undefined;error.value=''}catch(e){error.value=displayOperationError(e)}
}
function save(){if(mode.value==='array')apply({action:'set',path:selected.value,value:value.value});else if(mode.value==='add')apply({action:'add',path:selected.value,name:name.value,value:value.value});else if(mode.value==='rename')apply({action:'rename',path:selected.value,name:name.value});else if(mode.value==='set')apply({action:'set',path:selected.value,value:value.value})}
function commitPending(){
 if(mode.value==='array'&&arrayEditor.value&&!arrayEditor.value.commitPending())return false
 if(!pendingChanges.value){mode.value=undefined;return true}
 if(!writable.value)return false
 save();return !mode.value
}
defineExpose({pendingChanges,commitPending})
watch(()=>props.readonly,()=>{if(props.readonly)mode.value=undefined})
</script>
<template>
 <section class="bson-tree-editor">
  <div class="editor-toolbar">
   <button class="btn secondary small" :disabled="!writable||!current?.container" @click="start('add')">{{t('新增节点')}}</button>
   <button class="btn secondary small" :disabled="!writable||!selected.length" @click="start('set')">{{t('修改节点值')}}</button>
   <button class="btn secondary small" :disabled="!canDelete||parent?.type==='Array'" @click="start('rename')">{{t('重命名字段')}}</button>
   <button v-if="current?.type==='Array'" class="btn secondary small" :disabled="!current" @click="showArray">{{t('数组表格')}}</button>
   <button class="btn secondary small danger-text" :disabled="!canDelete||!!mode" @click="apply({action:'remove',path:selected})">{{t('删除节点')}}</button>
  </div>
  <div v-if="error" class="inline-message error" role="alert">{{localize(error)}}</div>
  <div v-if="mode==='array'" class="tree-array-pane"><BsonArrayEditor ref="arrayEditor" v-model="value" :readonly="!writable"/><div class="editor-toolbar"><span class="toolbar-spacer"/><button class="btn secondary small" @click="closeArray">{{t('关闭')}}</button><button v-if="writable" class="btn primary small" @click="commitPending">{{t('暂存修改')}}</button></div></div>
  <div v-else-if="mode" class="tree-edit-form">
   <label v-if="mode==='rename'||mode==='add'&&current?.type!=='Array'" class="field">{{t('字段')}}<input v-model="name" :aria-label="t('字段名称')"/></label>
   <label v-if="mode!=='rename'" class="field">{{t('字段值')}}<textarea v-model="value" rows="5" :aria-label="t('节点值')" spellcheck="false"/></label>
   <div class="editor-toolbar"><span class="muted-text">{{t('支持 BSON 构造语法和 EJSON。修改仅暂存在编辑器中。')}}</span><button class="btn secondary small" @click="mode=undefined">{{t('取消')}}</button><button class="btn primary small" @click="save">{{t('暂存修改')}}</button></div>
  </div>
  <div v-if="mode!=='array'" class="tree-edit-grid"><table class="data-table"><thead><tr><th>{{t('字段')}}</th><th>{{t('类型')}}</th><th>{{t('字段值')}}</th></tr></thead><tbody>
   <tr v-for="row in rows" :key="JSON.stringify(row.path)" :data-tree-path="JSON.stringify(row.path)" :class="{selected:JSON.stringify(selected)===JSON.stringify(row.path)}" @click="select(row.path)" @dblclick="edit(row.path)">
    <td><div class="tree-edit-name" :style="{paddingInlineStart:Math.min(row.depth,24)*16+'px'}"><button v-if="row.container" class="ghost-icon" :aria-expanded="expanded.has(JSON.stringify(row.path))" :aria-label="row.key" @click.stop="toggle(row.path)">{{expanded.has(JSON.stringify(row.path))?'⌄':'›'}}</button><span v-else class="tree-edit-spacer"/>{{row.key}}</div></td><td>{{row.type}}</td><td :title="JSON.stringify(row.value)">{{row.container?'('+Object.keys(row.value as object).length+')':JSON.stringify(row.value)}}</td>
   </tr>
  </tbody></table><p v-if="!rows.length" class="compact-help">{{t('无法解析文档，请查看原始 EJSON。')}}</p></div>
 </section>
</template>
<style scoped>.bson-tree-editor{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}.tree-array-pane{display:flex;flex:1;min-height:0;flex-direction:column}.tree-edit-grid{overflow:auto;flex:1;min-height:0}.tree-edit-grid table{table-layout:fixed;width:100%}.tree-edit-grid th:first-child{width:35%}.tree-edit-grid th:nth-child(2){width:120px}.tree-edit-grid td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tree-edit-name{display:flex;align-items:center;gap:6px}.tree-edit-spacer{width:24px;flex:none}.tree-edit-form{padding:8px 12px;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:6px;flex:none}.tree-edit-form textarea{width:100%;font:12px monospace;resize:vertical;min-height:55px;max-height:180px}</style>
