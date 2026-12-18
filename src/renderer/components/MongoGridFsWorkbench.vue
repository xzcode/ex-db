<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {gridFsMetadata,gridFsBucket} from '../../shared/mongo-gridfs'
import {protectedDatabase} from '../../shared/database-admin'
import type {ExplorerNode,SessionInfo,OperationResult} from '../../shared/types'
import type {FileTransferJob} from '../../shared/file-transfer'
import ResultGrid from './ResultGrid.vue'
const props=defineProps<{session:SessionInfo;node:ExplorerNode;active:boolean}>()
const emit=defineEmits<{busyChange:[busy:boolean];updateSession:[session:SessionInfo];disconnect:[]}>()
const search=ref(''),appliedSearch=ref(''),offset=ref(0),limit=100
const result=ref<OperationResult>(),selected=ref(-1),busy=ref(false),error=ref(''),job=ref<FileTransferJob>(),metadataOpen=ref(false),deleteOpen=ref(false),confirmName=ref('')
const running=computed(()=>job.value?.state==='running')
const locked=computed(()=>busy.value||running.value)
const writable=computed(()=>props.session.writable&&!protectedDatabase('mongodb',props.node.database||''))
const target=computed(()=>({database:props.node.database||'',entity:props.node.entity||''}))
const bucket=computed(()=>gridFsBucket(target.value.entity))
const baseline=computed(()=>result.value?.documents?.[selected.value])
const file=computed(()=>{try{return baseline.value?gridFsMetadata(baseline.value):undefined}catch{return undefined}})
const percent=computed(()=>job.value?.totalBytes===undefined?undefined:job.value.totalBytes===0?job.value.state==='completed'?100:0:Math.max(0,Math.min(100,Math.floor(job.value.bytes/job.value.totalBytes*100))) )
const statusLabels={running:'正在传输',completed:'传输完成',failed:'传输失败',cancelled:'已取消',uncertain:'GridFS 上传结果不确定，请刷新核对'}
const visibleRows=computed(()=>result.value?.rows.map((row,i)=>{try{const m=gridFsMetadata(result.value!.documents![i]!);return {...row,filename:m.name,length:m.length===undefined?row.length:String(m.length)}}catch{return row}})||[])
const columns=computed(()=>['_id','filename','length','uploadDate','chunkSize','metadata'].filter(key=>result.value?.columns.includes(key)))
let timer:ReturnType<typeof setInterval>|undefined,disposed=false,polling=false
watch(locked,v=>emit('busyChange',v),{flush:'sync'})
function fail(e:unknown){error.value=displayOperationError(e)}
async function load(next=0,query=appliedSearch.value){
 if(locked.value||disposed)return
 busy.value=true;error.value=''
 try{
  const data=await window.dbex.execute(props.session.id,{action:'mongo.gridfsList',...target.value,search:query,offset:next,limit})
  if(disposed)return
  result.value=data;offset.value=next;appliedSearch.value=query;search.value=query;selected.value=-1;metadataOpen.value=false;deleteOpen.value=false
  if(data.disconnected)emit('disconnect')
 }catch(e){if(!disposed)fail(e)}finally{busy.value=false}
}
async function unlock(){
 if(locked.value||protectedDatabase('mongodb',target.value.database))return
 busy.value=true;error.value=''
 try{emit('updateSession',await window.dbex.setWriteAccess(props.session.id,!props.session.writable))}catch(e){fail(e)}finally{busy.value=false}
}
async function transfer(direction:'upload'|'download'){
 if(locked.value||direction==='upload'&&!writable.value||direction==='download'&&(!baseline.value||file.value?.length===undefined))return
 busy.value=true;error.value=''
 try{
  const next=await window.dbex.startGridFsTransfer(props.session.id,{...target.value,direction,...(direction==='download'?{baseline:baseline.value}: {})})
  if(disposed){if(next?.state==='running')void window.dbex.cancelFileTransfer(next.id).catch(()=>{});return}
  if(next)job.value=next
 }catch(e){if(!disposed)fail(e)}finally{busy.value=false}
}
async function poll(){
 if(disposed||polling||!running.value||!job.value)return
 polling=true
 try{
  const next=await window.dbex.getFileTransferJob()
  if(!next||next.id!==job.value?.id){if(!disposed&&job.value){job.value={...job.value,state:job.value.direction==='import'?'uncertain':'failed',error:'GRIDFS: 传输状态不可用'}}return}
  if(disposed)return
  job.value=next
  if(next.state==='completed'&&next.direction==='import')await load(0)
 }catch(e){if(!disposed)fail(e)}finally{polling=false}
}
async function cancel(){if(!running.value||!job.value)return;try{await window.dbex.cancelFileTransfer(job.value.id)}catch(e){fail(e)}}
function openDelete(){if(locked.value||!writable.value||!file.value)return;confirmName.value='';deleteOpen.value=true;error.value=''}
async function remove(){
 const old=baseline.value
 if(locked.value||!writable.value||!old||!file.value||confirmName.value!==file.value.name)return
 busy.value=true;error.value=''
 try{await window.dbex.execute(props.session.id,{action:'mongo.gridfsDelete',...target.value,baseline:old,confirmed:true});deleteOpen.value=false;busy.value=false;await load(0)}catch(e){fail(e)}finally{busy.value=false}
}
async function copyMetadata(){if(!baseline.value)return;try{await window.dbex.copyText(baseline.value)}catch(e){fail(e)}}
onMounted(()=>{void load();timer=setInterval(()=>void poll(),400)})
onBeforeUnmount(()=>{disposed=true;if(timer)clearInterval(timer);if(running.value&&job.value)void window.dbex.cancelFileTransfer(job.value.id).catch(()=>{});emit('busyChange',false)})
</script>
<template>
 <section class="workbench gridfs-workbench">
  <header class="workbench-header"><div><h2>{{bucket}} · GridFS</h2><span class="muted-text">{{session.name}} / {{target.database}}</span></div><button class="btn secondary small" :disabled="locked||protectedDatabase('mongodb',target.database)" @click="unlock">{{t(session.writable?'写入已启用':'只读 · 启用写入')}}</button></header>
  <p class="compact-help">{{t('GridFS 文件元数据浏览、上传和下载；删除操作需要写入权限。')}}</p>
  <div class="editor-toolbar gridfs-tools"><input v-model="search" :aria-label="t('搜索文件名')" :placeholder="t('搜索文件名')" :disabled="locked" @keydown.enter="load(0,search)"/><button class="btn secondary small" :disabled="locked" @click="load(0,search)">{{t('搜索')}}</button><button class="btn secondary small" :disabled="locked" @click="load(offset)">{{t('刷新')}}</button><span class="toolbar-spacer"/><button class="btn primary small" :disabled="locked||!writable" @click="transfer('upload')">{{t('上传文件')}}</button><button class="btn secondary small" :disabled="locked||!file||file.length===undefined" @click="transfer('download')">{{t('下载文件')}}</button><button class="btn secondary small" :disabled="locked||!baseline" @click="metadataOpen=true">{{t('文件元数据')}}</button><button class="btn danger-text small" :disabled="locked||!writable||!file" @click="openDelete">{{t('删除文件')}}</button></div>
  <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
  <div v-if="job" class="gridfs-progress"><div class="editor-toolbar"><strong>{{t(statusLabels[job.state])}} · {{job.file}}</strong><span class="toolbar-spacer"/><span>{{job.bytes}}<template v-if="job.totalBytes!==undefined"> / {{job.totalBytes}}</template> bytes<template v-if="percent!==undefined"> · {{percent}}%</template></span><button v-if="running" class="btn secondary small" @click="cancel">{{t('取消传输')}}</button><button v-else class="btn secondary small" @click="job=undefined">{{t('关闭')}}</button></div><progress v-if="running||job.state==='completed'" :value="percent" max="100" :aria-label="t('传输进度')"/><p v-if="job.error" class="inline-message error">{{localize(job.error)}}</p></div>
  <p v-if="result?.truncated&&result.truncationReason!=='page'" class="inline-message error">{{t('部分统计结果不完整。')}}</p>
  <div class="gridfs-results"><ResultGrid :columns="columns" :rows="visibleRows" :selected="selected" :active="active" :offset="offset" @select="i=>{if(!locked)selected=i}" @open="i=>{if(!locked){selected=i;metadataOpen=!!baseline}}"/></div>
  <footer class="editor-toolbar gridfs-footer"><span>{{t('当前页')}} {{visibleRows.length}} · {{visibleRows.length?offset+1:0}}–{{offset+visibleRows.length}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="locked||offset===0" @click="load(Math.max(0,offset-limit))">{{t('上一页')}}</button><button class="btn secondary small" :disabled="locked||result?.nextOffset===undefined" @click="load(result?.nextOffset)">{{t('下一页')}}</button></footer>
  <Teleport to="body"><div v-if="metadataOpen&&active&&baseline" class="modal-backdrop" @keydown.esc.stop="metadataOpen=false"><section class="dialog gridfs-metadata-dialog" role="dialog" aria-modal="true" :aria-label="t('文件元数据')"><header class="dialog-header"><h2>{{t('文件元数据')}}</h2><button class="icon-button" :aria-label="t('关闭')" @click="metadataOpen=false">×</button></header><div class="dialog-body"><pre>{{baseline}}</pre></div><footer class="dialog-footer"><button class="btn secondary" @click="copyMetadata">{{t('复制')}}</button><button class="btn primary" @click="metadataOpen=false">{{t('关闭')}}</button></footer></section></div></Teleport>
  <Teleport to="body"><div v-if="deleteOpen&&active&&file" class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" :aria-label="t('删除 GridFS 文件')"><header class="dialog-header"><h2>{{t('删除 GridFS 文件')}}</h2></header><div class="dialog-body"><p class="inline-message error">{{t('永久删除选中的文件及其数据块；同名其他文件不受影响。')}}</p><p>{{file.name}}</p><label class="field">{{t('输入文件名以确认删除')}}<input v-model="confirmName" :aria-label="t('输入文件名以确认删除')" :disabled="busy"/></label><p v-if="error" class="inline-message error">{{localize(error)}}</p></div><footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="deleteOpen=false">{{t('取消')}}</button><button class="btn danger" :disabled="busy||confirmName!==file.name" @click="remove">{{t('删除文件')}}</button></footer></section></div></Teleport>
 </section>
</template>
<style scoped>
.gridfs-workbench{display:flex;flex-direction:column;min-height:0;height:100%;overflow:hidden}.gridfs-results{flex:1;min-height:0;overflow:auto}.gridfs-tools{flex-wrap:wrap}.gridfs-progress{border:1px solid var(--border);padding:8px;margin:4px 12px}.gridfs-progress progress{width:100%;height:8px}.gridfs-metadata-dialog{width:min(900px,94vw);max-height:88vh;display:flex;flex-direction:column}.gridfs-metadata-dialog .dialog-body{overflow:auto}.gridfs-metadata-dialog pre{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font:12px ui-monospace,monospace}.gridfs-footer{flex-shrink:0}
</style>
