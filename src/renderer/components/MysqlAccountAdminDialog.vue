<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {mysqlDatabasePrivileges,mysqlTablePrivileges,mysqlGrantSql,normalizeMysqlGrantChange,normalizeMysqlLifecycle,mysqlLifecyclePreview,mysqlPrincipalSql,type MysqlLifecycleChange,type MysqlAccountEngine,type MysqlAccountPage,type MysqlAccountRow,type MysqlGrantSnapshot,type MysqlScopedPrivilege,type MysqlGrantChange} from '../../shared/mysql-account-admin'
import type {SessionInfo} from '../../shared/types'
const props=defineProps<{session:SessionInfo;databases:string[]}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];busyChange:[value:boolean];disconnect:[]}>()
const engine=computed(()=>props.session.kind as MysqlAccountEngine)
const page=ref<MysqlAccountPage>(),detail=ref<MysqlGrantSnapshot>(),selected=ref<MysqlAccountRow>(),search=ref(''),appliedSearch=ref(''),offset=ref(0),busy=ref(false),error=ref(''),notice=ref('')
const mode=ref<'grant'|'revoke'>('grant'),scope=ref<'database'|'table'>('table'),database=ref(''),table=ref(''),privileges=ref<MysqlScopedPrivilege[]>([]),reviewed=ref<MysqlGrantChange>(),uncertain=ref(false)
const lifeMode=ref<MysqlLifecycleChange['mode']|''>(''),lifeUser=ref(''),lifeHost=ref('localhost'),lifePassword=ref(''),lifePasswordAgain=ref(''),lifeLocked=ref(false),lifeTyped=ref(''),lifeReviewed=ref(false),catalogStale=ref(false)
let disposed=false
const choices=computed(()=>scope.value==='table'?mysqlTablePrivileges:mysqlDatabasePrivileges)
const canEdit=computed(()=>!!detail.value?.account&&detail.value.editable&&props.session.writable&&!props.session.transaction&&!busy.value&&!uncertain.value&&!catalogStale.value&&!lifeMode.value)
const request=computed(()=>{
 if(!canEdit.value||!detail.value?.account)return undefined
 try{return normalizeMysqlGrantChange(engine.value,{account:detail.value.account,revision:detail.value.revision,mode:mode.value,database:database.value,...(scope.value==='table'?{table:table.value}:{}),privileges:privileges.value})}catch{return undefined}
})
const sql=computed(()=>reviewed.value?mysqlGrantSql(engine.value,reviewed.value):'')
const databaseChoices=computed(()=>props.databases.filter(db=>!['mysql','sys','performance_schema','information_schema'].includes(db.toLowerCase())))
const canStartLife=computed(()=>!!page.value&&!page.value.restricted&&props.session.writable&&!props.session.transaction&&!busy.value&&!uncertain.value&&!catalogStale.value)
const canChangeLife=computed(()=>canStartLife.value&&!!detail.value?.account&&detail.value.editable&&detail.value.account.kind==='account')
const canChangePassword=computed(()=>canChangeLife.value&&['mysql_native_password','caching_sha2_password','sha256_password'].includes(detail.value?.account?.plugin||''))
const needsPassword=computed(()=>lifeMode.value==='create'||lifeMode.value==='password')
const lifeIdentity=computed(()=>detail.value?.account?mysqlPrincipalSql(engine.value,detail.value.account):'')
const lifeRequest=computed<MysqlLifecycleChange|undefined>(()=>{
 if(!lifeMode.value||!canStartLife.value||needsPassword.value&&lifePassword.value!==lifePasswordAgain.value)return
 try{
  if(lifeMode.value==='create')return normalizeMysqlLifecycle(engine.value,{mode:'create',account:{user:lifeUser.value,host:lifeHost.value,kind:'account'},password:lifePassword.value,locked:lifeLocked.value})
  if(!canChangeLife.value||!detail.value?.account||lifeMode.value==='password'&&!canChangePassword.value)return
  return normalizeMysqlLifecycle(engine.value,{mode:lifeMode.value,account:detail.value.account,revision:detail.value.revision,...(lifeMode.value==='password'?{password:lifePassword.value}:lifeMode.value==='drop'?{typedIdentity:lifeTyped.value}:{})})
 }catch{return undefined}
})
const lifePreview=computed(()=>lifeReviewed.value&&lifeRequest.value?mysqlLifecyclePreview(engine.value,lifeRequest.value):'')
function clearLife(){lifeMode.value='';lifeUser.value='';lifeHost.value='localhost';lifePassword.value='';lifePasswordAgain.value='';lifeLocked.value=false;lifeTyped.value='';lifeReviewed.value=false}
function resetEditor(){reviewed.value=undefined;privileges.value=[];uncertain.value=false;clearLife()}
function startLife(mode:MysqlLifecycleChange['mode']){if(!(mode==='create'?canStartLife.value:mode==='password'?canChangePassword.value:canChangeLife.value))return;clearLife();reviewed.value=undefined;lifeMode.value=mode;notice.value=''}
function invalidateLife(){lifeReviewed.value=false}
async function submitLife(){
 const change=lifeRequest.value
 if(!change||!lifeReviewed.value)return
 await task(async()=>{
  try{
   const result=await window.dbex.execute(props.session.id,{action:'mysql.accountLifecycle',change,confirmed:true})
   if(disposed)return
   clearLife();catalogStale.value=true;detail.value=undefined;selected.value=undefined
   if(result.disconnected){emit('disconnect');return}
   notice.value=t('账户操作已提交')+' · '+t('请刷新账户列表后继续')
  }catch(e){
   const message=displayOperationError(e)
   if(message){clearLife();catalogStale.value=true;throw e}
   // A declined native confirmation has not performed a mutation.
  }
 })
}
function invalidate(){reviewed.value=undefined}
async function task(fn:()=>Promise<void>){
 if(busy.value||disposed)return
 busy.value=true;error.value='';emit('busyChange',true)
 try{await fn()}catch(e){if(!disposed)error.value=displayOperationError(e)}
 finally{if(!disposed){busy.value=false;emit('busyChange',false)}}
}
async function loadPage(next=0,query=appliedSearch.value){
 await task(async()=>{
  const result=await window.dbex.execute(props.session.id,{action:'mysql.accounts',search:query,offset:next})
  if(disposed)return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mysqlAccountPage)throw Error('MYSQL_ACCOUNT: 无法完整读取账户或授权信息')
  page.value=result.mysqlAccountPage;catalogStale.value=false;offset.value=next;appliedSearch.value=query;search.value=query;detail.value=undefined;selected.value=undefined;resetEditor()
 })
}
async function loadGrants(row?:MysqlAccountRow){
 await task(async()=>{
  const result=await window.dbex.execute(props.session.id,{action:'mysql.accountGrants',...(row?{account:{user:row.user,host:row.host,kind:row.kind}}:{})})
  if(disposed)return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mysqlGrantSnapshot)throw Error('MYSQL_ACCOUNT: 无法完整读取账户或授权信息')
  detail.value=result.mysqlGrantSnapshot;selected.value=result.mysqlGrantSnapshot.account;resetEditor();notice.value=''
 })
}
function chooseScope(value:'database'|'table'){scope.value=value;privileges.value=[];invalidate()}
function togglePrivilege(name:MysqlScopedPrivilege,checked:boolean){
 if(!canEdit.value)return
 privileges.value=checked?[...new Set([...privileges.value,name])]:privileges.value.filter(p=>p!==name);invalidate()
}
async function unlock(){
 await task(async()=>{const session=await window.dbex.setWriteAccess(props.session.id,!props.session.writable);if(!disposed){emit('session',session);invalidate();clearLife()}})
}
function prepare(){if(request.value)reviewed.value=request.value;else error.value='MYSQL_ACCOUNT: 账户或授权参数无效'}
async function submit(){
 const change=reviewed.value?JSON.parse(JSON.stringify(reviewed.value)) as MysqlGrantChange:undefined
 if(!change||!request.value||JSON.stringify(change)!==JSON.stringify(request.value))return
 await task(async()=>{
  // The main process independently validates the request and displays a native
  // confirmation containing the exact statement.
  try{
   const result=await window.dbex.execute(props.session.id,{action:'mysql.changeGrant',change,confirmed:true})
   if(disposed)return
   reviewed.value=undefined;uncertain.value=true
   if(result.disconnected){emit('disconnect');return}
   notice.value=t('授权操作已提交')+' · '+t('请刷新授权后继续')
  }catch(e){
   const message=displayOperationError(e)
   if(message){reviewed.value=undefined;uncertain.value=true;throw e}
   // Native confirmation decline: preserve the reviewed draft.
  }
 })
}
async function copyGrants(){
 if(!detail.value)return
 try{await window.dbex.copyText(detail.value.grants.join(';\n'));notice.value=t('已复制到剪贴板')}catch(e){error.value=displayOperationError(e)}
}
function close(){if(!busy.value){clearLife();emit('close')}}
onMounted(()=>void loadPage())
onBeforeUnmount(()=>{clearLife();disposed=true;emit('busyChange',false)})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog mysql-account-dialog" role="dialog" aria-modal="true" :aria-label="t('用户与权限')">
 <header class="dialog-header"><div><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('用户与权限')}} · {{engine==='mysql'?'MySQL':'MariaDB'}}</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
 <div class="editor-toolbar account-top"><span v-if="page">{{t('当前登录账户')}}: {{page.current}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!canStartLife" @click="startLife('create')">{{t('创建用户')}}</button><button class="btn secondary small" :disabled="busy" @click="loadGrants()">{{t('查看当前账户授权')}}</button><button class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{t(session.writable?'写入已启用':'只读 · 启用写入')}}</button></div>
 <p class="compact-help">{{t('授权管理使用原生语句；不会显示或导出认证散列。')}}</p>
 <p v-if="session.transaction" class="inline-message error">{{t('当前已有未完成事务，禁止账户授权变更。')}}</p>
 <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="notice" class="inline-message notice">{{notice}}</p>
 <p v-if="catalogStale" class="inline-message notice">{{t('请刷新账户列表后继续')}}</p>
 <div class="account-body">
  <section class="account-list"><div class="editor-toolbar"><input v-model="search" :placeholder="t('搜索账户或 Host')" :aria-label="t('搜索账户或 Host')" :disabled="busy" @keydown.enter.prevent="loadPage(0,search)"/><button class="btn secondary small" :disabled="busy" @click="loadPage(0,search)">{{t('搜索')}}</button><button class="btn secondary small" :disabled="busy" @click="loadPage(offset)">{{t('刷新')}}</button></div>
   <p v-if="page?.restricted" class="compact-help">{{t('缺少账户目录读取权限，仍可查看当前账户授权。')}}</p>
   <p v-if="engine==='mysql'" class="compact-help">{{t('MySQL 用户与角色均为账户实体，不根据锁定状态推断角色。')}}</p>
   <div class="account-list-table"><table><thead><tr><th>{{t('账户名称')}}</th><th>Host</th><th>{{t('类型')}}</th></tr></thead><tbody><tr v-for="row in page?.accounts||[]" :key="JSON.stringify([row.user,row.host])" tabindex="0" :class="{selected:selected?.user===row.user&&selected?.host===row.host}" :aria-selected="selected?.user===row.user&&selected?.host===row.host" @click="!busy&&loadGrants(row)" @keydown.enter="!busy&&loadGrants(row)"><td>{{row.user||t('匿名账户')}} <span v-if="row.protected" class="muted-text">· {{t('受保护')}}</span></td><td>{{row.host||'—'}}</td><td>{{t(row.kind==='role'?'角色':engine==='mysql'?'账户 / 角色':'用户')}}</td></tr></tbody></table></div>
   <div class="editor-toolbar"><span>{{page?.accounts.length?offset+1:0}}–{{offset+(page?.accounts.length||0)}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||offset===0" @click="loadPage(Math.max(0,offset-100))">{{t('上一页')}}</button><button class="btn secondary small" :disabled="busy||page?.nextOffset===undefined" @click="loadPage(page?.nextOffset)">{{t('下一页')}}</button></div>
  </section>
  <section class="account-details">
   <section v-if="lifeMode" class="grant-editor account-lifecycle" @input="invalidateLife" @change="invalidateLife">
    <h3>{{t(lifeMode==='create'?'创建用户':lifeMode==='password'?'修改用户密码':lifeMode==='lock'?'锁定账户':lifeMode==='unlock'?'解锁账户':'删除用户')}}</h3>
    <div class="grant-fields" v-if="lifeMode==='create'">
     <label class="field">{{t('账户名称')}}<input v-model="lifeUser" :aria-label="t('账户名称')" autocomplete="off" :disabled="busy"/></label>
     <label class="field">Host<input v-model="lifeHost" aria-label="Host" autocomplete="off" :disabled="busy"/></label>
    </div>
    <p v-else class="compact-help">{{lifeIdentity}}</p>
    <div v-if="needsPassword" class="grant-fields">
     <label class="field">{{t('新密码')}}<input v-model="lifePassword" type="password" autocomplete="new-password" :aria-label="t('新密码')" :disabled="busy"/></label>
     <label class="field">{{t('确认新密码')}}<input v-model="lifePasswordAgain" type="password" autocomplete="new-password" :aria-label="t('确认新密码')" :disabled="busy"/></label>
    </div>
    <p v-if="needsPassword" class="compact-help">{{t('密码仅用于当前操作，不会出现在预览、剪贴板或应用诊断中。')}}</p>
    <label v-if="lifeMode==='create'" class="inline-field"><input v-model="lifeLocked" type="checkbox" :disabled="busy"/>{{t('创建后锁定账户')}}</label>
    <p v-if="lifeMode==='password'" class="compact-help">{{t('密码修改使用原生密码认证语义，可能改变已有认证方式。')}}</p>
    <p v-if="engine==='mysql'&&lifeMode!=='create'" class="compact-help">{{t('MySQL 账户可能同时作为角色；改密或解锁可能使其能够登录。')}}</p>
    <template v-if="lifeMode==='drop'">
     <p class="inline-message error">{{t('删除账户将移除其授权；请先检查依赖该账户的对象。')}}</p>
     <label class="field">{{t('输入完整账户标识以确认删除')}}<input v-model="lifeTyped" :aria-label="t('输入完整账户标识以确认删除')" :placeholder="lifeIdentity" :disabled="busy"/></label>
    </template>
    <pre v-if="lifePreview" class="grant-review">{{lifePreview}}</pre>
    <div class="editor-toolbar"><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="clearLife">{{t('取消')}}</button><button class="btn secondary small" :disabled="!lifeRequest" @click="lifeReviewed=true">{{t('审阅账户操作')}}</button><button class="btn primary small" :disabled="!lifeReviewed||!lifeRequest||busy" @click="submitLife">{{t('确认执行')}}</button></div>
   </section>
   <template v-if="detail">
    <div class="editor-toolbar"><strong>{{detail.account?detail.account.user+' @ '+detail.account.host:detail.current}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="loadGrants(selected)">{{t('刷新授权')}}</button><button class="btn secondary small" :disabled="!detail.grants.length" @click="copyGrants">{{t('复制授权语句')}}</button></div>
    <div v-if="detail.account" class="account-metadata"><span>Plugin: {{detail.account.plugin||'—'}}</span><span v-if="detail.account.locked!==undefined">{{t('账户状态')}}: {{t(detail.account.locked?'已锁定':'未锁定')}}</span><span v-if="detail.account.passwordExpired!==undefined">{{t('密码状态')}}: {{t(detail.account.passwordExpired?'已过期':'未过期')}}</span><span v-if="detail.account.defaultRole">{{t('默认角色')}}: {{detail.account.defaultRole}}</span></div>
    <div v-if="detail.account?.kind==='account'&&!detail.account.protected" class="editor-toolbar account-actions">
     <button class="btn secondary small" :disabled="!canChangePassword" @click="startLife('password')">{{t('修改用户密码')}}</button>
     <button class="btn secondary small" :disabled="!canChangeLife||detail.account.locked===true" @click="startLife('lock')">{{t('锁定账户')}}</button>
     <button class="btn secondary small" :disabled="!canChangeLife||detail.account.locked===false" @click="startLife('unlock')">{{t('解锁账户')}}</button>
     <button class="btn secondary small" :disabled="!canChangeLife" @click="startLife('drop')">{{t('删除用户')}}</button>
    </div>
    <p v-if="detail.redacted" class="inline-message error">{{t('含认证信息或不支持的授权语句已隐藏。')}} · {{detail.redacted}}</p>
    <div class="account-grants"><h3>{{t('原生授权语句')}}</h3><pre v-for="(grant,i) in detail.grants" :key="i">{{grant}}</pre><p v-if="!detail.grants.length" class="muted-text">{{t('没有可显示的授权语句')}}</p></div>
    <section class="grant-editor" v-if="detail.editable">
      <h3>{{t('指定范围授权')}}</h3><p class="compact-help">{{t('仅修改指定账户的指定权限；不替换整套授权，不授予全局权限或授权转授能力。')}}</p>
      <p v-if="uncertain" class="inline-message notice">{{t('请刷新授权后继续')}}</p>
      <div class="grant-fields"><label class="field">{{t('授权操作')}}<select v-model="mode" :disabled="!canEdit" @change="invalidate"><option value="grant">{{t('授予权限')}}</option><option value="revoke">{{t('撤销权限')}}</option></select></label><label class="field">{{t('授权范围')}}<select :value="scope" :disabled="!canEdit" @change="chooseScope(($event.target as HTMLSelectElement).value as 'database'|'table')"><option value="table">{{t('数据表')}}</option><option value="database">{{t('数据库')}}</option></select></label><label class="field">{{t('目标数据库')}}<input v-model="database" :aria-label="t('目标数据库')" list="mysql-grant-databases" :disabled="!canEdit" @input="invalidate"/><datalist id="mysql-grant-databases"><option v-for="db in databaseChoices" :key="db" :value="db"/></datalist></label><label v-if="scope==='table'" class="field">{{t('目标数据表')}}<input v-model="table" :aria-label="t('目标数据表')" :disabled="!canEdit" @input="invalidate"/></label></div>
      <p v-if="scope==='database'&&/[_%]/.test(database)" class="inline-message error">{{t('含通配符的数据库名称请选择具体数据表。')}}</p>
      <div class="privilege-grid"><label v-for="privilege in choices" :key="privilege"><input type="checkbox" :checked="privileges.includes(privilege)" :disabled="!canEdit" @change="togglePrivilege(privilege,($event.target as HTMLInputElement).checked)"/>{{privilege}}</label></div>
      <p v-if="mode==='revoke'" class="compact-help">{{t('撤销指定权限不一定消除角色或其他范围继承的权限；服务器可能应用原生部分撤销规则。')}}</p>
      <pre v-if="reviewed" class="grant-review">{{sql}}</pre><div class="editor-toolbar"><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!request" @click="prepare">{{t('审阅授权语句')}}</button><button class="btn primary small" :disabled="!reviewed||!request||busy" @click="submit">{{t(mode==='grant'?'确认授予权限':'确认撤销权限')}}</button></div>
    </section>
    <p v-else class="compact-help">{{t('当前登录账户及系统账户不允许在此修改；当前账户授权查询仅供查看。')}}</p>
   </template>
   <div v-else-if="!lifeMode" class="empty-state"><span>{{t('选择账户查看原生授权')}}</span></div>
  </section>
 </div>
 <footer class="dialog-footer"><span class="muted-text">{{t('服务端权限检查始终生效。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.mysql-account-dialog{width:min(1180px,96vw);height:min(880px,94vh);display:flex;flex-direction:column;overflow:hidden}.account-body{display:grid;grid-template-columns:minmax(280px,35%) minmax(0,1fr);min-height:0;flex:1;overflow:hidden}.account-list{display:flex;min-height:0;flex-direction:column;border-inline-end:1px solid var(--border)}.account-list-table{flex:1;min-height:0;overflow:auto}.account-list-table table{width:100%;border-collapse:collapse;font-size:12px}.account-list-table th,.account-list-table td{text-align:start;padding:8px;border-bottom:1px solid var(--border);overflow-wrap:anywhere;max-width:180px}.account-list-table th{position:sticky;top:0;background:var(--toolbar-bg)}.account-list-table tr.selected{background:var(--selected)}.account-list-table tbody tr{cursor:pointer}.account-list input{min-width:70px;flex:1}.account-details{min-width:0;overflow:auto;padding:8px 12px;display:flex;flex-direction:column;gap:8px}.account-details h3{font-size:13px;margin:5px 0 8px}.account-grants{border:1px solid var(--border);padding:8px;max-height:230px;overflow:auto}.account-grants pre,.grant-review{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font:12px ui-monospace,monospace;background:var(--input);padding:8px;margin:4px 0}.account-metadata{display:flex;flex-wrap:wrap;gap:8px 16px;font-size:12px}.grant-editor{border:1px solid var(--border);padding:8px}.grant-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.privilege-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:8px 0}.privilege-grid label{display:flex;align-items:center;gap:5px;font:12px ui-monospace,monospace}
</style>
