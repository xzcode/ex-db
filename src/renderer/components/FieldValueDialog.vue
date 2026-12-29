<script setup lang="ts">
import type {DatabaseKind} from '../../shared/types'
import {isExtendedSql} from '../../shared/extended-sql'
import {nativeSqlCellValue} from '../../shared/extended-sql-values'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {computed,onBeforeUnmount,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {useDialogFocus} from '../dialog-focus'
import CodeEditor from './CodeEditor.vue'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import SqlTemporalEditor from './SqlTemporalEditor.vue'
import BsonTreeEditor from './BsonTreeEditor.vue'
import BsonArrayEditor from './BsonArrayEditor.vue'
import SafeHtmlPreview from './SafeHtmlPreview.vue'
import {validateSqlEditValue} from '../../shared/sql-edit-validation'
import {sqlTemporalKind,validateSqlTemporal} from '../../shared/sql-temporal'
import {sqlChoiceSpec,validateSqlChoice} from '../../shared/sql-choice'
import {checkedBinary,binaryFromHex,binaryFromBytes,binaryHex,binaryImageUrl,type CellBinary} from '../../shared/cell-binary'
import {parseSqlBinaryDraft} from '../../shared/sql-binary'
import {leafType,parseTreeValue} from '../../shared/bson-tree-edit'
type Mode='text'|'json'|'hex'|'base64'|'temporal'|'tree'|'array'|'image'|'web'|'choice'
const props=defineProps<{field:string;type:string;value:string;editable:boolean;exact:boolean;mongo:boolean;databaseKind?:DatabaseKind;bsonType?:string;preferredMode?:Mode;sqlBinary?:boolean;nullable?:boolean;initialNull?:boolean}>()
const emit=defineEmits<{stage:[value:string,format:'ejson'|'extended'|'null'];close:[]}>()
const nativeSql=isExtendedSql(props.databaseKind)
const temporal=!props.mongo&&!nativeSql&&!!sqlTemporalKind(props.type)
const choice=props.mongo||nativeSql?undefined:sqlChoiceSpec(props.type)
const value=ref(props.value),error=ref(''),fileInput=ref<HTMLInputElement>(),textFileInput=ref<HTMLInputElement>(),loadingFile=ref(false),formatting=ref(false)
const dialog=ref<HTMLElement>(),treeEditor=ref<InstanceType<typeof BsonTreeEditor>>(),arrayEditor=ref<InstanceType<typeof BsonArrayEditor>>()
const busy=computed(()=>loadingFile.value||formatting.value),canEdit=computed(()=>props.editable&&props.exact)
let disposed=false,actionVersion=0
useDialogFocus(dialog,()=>dialog.value?.querySelector<HTMLElement>('.field-value-body [role="textbox"],.field-value-body textarea,.field-value-body input:not(:disabled)')||undefined)
onBeforeUnmount(()=>{disposed=true;actionVersion++})
const isEjson=computed(()=>props.mongo&&props.type==='EJSON')
const parsed=computed(()=>{try{return JSON.parse(value.value)}catch{return undefined}})
const binaryNull=computed(()=>props.sqlBinary&&parsed.value===null)
const sqlNull=ref(!props.mongo&&!props.sqlBinary&&props.initialNull===true)
watch(value,()=>{if(sqlNull.value)sqlNull.value=false},{flush:'sync'})
const nestedType=computed(()=>isEjson.value&&parsed.value!==undefined?(!props.editable&&props.bsonType?props.bsonType:leafType(parsed.value)):'')
const binary=computed<CellBinary|undefined>(()=>{try{
 const b=props.mongo&&nestedType.value==='Binary'&&(props.editable||props.bsonType==='Binary')?parsed.value?.$binary:!props.mongo?{base64:binaryNull.value?'':parsed.value?.$dbexBinary,subType:'00'}:undefined
 return b&&typeof b.base64==='string'?checkedBinary(b.base64,b.subType):undefined
}catch{return undefined}})
const imageUrl=computed(()=>binary.value?binaryImageUrl(binary.value):'')
const hexDraft=ref(binary.value?binaryHex(binary.value):'')
const hexInitial=ref(hexDraft.value)
const base64Draft=ref(binary.value?.base64||''),base64Initial=ref(base64Draft.value)
const textContent=computed({get:()=>isEjson.value&&typeof parsed.value==='string'?parsed.value:value.value,set:(text:string)=>{value.value=isEjson.value&&typeof parsed.value==='string'?JSON.stringify(text):text}})
const isText=computed(()=>!binary.value&&(!isEjson.value||typeof parsed.value==='string')&&!temporal&&!choice)
const treeValue=computed({get:()=>JSON.stringify({value:parsed.value},null,2),set:(text:string)=>{try{const obj=JSON.parse(text);if(Object.hasOwn(obj,'value'))value.value=JSON.stringify(obj.value,null,2)}catch(e){error.value=displayOperationError(e)}}})
const selection=computed(()=>choice?.kind==='set'&&value.value!==''?value.value.split(','):[])
const enumSelected=computed(()=>choice?.kind==='enum'&&choice.options.includes(value.value)?choice.options.indexOf(value.value):-1)
const mode=ref<Mode>(choice?'choice':temporal?'temporal':binary.value?'hex':props.preferredMode==='tree'&&nestedType.value==='Document'?'tree':props.preferredMode==='array'&&nestedType.value==='Array'?'array':isEjson.value||/^JSON\b/i.test(props.type)?'json':'text')
function setChoice(index:string){const i=Number(index);if(!busy.value&&canEdit.value&&choice&&Number.isInteger(i)&&i>=0&&i<choice.options.length)value.value=choice.options[i]!}
function toggleChoice(item:string,checked:boolean){if(!choice||!canEdit.value||busy.value)return;const next=new Set(selection.value);if(checked)next.add(item);else next.delete(item);value.value=choice.options.filter(v=>next.has(v)).join(',')}
function updateBinary(next:CellBinary){value.value=JSON.stringify(props.mongo?{$binary:next}:{$dbexBinary:next.base64},null,2);hexDraft.value=binaryHex(next);hexInitial.value=hexDraft.value;base64Draft.value=base64Initial.value=next.base64}
function flushHex(){
 if(mode.value==='hex'&&(props.mongo||props.sqlBinary)&&props.editable&&binary.value&&hexDraft.value!==hexInitial.value)updateBinary(binaryFromHex(hexDraft.value,binary.value.subType))
 if(mode.value==='base64'&&(props.mongo||props.sqlBinary)&&props.editable&&binary.value&&base64Draft.value!==base64Initial.value)updateBinary(checkedBinary(base64Draft.value,binary.value.subType))
}
function commitNested(){return mode.value==='tree'?treeEditor.value?.commitPending()!==false:mode.value==='array'?arrayEditor.value?.commitPending()!==false:true}
function changeMode(next:Mode){if(busy.value||!commitNested())return;try{flushHex();if(next==='hex'&&binary.value){hexDraft.value=binaryHex(binary.value);hexInitial.value=hexDraft.value}if(next==='base64'&&binary.value)base64Draft.value=base64Initial.value=binary.value.base64;mode.value=next;error.value=''}catch(e){error.value=displayOperationError(e)}}
const fingerprint=computed(()=>JSON.stringify([value.value,hexDraft.value,base64Draft.value,sqlNull.value,mode.value]))
watch(fingerprint,()=>{error.value=''},{flush:'sync'})
async function output(action:()=>Promise<unknown>){
 const version=++actionVersion,snapshot=fingerprint.value;error.value=''
 try{await action()}catch(e){if(!disposed&&version===actionVersion&&snapshot===fingerprint.value)error.value=displayOperationError(e)}
}
async function copy(){if(busy.value||!commitNested())return;const text=sqlNull.value?'NULL':mode.value==='hex'?hexDraft.value:mode.value==='base64'?base64Draft.value:mode.value==='text'?textContent.value:value.value;await output(()=>window.dbex.copyText(text))}
const textFileSupported=computed(()=>!sqlNull.value&&!binary.value&&!temporal&&!choice&&(mode.value==='text'||mode.value==='json'||mode.value==='tree'||mode.value==='array'||mode.value==='web'))
const fieldDirty=computed(()=>sqlNull.value!==(!props.mongo&&!props.sqlBinary&&props.initialNull===true)||value.value!==props.value||hexDraft.value!==hexInitial.value||base64Draft.value!==base64Initial.value||mode.value==='tree'&&!!treeEditor.value?.pendingChanges||mode.value==='array'&&!!arrayEditor.value?.pendingChanges)
const fieldBytes=computed(()=>{
 try{
  if(binary.value&&!binaryNull.value){
   if(mode.value==='hex'&&hexDraft.value!==hexInitial.value)return atob(binaryFromHex(hexDraft.value,binary.value.subType).base64).length
   if(mode.value==='base64'&&base64Draft.value!==base64Initial.value)return atob(checkedBinary(base64Draft.value,binary.value.subType).base64).length
   return atob(binary.value.base64).length
  }
  if(binaryNull.value||sqlNull.value)return 0
  return new TextEncoder().encode(isEjson.value&&typeof parsed.value==='string'?parsed.value:value.value).length
 }catch{return undefined}
})
function close(){
 if(busy.value)return
 if(canEdit.value&&fieldDirty.value&&!window.confirm(t('关闭将放弃尚未暂存的字段修改。')))return
 emit('close')
}
function dialogKey(event:KeyboardEvent){if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing){event.preventDefault();event.stopPropagation();close()}}
async function importText(event:Event){
 const input=event.target as HTMLInputElement,file=input.files?.[0];input.value=''
 if(!file||!canEdit.value||!textFileSupported.value||busy.value||!commitNested())return
 const version=++actionVersion
 loadingFile.value=true;error.value=''
 try{
  if(file.size>512*1024)throw Error('LIMIT_EXCEEDED: 字段文件最多 512 KiB')
  const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
  if(disposed||version!==actionVersion||!canEdit.value)return
  if(isEjson.value&&typeof parsed.value!=='string'){value.value=JSON.stringify(parseTreeValue(raw),null,2);mode.value='json'}
  else if(/^JSON\b/i.test(props.type)){JSON.parse(raw);value.value=raw;mode.value='json'}
  else {validateScalar(raw);textContent.value=raw;mode.value='text'}
 }catch(e){if(!disposed&&version===actionVersion)error.value=displayOperationError(e)}finally{if(version===actionVersion)loadingFile.value=false}
}
async function exportText(){
 if(!props.exact||!textFileSupported.value||busy.value||!commitNested())return
 try{
  const structured=isEjson.value&&typeof parsed.value!=='string'||/^JSON\b/i.test(props.type)
  const text=structured?value.value:textContent.value
  if(structured)JSON.parse(text)
  await output(()=>window.dbex.exportFile(structured?'field-value.json':'field-value.txt',text,structured?'json':'text'))
 }catch(e){error.value=displayOperationError(e)}
}
async function format(){
 if(!canEdit.value||busy.value)return
 const version=++actionVersion;formatting.value=true;error.value=''
 try{
  let source=value.value
  // Keep numeric/string tokens intact: parsing and serializing SQL JSON or
  // DECIMAL text would silently round values before the write validator sees them.
  if(isEjson.value){const canonical=parseTreeValue(source);try{JSON.parse(source)}catch{source=JSON.stringify(canonical)}}
  else JSON.parse(source)
  const [{format:pretty},babel,estree]=await Promise.all([import('prettier/standalone'),import('prettier/plugins/babel'),import('prettier/plugins/estree')])
  const formatted=await pretty(source,{parser:'json',plugins:[babel.default,estree.default],tabWidth:2})
  if(!disposed&&version===actionVersion&&canEdit.value)value.value=formatted.trimEnd()
 }catch{if(!disposed&&version===actionVersion)error.value='格式无效，请检查 JSON / BSON / SQL 输入'}
 finally{if(version===actionVersion)formatting.value=false}
}
async function importBinary(event:Event){
 const input=event.target as HTMLInputElement,file=input.files?.[0];input.value=''
 if(!file||!canEdit.value||(!props.mongo&&!props.sqlBinary)||!binary.value||busy.value)return
 const subType=binary.value.subType
 const version=++actionVersion
 loadingFile.value=true;error.value=''
 try{if(file.size>512*1024)throw Error('LIMIT_EXCEEDED: 二进制字段文件最多 512 KiB')
  const data=await file.arrayBuffer()
  if(disposed||version!==actionVersion||!canEdit.value)return
  updateBinary(binaryFromBytes(new Uint8Array(data),subType));mode.value=imageUrl.value?'image':'hex'
 }catch(e){if(!disposed&&version===actionVersion)error.value=displayOperationError(e)}finally{if(version===actionVersion)loadingFile.value=false}
}
async function exportBinary(){if(busy.value)return;try{flushHex();const bytes=binary.value?.base64;if(props.exact&&bytes!==undefined&&!binaryNull.value)await output(()=>window.dbex.exportBinaryFile('field-value.bin',bytes))}catch(e){error.value=displayOperationError(e)}}
function clearBinary(){if(busy.value)return;try{if(canEdit.value&&(props.mongo||props.sqlBinary)&&binary.value)updateBinary(checkedBinary('',binary.value.subType))}catch(e){error.value=displayOperationError(e)}}
function setBinaryNull(){if(!busy.value&&props.sqlBinary&&props.nullable&&canEdit.value){value.value='null';hexDraft.value='';hexInitial.value='';base64Draft.value=base64Initial.value='';error.value=''}}
function validateScalar(text:string){
 if(isExtendedSql(props.databaseKind))nativeSqlCellValue(props.databaseKind,props.type,text)
 else validateSqlEditValue(props.type,text)
}
function stage(){
 try{
  if(!canEdit.value||busy.value||!commitNested())return
  if(sqlNull.value){if(!props.nullable)throw Error('INVALID_INPUT: 字段不允许 NULL');emit('stage','null','null');return}
  flushHex();let text=value.value
  if(props.sqlBinary){const checked=parseSqlBinaryDraft(text,props.type);if(checked===null&&!props.nullable)throw Error('INVALID_INPUT: 无法安全修改二进制字段')}
  if(choice)text=validateSqlChoice(props.type,text)
  if(temporal)validateSqlTemporal(props.type,text)
  if(!props.mongo&&!props.sqlBinary)validateScalar(text)
  if(isEjson.value)text=JSON.stringify(parseTreeValue(text))
  else if(/^JSON\b/i.test(props.type))JSON.parse(text)
  emit('stage',text,isEjson.value?'ejson':'extended')
 }catch(e){error.value=displayOperationError(e)}
}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop"><section ref="dialog" class="dialog field-value-dialog" role="dialog" aria-modal="true" :aria-busy="busy" :aria-label="t('字段编辑器')" @keydown="dialogKey">
 <header class="dialog-header field-value-header">
  <div class="field-value-heading"><span class="field-heading-icon"><UiIcon :name="canEdit?'edit':'view'"/></span><div class="field-heading-text"><span class="field-heading-caption">{{t('字段编辑器')}}</span><h2 :title="field">{{field}}</h2></div><code class="field-type-badge" :title="bsonType||type">{{bsonType||type}}</code></div>
  <UiToolButton icon="close" compact :label="t('关闭')" :disabled="busy" @click="close"/>
 </header>
 <div class="editor-toolbar field-modes" role="toolbar" :aria-label="t('结果视图')">
  <UiToolButton v-if="!sqlBinary" icon="document" :label="t('文本')" :active="mode==='text'" :disabled="busy" @click="changeMode('text')"/>
  <UiToolButton v-if="!sqlBinary" icon="file-json" label="JSON / EJSON" :active="mode==='json'" :disabled="busy" @click="changeMode('json')"/>
  <UiToolButton v-if="choice" icon="check" :label="choice.kind.toUpperCase()" :active="mode==='choice'" :disabled="busy" @click="changeMode('choice')"/>
  <UiToolButton v-if="temporal" icon="history" :label="t('日期时间')" :active="mode==='temporal'" :disabled="busy" @click="changeMode('temporal')"/>
  <UiToolButton v-if="nestedType==='Document'||nestedType==='Array'" icon="model" :label="t('文档树')" :active="mode==='tree'" :disabled="busy" @click="changeMode('tree')"/>
  <UiToolButton v-if="nestedType==='Array'" icon="table" :label="t('数组表格')" :active="mode==='array'" :disabled="busy" @click="changeMode('array')"/>
  <UiToolButton v-if="binary" icon="code" :label="t('十六进制')" :active="mode==='hex'" :disabled="busy" @click="changeMode('hex')"/>
  <UiToolButton v-if="binary" icon="terminal" label="Base64" :active="mode==='base64'" :disabled="busy" @click="changeMode('base64')"/>
  <UiToolButton v-if="binary" icon="image" :label="t('图片预览')" :active="mode==='image'" :disabled="busy" @click="changeMode('image')"/>
  <UiToolButton v-if="isText" icon="view" :label="t('网页预览')" :active="mode==='web'" :disabled="busy" @click="changeMode('web')"/>
  <span class="toolbar-spacer"/><span v-if="!canEdit" class="field-readonly"><UiIcon name="lock"/>{{t('只读')}}</span>
 </div>
 <div class="editor-toolbar field-actions" role="toolbar" :aria-label="t('字段编辑器')">
  <div class="ui-tool-group">
   <UiToolButton v-if="mode==='json'&&canEdit" icon="code" :label="t('美化语句')" :disabled="busy" @click="format"/>
   <template v-if="binary">
    <input ref="fileInput" class="binary-file-input" type="file" :aria-label="t('导入二进制文件')" @change="importBinary"/>
    <button v-if="(mongo||sqlBinary)&&canEdit" type="button" class="ui-tool-button ui-tool-default" :title="t('导入二进制文件')" :disabled="busy" @click="fileInput?.click()"><UiIcon name="import"/><span class="ui-tool-label">{{t('导入二进制文件')}}</span></button>
    <UiToolButton icon="export" :label="t('保存数据为')+'…'" :disabled="busy||binaryNull||!exact" @click="exportBinary"/>
   </template>
   <template v-if="textFileSupported">
    <input ref="textFileInput" class="binary-file-input" type="file" accept=".txt,.json,.xml,.csv,.log,text/*,application/json" :aria-label="t('导入文本文件')" @change="importText"/>
    <button v-if="canEdit" type="button" class="ui-tool-button ui-tool-default" :title="t('导入文本文件')" :disabled="busy" @click="textFileInput?.click()"><UiIcon name="import"/><span class="ui-tool-label">{{t('导入文本文件')}}</span></button>
    <UiToolButton icon="export" :label="t('导出文本文件')" :disabled="busy||!exact" @click="exportText"/>
   </template>
   <UiToolButton icon="copy" :label="t('复制字段值')" :disabled="busy" @click="copy"/>
  </div>
  <span class="toolbar-spacer"/>
  <div class="ui-tool-group field-value-actions">
   <UiToolButton v-if="binary&&(mongo||sqlBinary)&&canEdit&&!['03','04','05'].includes(binary.subType)" icon="trash" variant="danger" :label="t('清空二进制数据')" :disabled="busy" @click="clearBinary"/>
   <UiToolButton v-if="binary&&sqlBinary&&nullable&&canEdit" icon="remove" :label="t('设为 NULL')" :disabled="busy" @click="setBinaryNull"/>
   <template v-if="!mongo&&!sqlBinary&&nullable&&canEdit"><UiToolButton v-if="!sqlNull" icon="remove" :label="t('设为 NULL')" :disabled="busy" @click="sqlNull=true"/><UiToolButton v-else icon="edit" :label="t('编辑非 NULL 值')" :disabled="busy" @click="sqlNull=false"/></template>
  </div>
 </div>
 <p v-if="!exact" class="inline-message error">{{t('当前仅有预览值；不能据此覆盖完整字段。')}}</p>
 <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
 <p v-if="mode==='web'" class="compact-help field-preview-note"><UiIcon name="info"/>{{t('静态网页预览：不执行脚本，不加载外部资源。')}}</p>
 <div class="field-value-body">
  <div v-if="sqlNull" class="empty-state field-null-state"><span class="field-null-token">NULL</span><span>{{t('NULL 与空字符串不同。')}}</span></div>
  <div v-else-if="mode==='choice'&&choice" class="field-choice-list">
   <template v-if="choice.kind==='enum'"><label v-for="(item,i) in choice.options" :key="i" class="field-choice-option"><input type="radio" :checked="enumSelected===i" :disabled="!canEdit||busy" @change="setChoice(String(i))"/><span>{{item===''?t('空字符串'):item}}</span></label></template>
   <template v-else><label v-for="(item,i) in choice.options" :key="i" class="field-choice-option"><input type="checkbox" :checked="selection.includes(item)" :disabled="!canEdit||busy" @change="toggleChoice(item,($event.target as HTMLInputElement).checked)"/><span>{{item===''?t('空字符串'):item}}</span></label></template>
  </div>
  <BsonTreeEditor v-else-if="mode==='tree'" ref="treeEditor" v-model="treeValue" root-field="value" :readonly="!canEdit||busy"/>
  <BsonArrayEditor v-else-if="mode==='array'" ref="arrayEditor" v-model="value" :readonly="!canEdit||busy"/>
  <SafeHtmlPreview v-else-if="mode==='web'" :html="textContent"/>
  <div v-else-if="mode==='image'" class="image-cell-view"><img v-if="imageUrl" :src="imageUrl" :alt="t('图片预览')"/><span v-else class="muted-text">{{t('当前二进制内容不是支持的图片格式')}}</span></div>
  <div v-else class="field-value-code"><SqlTemporalEditor v-if="mode==='temporal'" v-model="value" :type="type" :readonly="!canEdit||busy"/><CodeEditor v-else-if="mode==='text'" v-model="textContent" language="plaintext" :readonly="!canEdit||busy"/><CodeEditor v-else-if="mode==='json'" v-model="value" language="json" :readonly="!canEdit||busy"/><textarea v-else-if="mode==='base64'" v-model="base64Draft" aria-label="Base64" spellcheck="false" :readonly="!canEdit||busy||(!mongo&&!sqlBinary)"/><textarea v-else v-model="hexDraft" :aria-label="t('十六进制')" spellcheck="false" :readonly="!canEdit||busy||(!mongo&&!sqlBinary)"/></div>
  <img v-if="imageUrl&&mode==='hex'" :src="imageUrl" class="field-image-preview" :alt="t('图片预览')"/>
 </div>
 <footer class="dialog-footer field-value-footer">
  <div class="field-value-status" role="status"><UiIcon :name="busy?'history':!canEdit?'lock':fieldDirty?'edit':'check'"/><span>{{t(busy?'处理中…':!canEdit?'只读':fieldDirty?'未保存修改':'暂无待保存修改')}}</span><span v-if="binaryNull||sqlNull" class="field-null-badge">NULL</span><span v-if="fieldBytes!==undefined" class="field-byte-count">{{fieldBytes}} bytes</span></div>
  <UiToolButton icon="close" :label="t('关闭')" :disabled="busy" @click="close"/><UiToolButton v-if="canEdit" icon="check" variant="primary" :label="t('暂存修改')" :disabled="busy" @click="stage"/>
 </footer>
 </section></div></Teleport>
</template>
<style scoped>
.field-value-dialog{width:min(920px,94vw);height:min(690px,88vh);display:flex;flex-direction:column;container-type:inline-size;container-name:field-editor;overflow:hidden}
.field-value-header{padding:10px 14px;gap:12px;min-height:59px;background:var(--panel)}
.field-value-heading{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.field-heading-icon{display:grid;place-items:center;flex:none;width:32px;height:32px;border:1px solid var(--border);border-radius:4px;background:var(--toolbar-bg);color:var(--accent)}
.field-heading-text{min-width:0;display:flex;flex-direction:column;gap:2px}
.field-heading-caption{font-size:10px;line-height:13px;color:var(--muted)}
.field-heading-text h2{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;line-height:19px;margin:0}
.field-type-badge{flex:none;max-width:38%;padding:3px 7px;margin-inline-start:5px;border:1px solid var(--border-soft);border-radius:3px;color:var(--muted);background:var(--toolbar-bg);font:11px ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.field-modes.editor-toolbar,.field-actions.editor-toolbar{min-height:36px;padding:4px 10px;gap:4px;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;background:var(--toolbar-bg)}
.field-modes{border-bottom:1px solid var(--border)}
.field-modes :deep(.ui-tool-button){padding:4px 7px;min-height:27px}
.field-actions :deep(.ui-tool-button){min-height:27px;font-size:11px;padding:4px 6px}
.field-actions .ui-tool-group{gap:2px;flex:none}
.field-readonly{display:inline-flex;align-items:center;gap:4px;flex:none;color:var(--muted);font-size:11px}
.field-readonly>.ui-icon{width:13px;height:13px}
.field-value-body{display:flex;flex:1;min-height:0;min-width:0;overflow:hidden;background:var(--editor-bg,var(--panel))}
.field-value-code{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.field-value-code textarea{width:100%;height:100%;flex:1;border:0;border-radius:0;padding:14px 16px;font:13px/1.7 ui-monospace,monospace;resize:none;letter-spacing:.3px;white-space:pre-wrap;overflow-wrap:anywhere}
.field-image-preview{max-width:38%;object-fit:contain;padding:12px;background:var(--toolbar-bg);border-inline-start:1px solid var(--border)}
.binary-file-input{display:none}
.field-choice-list{flex:1;overflow:auto;padding:10px 14px}
.field-choice-option{display:flex;align-items:center;gap:10px;padding:9px 11px;border:1px solid transparent;border-bottom-color:var(--border-soft);border-radius:3px;min-height:38px;overflow-wrap:anywhere}
.field-choice-option:has(input:checked){background:var(--selected);border-color:var(--border)}
.field-choice-option:focus-within{outline:1px solid var(--accent);outline-offset:-1px}
.field-choice-option input{flex:none}
.image-cell-view{display:flex;align-items:center;justify-content:center;flex:1;min-height:0;min-width:0;padding:16px}
.image-cell-view img{max-width:100%;max-height:100%;object-fit:contain}
.field-null-state{width:100%;gap:12px;color:var(--muted)}
.field-null-token{border:1px solid var(--border);padding:8px 14px;border-radius:3px;background:var(--toolbar-bg);color:var(--accent);font:600 18px ui-monospace,monospace;letter-spacing:1px}
.field-preview-note{display:flex;align-items:center;gap:6px;padding:6px 12px;margin:0;border-bottom:1px solid var(--border-soft);font-size:11px}
.field-preview-note>.ui-icon{width:14px;height:14px;flex:none;color:var(--muted)}
.field-value-footer{min-height:48px;gap:7px;padding:8px 12px;background:var(--toolbar-bg)}
.field-value-status{display:flex;align-items:center;gap:6px;min-width:0;margin-inline-end:auto;font-size:11px;color:var(--muted)}
.field-value-status>.ui-icon{width:14px;height:14px}
.field-byte-count{font-variant-numeric:tabular-nums;padding-inline-start:8px;border-inline-start:1px solid var(--border)}
.field-null-badge{font:10px ui-monospace,monospace;color:var(--accent);border:1px solid var(--border);border-radius:3px;padding:1px 4px}
.field-value-dialog>.inline-message{flex:none;margin:0;padding:8px 13px;max-height:110px;overflow:auto}
@container field-editor (max-width:680px){
 .field-value-header{padding-inline:10px}.field-type-badge{max-width:35%}
 .field-modes.editor-toolbar,.field-actions.editor-toolbar{padding-inline:6px}
 .field-actions :deep(.ui-tool-label){display:none}.field-actions :deep(.ui-tool-button){width:29px;padding:5px}
 .field-image-preview{max-width:30%;padding:8px}.field-value-footer{padding-inline:8px}
}
@container field-editor (max-width:450px){
 .field-modes :deep(.ui-tool-label){max-width:90px}.field-modes .toolbar-spacer,.field-readonly{display:none}
 .field-value-footer{flex-wrap:wrap}.field-value-status{flex-basis:100%;min-height:18px}.field-type-badge{max-width:30%}
}
</style>
