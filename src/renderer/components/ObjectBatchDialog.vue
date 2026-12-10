<script setup lang="ts">
import {computed,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {normalizeObjectBatch,type ObjectBatchMode,type ObjectBatchTarget,type ObjectBatchResult} from '../../shared/object-batch'
import {batchMenuLabels} from '../../shared/object-menu'
import type {SessionInfo,ExplorerNode,DatabaseOperation} from '../../shared/types'
const props=defineProps<{session:SessionInfo;database:string;nodes:ExplorerNode[];mode:ObjectBatchMode}>()
const emit=defineEmits<{close:[result?:ObjectBatchResult,attempted?:boolean];session:[value:SessionInfo];disconnect:[]}>()
const copying=computed(()=>props.mode==='copy-data'||props.mode==='copy-structure')
const items=ref<ObjectBatchTarget[]>(props.nodes.map(n=>({entity:n.entity!,...(copying.value?{target:[...n.entity!].slice(0,59).join('')+'_copy'}:{})})))
const acknowledged=ref(false),busy=ref(false),writable=ref(props.session.writable),attempted=ref(false),error=ref(''),outcome=ref<ObjectBatchResult>()
const normalized=computed(()=>{try{return normalizeObjectBatch(props.session.kind as 'mysql'|'mariadb'|'mongodb',props.database,props.mode,items.value)}catch{return undefined}})
const valid=computed(()=>!!normalized.value&&writable.value&&!busy.value&&!attempted.value&&acknowledged.value)
async function unlock(){if(busy.value)return;busy.value=true;error.value='';try{const s=await window.dbex.setWriteAccess(props.session.id,true);writable.value=s.writable;emit('session',s)}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
async function run(){
 if(!valid.value)return
 busy.value=true;error.value='';attempted.value=true
 try{
  const op:DatabaseOperation=props.session.kind==='mongodb'?{action:'mongo.objectBatch',...normalized.value!,confirmed:true}:{action:'mysql.objectBatch',...normalized.value!,confirmed:true}
  const result=await window.dbex.execute(props.session.id,op)
  if(!result.objectBatch)throw Error('OBJECT_BATCH: 批量结果不完整，请检查目标数据库')
  outcome.value=result.objectBatch
  if(result.disconnected)emit('disconnect')
 }catch(e){error.value=displayOperationError(e)}
 finally{busy.value=false}
}
function close(){if(!busy.value)emit('close',outcome.value,attempted.value)}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog object-batch-dialog" role="dialog" :aria-label="t('批量对象操作')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}}</span><h2>{{t(batchMenuLabels[mode])}}</h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="dialog-body"><p v-if="copying" class="helper field-wide">{{t('复制仅支持普通无外键和触发器的 InnoDB 表，不覆盖目标表。')}}</p><p v-else class="inline-message error field-wide">{{t(mode==='drop'?'删除对象会永久移除结构及数据。':mode==='truncate'?'截断表删除所有记录并重置自增计数。':'清空对象删除所有记录，但保留结构；可能触发级联操作。')}}</p>
   <p class="helper field-wide">{{t('逐对象执行，失败即停止；已经完成的操作不会自动回滚。')}}</p>
   <div class="batch-object-list field-wide"><table class="data-table"><thead><tr><th>{{t('对象名称')}}</th><th v-if="copying">{{t('目标表名称')}}</th><th v-if="attempted">{{t('状态')}}</th></tr></thead><tbody><tr v-for="item in items" :key="item.entity"><td>{{item.entity}}</td><td v-if="copying"><input v-model="item.target" :aria-label="t('目标表名称')+' '+item.entity" :disabled="busy||attempted" maxlength="64" @input="acknowledged=false"/></td><td v-if="attempted">{{outcome?.completed.includes(item.entity)?t('已完成'):outcome?.failed===item.entity?t('需核对'):t('未确认完成')}}</td></tr></tbody></table></div>
   <p v-if="outcome?.created.length" class="helper field-wide">{{t('已创建的表')}}：{{outcome.created.join(', ')}}</p>
   <p v-if="outcome" class="helper field-wide">{{outcome.completed.length}} / {{outcome.total}} {{t('已完成')}}<template v-if="outcome.failed"> · {{localize(outcome.error||'')}}</template></p>
   <p v-if="error" class="inline-message error field-wide" role="alert">{{localize(error)}}</p>
   <p v-if="attempted&&(outcome?.uncertain||!outcome)" class="inline-message error field-wide">{{t('请刷新并检查数据库实际状态，不要直接重试。')}}</p>
   <button v-if="!writable&&!attempted" class="btn secondary field-wide" :disabled="busy" @click="unlock">{{t('启用写入')}}</button>
   <label class="inline-field field-wide"><input v-model="acknowledged" type="checkbox" :disabled="busy||attempted"/>{{t('确认所选对象及操作范围')}}</label>
  </div>
  <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="close">{{t(attempted?'关闭':'取消')}}</button><button class="btn primary" :class="{'danger-text':!copying}" :disabled="!valid" @click="run">{{t('确认执行')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.object-batch-dialog{width:min(720px,92vw);max-height:88vh}.batch-object-list{max-height:45vh;overflow:auto}.batch-object-list table{width:100%;table-layout:fixed}.batch-object-list td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.batch-object-list input{width:100%;min-width:0}</style>
