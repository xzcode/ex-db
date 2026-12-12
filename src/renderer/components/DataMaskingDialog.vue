<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {maskData,maskModes,newMaskRule,type MaskMode,type MaskRule} from '../../shared/data-masking'
import type {OperationResult} from '../../shared/types'
import DataToolProfileBar from './DataToolProfileBar.vue'
import CrossMaskTransfer from './CrossMaskTransfer.vue'
import {restoreMasking,type DataToolDraft,type DataToolProfile} from '../../shared/data-tool-profile'
const props=defineProps<{result:OperationResult;mongo:boolean;types:Record<string,{type?:string}>;target:string;profileScope?:{sessionId:string;database:string;entity:string};sourceDatabase:string;sourceEntity:string;sessionId:string;sourceConnectionId?:string;writable:boolean;transfer:(rows:Record<string,unknown>[],database:string,entity:string)=>Promise<number>}>()
const emit=defineEmits<{close:[]}>()
const rules=ref<Record<string,MaskRule>>(Object.fromEntries(props.result.columns.map(f=>[f,newMaskRule()])))
const labels:Record<MaskMode,string>={omit:'不导出',keep:'保留原值（不脱敏）',substitute:'替换',variance:'扰动',hash:'哈希（HMAC-SHA256）',null:'置为 NULL',empty:'置为空字符串',shuffle:'随机重排'}
function profileDraft(name:string):DataToolDraft{return {name,tool:'masking',settings:{fields:props.result.columns.map(name=>({name,rule:{...rules.value[name]!}}))}}}
function loadProfile(profile:DataToolProfile){if(profile.tool==='masking')rules.value=restoreMasking(profile.settings,props.result.columns)}
const transferMode=ref<'same'|'cross'>('same'),crossBusy=ref(false)
const targetDatabase=ref(''),targetEntity=ref(''),targetConfirmed=ref(false),transferAttempted=ref(false),transferNotice=ref('')
const targetValid=computed(()=>!!targetDatabase.value.trim()&&targetDatabase.value.trim().toLowerCase()!==props.sourceDatabase.toLowerCase()&&!!targetEntity.value.trim())
watch([targetDatabase,targetEntity],()=>{targetConfirmed.value=false})
const data=ref<Record<string,unknown>[]>(),localBusy=ref(false),busy=computed(()=>localBusy.value||crossBusy.value),error=ref(''),confirmed=ref(false)
const selected=computed(()=>props.result.columns.filter(f=>rules.value[f]?.mode!=='omit'))
const kept=computed(()=>selected.value.filter(f=>rules.value[f]?.mode==='keep'))
watch(rules,()=>{data.value=undefined;confirmed.value=false;targetConfirmed.value=false;error.value=''},{deep:true,flush:'sync'})
async function preview(){
 if(busy.value)return
 localBusy.value=true;data.value=undefined;confirmed.value=false;targetConfirmed.value=false;error.value=''
 try{data.value=await maskData(props.result,props.mongo,rules.value,props.types)}catch(e){error.value=displayOperationError(e)}finally{localBusy.value=false}
}
async function save(){
 if(!data.value||busy.value||!confirmed.value)return
 localBusy.value=true
 try{await window.dbex.exportFile('masked-data.json',JSON.stringify(data.value,null,2),'json')}catch(e){error.value=displayOperationError(e)}finally{localBusy.value=false}
}
async function transfer(){
 if(!data.value||busy.value||!confirmed.value||!targetConfirmed.value||!props.writable||!targetValid.value||transferAttempted.value)return
 localBusy.value=true;error.value=''
 // A possibly partial target write must not be retried from this preview.
 transferAttempted.value=true
 try{const count=await props.transfer(data.value,targetDatabase.value.trim(),targetEntity.value.trim());transferNotice.value=t('已向目标追加 {0} 条脱敏记录',[count])}
 catch(e){error.value=displayOperationError(e);transferNotice.value=t('请检查目标数据库；本窗口不再重试传输。')}
 finally{localBusy.value=false}
}
function cell(row:Record<string,unknown>,field:string){if(!Object.hasOwn(row,field))return 'MISSING';const v=row[field];return v===null?'NULL':typeof v==='string'?v:JSON.stringify(v)}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!busy&&emit('close')"><section class="dialog data-masking-dialog" role="dialog" :aria-label="t('数据脱敏')">
  <header class="dialog-header"><div><h2>{{t('数据脱敏')}}</h2><span class="muted-text">{{target}} · {{result.rows.length}} {{t('当前已加载记录')}}</span></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="emit('close')">×</button></header>
  <DataToolProfileBar v-if="profileScope" v-bind="profileScope" tool="masking" :disabled="busy" :draft="profileDraft" :load="loadProfile"/>
  <p class="compact-help">{{t('默认不导出任何字段；仅处理明确选择的字段，不修改源数据库。')}}</p>
  <p class="compact-help">{{t('脱敏不等于匿名化，重排及扰动仍可能泄露关联信息。哈希密钥仅在本批次内使用。')}}</p>
  <div v-if="error" class="inline-message error" role="alert">{{localize(error)}}</div>
  <div class="mask-body"><div class="mask-rules"><table class="data-table"><thead><tr><th>{{t('字段')}}</th><th>{{t('脱敏方式')}}</th><th>{{t('规则参数')}}</th></tr></thead><tbody><tr v-for="f in result.columns" :key="f"><td>{{f}}</td><td><select v-model="rules[f]!.mode" :aria-label="t('脱敏方式')+' '+f" :disabled="busy"><option v-for="mode in maskModes" :key="mode" :value="mode">{{t(labels[mode])}}</option></select></td><td><input v-if="rules[f]!.mode==='substitute'||rules[f]!.mode==='variance'" v-model="rules[f]!.option" :aria-label="t('规则参数')+' '+f" :disabled="busy" :placeholder="t(rules[f]!.mode==='variance'?'数值百分比 / 日期天数':'替换前缀')"/></td></tr></tbody></table></div>
   <div class="mask-preview"><div class="editor-toolbar"><strong>{{t('脱敏预览')}}</strong><span class="muted-text">{{data?.length||0}} {{t('条记录')}} · {{t('仅预览前 20 条')}}</span><span class="toolbar-spacer"/><button class="btn primary small" :disabled="busy||!selected.length" @click="preview">{{t('生成脱敏预览')}}</button></div><table v-if="data" class="data-table"><thead><tr><th>#</th><th v-for="f in selected" :key="f">{{f}}</th></tr></thead><tbody><tr v-for="(row,i) in data.slice(0,20)" :key="i"><td>{{i+1}}</td><td v-for="f in selected" :key="f" :title="cell(row,f)">{{cell(row,f)}}</td></tr></tbody></table></div>
  </div>
  <p v-if="kept.length" class="inline-message error">{{t('以下字段将保留原值')}}：{{kept.join(', ')}}</p>
  <div class="editor-toolbar"><strong>{{t('传输至目标数据库')}}</strong><select v-model="transferMode" :aria-label="t('脱敏传输方式')" :disabled="busy"><option value="same">{{t('同一连接')}}</option><option value="cross">{{t('跨连接传输')}}</option></select></div>
  <CrossMaskTransfer v-if="transferMode==='cross'" :session-id="sessionId" :source-connection-id="sourceConnectionId" :source-database="sourceDatabase" :source-entity="sourceEntity" :source-mongo="mongo" :rows="data" :rules="rules" :types="types" :reviewed="confirmed" :disabled="localBusy" @busy="crossBusy=$event"/>
  <div v-else class="masked-target"><div class="editor-toolbar"><strong>{{t('传输至目标数据库')}}</strong><span class="muted-text">{{t('同一连接下的其他现有数据库，只追加，不覆盖。')}}</span></div><div class="editor-toolbar"><input v-model="targetDatabase" :aria-label="t('目标数据库')" :placeholder="t('目标数据库')" :disabled="busy||transferAttempted"/><input v-model="targetEntity" :aria-label="t('目标表或集合')" :placeholder="t('目标表或集合')" :disabled="busy||transferAttempted"/><label class="inline-field"><input v-model="targetConfirmed" type="checkbox" :disabled="!data||!targetValid||busy||transferAttempted||!writable"/>{{t('确认目标并允许追加')}}</label><button class="btn secondary small" :disabled="!data||!confirmed||!targetConfirmed||!targetValid||!writable||busy||transferAttempted" @click="transfer">{{t('传输脱敏数据')}}</button></div><p v-if="transferNotice" class="compact-help">{{transferNotice}}</p></div>
  <footer class="dialog-footer"><label class="inline-field"><input v-model="confirmed" type="checkbox" :disabled="!data||busy"/>{{t('已检查脱敏输出，确认允许导出')}}</label><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="emit('close')">{{t('取消')}}</button><button class="btn primary" :disabled="!data||!confirmed||busy" @click="save">{{t('导出脱敏数据')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.data-masking-dialog{width:min(1000px,94vw);height:min(740px,90vh);display:flex;flex-direction:column}.masked-target{flex:none;border-top:1px solid var(--border)}.masked-target .editor-toolbar{flex-wrap:wrap}.masked-target input:not([type=checkbox]){max-width:180px}.mask-body{display:grid;grid-template-rows:minmax(0,1.2fr) minmax(0,1fr);flex:1;min-height:0;overflow:hidden}.mask-rules,.mask-preview{overflow:auto;min-height:0}.mask-rules table,.mask-preview table{width:100%;table-layout:fixed}.mask-rules th:first-child{width:30%}.mask-rules th:nth-child(2){width:35%}.mask-rules input,.mask-rules select{width:100%}.mask-preview{border-top:1px solid var(--border)}.mask-preview td,.mask-rules td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style>
