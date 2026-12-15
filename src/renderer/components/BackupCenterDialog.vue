<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {restorableBackup,type BackupRecord} from '../../shared/backup-history'
import type {SessionInfo} from '../../shared/types'
const props=defineProps<{session:SessionInfo;databases:string[];initialDatabase?:string}>()
const emit=defineEmits<{close:[];session:[SessionInfo];busyChange:[boolean];native:[database:string];maintenance:[database:string]}>()
const records=ref<BackupRecord[]>([]),selectedId=ref(''),search=ref(''),filter=ref('all'),database=ref(props.initialDatabase||props.databases[0]||''),busy=ref(false),error=ref(''),notice=ref('')
let disposed=false
const selected=computed(()=>records.value.find(r=>r.id===selectedId.value))
const rows=computed(()=>records.value.filter(r=>(filter.value==='all'||r.direction===filter.value)&&[r.database,r.entity,r.file,r.connectionName,r.serverFile].some(v=>String(v||'').toLowerCase().includes(search.value.toLowerCase()))))
const states={running:'正在执行',completed:'已完成',failed:'失败',uncertain:'结果不确定',submitted:'已提交'}
const integrityLabels={match:'校验一致',changed:'文件已变化',missing:'文件不存在',unavailable:'无法校验'}
const canRestore=computed(()=>!!selected.value&&restorableBackup(selected.value)&&['mysql','mariadb','mongodb'].includes(props.session.kind)&&props.session.writable&&!props.session.transaction&&!busy.value&&selected.value.integrity!=='changed'&&selected.value.integrity!=='missing')
const canNative=computed(()=>['mysql','mariadb','mongodb'].includes(props.session.kind)&&!!database.value)
const canMaintain=computed(()=>['mysql','mariadb','mongodb','sqlite'].includes(props.session.kind)&&!!database.value)
async function task(fn:()=>Promise<void>){if(busy.value||disposed)return;busy.value=true;error.value='';notice.value='';emit('busyChange',true);try{await fn()}catch(e){if(!disposed)error.value=displayOperationError(e)}finally{if(!disposed){busy.value=false;emit('busyChange',false)}}}
async function reload(){const r=await window.dbex.listBackupHistory(props.session.id);if(!disposed){records.value=r;if(!r.some(x=>x.id===selectedId.value))selectedId.value=r[0]?.id||''}}
async function refresh(){await task(reload)}
async function verify(){const r=selected.value;if(!r||!restorableBackup(r))return;await task(async()=>{await window.dbex.verifyBackup(props.session.id,r.id);await reload()})}
async function forget(){const r=selected.value;if(!r)return;await task(async()=>{await window.dbex.forgetBackup(props.session.id,r.id);await reload()})}
async function restore(){const r=selected.value;if(!r||!canRestore.value)return;await task(async()=>{try{if(await window.dbex.restoreBackup(props.session.id,r.id))notice.value=t('操作已完成')}finally{await reload()}})}
async function sqliteBackup(){await task(async()=>{try{if(await window.dbex.backupSqlite(props.session.id))notice.value=t('操作已完成')}finally{await reload()}})}
async function unlock(){await task(async()=>{const s=await window.dbex.setWriteAccess(props.session.id,true);if(!disposed)emit('session',s)})}
function close(){if(!busy.value)emit('close')}
onMounted(()=>void refresh())
onBeforeUnmount(()=>{disposed=true;emit('busyChange',false)})
</script>
<template>
<Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog backup-center" role="dialog" aria-modal="true" :aria-label="t('备份管理')">
<header class="dialog-header"><div><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('备份管理')}}</h2></div><button class="icon-button" :disabled="busy" @click="close">×</button></header>
<div class="editor-toolbar backup-center-toolbar"><label v-if="session.kind!=='sqlite'" class="inline-field">{{t('数据库')}}<select v-model="database" :aria-label="t('数据库')" :disabled="busy"><option v-for="db in databases" :key="db" :value="db">{{db}}</option></select></label>
<button v-if="canNative" class="btn primary small" :disabled="busy||session.transaction" @click="emit('native',database)">{{t('新建备份或恢复')}}</button><button v-if="session.kind==='sqlite'" class="btn primary small" :disabled="busy||session.transaction" @click="sqliteBackup">{{t('备份数据库')}}</button><button v-if="canMaintain" class="btn secondary small" :disabled="busy||session.transaction" @click="emit('maintenance',database)">{{t('数据库维护')}}</button><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="refresh">{{t('刷新')}}</button></div>
<p class="compact-help">{{t('历史仅保存操作元数据及文件校验和，不保存数据库密码。校验一致不代表恢复成功。')}}</p>
<p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="notice" role="status" class="inline-message notice">{{notice}}</p>
<div class="backup-center-body"><section class="backup-history-list"><div class="editor-toolbar"><input v-model="search" :aria-label="t('搜索')" :disabled="busy"/><select v-model="filter" :aria-label="t('操作：')" :disabled="busy"><option value="all">{{t('全部')}}</option><option value="backup">{{t('备份数据库')}}</option><option value="restore">{{t('恢复数据库')}}</option></select></div>
<div class="backup-history-scroll"><table><thead><tr><th>{{t('数据库')}}</th><th>{{t('操作：')}}</th><th>{{t('状态')}}</th><th>{{t('时间')}}</th></tr></thead><tbody><tr v-for="r in rows" :key="r.id" :class="{selected:r.id===selectedId}" tabindex="0" @click="!busy&&(selectedId=r.id)" @keydown.enter="!busy&&(selectedId=r.id)"><td>{{r.database}}{{r.entity?'.'+r.entity:''}}</td><td>{{t(r.direction==='backup'?'备份数据库':'恢复数据库')}}</td><td>{{t(states[r.state])}}</td><td>{{new Date(r.startedAt).toLocaleString()}}</td></tr></tbody></table><p v-if="!rows.length" class="empty-state">{{t('暂无备份记录')}}</p></div></section>
<section class="backup-history-detail"><template v-if="selected"><h3>{{selected.connectionName}} · {{selected.database}}</h3><p>{{selected.host}} · {{t(states[selected.state])}}</p><p v-if="selected.file" class="backup-path">{{selected.file}}</p><p v-if="selected.outputFile" class="backup-path">{{selected.outputFile}}</p><p v-if="selected.review">{{t('文件大小')}}: {{selected.review.bytes.toLocaleString()}} bytes</p><pre v-if="selected.review">SHA-256: {{selected.review.sha256}}
Gzip: {{selected.review.gzip}}</pre>
<p v-if="selected.integrity">{{t(integrityLabels[selected.integrity])}} · {{selected.verifiedAt?new Date(selected.verifiedAt).toLocaleString():''}}</p>
<pre v-if="selected.options">{{JSON.stringify(selected.options,null,2)}}</pre><p v-if="selected.error" class="inline-message notice">{{t('操作失败或结果不确定，请核对目标。')}} · {{selected.error}}</p>
<div class="editor-toolbar"><button v-if="restorableBackup(selected)" class="btn secondary small" :disabled="busy" @click="verify">{{t('校验备份文件')}}</button><button v-if="restorableBackup(selected)&&!session.writable&&['mysql','mariadb','mongodb'].includes(session.kind)" class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{t('启用写入')}}</button><button v-if="restorableBackup(selected)&&['mysql','mariadb','mongodb'].includes(session.kind)" class="btn primary small" :disabled="!canRestore" @click="restore">{{t('从记录恢复')}}</button><button class="btn secondary small" :disabled="busy||selected.state==='running'||selected.state==='submitted'" @click="forget">{{t('移除记录')}}</button></div><p v-if="restorableBackup(selected)" class="compact-help">{{t('恢复使用当前连接及记录中的数据库范围；执行前再次审阅。')}}</p></template><p v-else class="empty-state">{{t('选择备份记录查看详情')}}</p></section></div>
<footer class="dialog-footer"><span class="muted-text">{{t('仅移除历史记录，不删除备份文件。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button></footer>
</section></div></Teleport>
</template>
<style scoped>
.backup-center{width:min(1220px,96vw);height:min(820px,92vh);display:flex;flex-direction:column;overflow:hidden}.backup-center-toolbar{flex-wrap:wrap}.backup-center-body{display:grid;grid-template-columns:56% minmax(0,1fr);flex:1;min-height:0;overflow:hidden}.backup-history-list{display:flex;flex-direction:column;min-height:0;border-inline-end:1px solid var(--border);padding:4px 8px}.backup-history-list input{min-width:60px;flex:1}.backup-history-scroll{overflow:auto;flex:1}.backup-history-scroll table{width:100%;border-collapse:collapse;font-size:12px}.backup-history-scroll th,.backup-history-scroll td{padding:8px;text-align:start;border-bottom:1px solid var(--border);overflow-wrap:anywhere}.backup-history-scroll tbody tr{cursor:pointer}.backup-history-scroll .selected{background:var(--selected)}.backup-history-detail{padding:10px 14px;overflow:auto;font-size:12px}.backup-history-detail h3{font-size:14px}.backup-history-detail .editor-toolbar{flex-wrap:wrap}.backup-path,.backup-history-detail pre{overflow-wrap:anywhere;white-space:pre-wrap;user-select:text}.backup-history-detail pre{background:var(--input);padding:8px;max-height:220px;overflow:auto}
</style>
