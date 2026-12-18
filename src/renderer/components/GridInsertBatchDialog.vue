<script setup lang="ts">
import {computed,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError,isConfirmationCancelled} from '../../shared/confirmation-cancel'
import {INSERT_BATCH_LIMIT,cloneInsertFields,duplicateNewDraft,prepareInsertBatch,type PreparedInsertBatch} from '../../shared/grid-insert-batch'
import {mongoGridTypes,mongoGridDefault,newMongoInsertField,type MongoGridType} from '../../shared/mongo-grid-draft'
import type {InsertField,InsertMode} from '../../shared/sql-insert-draft'
import type {DatabaseKind,OperationResult} from '../../shared/types'
import {sqlBinarySpec,sqlBinaryDraftText} from '../../shared/sql-binary'
import {sqlChoiceSpec} from '../../shared/sql-choice'
import {isExtendedSql} from '../../shared/extended-sql'
import {nativeSqlScalarType} from '../../shared/extended-sql-values'
import FieldValueDialog from './FieldValueDialog.vue'
const props=defineProps<{kind:DatabaseKind;target:string;initial:InsertField[][];template:InsertField[];keys:string[];busy:boolean;active:boolean;submit:(batch:PreparedInsertBatch)=>Promise<OperationResult|null>}>()
const emit=defineEmits<{close:[attempted:boolean]}>()
const drafts=ref(props.initial.map(cloneInsertFields)),selected=ref(0),review=ref<PreparedInsertBatch>(),attempted=ref(false),error=ref(''),result=ref<OperationResult>(),newField=ref(''),running=ref(false)
const locked=computed(()=>props.busy||running.value||attempted.value)
const mongo=computed(()=>props.kind==='mongodb')
const originalDrafts=JSON.stringify(props.initial)
const fields=computed(()=>drafts.value[selected.value]||[])
const fieldEditor=ref<{field:InsertField;value:string;type:string;sqlBinary:boolean;mongo:boolean}>()
const modeLabels={default:'DEFAULT / 省略',value:'值',null:'NULL'}
const bytes=computed(()=>review.value?new TextEncoder().encode(JSON.stringify(review.value)).length:0)
function changed(){review.value=undefined;error.value=''}
function add(copy=false){
 if(locked.value||drafts.value.length>=INSERT_BATCH_LIMIT)return
 drafts.value.push(copy?duplicateNewDraft(fields.value,props.kind,props.keys):cloneInsertFields(props.template))
 selected.value=drafts.value.length-1;changed()
}
function remove(){
 if(locked.value||drafts.value.length<=1)return
 drafts.value.splice(selected.value,1);selected.value=Math.min(selected.value,drafts.value.length-1);changed()
}
function setMode(field:InsertField,mode:InsertMode){
 if(locked.value||field.generated||mode==='null'&&!field.nullable)return
 field.mode=mode
 if(mode==='value'&&sqlBinarySpec(field.type)&&!field.text)field.text=sqlBinaryDraftText('')
 changed()
}
function setType(field:InsertField,type:MongoGridType){if(locked.value)return;field.type=field.bsonType=type;field.mode=type==='Null'?'null':'value';field.text=mongoGridDefault(type);changed()}
function addField(){if(locked.value||!mongo.value)return;try{const name=newField.value.trim();if(fields.value.length>=500||fields.value.some(f=>f.name===name))throw Error('GRID_INSERT: 新增草稿或原始记录不完整');fields.value.push(newMongoInsertField(name));newField.value='';changed()}catch(e){error.value=displayOperationError(e)}}
function acceptsValue(field:InsertField){return !isExtendedSql(props.kind)||nativeSqlScalarType(props.kind,field.type)}
function openField(field:InsertField){
 if(locked.value||field.generated||!acceptsValue(field))return
 const binary=!!sqlBinarySpec(field.type)&&!mongo.value&&!isExtendedSql(props.kind)
 // BSON editors use canonical EJSON; the type selector remains the main input.
 if(mongo.value&&field.bsonType!=='EJSON')return
 fieldEditor.value={field,value:binary?(field.mode==='null'?'null':field.text||sqlBinaryDraftText('')):field.text,type:mongo.value?'EJSON':field.type,sqlBinary:binary,mongo:mongo.value}
}
function stageField(text:string,format:'ejson'|'extended'|'null'){const editor=fieldEditor.value;if(!editor||locked.value)return;editor.field.mode=format==='null'||editor.sqlBinary&&text==='null'?'null':'value';editor.field.text=editor.field.mode==='null'?'':text;fieldEditor.value=undefined;changed()}
function prepare(){
 if(locked.value)return
 try{review.value=prepareInsertBatch(drafts.value,props.kind);error.value=''}catch(e){error.value=displayOperationError(e)}
}
async function save(){
 if(locked.value||!review.value)return
 const request=JSON.parse(JSON.stringify(review.value)) as PreparedInsertBatch
 running.value=true;attempted.value=true;error.value=''
 try{result.value=await props.submit(request)||undefined;if(!result.value)error.value='GRID_INSERT: 新增结果未确认，请刷新核对';else if(result.value.gridBatch?.failed)error.value=result.value.gridBatch.error||'GRID_INSERT: 新增结果未确认，请刷新核对'}
 catch(e){if(isConfirmationCancelled(e)){attempted.value=false;error.value=''}else error.value=displayOperationError(e)}
 finally{running.value=false}
}
function close(){if(!props.busy&&!running.value&&!fieldEditor.value&&(attempted.value||JSON.stringify(drafts.value)===originalDrafts||window.confirm(t('关闭将放弃尚未提交的新增草稿。'))))emit('close',attempted.value)}
</script>
<template>
 <Teleport to="body"><div v-show="active&&!fieldEditor" class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog grid-insert-batch" role="dialog" aria-modal="true" :aria-label="t('批量新增记录')">
  <header class="dialog-header"><div><span class="eyebrow">{{target}}</span><h2>{{t('批量新增记录')}} · {{drafts.length}}</h2></div><button class="icon-button" :disabled="busy||running" :aria-label="t('关闭')" @click="close">×</button></header>
  <p class="compact-help">{{t('每条草稿独立设置值、NULL 或省略字段；复制时重置主键和自动生成字段。')}}</p>
  <div class="editor-toolbar"><button class="btn secondary small" :disabled="locked||drafts.length>=INSERT_BATCH_LIMIT" @click="add()">＋ {{t('新增空白行')}}</button><button class="btn secondary small" :disabled="locked||drafts.length>=INSERT_BATCH_LIMIT" @click="add(true)">{{t('复制当前草稿')}}</button><button class="btn danger-text small" :disabled="locked||drafts.length<=1" @click="remove">{{t('移除草稿')}}</button><span class="toolbar-spacer"/><span>{{t('当前草稿')}} {{selected+1}} / {{drafts.length}}</span></div>
  <div v-if="error" class="inline-message error" role="alert">{{localize(error)}}</div>
  <div class="insert-batch-body">
   <aside class="insert-batch-rows"><button v-for="(row,i) in drafts" :key="i" class="insert-batch-row" :class="{selected:selected===i}" :aria-pressed="selected===i" @click="selected=i"><strong>#{{i+1}}</strong><span>{{row.filter(f=>f.mode!=='default').length}} {{t('已设置字段')}}</span></button></aside>
   <div class="insert-batch-fields"><div v-if="mongo" class="editor-toolbar"><input v-model="newField" :aria-label="t('字段名称')" :disabled="locked" @keydown.enter.prevent="addField"/><button class="btn secondary small" :disabled="locked||!newField.trim()" @click="addField">{{t('新增字段')}}</button></div>
    <table><thead><tr><th>{{t('字段名称')}}</th><th>{{t('类型')}}</th><th>{{t('值模式')}}</th><th>{{t('字段值')}}</th></tr></thead><tbody><tr v-for="field in fields" :key="field.name"><td>{{field.name}} <span v-if="field.required" class="required">*</span><span v-if="field.generated" class="muted-text"> · {{t('生成列')}}</span></td><td><select v-if="mongo" :value="field.bsonType" :aria-label="field.name+' BSON'" :disabled="locked" @change="setType(field,($event.target as HTMLSelectElement).value as MongoGridType)"><option v-for="type in mongoGridTypes" :key="type">{{type}}</option></select><span v-else>{{field.type}}</span></td><td><select :value="field.mode" :aria-label="field.name+' '+t('值模式')" :disabled="locked||field.generated" @change="setMode(field,($event.target as HTMLSelectElement).value as InsertMode)"><option v-for="(label,mode) in modeLabels" :key="mode" :value="mode" :disabled="mode==='null'&&!field.nullable||mode==='value'&&!acceptsValue(field)">{{t(label)}}</option></select></td><td><div v-if="field.mode==='value'" class="insert-batch-value"><select v-if="!mongo&&sqlChoiceSpec(field.type)?.kind==='enum'" v-model="field.text" :aria-label="field.name+' '+t('字段值')" :disabled="locked" @change="changed"><option v-for="choice in sqlChoiceSpec(field.type)?.options" :key="choice" :value="choice">{{choice===''?t('空字符串'):choice}}</option></select><textarea v-else v-model="field.text" :aria-label="field.name+' '+t('字段值')" :disabled="locked" rows="1" spellcheck="false" @input="changed"/><button v-if="!mongo||field.bsonType==='EJSON'" class="btn secondary small" :aria-label="field.name+' '+t('字段编辑器')" :disabled="locked" @click="openField(field)">…</button></div><span v-else class="muted-text" :title="!acceptsValue(field)?t('此字段类型请使用 SQL 编辑器'):undefined">{{field.mode==='null'?'NULL':field.defaultValue??(field.automatic?t('自动生成'):t('DEFAULT / 省略'))}}</span></td></tr></tbody></table>
   </div>
  </div>
  <details v-if="review" class="insert-batch-review" open><summary>{{t('新增参数预览')}} · {{bytes}} bytes</summary><pre>{{JSON.stringify(review,null,2)}}</pre></details>
  <p v-if="attempted" class="compact-help">{{t('本次操作不会自动重试；关闭后刷新数据。')}} <template v-if="result">{{t('已保存 {0} 条记录',[result.affectedRows??result.gridBatch?.completed??0])}}</template></p>
  <footer class="dialog-footer"><span class="muted-text">{{t('单批最多 100 行和 2 MiB')}} · {{mongo?t('MongoDB 按顺序插入，可能部分成功。'):t('关系库批量新增使用事务保护。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy||running" @click="close">{{t(attempted?'关闭':'取消')}}</button><button v-if="!attempted" class="btn secondary" :disabled="locked" @click="prepare">{{t('校验并预览')}}</button><button v-if="!attempted" class="btn primary" :disabled="locked||!review" @click="save">{{t('审阅并新增')}}</button></footer>
 </section></div></Teleport>
 <FieldValueDialog v-if="fieldEditor&&active" :field="fieldEditor.field.name" :type="fieldEditor.type" :value="fieldEditor.value" :mongo="fieldEditor.mongo" :database-kind="kind" :editable="!locked" :exact="true" :sql-binary="fieldEditor.sqlBinary" :nullable="fieldEditor.field.nullable" @stage="stageField" @close="fieldEditor=undefined"/>
</template>
<style scoped>
.grid-insert-batch{width:min(1120px,96vw);height:min(850px,92vh);display:flex;flex-direction:column;overflow:hidden}.insert-batch-body{display:flex;flex:1;min-height:0;overflow:hidden}.insert-batch-rows{width:140px;flex:none;border-inline-end:1px solid var(--border);overflow:auto}.insert-batch-row{display:flex;width:100%;justify-content:space-between;align-items:center;gap:6px;padding:9px 8px;background:transparent;color:inherit;border:0;border-bottom:1px solid var(--border);cursor:pointer}.insert-batch-row.selected{background:var(--selected)}.insert-batch-row span{font-size:11px;color:var(--muted)}.insert-batch-fields{flex:1;min-width:0;overflow:auto}.insert-batch-fields table{width:100%;border-collapse:collapse;font-size:12px}.insert-batch-fields th,.insert-batch-fields td{border-bottom:1px solid var(--border);padding:5px 8px;text-align:left;vertical-align:middle;overflow-wrap:anywhere}.insert-batch-fields th{position:sticky;top:0;background:var(--toolbar-bg)}.insert-batch-fields td:last-child{width:42%}.insert-batch-value{display:flex;gap:5px;align-items:center}.insert-batch-value textarea,.insert-batch-value select{flex:1;min-width:0;width:100%;resize:vertical}.insert-batch-review{max-height:180px;overflow:auto;margin:6px 12px}.insert-batch-review pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12px ui-monospace,monospace;user-select:text}.required{color:var(--danger,#d33)}
</style>
