<script setup lang="ts">
import {displayOperationError} from '../../shared/confirmation-cancel'
import {computed,ref} from 'vue'
import {t,localize} from '../i18n'
import CodeEditor from './CodeEditor.vue'
import SqlTemporalEditor from './SqlTemporalEditor.vue'
import BsonTreeEditor from './BsonTreeEditor.vue'
import BsonArrayEditor from './BsonArrayEditor.vue'
import SafeHtmlPreview from './SafeHtmlPreview.vue'
import {sqlTemporalKind,validateSqlTemporal} from '../../shared/sql-temporal'
import {sqlChoiceSpec,validateSqlChoice} from '../../shared/sql-choice'
import {checkedBinary,binaryFromHex,binaryFromBytes,binaryHex,binaryImageUrl,type CellBinary} from '../../shared/cell-binary'
import {parseSqlBinaryDraft} from '../../shared/sql-binary'
import {leafType,parseTreeValue} from '../../shared/bson-tree-edit'
type Mode='text'|'json'|'hex'|'temporal'|'tree'|'array'|'image'|'web'|'choice'
const props=defineProps<{field:string;type:string;value:string;editable:boolean;exact:boolean;mongo:boolean;bsonType?:string;preferredMode?:Mode;sqlBinary?:boolean;nullable?:boolean}>()
const emit=defineEmits<{stage:[value:string,format:'ejson'|'extended'];close:[]}>()
const temporal=!props.mongo&&!!sqlTemporalKind(props.type)
const choice=props.mongo?undefined:sqlChoiceSpec(props.type)
const value=ref(props.value),error=ref(''),fileInput=ref<HTMLInputElement>(),loadingFile=ref(false)
const isEjson=computed(()=>props.mongo&&props.type==='EJSON')
const parsed=computed(()=>{try{return JSON.parse(value.value)}catch{return undefined}})
const binaryNull=computed(()=>props.sqlBinary&&parsed.value===null)
const nestedType=computed(()=>isEjson.value&&parsed.value!==undefined?(!props.editable&&props.bsonType?props.bsonType:leafType(parsed.value)):'')
const binary=computed<CellBinary|undefined>(()=>{try{
 const b=props.mongo&&nestedType.value==='Binary'&&(props.editable||props.bsonType==='Binary')?parsed.value?.$binary:!props.mongo?{base64:binaryNull.value?'':parsed.value?.$dbexBinary,subType:'00'}:undefined
 return b&&typeof b.base64==='string'?checkedBinary(b.base64,b.subType):undefined
}catch{return undefined}})
const imageUrl=computed(()=>binary.value?binaryImageUrl(binary.value):'')
const hexDraft=ref(binary.value?binaryHex(binary.value):'')
const hexInitial=ref(hexDraft.value)
const textContent=computed({get:()=>isEjson.value&&typeof parsed.value==='string'?parsed.value:value.value,set:(text:string)=>{value.value=isEjson.value&&typeof parsed.value==='string'?JSON.stringify(text):text}})
const isText=computed(()=>!binary.value&&(!isEjson.value||typeof parsed.value==='string')&&!temporal&&!choice)
const treeValue=computed({get:()=>JSON.stringify({value:parsed.value},null,2),set:(text:string)=>{try{const obj=JSON.parse(text);if(Object.hasOwn(obj,'value'))value.value=JSON.stringify(obj.value,null,2)}catch(e){error.value=displayOperationError(e)}}})
const selection=computed(()=>choice?.kind==='set'&&value.value!==''?value.value.split(','):[])
const enumSelected=computed(()=>choice?.kind==='enum'&&choice.options.includes(value.value)?choice.options.indexOf(value.value):-1)
const mode=ref<Mode>(choice?'choice':temporal?'temporal':binary.value?'hex':props.preferredMode==='tree'&&nestedType.value==='Document'?'tree':props.preferredMode==='array'&&nestedType.value==='Array'?'array':isEjson.value||/^JSON\b/i.test(props.type)?'json':'text')
function setChoice(index:string){const i=Number(index);if(choice&&Number.isInteger(i)&&i>=0&&i<choice.options.length)value.value=choice.options[i]!}
function toggleChoice(item:string,checked:boolean){if(!choice||!props.editable)return;const next=new Set(selection.value);if(checked)next.add(item);else next.delete(item);value.value=choice.options.filter(v=>next.has(v)).join(',')}
function updateBinary(next:CellBinary){value.value=JSON.stringify(props.mongo?{$binary:next}:{$dbexBinary:next.base64},null,2);hexDraft.value=binaryHex(next);hexInitial.value=hexDraft.value}
function flushHex(){
 if(mode.value==='hex'&&(props.mongo||props.sqlBinary)&&props.editable&&binary.value&&hexDraft.value!==hexInitial.value)updateBinary(binaryFromHex(hexDraft.value,binary.value.subType))
}
function changeMode(next:Mode){try{flushHex();if(next==='hex'&&binary.value){hexDraft.value=binaryHex(binary.value);hexInitial.value=hexDraft.value}mode.value=next;error.value=''}catch(e){error.value=displayOperationError(e)}}
async function copy(){try{await window.dbex.copyText(mode.value==='hex'?hexDraft.value:mode.value==='text'?textContent.value:value.value)}catch(e){error.value=displayOperationError(e)}}
function format(){try{value.value=JSON.stringify(parseTreeValue(value.value),null,2);error.value=''}catch{error.value='格式无效，请检查 JSON / BSON / SQL 输入'}}
async function importBinary(event:Event){
 const input=event.target as HTMLInputElement,file=input.files?.[0];input.value=''
 if(!file||!props.editable||(!props.mongo&&!props.sqlBinary)||!binary.value||loadingFile.value)return
 const subType=binary.value.subType
 loadingFile.value=true;error.value=''
 try{if(file.size>512*1024)throw Error('LIMIT_EXCEEDED: 二进制字段文件最多 512 KiB')
  const data=await file.arrayBuffer()
  if(!props.editable)return
  updateBinary(binaryFromBytes(new Uint8Array(data),subType));mode.value=imageUrl.value?'image':'hex'
 }catch(e){error.value=displayOperationError(e)}finally{loadingFile.value=false}
}
async function exportBinary(){try{flushHex();if(binary.value&&!binaryNull.value)await window.dbex.exportBinaryFile('field-value.bin',binary.value.base64)}catch(e){error.value=displayOperationError(e)}}
function clearBinary(){try{if(props.editable&&(props.mongo||props.sqlBinary)&&binary.value)updateBinary(checkedBinary('',binary.value.subType))}catch(e){error.value=displayOperationError(e)}}
function setBinaryNull(){if(props.sqlBinary&&props.nullable&&props.editable){value.value='null';hexDraft.value='';hexInitial.value='';error.value=''}}
function stage(){
 try{
  if(!props.editable||loadingFile.value)return
  flushHex();let text=value.value
  if(props.sqlBinary){const checked=parseSqlBinaryDraft(text,props.type);if(checked===null&&!props.nullable)throw Error('INVALID_INPUT: 无法安全修改二进制字段')}
  if(choice)text=validateSqlChoice(props.type,text)
  if(temporal)validateSqlTemporal(props.type,text)
  if(isEjson.value)text=JSON.stringify(parseTreeValue(text))
  else if(/^JSON\b/i.test(props.type))JSON.parse(text)
  emit('stage',text,isEjson.value?'ejson':'extended')
 }catch(e){error.value=displayOperationError(e)}
}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="emit('close')"><section class="dialog field-value-dialog" role="dialog" :aria-label="t('字段编辑器')">
 <header class="dialog-header"><div><h2>{{field}}</h2><span class="muted-text">{{bsonType||type}}</span></div><button class="icon-button" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
 <div class="editor-toolbar field-modes">
  <button v-if="!sqlBinary" class="btn secondary small" :class="{selected:mode==='text'}" @click="changeMode('text')">{{t('文本')}}</button>
  <button v-if="!sqlBinary" class="btn secondary small" :class="{selected:mode==='json'}" @click="changeMode('json')">JSON / EJSON</button>
  <button v-if="choice" class="btn secondary small" :class="{selected:mode==='choice'}" @click="changeMode('choice')">{{choice.kind.toUpperCase()}}</button>
  <button v-if="temporal" class="btn secondary small" :class="{selected:mode==='temporal'}" @click="changeMode('temporal')">{{t('日期时间')}}</button>
  <button v-if="nestedType==='Document'||nestedType==='Array'" class="btn secondary small" :class="{selected:mode==='tree'}" @click="changeMode('tree')">{{t('文档树')}}</button>
  <button v-if="nestedType==='Array'" class="btn secondary small" :class="{selected:mode==='array'}" @click="changeMode('array')">{{t('数组表格')}}</button>
  <button v-if="binary" class="btn secondary small" :class="{selected:mode==='hex'}" @click="changeMode('hex')">{{t('十六进制')}}</button>
  <button v-if="binary" class="btn secondary small" :class="{selected:mode==='image'}" @click="changeMode('image')">{{t('图片预览')}}</button>
  <button v-if="isText" class="btn secondary small" :class="{selected:mode==='web'}" @click="changeMode('web')">{{t('网页预览')}}</button>
  <button v-if="mode==='json'&&editable" class="btn secondary small" @click="format">{{t('美化语句')}}</button><span class="toolbar-spacer"/>
  <template v-if="binary"><input ref="fileInput" class="binary-file-input" type="file" :aria-label="t('导入二进制文件')" @change="importBinary"/><button v-if="(mongo||sqlBinary)&&editable" class="btn secondary small" :disabled="loadingFile" @click="fileInput?.click()">{{t('导入二进制文件')}}</button><button class="btn secondary small" :disabled="loadingFile||binaryNull" @click="exportBinary">{{t('保存数据为')}}…</button><button v-if="(mongo||sqlBinary)&&editable&&!['03','04','05'].includes(binary.subType)" class="btn secondary small" @click="clearBinary">{{t('清空二进制数据')}}</button><button v-if="sqlBinary&&nullable&&editable" class="btn secondary small" @click="setBinaryNull">{{t('设为 NULL')}}</button><span v-if="binaryNull" class="muted-text">NULL</span></template>
  <button class="btn secondary small" @click="copy">{{t('复制')}}</button>
 </div>
 <p v-if="!exact" class="inline-message error">{{t('当前仅有预览值；不能据此覆盖完整字段。')}}</p>
 <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
 <p v-if="mode==='web'" class="compact-help">{{t('静态网页预览：不执行脚本，不加载外部资源。')}}</p>
 <div class="field-value-body">
  <div v-if="mode==='choice'&&choice" class="field-choice-list">
   <template v-if="choice.kind==='enum'"><label v-for="(item,i) in choice.options" :key="i" class="field-choice-option"><input type="radio" :checked="enumSelected===i" :disabled="!editable" @change="setChoice(String(i))"/><span>{{item===''?t('空字符串'):item}}</span></label></template>
   <template v-else><label v-for="(item,i) in choice.options" :key="i" class="field-choice-option"><input type="checkbox" :checked="selection.includes(item)" :disabled="!editable" @change="toggleChoice(item,($event.target as HTMLInputElement).checked)"/><span>{{item===''?t('空字符串'):item}}</span></label></template>
  </div>
  <BsonTreeEditor v-else-if="mode==='tree'" v-model="treeValue" root-field="value" :readonly="!editable"/>
  <BsonArrayEditor v-else-if="mode==='array'" v-model="value" :readonly="!editable"/>
  <SafeHtmlPreview v-else-if="mode==='web'" :html="textContent"/>
  <div v-else-if="mode==='image'" class="image-cell-view"><img v-if="imageUrl" :src="imageUrl" :alt="t('图片预览')"/><span v-else class="muted-text">{{t('当前二进制内容不是支持的图片格式')}}</span></div>
  <div v-else class="field-value-code"><SqlTemporalEditor v-if="mode==='temporal'" v-model="value" :type="type" :readonly="!editable"/><CodeEditor v-else-if="mode==='text'" v-model="textContent" language="plaintext" :readonly="!editable"/><CodeEditor v-else-if="mode==='json'" v-model="value" language="json" :readonly="!editable"/><textarea v-else v-model="hexDraft" :aria-label="t('十六进制')" spellcheck="false" :readonly="!editable||(!mongo&&!sqlBinary)"/></div>
  <img v-if="imageUrl&&mode==='hex'" :src="imageUrl" class="field-image-preview" :alt="t('图片预览')"/>
 </div>
 <footer class="dialog-footer"><button class="btn secondary" @click="emit('close')">{{t('关闭')}}</button><button v-if="editable" class="btn primary" :disabled="loadingFile" @click="stage">{{t('暂存修改')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.field-value-dialog{width:min(920px,94vw);height:min(690px,88vh);display:flex;flex-direction:column}.field-value-body{display:flex;flex:1;min-height:0;overflow:hidden}.field-value-code{flex:1;min-width:0;min-height:0}.field-value-code textarea{width:100%;height:100%;font:13px monospace;resize:none}.field-image-preview{max-width:42%;object-fit:contain;padding:8px;background:var(--input)}.field-modes{flex-wrap:wrap}.binary-file-input{display:none}.field-choice-list{flex:1;overflow:auto;padding:12px}.field-choice-option{display:flex;align-items:center;gap:9px;padding:7px 10px;border-bottom:1px solid var(--border-soft)}.image-cell-view{display:flex;align-items:center;justify-content:center;flex:1;min-height:0;min-width:0;padding:12px}.image-cell-view img{max-width:100%;max-height:100%;object-fit:contain}</style>
