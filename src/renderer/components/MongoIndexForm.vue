<script setup lang="ts">
import {ref,computed} from 'vue'
import {t,localize} from '../i18n'
import {buildIndexDraft,parseIndexDraft,mongoIndexTypes,indexObjectEntries,indexNumber,patchIndexObject} from '../../shared/mongo-index-design'
const props=defineProps<{keys:string;options:string;busy:boolean;fields?:string[]}>()
const draft=ref(parseIndexDraft(props.keys,props.options))
const selected=ref(0)
const flags=[{key:'unique',label:'唯一索引'},{key:'sparse',label:'稀疏索引'},{key:'hidden',label:'隐藏索引'}] as const
const generated=computed(()=>{try{return {definition:buildIndexDraft(draft.value),error:''}}catch(e){return {definition:undefined,error:e instanceof Error?e.message:String(e)}}})
const collationFields=computed(()=>{
 try{
  const entries=new Map(indexObjectEntries(draft.value.collation.trim()||'{}'))
  const locale=entries.has('locale')?JSON.parse(entries.get('locale')!):''
  const strength=entries.has('strength')?indexNumber(JSON.parse(entries.get('strength')!)):undefined
  return {valid:true,locale:typeof locale==='string'?locale:'',strength:strength===undefined?'':String(strength)}
 }catch{return {valid:false,locale:'',strength:''}}
})
function setCollation(key:'locale'|'strength',event:Event){
 const value=(event.target as HTMLInputElement|HTMLSelectElement).value
 const next=patchIndexObject(draft.value.collation,key,value?key==='locale'?JSON.stringify(value):value:undefined)
 draft.value.collation=next==='{}'?'':next
}
function definition(){return buildIndexDraft(draft.value)}
function add(){if(draft.value.fields.length>=32)return;draft.value.fields.push({name:'',direction:'1'});selected.value=draft.value.fields.length-1}
function move(delta:number){const from=selected.value,to=from+delta;if(to<0||to>=draft.value.fields.length)return;const [f]=draft.value.fields.splice(from,1);draft.value.fields.splice(to,0,f!);selected.value=to}
function remove(){if(draft.value.fields.length<=1)return;draft.value.fields.splice(selected.value,1);selected.value=Math.min(selected.value,draft.value.fields.length-1)}
defineExpose({definition})
</script>
<template>
 <div class="mongo-index-form">
  <div class="editor-toolbar"><strong>{{t('索引字段')}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||draft.fields.length>=32" @click="add">{{t('添加索引字段')}}</button><button class="btn secondary small" :aria-label="t('上移索引字段')" :disabled="busy||selected===0" @click="move(-1)">↑</button><button class="btn secondary small" :aria-label="t('下移索引字段')" :disabled="busy||selected>=draft.fields.length-1" @click="move(1)">↓</button><button class="btn danger-text small" :disabled="busy||draft.fields.length<=1" @click="remove">{{t('删除选中')}}</button></div>
  <div class="index-fields"><div v-for="(field,i) in draft.fields" :key="i" :class="['index-field-row',{selected:i===selected}]" @focusin="selected=i"><button class="btn secondary small" :aria-pressed="i===selected" @click="selected=i">{{i+1}}</button><input v-model="field.name" list="mongo-index-field-suggestions" :aria-label="t('索引字段 {0}',[i+1])" :disabled="busy" spellcheck="false" placeholder="field.path"/><select v-model="field.direction" :aria-label="t('索引方向 {0}',[i+1])" :disabled="busy"><option v-for="direction in mongoIndexTypes" :key="direction" :value="direction">{{direction==='1'?'1 ↑':direction==='-1'?'-1 ↓':direction}}</option></select></div></div>
  <datalist id="mongo-index-field-suggestions"><option v-for="field in fields||[]" :key="field" :value="field"/></datalist>
  <div class="index-property-grid">
   <label class="field">{{t('索引名称（可选）')}}<input v-model="draft.name" :disabled="busy" :placeholder="t('自动生成索引名称')" :aria-label="t('索引名称（可选）')"/></label>
   <label v-for="flag in flags" :key="flag.key" class="field">{{t(flag.label)}}<select v-model="draft[flag.key]" :disabled="busy" :aria-label="t(flag.label)"><option value="">{{t('默认')}}</option><option value="true">true</option><option value="false">false</option></select></label>
   <label class="field">TTL (expireAfterSeconds)<input v-model="draft.ttl" :disabled="busy" type="text" inputmode="numeric" :aria-label="t('TTL（秒）')" placeholder="0–2147483647"/></label>
   <p v-if="draft.ttl!==''" class="inline-message error">{{t('TTL 索引会自动删除过期文档；请核对日期字段及过期时间。')}}</p>
  </div>
  <label class="field">Partial filter (EJSON)<textarea v-model="draft.partial" rows="3" :disabled="busy" aria-label="partialFilterExpression" spellcheck="false" placeholder='{"active":true}'/></label>
  <div class="index-property-grid"><label class="field">Collation locale<input :value="collationFields.locale" :disabled="busy||!collationFields.valid" aria-label="Collation locale" placeholder="en" @input="setCollation('locale',$event)"/></label><label class="field">Collation strength<select :value="collationFields.strength" :disabled="busy||!collationFields.valid" aria-label="Collation strength" @change="setCollation('strength',$event)"><option value="">{{t('默认')}}</option><option v-for="n in 5" :key="n" :value="String(n)">{{n}}</option></select></label></div>
  <label class="field">Collation (EJSON)<textarea v-model="draft.collation" rows="3" :disabled="busy" aria-label="collation" spellcheck="false" placeholder='{"locale":"en","strength":2}'/></label>
  <p v-if="generated.error" class="inline-message error" role="alert">{{localize(generated.error)}}</p>
  <details v-else><summary>{{t('操作预览')}}</summary><pre class="index-preview">{{generated.definition?.keys}}&#10;{{generated.definition?.options}}</pre></details>
 </div>
</template>
<style scoped>
.mongo-index-form{display:flex;flex-direction:column;gap:10px}.index-fields{max-height:190px;overflow:auto;border:1px solid var(--border)}.index-field-row{display:grid;grid-template-columns:36px minmax(0,1fr) 115px;gap:6px;padding:5px;align-items:center}.index-field-row.selected{border-inline-start:3px solid var(--accent)}.index-field-row input{min-width:0}.index-property-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.index-preview{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.mongo-index-form textarea{min-height:54px!important}
</style>
