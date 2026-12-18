<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {parseClipboardTable,defaultClipboardMapping,prepareClipboardBatch,type ClipboardMapping} from '../../shared/clipboard-append'
import {mongoGridTypes} from '../../shared/mongo-grid-draft'
import type {InsertField} from '../../shared/sql-insert-draft'
import {displayOperationError} from '../../shared/confirmation-cancel'
const props=defineProps<{initialText:string;fields:InsertField[];visibleFields?:string[];mongo:boolean;busy:boolean;uncertain:boolean;error?:string}>()
const emit=defineEmits<{save:[batch:ReturnType<typeof prepareClipboardBatch>];close:[]}>()
const text=ref(props.initialText),header=ref(false),markers=ref(false),mapping=ref<ClipboardMapping[]>([]),manualError=ref('')
const table=computed(()=>{try{return parseClipboardTable(text.value,header.value)}catch{return undefined}})
const parseError=computed(()=>{try{parseClipboardTable(text.value,header.value);return ''}catch(e){return text.value?displayOperationError(e):''}})
const mappingScope=computed(()=>JSON.stringify([header.value,table.value?.width,table.value?.headers]))
function resetMapping(){mapping.value=table.value?defaultClipboardMapping(table.value,props.fields,props.mongo,props.visibleFields):[]}
watch(mappingScope,resetMapping,{immediate:true})
const available=computed(()=>props.fields.filter(f=>!f.generated))
const prepared=computed(()=>{try{return table.value?prepareClipboardBatch(table.value,mapping.value,props.fields,props.mongo,markers.value):undefined}catch{return undefined}})
const validation=computed(()=>{try{if(table.value)prepareClipboardBatch(table.value,mapping.value,props.fields,props.mongo,markers.value);return ''}catch(e){return displayOperationError(e)}})
async function reloadClipboard(){try{const input=await window.dbex.readClipboardText();if(!props.busy&&!props.uncertain){text.value=input;manualError.value=''}}catch(e){manualError.value=displayOperationError(e)}}
function save(){if(prepared.value&&!props.busy&&!props.uncertain)emit('save',prepared.value)}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!busy&&emit('close')"><section class="dialog clipboard-append-dialog" role="dialog" :aria-label="t('粘贴新增记录')">
  <header class="dialog-header"><div><h2>{{t('粘贴新增记录')}}</h2><span class="muted-text">{{t('预览并确认后新增，不覆盖现有记录。')}}</span></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
  <div class="clipboard-input"><div class="editor-toolbar"><button class="btn secondary small" :disabled="busy||uncertain" @click="reloadClipboard">{{t('读取剪贴板')}}</button><label class="inline-field"><input v-model="header" type="checkbox" :disabled="busy||uncertain"/>{{t('第一行是字段名称')}}</label><label class="inline-field"><input v-model="markers" type="checkbox" :disabled="busy||uncertain"/>{{t('识别特殊值标记')}} (\N NULL · \D DEFAULT/MISSING)</label><button class="btn secondary small" :disabled="busy||uncertain||!table" @click="resetMapping">{{t('恢复默认')}}</button></div><textarea v-model="text" :aria-label="t('剪贴板数据')" spellcheck="false" rows="5" :disabled="busy||uncertain" :placeholder="t('粘贴制表符分隔的数据')"/></div>
  <div v-if="manualError||parseError||validation||error" class="inline-message error" role="alert">{{localize(error||manualError||parseError||validation)}}</div>
  <p v-if="uncertain" class="inline-message error">{{t('写入结果可能不完整，请关闭窗口并刷新检查，勿直接重试。')}}</p>
  <div v-if="table" class="clipboard-preview"><table class="data-table"><thead><tr><th>#</th><th v-for="(entry,i) in mapping" :key="i"><div class="clipboard-map"><span>{{table.headers?.[i]||i+1}}</span><input v-if="mongo" v-model="entry.target" :aria-label="t('目标字段')+' '+(i+1)" :disabled="busy||uncertain" :placeholder="t('跳过')"/><select v-else v-model="entry.target" :aria-label="t('目标字段')+' '+(i+1)" :disabled="busy||uncertain"><option value="">{{t('跳过')}}</option><option v-for="field in available" :key="field.name" :value="field.name">{{field.name}}</option></select><select v-if="mongo" v-model="entry.type" :aria-label="t('值类型')+' '+(i+1)" :disabled="busy||uncertain||!entry.target"><option v-for="kind in mongoGridTypes" :key="kind">{{kind}}</option></select></div></th></tr></thead><tbody><tr v-for="(row,i) in table.rows.slice(0,50)" :key="i"><td>{{i+1}}</td><td v-for="(cell,j) in row" :key="j" :title="cell">{{cell}}</td></tr></tbody></table></div>
  <footer class="dialog-footer"><span class="muted-text">{{table?.rows.length||0}} {{t('条记录')}}<template v-if="table&&table.rows.length>50"> · {{t('仅预览前 50 条')}}</template></span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="emit('close')">{{t('取消')}}</button><button class="btn primary" :disabled="!prepared||busy||uncertain" @click="save">{{t('确认新增')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.clipboard-append-dialog{width:min(1050px,95vw);height:min(720px,90vh);display:flex;flex-direction:column}.clipboard-input{padding:8px 12px;flex:none}.clipboard-input textarea{width:100%;font:12px monospace;resize:vertical;min-height:70px;max-height:180px}.clipboard-preview{flex:1;min-height:0;overflow:auto}.clipboard-preview table{width:max-content;min-width:100%}.clipboard-preview td{max-width:300px;white-space:pre;overflow:hidden;text-overflow:ellipsis}.clipboard-map{min-width:160px;display:grid;gap:4px;padding:4px}.clipboard-map span{color:var(--muted);font-size:11px}.clipboard-map input,.clipboard-map select{width:100%}</style>
