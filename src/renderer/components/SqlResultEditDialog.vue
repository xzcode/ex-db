<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import {sqlResultFields,prepareSqlResultEdit} from '../../shared/sql-result-edit'
import type {DatabaseKind,OperationResult,SqlGridEdit} from '../../shared/types'
const props=defineProps<{result:OperationResult;structure:OperationResult;kind:DatabaseKind;index:number;target:string;busy:boolean;error:string}>()
const emit=defineEmits<{save:[edit:SqlGridEdit];close:[]}>()
const fields=sqlResultFields(props.result,props.structure,props.kind,props.index)
const values=ref(Object.fromEntries(fields.map(f=>[f.field,f.text]))),localError=ref('')
const dialog=ref<HTMLElement>(),submitted=ref('')
const changedCount=computed(()=>fields.filter(f=>values.value[f.field]!==f.text).length)
const changed=computed(()=>changedCount.value>0),fingerprint=computed(()=>JSON.stringify(values.value))
const serverError=computed(()=>submitted.value===fingerprint.value?props.error:'')
watch(fingerprint,()=>{localError.value=''},{flush:'sync'})
useDialogFocus(dialog,()=>dialog.value?.querySelector<HTMLElement>('[data-record-value]:not(:disabled)')||undefined)
function close(){if(!props.busy&&(!changed.value||window.confirm(t('关闭将放弃尚未保存的记录修改。'))))emit('close')}
function dialogKey(event:KeyboardEvent){if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing){event.preventDefault();event.stopPropagation();close()}}
function save(){
 if(props.busy||!changed.value)return
 localError.value=''
 try{const edit=prepareSqlResultEdit(props.result,props.structure,props.kind,props.index,values.value);if(edit){submitted.value=fingerprint.value;emit('save',edit)}}catch(e){localError.value=displayOperationError(e)}
}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop"><section ref="dialog" class="dialog sql-result-edit-dialog" role="dialog" aria-modal="true" :aria-busy="busy" :aria-label="t('编辑查询记录')" @keydown="dialogKey">
  <header class="dialog-header sql-record-header"><span class="sql-record-icon"><UiIcon name="edit"/></span><div class="sql-record-heading"><h2>{{t('编辑查询记录')}}</h2><span class="sql-record-target" :title="target">{{target}}</span></div><UiToolButton icon="close" compact :label="t('关闭')" :disabled="busy" @click="close"/></header>
  <p class="compact-help sql-record-note"><UiIcon name="lock"/><span>{{t('仅修改完整单表结果中的可编辑字段；保存时核对完整原始记录。')}}</span></p>
  <div class="sql-record-columns" aria-hidden="true"><span>{{t('字段')}}</span><span>{{t('字段值')}}</span></div>
  <div class="sql-result-fields">
   <label v-for="field in fields" :key="field.field" class="field sql-record-field" :class="{'has-changes':values[field.field]!==field.text}"><span class="sql-record-field-name"><span :title="field.field">{{field.field}}</span><small :title="field.type">{{field.type}}</small></span><textarea v-if="field.text.length>180||/TEXT|JSON/i.test(field.type)" v-model="values[field.field]" data-record-value :aria-label="field.field" rows="3" :disabled="busy" spellcheck="false"/><input v-else v-model="values[field.field]" data-record-value :aria-label="field.field" :disabled="busy" spellcheck="false"/></label>
  </div>
  <p v-if="localError||serverError" class="inline-message error" role="alert">{{localize(localError||serverError)}}</p>
  <footer class="dialog-footer sql-record-footer"><span class="sql-record-status" role="status"><UiIcon :name="busy?'history':changed?'edit':'check'"/>{{t(busy?'处理中…':changed?'未保存修改':'暂无待保存修改')}}<strong v-if="changedCount">{{changedCount}}</strong></span><UiToolButton icon="close" :label="t('取消')" :disabled="busy" @click="close"/><UiToolButton icon="save" variant="primary" :label="t('保存修改')" :disabled="busy||!changed" @click="save"/></footer>
 </section></div></Teleport>
</template>
<style scoped>
.sql-result-edit-dialog{width:min(850px,92vw);max-height:85vh;display:flex;flex-direction:column;overflow:hidden;container-type:inline-size;container-name:record-editor}
.sql-record-header{gap:11px;padding:12px 15px;background:var(--panel)}
.sql-record-icon{width:33px;height:33px;display:grid;place-items:center;flex:none;background:var(--toolbar-bg);border:1px solid var(--border);border-radius:4px;color:var(--accent)}
.sql-record-heading{display:flex;flex:1;min-width:0;flex-direction:column;gap:4px}
.sql-record-heading h2{font-size:14px;line-height:19px;margin:0}
.sql-record-target{min-width:0;font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.sql-record-note{display:flex;align-items:flex-start;gap:7px;padding:9px 15px;margin:0;border-bottom:1px solid var(--border);background:var(--toolbar-bg);font-size:11px;line-height:18px;color:var(--muted)}
.sql-record-note>.ui-icon{width:14px;height:14px;margin-top:2px}
.sql-record-columns{display:grid;grid-template-columns:minmax(130px,1fr) minmax(180px,2.1fr);gap:14px;padding:7px 17px;color:var(--muted);font-size:11px;line-height:17px;background:var(--toolbar-bg);border-bottom:1px solid var(--border)}
.sql-result-fields{overflow:auto;min-height:0;flex:1;padding:0 15px 9px;display:flex;flex-direction:column}
.sql-record-field{display:grid;grid-template-columns:minmax(130px,1fr) minmax(180px,2.1fr);align-items:start;gap:14px;padding:10px 2px;border-bottom:1px solid var(--border-soft);margin:0}
.sql-record-field-name{display:flex;flex-direction:column;gap:4px;min-width:0;padding-block:3px;font-size:12px;line-height:17px}
.sql-record-field-name>span,.sql-record-field-name small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sql-record-field-name small{display:block;color:var(--muted);font:10px/15px ui-monospace,monospace}
.has-changes .sql-record-field-name>span{color:var(--accent)}
.sql-record-field textarea,.sql-record-field input{width:100%;min-width:0;font:12px/18px ui-monospace,monospace;padding:6px 8px}
.sql-record-field textarea{resize:vertical;min-height:75px;max-height:230px}
.has-changes input,.has-changes textarea{border-inline-start:2px solid var(--accent)}
.sql-record-footer{min-height:50px;padding:9px 13px;gap:7px;background:var(--toolbar-bg)}
.sql-record-status{display:flex;align-items:center;gap:6px;margin-inline-end:auto;color:var(--muted);font-size:11px}
.sql-record-status>.ui-icon{width:14px;height:14px}
.sql-record-status strong{padding:1px 5px;border-radius:3px;background:var(--selected);color:var(--accent);font-size:10px}
.sql-result-edit-dialog>.inline-message{margin:0;max-height:110px;overflow:auto;flex:none;padding:8px 14px}
@container record-editor (max-width:530px){.sql-record-header{padding:10px}.sql-record-note{padding:8px 11px}.sql-record-columns{display:none}.sql-result-fields{padding-inline:10px}.sql-record-field{grid-template-columns:minmax(0,1fr);gap:5px;padding-block:9px}.sql-record-field-name{flex-direction:row;align-items:center;justify-content:space-between;gap:10px}.sql-record-field-name small{max-width:45%}.sql-record-footer{padding-inline:10px}}
@container record-editor (max-width:370px){.sql-record-footer{flex-wrap:wrap}.sql-record-status{flex-basis:100%;min-height:18px}}
</style>
