<script setup lang="ts">
import {computed,ref,shallowRef,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {generationModesFor,generateData,generatedRecords,newGenerationRule,type GeneratedBatch,type GenerationMode,type GenerationRule} from '../../shared/data-generation'
import {newMongoInsertField,mongoGridTypes,type MongoGridType} from '../../shared/mongo-grid-draft'
import type {InsertField} from '../../shared/sql-insert-draft'
import {sqlChoiceSpec} from '../../shared/sql-choice'
const props=defineProps<{fields:InsertField[];mongo:boolean;busy:boolean;writable:boolean;uncertain:boolean;error?:string;target:string}>()
const emit=defineEmits<{save:[batch:GeneratedBatch];close:[]}>()
const fields=ref(props.fields.map(f=>({...f}))),count=ref<number|string>(10),name=ref(''),error=ref(''),batch=shallowRef<GeneratedBatch>()
const rules=ref<Record<string,GenerationRule>>(Object.fromEntries(fields.value.map(f=>[f.name,newGenerationRule()])))
const labels:Record<GenerationMode,string>={default:'默认 / 缺失',null:'NULL',constant:'固定值',sequence:'序列',integer:'随机整数',decimal:'随机小数',choice:'从列表选择',text:'前缀与序号',uuid:'UUID',name:'模拟姓名',email:'模拟邮箱',date:'随机日期',boolean:'随机布尔值',objectId:'ObjectId'}
const records=computed(()=>batch.value?generatedRecords(batch.value,props.mongo):[])
const columns=computed(()=>[...new Set(records.value.flatMap(r=>Object.keys(r)))])
const saving=computed(()=>props.busy||props.uncertain)
watch([rules,fields,count],()=>{batch.value=undefined;error.value=''},{deep:true,flush:'sync'})
function changeMode(field:string,mode:GenerationMode){
 const rule=newGenerationRule();rule.mode=mode
 if(mode==='sequence'){rule.a='1';rule.b='1'}
 if(mode==='integer'||mode==='decimal'){rule.a='1';rule.b='100'}
 if(mode==='choice'){const f=fields.value.find(f=>f.name===field);rule.a=JSON.stringify(!props.mongo&&f?sqlChoiceSpec(f.type)?.options||['A','B']:['A','B'])}
 if(mode==='date'){rule.a='2025-01-01';rule.b='2025-12-31'}
 if(mode==='uuid')rule.b='36'
 rules.value[field]=rule
}
function addField(){
 try{const value=name.value.trim();if(!props.mongo||!value||fields.value.some(f=>f.name===value))throw Error('INVALID_INPUT: 字段名称或 BSON 值无效')
  const f=newMongoInsertField(value);fields.value.push(f);rules.value[f.name]=newGenerationRule();name.value=''
 }catch(e){error.value=displayOperationError(e)}
}
function changeType(f:InsertField){f.type=f.bsonType||'String';if(!generationModesFor(f,true).includes(rules.value[f.name]!.mode))changeMode(f.name,'default')}
function params(mode:GenerationMode):string[]{switch(mode){
 case 'constant':return ['固定值']
 case 'sequence':return ['起始值','步长']
 case 'integer':case 'decimal':return ['最小值','最大值']
 case 'date':return ['起始日期','结束日期']
 case 'choice':return ['JSON 字符串数组']
 case 'text':case 'name':case 'email':return ['前缀']
 default:return []
}}
function preview(){if(saving.value)return;try{batch.value=generateData(fields.value,rules.value,Number(count.value),props.mongo);error.value=''}catch(e){batch.value=undefined;error.value=displayOperationError(e)}}
function cell(row:Record<string,unknown>,field:string){if(!Object.hasOwn(row,field))return 'DEFAULT / MISSING';const v=row[field];return v===null?'NULL':typeof v==='string'?v:JSON.stringify(v)}
async function exportData(){if(!batch.value||saving.value)return;try{await window.dbex.exportFile('generated-data.json',JSON.stringify(records.value,null,2),'json')}catch(e){error.value=displayOperationError(e)}}
function save(){if(batch.value&&!saving.value&&props.writable)emit('save',batch.value)}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!busy&&emit('close')"><section class="dialog data-generation-dialog" role="dialog" :aria-label="t('数据生成')">
  <header class="dialog-header"><div><h2>{{t('数据生成')}}</h2><span class="muted-text">{{target}} · {{t('仅追加测试记录，不清空或覆盖原表。')}}</span></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
  <div class="editor-toolbar generation-toolbar"><label class="inline-field">{{t('生成记录数')}}<input v-model.number="count" type="number" min="1" max="500" :aria-label="t('生成记录数')" :disabled="saving"/></label>
   <template v-if="mongo"><input v-model="name" :aria-label="t('字段名称')" :placeholder="t('字段名称')" :disabled="saving" @keydown.enter.prevent="addField"/><button class="btn secondary small" :disabled="saving||!name.trim()" @click="addField">{{t('新增字段')}}</button></template>
   <span class="toolbar-spacer"/><button class="btn primary small" :disabled="saving" @click="preview">{{t('生成预览')}}</button>
  </div>
  <p v-if="error||props.error" class="inline-message error" role="alert">{{localize(error||props.error||'')}}</p>
  <p v-if="uncertain" class="inline-message error">{{t('写入结果可能不完整，请关闭窗口并刷新检查，勿直接重试。')}}</p>
  <div class="generation-body"><div class="generation-rules"><table class="data-table"><thead><tr><th>{{t('字段')}}</th><th>{{t('类型')}}</th><th>{{t('生成规则')}}</th><th>{{t('规则参数')}}</th></tr></thead><tbody>
   <tr v-for="f in fields" :key="f.name"><td>{{f.name}}<span v-if="f.required" class="required-mark"> *</span></td><td><select v-if="mongo" v-model="f.bsonType" :aria-label="t('值类型')+' '+f.name" :disabled="saving" @change="changeType(f)"><option v-for="kind in mongoGridTypes" :key="kind">{{kind}}</option></select><span v-else>{{f.type}}</span></td>
    <td><select :value="rules[f.name]!.mode" :aria-label="t('生成规则')+' '+f.name" :disabled="saving||f.generated" @change="changeMode(f.name,($event.target as HTMLSelectElement).value as GenerationMode)"><option v-for="mode in generationModesFor(f,mongo)" :key="mode" :value="mode" :disabled="mode==='null'&&!f.nullable||mode==='objectId'&&!mongo">{{t(labels[mode])}}</option></select></td>
    <td><div class="generation-params"><input v-if="params(rules[f.name]!.mode)[0]" v-model="rules[f.name]!.a" :disabled="saving" :aria-label="f.name+' '+t(params(rules[f.name]!.mode)[0]!)" :placeholder="t(params(rules[f.name]!.mode)[0]!)"/><input v-if="params(rules[f.name]!.mode)[1]" v-model="rules[f.name]!.b" :disabled="saving" :aria-label="f.name+' '+t(params(rules[f.name]!.mode)[1]!)" :placeholder="t(params(rules[f.name]!.mode)[1]!)"/><select v-if="rules[f.name]!.mode==='uuid'" v-model="rules[f.name]!.b" :aria-label="f.name+' UUID'" :disabled="saving"><option value="36">UUID (36)</option><option value="32">UUID (32)</option></select></div></td></tr>
  </tbody></table></div>
  <div class="generation-preview"><div class="editor-toolbar"><strong>{{t('数据预览')}}</strong><span class="muted-text">{{records.length}} {{t('条记录')}} · {{t('仅预览前 20 条')}}</span></div><table v-if="batch" class="data-table"><thead><tr><th>#</th><th v-for="f in columns" :key="f">{{f}}</th></tr></thead><tbody><tr v-for="(row,i) in records.slice(0,20)" :key="i"><td>{{i+1}}</td><td v-for="f in columns" :key="f" :title="cell(row,f)">{{cell(row,f)}}</td></tr></tbody></table><p v-else class="compact-help">{{t('配置规则后生成预览；保存使用同一批已预览的数据。')}}</p></div></div>
  <footer class="dialog-footer"><span class="muted-text">{{t('每批最多 500 条、2 MiB；实际约束由数据库验证。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="emit('close')">{{t('取消')}}</button><button class="btn secondary" :disabled="!batch||saving" @click="exportData">{{t('导出 JSON')}}</button><button class="btn primary" :disabled="!batch||saving||!writable" @click="save">{{t('确认新增')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.data-generation-dialog{width:min(1100px,95vw);height:min(760px,91vh);display:flex;flex-direction:column}.generation-toolbar{flex-wrap:wrap}.generation-toolbar input[type=number]{width:90px}.generation-body{flex:1;min-height:0;display:grid;grid-template-rows:minmax(0,1.2fr) minmax(0,1fr);overflow:hidden}.generation-rules,.generation-preview{overflow:auto;min-height:0}.generation-rules table,.generation-preview table{width:100%;table-layout:fixed}.generation-rules th:first-child{width:18%}.generation-rules th:nth-child(2){width:20%}.generation-rules th:nth-child(3){width:20%}.generation-rules td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:5px}.generation-rules select,.generation-params input{width:100%;min-width:0}.generation-params{display:flex;gap:4px}.generation-preview{border-top:1px solid var(--border)}.generation-preview td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.required-mark{color:var(--danger)}</style>
