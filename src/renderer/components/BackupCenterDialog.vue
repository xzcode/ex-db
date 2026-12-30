<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {restorableBackup,sameBackupServer,type BackupRecord,type MongoHistoryTarget} from '../../shared/backup-history'
import {normalizeMongoRestore,type BackupToolStatus} from '../../shared/native-backup'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import type {SessionInfo} from '../../shared/types'
const props=defineProps<{session:SessionInfo;databases:string[];initialDatabase?:string}>()
const emit=defineEmits<{close:[];session:[SessionInfo];busyChange:[boolean];native:[database:string];maintenance:[database:string];disconnect:[]}>()
const root=ref<HTMLElement>()
useDialogFocus(root,()=>root.value?.querySelector<HTMLInputElement>('.backup-history-list input')||undefined)
const sessionId=props.session.id
let disposed=false,initialized=false
const current=()=>!disposed&&props.session.id===sessionId
const records=ref<BackupRecord[]>([]),selectedId=ref(''),search=ref(''),filter=ref('all'),database=ref(props.initialDatabase&&props.databases.includes(props.initialDatabase)?props.initialDatabase:props.databases[0]||''),busy=ref(false),error=ref(''),notice=ref('')
const historyReady=ref(false),historyError=ref(''),historyAt=ref<number>(),operation=ref(''),cancellable=ref(false),cancelling=ref(false)
const blocked=computed(()=>busy.value||cancelling.value)
const redisPattern=ref('*'),redisReplace=ref(false),historyReplace=ref(false),mongoDb=ref(''),mongoEntity=ref(''),statusFilter=ref('all'),scopeFilter=ref('all'),integrityFilter=ref('all'),tools=ref<BackupToolStatus[]>([]),toolsError=ref('')
const targetReviewed=ref(false),checkEvidence=ref<{scope:string;at:number;kind:'mongo'|'sqlite'}>()
const chMode=ref<'backup'|'restore'>('backup'),chTable=ref(''),chDisk=ref(''),chFile=ref(''),chTarget=ref(''),chTables=ref<string[]>([]),chDisks=ref<string[]>([]),chJobs=ref<Record<string,string>[]>([]),chNext=ref<number>(),chOffset=ref(0),chJobsLoaded=ref(false),chJobsError=ref('')
const sameServer=(r:BackupRecord)=>sameBackupServer(r,props.session)
const rows=computed(()=>records.value.filter(r=>(filter.value==='all'||r.direction===filter.value)&&(statusFilter.value==='all'||r.state===statusFilter.value)&&(scopeFilter.value==='all'||(scopeFilter.value==='current')===sameServer(r))&&(integrityFilter.value==='all'||restorableBackup(r)&&(r.integrity||'unchecked')===integrityFilter.value)&&[r.database,r.entity,r.file,r.connectionName,r.host,r.serverFile,r.sourceDatabase,r.sourceEntity,r.targetEntity,r.pattern].some(v=>String(v||'').toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase()))))
const selected=computed(()=>historyReady.value?rows.value.find(r=>r.id===selectedId.value):undefined)
const states={running:'正在执行',completed:'已完成',failed:'失败',uncertain:'结果不确定',submitted:'已提交'}
const integrityLabels={match:'校验一致',changed:'文件已变化',missing:'文件不存在',unavailable:'无法校验',unchecked:'尚未校验'}
const formats={sql:'SQL',archive:'MongoDB archive',sqlite:'SQLite',redis:'Redis JSONL',clickhouse:'ClickHouse'}
const counts=computed(()=>({backup:records.value.filter(r=>r.direction==='backup'&&r.state==='completed').length,active:records.value.filter(r=>r.state==='running'||r.state==='submitted').length,attention:records.value.filter(r=>r.state==='failed'||r.state==='uncertain'||r.integrity==='changed'||r.integrity==='missing'||r.integrity==='unavailable').length}))
const needsUnlock=computed(()=>props.session.kind!=='sqlite'&&!props.session.writable)
const databaseReady=computed(()=>!!database.value&&props.databases.includes(database.value))
const redisSupported=computed(()=>props.session.kind==='redis'&&(!props.session.redisMode||props.session.redisMode==='standalone'))
const fileReady=computed(()=>!!selected.value&&restorableBackup(selected.value)&&selected.value.kind===props.session.kind&&selected.value.integrity!=='changed'&&selected.value.integrity!=='missing')
const mongoValid=computed(()=>{
 const r=selected.value;if(props.session.kind!=='mongodb'||!r)return true
 try{normalizeMongoRestore('mongo-restore',mongoDb.value,r.entity?mongoEntity.value:undefined,{sourceDatabase:r.database,sourceEntity:r.entity,mode:'restore'});return true}catch{return false}
})
const targetScope=computed(()=>{const r=selected.value;if(!r)return '';return props.session.kind==='sqlite'?t('恢复到新文件'):props.session.name+' · '+props.session.displayHost+' / '+(props.session.kind==='mongodb'?mongoDb.value+(r.entity?'.'+mongoEntity.value:''):r.database+(r.entity?'.'+r.entity:''))})
const crossTarget=computed(()=>!!selected.value&&props.session.kind!=='sqlite'&&!sameServer(selected.value))
const reviewScope=computed(()=>{const r=selected.value;return r?JSON.stringify([sessionId,r.id,r.file,r.review?.sha256,r.review?.bytes,r.integrity,r.kind,targetScope.value,historyReplace.value]):''})
const verifiedCheck=computed(()=>checkEvidence.value?.scope===reviewScope.value?checkEvidence.value:undefined)
const canCheck=computed(()=>fileReady.value&&!blocked.value&&!props.session.transaction&&mongoValid.value&&['sqlite','mongodb'].includes(props.session.kind))
const canRestore=computed(()=>fileReady.value&&!needsUnlock.value&&!props.session.transaction&&!blocked.value&&mongoValid.value&&(!crossTarget.value||targetReviewed.value)&&(props.session.kind!=='redis'||redisSupported.value&&props.databases.includes(selected.value!.database)))
const canChRun=computed(()=>props.session.kind==='clickhouse'&&databaseReady.value&&!!chTable.value.trim()&&!!chDisk.value.trim()&&!!chFile.value.trim()&&(chMode.value==='backup'||!!chTarget.value.trim()&&chTarget.value!==chTable.value)&&props.session.writable&&!blocked.value&&!props.session.transaction)
const canServerStatus=computed(()=>!!selected.value?.serverJob&&sameServer(selected.value))
const canServerRestore=computed(()=>!!selected.value&&selected.value.kind==='clickhouse'&&selected.value.direction==='backup'&&selected.value.state==='completed'&&sameServer(selected.value)&&!!selected.value.disk&&!!selected.value.serverFile&&!!selected.value.entity&&props.databases.includes(selected.value.database))
const canNative=computed(()=>['mysql','mariadb','mongodb'].includes(props.session.kind)&&databaseReady.value)
const canMaintain=computed(()=>['mysql','mariadb','mongodb','sqlite'].includes(props.session.kind)&&!!database.value&&!['mysql','sys','performance_schema','information_schema','admin','config','local'].includes(database.value.toLowerCase()))
function selectRecord(id:string){if(!blocked.value&&historyReady.value&&rows.value.some(r=>r.id===id))selectedId.value=id}
watch(rows,visible=>{if(selectedId.value&&!visible.some(r=>r.id===selectedId.value))selectedId.value=''},{flush:'sync'})
watch(selectedId,()=>{const r=records.value.find(r=>r.id===selectedId.value);mongoDb.value=r?.database||'';mongoEntity.value=r?.entity||'';historyReplace.value=false;error.value='';notice.value='';targetReviewed.value=false;checkEvidence.value=undefined},{flush:'sync'})
watch(reviewScope,()=>{targetReviewed.value=false;checkEvidence.value=undefined},{flush:'sync'})
async function task(label:string,fn:()=>Promise<void>,canCancel=false){
 if(blocked.value||!current())return
 busy.value=true;operation.value=label;cancellable.value=canCancel;error.value='';notice.value='';emit('busyChange',true)
 try{await fn()}catch(e){if(current())error.value=displayOperationError(e)}
 finally{if(current()){busy.value=false;cancellable.value=false;operation.value='';if(!cancelling.value)emit('busyChange',false)}}
}
async function reload(){
 historyError.value=''
 try{
  const result=await window.dbex.listBackupHistory(sessionId)
  if(!current())return
  records.value=result
  historyReady.value=true;historyAt.value=Date.now()
  if(!initialized){initialized=true;selectedId.value=rows.value.find(sameServer)?.id||rows.value[0]?.id||''}
  else if(!rows.value.some(r=>r.id===selectedId.value))selectedId.value=''
 }catch(e){if(current()){historyReady.value=false;targetReviewed.value=false;checkEvidence.value=undefined;historyError.value=displayOperationError(e)}}
}
async function reloadAfterWork(){cancellable.value=false;operation.value='正在刷新备份记录';if(current())await reload()}
async function refresh(){await task('正在刷新备份记录',async()=>{checkEvidence.value=undefined;await reload();tools.value=[];toolsError.value='';if(canNative.value)try{const result=await window.dbex.backupToolStatus(sessionId);if(current())tools.value=result}catch(e){if(current())toolsError.value=displayOperationError(e)}})}
async function verify(){const r=selected.value;if(!r||!restorableBackup(r))return;await task('正在校验备份文件',async()=>{checkEvidence.value=undefined;const result=await window.dbex.verifyBackup(sessionId,r.id);if(!current())return;if(result.id!==r.id)throw Error('BACKUP_HISTORY: 备份历史不可用或格式无效');records.value=records.value.map(row=>row.id===r.id?result:row);await reload()})}
async function forget(){const r=selected.value;if(!r||r.state==='running'||r.state==='submitted')return;await task('正在更新备份记录',async()=>{await window.dbex.forgetBackup(sessionId,r.id);await reload()})}
async function checkSqlite(){
 const r=selected.value;if(!r||props.session.kind!=='sqlite'||!canCheck.value)return
 const scope=reviewScope.value
 await task('正在检查独立 SQLite 副本',async()=>{checkEvidence.value=undefined;if(await window.dbex.checkSqliteBackup(sessionId,r.id)&&current()&&reviewScope.value===scope){checkEvidence.value={scope,kind:'sqlite',at:Date.now()}}},true)
}
async function restore(checkOnly=false){
 const r=selected.value
 if(!r||checkOnly&&(!canCheck.value||props.session.kind!=='mongodb')||!checkOnly&&!canRestore.value)return
 const scope=reviewScope.value,replace=historyReplace.value
 const target:MongoHistoryTarget|undefined=props.session.kind==='mongodb'?{database:mongoDb.value,entity:r.entity?mongoEntity.value:undefined,checkOnly}:undefined
 await task(checkOnly?'正在执行恢复预检':'正在处理恢复任务',async()=>{
  checkEvidence.value=undefined
  let success=false
  try{success=await window.dbex.restoreBackup(sessionId,r.id,replace,target);if(current()&&success&&!checkOnly)notice.value=t('操作已完成')}
  finally{if(current())await reloadAfterWork()}
  if(current()&&success&&checkOnly&&reviewScope.value===scope)checkEvidence.value={scope,kind:'mongo',at:Date.now()}
 },true)
}
async function sqliteBackup(){if(props.session.transaction)return;await task('正在处理备份任务',async()=>{try{if(await window.dbex.backupSqlite(sessionId)&&current())notice.value=t('操作已完成')}finally{if(current())await reloadAfterWork()}},true)}
async function unlock(){if(props.session.transaction)return;await task('正在申请写入权限',async()=>{const s=await window.dbex.setWriteAccess(sessionId,true);if(current())emit('session',s)})}
async function sqliteRestore(){if(props.session.transaction)return;await task('正在处理恢复任务',async()=>{try{if(await window.dbex.restoreSqliteFile(sessionId)&&current())notice.value=t('操作已完成')}finally{if(current())await reloadAfterWork()}},true)}
async function redisRun(direction:'backup'|'restore'){
 if(!redisSupported.value||!databaseReady.value||props.session.transaction||direction==='restore'&&needsUnlock.value||direction==='backup'&&!redisPattern.value)return
 const input={direction,database:database.value,...(direction==='backup'?{pattern:redisPattern.value}:{replace:redisReplace.value})}
 await task(direction==='backup'?'正在处理备份任务':'正在处理恢复任务',async()=>{try{if(await window.dbex.redisBackup(sessionId,input)&&current())notice.value=t('操作已完成')}finally{if(current())await reloadAfterWork()}},true)
}
async function loadChCatalog(){
 const db=database.value
 chTables.value=[];chDisks.value=[]
 if(props.session.kind!=='clickhouse'||!databaseReady.value)return
 const tables=await window.dbex.children(sessionId,db)
 const disks=await window.dbex.execute(sessionId,{action:'clickhouse.backupCatalog',view:'disks',limit:100})
 if(!current()||database.value!==db)return
 chTables.value=tables.filter(n=>n.kind==='table'&&!n.readOnly).map(n=>n.entity!).filter(Boolean)
 chDisks.value=disks.rows.map(r=>r.name).filter((x):x is string=>!!x)
}
async function chCatalog(){await task('正在加载备份目录',loadChCatalog)}
function changeDatabase(){
 if(blocked.value)return
 redisReplace.value=false
 chTable.value='';chFile.value='';chTarget.value='';chDisk.value='';chTables.value=[];chDisks.value=[]
 if(props.session.kind==='clickhouse')void chCatalog()
}
function changeChMode(){if(!blocked.value){chFile.value='';chTarget.value=''}}
async function chServerJobs(offset=0){await task('正在查询服务端任务',async()=>{
 chJobs.value=[];chNext.value=undefined;chJobsLoaded.value=false;chJobsError.value='';chOffset.value=offset
 try{const r=await window.dbex.execute(sessionId,{action:'clickhouse.backupCatalog',view:'jobs',offset,limit:100});if(current()){chJobs.value=r.rows;chNext.value=r.nextOffset;chJobsLoaded.value=true}}
 catch(e){if(current())chJobsError.value=displayOperationError(e)}
})}
async function chRun(){
 if(!canChRun.value)return
 const db=database.value,entity=chTable.value
 const change=chMode.value==='backup'?{kind:'backup' as const,disk:chDisk.value,file:chFile.value}:{kind:'restore' as const,disk:chDisk.value,file:chFile.value,newTable:chTarget.value}
 await task('正在提交服务端备份任务',async()=>{try{const result=await window.dbex.execute(sessionId,{action:'clickhouse.change',database:db,entity,change,confirmed:true});if(current())notice.value=t('ClickHouse 操作已提交，请刷新任务状态；取消不回滚已完成的修改。')+' · '+(result.backupId||'')}finally{if(current())await reloadAfterWork()}},true)
}
async function serverStatus(){const r=selected.value;if(!r||!canServerStatus.value)return;await task('正在查询服务端任务',async()=>{const result=await window.dbex.refreshBackupJob(sessionId,r.id);if(current()){if(result.id!==r.id)throw Error('BACKUP_HISTORY: 备份历史不可用或格式无效');records.value=records.value.map(row=>row.id===r.id?result:row);await reload()}})}
async function prefillServerRestore(){
 const r=selected.value;if(!r||!canServerRestore.value||blocked.value)return
 database.value=r.database;chMode.value='restore';chTable.value=r.entity!;chDisk.value=r.disk!;chFile.value=r.serverFile!;chTarget.value=''
 await chCatalog()
}
async function copyRecord(){const r=selected.value;if(r)await task('正在复制记录',async()=>{await window.dbex.copyText(JSON.stringify(r,null,2));if(current())notice.value=t('已复制到剪贴板')})}
async function cancel(){
 if(!busy.value||!cancellable.value||cancelling.value||!current())return
 cancelling.value=true
 try{await window.dbex.cancel(sessionId);if(current())emit('disconnect')}
 catch(e){if(current())error.value=displayOperationError(e)}
 finally{if(current()){cancelling.value=false;if(!busy.value)emit('busyChange',false)}}
}
function close(){if(!blocked.value)emit('close')}
watch(()=>props.databases,databases=>{if(!blocked.value&&!databases.includes(database.value)){database.value=databases[0]||'';changeDatabase()}},{deep:true})
onMounted(async()=>{await refresh();if(current()&&props.session.kind==='clickhouse')await chCatalog()})
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
</script>

<template>
<Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section ref="root" class="dialog backup-center" role="dialog" aria-modal="true" :aria-label="t('备份管理')">
<header class="dialog-header"><UiIcon name="backup"/><div class="backup-title"><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('备份管理')}}</h2></div><UiToolButton icon="close" :label="t('关闭')" compact variant="quiet" :disabled="blocked" @click="close"/></header>
<div class="backup-content">
<div class="editor-toolbar backup-center-toolbar"><label v-if="session.kind!=='sqlite'" class="inline-field">{{t('数据库')}}<select v-model="database" :aria-label="t('数据库')" :disabled="blocked" @change="changeDatabase"><option v-for="db in databases" :key="db" :value="db">{{db}}</option></select></label>
<button v-if="canNative" class="btn primary small" :disabled="blocked||session.transaction" @click="emit('native',database)">{{t('新建备份或恢复')}}</button><button v-if="session.kind==='sqlite'" class="btn primary small" :disabled="blocked||session.transaction" @click="sqliteBackup">{{t('备份数据库')}}</button><button v-if="session.kind==='sqlite'" class="btn secondary small" :disabled="blocked||session.transaction" @click="sqliteRestore">{{t('恢复到新文件')}}</button><button v-if="canMaintain" class="btn secondary small" :disabled="blocked||session.transaction" @click="emit('maintenance',database)">{{t('数据库维护')}}</button><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="blocked" @click="refresh">{{t('刷新')}}</button></div>
<section v-if="session.kind==='redis'" class="engine-backup-options">
<p v-if="!redisSupported" class="compact-help">{{t('Redis 存档仅支持独立主节点的当前数据库。')}}</p><template v-else><div class="editor-toolbar"><label class="inline-field">{{t('匹配模式')}}<input v-model="redisPattern" :aria-label="t('匹配模式')" :disabled="blocked" placeholder="*"/></label><button class="btn primary small" :disabled="blocked||!redisPattern||!database||session.transaction" @click="redisRun('backup')">{{t('备份 Key 存档')}}</button><label class="inline-field"><input v-model="redisReplace" type="checkbox" :disabled="blocked"/>{{t('允许覆盖同名 Key')}}</label><button v-if="needsUnlock" class="btn secondary small" :disabled="blocked||session.transaction" @click="unlock">{{t('启用写入')}}</button><button class="btn secondary small" :disabled="blocked||needsUnlock||!database||session.transaction" @click="redisRun('restore')">{{t('恢复 Key 存档')}}</button></div><p class="compact-help">{{t('SCAN 存档不是一致性快照；已过期 Key 不会恢复。')}}</p></template></section>
<section v-if="session.kind==='clickhouse'" class="engine-backup-options">
<div class="editor-toolbar"><select v-model="chMode" :aria-label="t('操作：')" :disabled="blocked" @change="changeChMode"><option value="backup">BACKUP TABLE</option><option value="restore">RESTORE TABLE</option></select><button v-if="needsUnlock" class="btn secondary small" :disabled="blocked" @click="unlock">{{t('启用写入')}}</button><button class="btn secondary small" :disabled="blocked" @click="chCatalog">{{t('刷新对象')}}</button><button class="btn secondary small" :disabled="blocked" @click="chServerJobs()">{{t('查看服务端备份任务')}}</button></div>
<div class="ch-backup-fields"><label class="field">{{t('目标数据表')}}<input v-model="chTable" list="backup-ch-tables" :aria-label="t('目标数据表')" :disabled="blocked"/></label><datalist id="backup-ch-tables"><option v-for="name in chTables" :key="name" :value="name"/></datalist><label class="field">{{t('服务器备份磁盘')}}<input v-model="chDisk" list="backup-ch-disks" :aria-label="t('服务器备份磁盘')" :disabled="blocked"/></label><datalist id="backup-ch-disks"><option v-for="name in chDisks" :key="name" :value="name"/></datalist><label class="field">{{t('服务器备份名称')}}<input v-model="chFile" :aria-label="t('服务器备份名称')" :disabled="blocked"/></label><label v-if="chMode==='restore'" class="field">{{t('恢复到新表')}}<input v-model="chTarget" :aria-label="t('恢复到新表')" :disabled="blocked"/></label></div><div class="editor-toolbar"><span class="compact-help">{{t('备份位于服务器授权磁盘，不是本地文件。')}}</span><span class="toolbar-spacer"/><button class="btn primary small" :disabled="!canChRun" @click="chRun">{{t('确认执行')}}</button></div>
<div v-if="chJobsLoaded||chJobsError" class="server-backup-jobs"><p v-if="chJobsError" class="inline-message error" role="alert">{{localize(chJobsError)}} <button class="btn secondary small" :disabled="blocked" @click="chServerJobs(chOffset)">{{t('重试')}}</button></p><p v-else-if="!chJobs.length" class="compact-help">{{t('当前页没有服务端任务')}}</p><table><thead><tr><th>ID</th><th>{{t('状态')}}</th><th>{{t('时间')}}</th><th>Bytes</th></tr></thead><tbody><tr v-for="job in chJobs" :key="job.id"><td>{{job.id}}</td><td>{{job.status}}</td><td>{{job.start_time}}</td><td>{{job.total_size}}</td></tr></tbody></table><div class="editor-toolbar"><button class="btn secondary small" :disabled="blocked||chOffset===0" @click="chServerJobs(Math.max(0,chOffset-100))">{{t('上一页')}}</button><button class="btn secondary small" :disabled="blocked||chNext===undefined" @click="chServerJobs(chNext)">{{t('下一页')}}</button></div></div></section>
<div v-if="tools.length" class="backup-tool-status"><span v-for="tool in tools" :key="tool.task" :class="{unavailable:!tool.available}">{{tool.tool}} · {{t(tool.available?'可用':tool.reason==='route'?'连接方式暂不支持':'未配置或不可执行')}}</span></div>
<p v-if="toolsError" class="inline-message error">{{t('工具状态查询失败')}}: {{localize(toolsError)}}</p>
<div class="backup-overview"><div><small>{{t('已完成备份')}}</small><strong>{{counts.backup}}</strong></div><div><small>{{t('活动任务')}}</small><strong>{{counts.active}}</strong></div><div><small>{{t('需要核对')}}</small><strong>{{counts.attention}}</strong></div></div>
<p class="compact-help">{{t('历史仅保存操作元数据及文件校验和，不保存数据库密码。校验一致不代表恢复成功。')}}</p>
<p v-if="blocked" role="status" class="backup-operation"><UiIcon name="activity"/>{{t(cancelling?'正在取消任务':operation)}}<span class="muted-text">{{t('请以实际任务返回结果为准。')}}</span></p>
<p v-if="historyError" role="alert" class="inline-message error">{{t('备份记录刷新失败，历史操作已停用。')}} {{localize(historyError)}} <button class="btn secondary small" :disabled="blocked" @click="refresh">{{t('重试')}}</button></p>
<p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="notice" role="status" class="inline-message notice">{{notice}}</p>
<div class="backup-center-body"><section class="backup-history-list" :aria-busy="blocked"><div class="backup-history-heading"><strong>{{t('备份历史')}}</strong><span class="muted-text">{{t('显示 {0} / {1} 条记录',[rows.length,records.length])}}</span><span v-if="historyAt" class="muted-text">{{t('最近刷新')}}: {{new Date(historyAt).toLocaleTimeString()}}</span></div><div class="editor-toolbar"><input v-model="search" :aria-label="t('搜索')" :placeholder="t('搜索连接、对象或文件')" :disabled="blocked"/><select v-model="scopeFilter" :aria-label="t('历史连接范围')" :disabled="blocked"><option value="all">{{t('所有同类连接')}}</option><option value="current">{{t('当前连接')}}</option><option value="other">{{t('其他连接')}}</option></select><select v-model="filter" :aria-label="t('历史筛选')" :disabled="blocked"><option value="all">{{t('全部')}}</option><option value="backup">{{t('备份数据库')}}</option><option value="restore">{{t('恢复数据库')}}</option></select><select v-model="statusFilter" :aria-label="t('状态筛选')" :disabled="blocked"><option value="all">{{t('全部状态')}}</option><option v-for="(label,key) in states" :key="key" :value="key">{{t(label)}}</option></select><select v-model="integrityFilter" :aria-label="t('文件校验状态')" :disabled="blocked"><option value="all">{{t('全部校验状态')}}</option><option v-for="(label,key) in integrityLabels" :key="key" :value="key">{{t(label)}}</option></select></div>
<div class="backup-history-scroll"><table><thead><tr><th>{{t('连接名称')}} / {{t('数据库')}}</th><th>{{t('操作：')}}</th><th>{{t('状态')}}</th><th>{{t('时间')}}</th></tr></thead><tbody><tr v-for="r in rows" :key="r.id" :class="{selected:r.id===selectedId}" :aria-current="r.id===selectedId?'true':undefined" :tabindex="blocked||!historyReady?-1:0" @click="selectRecord(r.id)" @keydown.enter.self="selectRecord(r.id)" @keydown.space.self.prevent="selectRecord(r.id)"><td><strong>{{r.database}}{{r.entity?'.'+r.entity:''}}</strong><small class="backup-record-connection">{{r.connectionName}} · {{r.host}}</small></td><td>{{t(r.direction==='backup'?'备份数据库':'恢复数据库')}}<small class="backup-record-connection">{{formats[r.format]}}</small></td><td><span :class="['backup-state','state-'+r.state]">{{t(states[r.state])}}</span><small v-if="restorableBackup(r)" class="backup-record-connection">{{t(integrityLabels[r.integrity||'unchecked'])}}</small></td><td>{{new Date(r.startedAt).toLocaleString()}}</td></tr></tbody></table><p v-if="!rows.length" class="empty-state">{{t(records.length?'没有匹配的备份记录':'暂无备份记录')}}</p></div></section>
<section class="backup-history-detail"><template v-if="selected"><div class="backup-detail-scroll"><div class="backup-detail-heading"><UiIcon name="document"/><div><h3>{{selected.connectionName}} · {{selected.database}}{{selected.entity?'.'+selected.entity:''}}</h3><p>{{selected.host}} · {{formats[selected.format]}} · {{t(states[selected.state])}}</p></div></div><p v-if="selected.state==='failed'||selected.state==='uncertain'" class="inline-message notice">{{t('结果需要人工核对，不自动重试恢复。')}}</p><p v-if="selected.endedAt" class="compact-help">{{t('任务结束')}}: {{new Date(selected.endedAt).toLocaleString()}}</p><template v-if="selected.serverFile"><p>Disk: {{selected.disk}} / {{selected.serverFile}}</p><p v-if="selected.targetEntity">→ {{selected.targetEntity}}</p><p v-if="selected.serverJob" class="backup-path">ID: {{selected.serverJob}} · {{selected.serverStatus}}</p></template><p v-if="selected.read!==undefined">{{t('读取')}}: {{selected.read}} · {{t('已提交')}}: {{selected.committed}} · {{t('跳过')}}: {{selected.skipped}}</p><p v-if="selected.file" class="backup-path">{{selected.file}}</p><p v-if="selected.outputFile" class="backup-path">{{selected.outputFile}}</p><p v-if="selected.review">{{t('文件大小')}}: {{selected.review.bytes.toLocaleString()}} bytes</p><pre v-if="selected.review">SHA-256: {{selected.review.sha256}}
Gzip: {{selected.review.gzip}}</pre>
<p v-if="restorableBackup(selected)" class="backup-integrity" :class="{'integrity-warning':selected.integrity==='changed'||selected.integrity==='missing'||selected.integrity==='unavailable'}"><UiIcon :name="selected.integrity==='match'?'check':'info'"/>{{t(integrityLabels[selected.integrity||'unchecked'])}}<span v-if="selected.verifiedAt">{{new Date(selected.verifiedAt).toLocaleString()}}</span></p><p v-if="selected.serverJob&&selected.serverStatus==='NOT_VISIBLE'" class="compact-help">{{t('服务端任务记录不可见，不代表备份文件已删除。')}}</p>
<p v-if="selected.sourceDatabase">{{selected.sourceDatabase}}{{selected.sourceEntity?'.'+selected.sourceEntity:''}} → {{selected.database}}{{selected.entity?'.'+selected.entity:''}}</p><section v-if="restorableBackup(selected)" class="backup-restore-review"><h4><UiIcon name="transfer"/>{{t('恢复范围审阅')}}</h4><div class="restore-location"><small>{{t('备份来源')}}</small><strong>{{selected.connectionName}} · {{selected.host}} / {{selected.database}}{{selected.entity?'.'+selected.entity:''}}</strong></div><div class="restore-location"><small>{{t('实际恢复目标')}}</small><strong data-test="restore-target">{{targetScope}}</strong></div><p v-if="session.kind==='sqlite'" class="compact-help">{{t('将在保存对话框中选择独立新文件，不覆盖当前数据库。')}}</p><p v-else-if="crossTarget" class="backup-warning">{{t('备份来自其他连接，恢复将作用于当前连接。')}}</p><template v-if="session.kind==='mongodb'"><label class="field">{{t('恢复目标数据库')}}<input v-model="mongoDb" :placeholder="selected.database" :aria-label="t('恢复目标数据库')" :disabled="blocked"/></label><label v-if="selected.entity" class="field">{{t('恢复目标集合')}}<input v-model="mongoEntity" :placeholder="selected.entity" :aria-label="t('恢复目标集合')" :disabled="blocked"/></label><p v-if="!mongoValid" role="alert" class="inline-message error">{{t('NATIVE_BACKUP: MongoDB 恢复命名空间无效')}}</p></template>
<label v-if="session.kind==='redis'" class="inline-field"><input v-model="historyReplace" type="checkbox" :disabled="blocked"/>{{t('允许此记录覆盖同名 Key')}}</label>
<p v-if="session.kind==='redis'&&!databases.includes(selected.database)" class="backup-warning">{{t('请连接备份记录对应的 Redis 数据库后恢复。')}}</p>
<p v-if="session.kind==='mysql'||session.kind==='mariadb'" class="compact-help">{{t('SQL 文件可能包含删除对象、切换数据库及其他写入语句；仅恢复可信文件。')}}</p>
<label v-if="crossTarget" class="backup-ack"><input v-model="targetReviewed" type="checkbox" :disabled="blocked"/>{{t('已核对恢复将作用于当前连接')}}</label>
<p v-if="selected.integrity==='changed'||selected.integrity==='missing'" class="compact-help">{{t('文件与记录不一致或不存在，请重新校验后再恢复。')}}</p>
<p v-if="verifiedCheck" role="status" class="backup-check-result"><UiIcon name="check"/><span>{{t(verifiedCheck.kind==='sqlite'?'独立 SQLite 副本完整性检查通过，未恢复数据库。':'原生恢复预检已完成，未写入数据。')}} · {{new Date(verifiedCheck.at).toLocaleTimeString()}}<small>{{t('检查结果仅对应当时的文件和目标，正式恢复仍会重新验证。')}}</small></span></p>
</section><pre v-if="selected.options">{{JSON.stringify(selected.options,null,2)}}</pre><p v-if="selected.error" class="inline-message notice">{{t('操作失败或结果不确定，请核对目标。')}} · {{selected.error}}</p>
</div><div class="editor-toolbar backup-detail-actions"><button v-if="restorableBackup(selected)" class="btn secondary small" :disabled="blocked" @click="verify">{{t('校验备份文件')}}</button><button v-if="restorableBackup(selected)&&needsUnlock&&session.kind!=='redis'" class="btn secondary small" :disabled="blocked||session.transaction" @click="unlock">{{t('启用写入')}}</button><button v-if="restorableBackup(selected)" class="btn primary small" :disabled="!canRestore" @click="restore()">{{t('从记录恢复')}}</button><button v-if="restorableBackup(selected)&&session.kind==='mongodb'" class="btn secondary small" :disabled="!canCheck" @click="restore(true)">{{t('恢复预检')}}</button><button v-if="restorableBackup(selected)&&session.kind==='sqlite'" class="btn secondary small" :disabled="!canCheck" @click="checkSqlite">{{t('检查 SQLite 备份完整性')}}</button><button v-if="canServerStatus" class="btn secondary small" :disabled="blocked" @click="serverStatus">{{t('备份任务状态')}}</button><button v-if="canServerRestore" class="btn primary small" :disabled="blocked" @click="prefillServerRestore">{{t('从记录准备恢复')}}</button><button class="btn secondary small" :disabled="blocked" @click="copyRecord">{{t('复制记录详情')}}</button><button class="btn secondary small" :disabled="blocked||selected.state==='running'||selected.state==='submitted'" @click="forget">{{t('移除记录')}}</button></div><p v-if="restorableBackup(selected)" class="compact-help">{{t('恢复使用当前连接及记录中的数据库范围；执行前再次审阅。')}}</p></template><p v-else class="empty-state">{{t('选择备份记录查看详情')}}</p></section></div>
</div>
<footer class="dialog-footer"><span class="muted-text">{{t('仅移除历史记录，不删除备份文件。')}}</span><span class="toolbar-spacer"/><button v-if="cancellable||cancelling" class="btn danger-text" :disabled="cancelling" @click="cancel">{{t(cancelling?'正在取消任务':'取消并断开')}}</button><button class="btn secondary" :disabled="blocked" @click="close">{{t('关闭')}}</button></footer>
</section></div></Teleport>
</template>
<style scoped>
.backup-center{width:min(1220px,calc(100vw - 32px));height:min(820px,calc(100vh - 32px));display:flex;flex-direction:column;overflow:hidden;max-width:none}
.backup-center .dialog-header{padding:12px 16px;gap:9px;background:var(--panel-raised)}.backup-title{flex:1;min-width:0}.backup-title h2{font-size:16px}.backup-content{display:flex;flex-direction:column;gap:6px;flex:1;min-height:0;overflow:auto;padding:10px 14px}.backup-content>p{margin:0;flex:none}.backup-content>.editor-toolbar{flex:none}.backup-overview{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;flex:none}.backup-overview>div{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 11px;background:var(--panel-raised);border:1px solid var(--border)}.backup-overview small{color:var(--muted)}.backup-overview strong{font-size:20px;font-variant-numeric:tabular-nums}.backup-operation{display:flex;align-items:center;gap:7px;font-size:12px}.backup-history-heading{display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding:6px 0;font-size:12px}.backup-history-heading strong{font-size:13px}.backup-history-heading span:last-child{margin-inline-start:auto}.backup-history-list .editor-toolbar{flex-wrap:wrap;gap:5px}.backup-history-list .editor-toolbar select{max-width:100%;min-width:0}.backup-record-connection{display:block;color:var(--muted);font-size:11px;margin-top:3px;overflow-wrap:anywhere}.backup-state{font-weight:600}.state-failed,.state-uncertain,.integrity-warning{color:var(--warning)}.state-completed{color:var(--text)}.backup-detail-heading{display:flex;gap:8px;align-items:start}.backup-detail-heading p{margin:4px 0;color:var(--muted)}.backup-detail-heading h3{overflow-wrap:anywhere}.backup-integrity,.backup-check-result{display:flex;align-items:center;flex-wrap:wrap;gap:6px}.backup-restore-review{display:flex;flex-direction:column;gap:7px;border:1px solid var(--border);background:var(--panel-raised);padding:10px;min-width:0}.backup-restore-review h4{display:flex;align-items:center;gap:6px;margin:0;font-size:13px}.restore-location{display:flex;flex-direction:column;gap:3px;padding:6px 8px;border:1px solid var(--border);background:var(--input);overflow-wrap:anywhere}.restore-location small{color:var(--muted)}.restore-location strong{font-size:12px;font-weight:500}.backup-ack{display:flex;align-items:center;gap:6px}.backup-check-result{padding:7px;border:1px solid var(--border);background:var(--input);align-items:start;flex-wrap:nowrap}.backup-check-result small{display:block;color:var(--muted);margin-top:4px}.backup-restore-review p{margin:0}.backup-center .dialog-footer{flex-wrap:wrap}.backup-history-scroll th{position:sticky;top:0;background:var(--panel-raised);z-index:1}.backup-history-scroll tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.backup-center-toolbar{flex-wrap:wrap}.backup-center-body{display:grid;grid-template-columns:minmax(0,1fr) minmax(330px,.9fr);flex:1;min-height:330px;overflow:hidden;border:1px solid var(--border)}.backup-history-list{display:flex;flex-direction:column;min-height:0;border-inline-end:1px solid var(--border);padding:4px 8px}.backup-history-list input{min-width:60px;flex:1}.backup-history-scroll{overflow:auto;flex:1}.backup-history-scroll table{width:100%;border-collapse:collapse;font-size:12px}.backup-history-scroll th,.backup-history-scroll td{padding:8px;text-align:start;border-bottom:1px solid var(--border);overflow-wrap:anywhere}.backup-history-scroll tbody tr{cursor:pointer}.backup-history-scroll .selected{background:var(--selected)}.backup-history-detail{display:flex;flex-direction:column;min-height:0;min-width:0;overflow:hidden;font-size:12px}.backup-detail-scroll{flex:1;min-height:0;overflow:auto;padding:10px 14px}.backup-detail-actions{flex:none;padding:8px 10px;border-top:1px solid var(--border);background:var(--panel-raised);gap:6px}.backup-history-detail>.compact-help{padding:4px 10px;margin:0;flex:none}.backup-warning{padding:7px 8px;border-inline-start:3px solid var(--warning);color:var(--warning);line-height:1.5}.backup-history-detail h3{font-size:14px}.backup-history-detail .editor-toolbar{flex-wrap:wrap}.backup-path,.backup-history-detail pre{overflow-wrap:anywhere;white-space:pre-wrap;user-select:text}.backup-history-detail pre{background:var(--input);padding:8px;max-height:220px;overflow:auto}
.engine-backup-options{border:1px solid var(--border);padding:8px;margin:4px 0;flex:none;font-size:12px}.engine-backup-options .editor-toolbar{flex-wrap:wrap}.ch-backup-fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.server-backup-jobs{max-height:132px;overflow:auto}.server-backup-jobs table{width:100%;border-collapse:collapse;font-size:11px}.server-backup-jobs td,.server-backup-jobs th{padding:4px;text-align:start;border-bottom:1px solid var(--border)}
.backup-tool-status{display:flex;flex-wrap:wrap;gap:6px;font-size:11px;padding:3px 0}.backup-tool-status span{border:1px solid var(--border);border-radius:4px;padding:3px 6px}.backup-tool-status .unavailable{opacity:.75}@media(max-width:760px){.backup-center-body{grid-template-columns:minmax(0,1fr);grid-template-rows:240px minmax(280px,auto);min-height:560px;overflow:visible}.backup-history-list{border-inline-end:0;border-bottom:1px solid var(--border)}.ch-backup-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}.backup-history-detail label{margin:8px 0}
</style>
