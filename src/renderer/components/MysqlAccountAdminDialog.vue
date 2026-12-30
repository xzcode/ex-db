<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {mysqlDatabasePrivileges,mysqlTablePrivileges,mysqlGrantSql,normalizeMysqlGrantChange,normalizeMysqlLifecycle,mysqlLifecyclePreview,mysqlPrincipalSql,normalizeMysqlRoleChange,mysqlRoleSql,sameMysqlPrincipal,mysqlRoleDropEligible,type MysqlRoleGraph,type MysqlRoleChange,type MysqlPrincipal,type MysqlLifecycleChange,type MysqlAccountEngine,type MysqlAccountPage,type MysqlAccountRow,type MysqlGrantSnapshot,type MysqlScopedPrivilege,type MysqlGrantChange} from '../../shared/mysql-account-admin'
import type {SessionInfo} from '../../shared/types'
const props=defineProps<{session:SessionInfo;databases:string[]}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];busyChange:[value:boolean];disconnect:[]}>()
const engine=computed(()=>props.session.kind as MysqlAccountEngine)
const page=ref<MysqlAccountPage>(),detail=ref<MysqlGrantSnapshot>(),selected=ref<MysqlAccountRow>(),search=ref(''),appliedSearch=ref(''),offset=ref(0),busy=ref(false),error=ref(''),notice=ref('')
const mode=ref<'grant'|'revoke'>('grant'),scope=ref<'database'|'table'>('table'),database=ref(''),table=ref(''),privileges=ref<MysqlScopedPrivilege[]>([]),reviewed=ref<MysqlGrantChange>(),uncertain=ref(false)
const lifeMode=ref<MysqlLifecycleChange['mode']|''>(''),lifeUser=ref(''),lifeHost=ref('localhost'),lifePassword=ref(''),lifePasswordAgain=ref(''),lifeLocked=ref(false),lifeTyped=ref(''),lifeReviewed=ref(false),catalogStale=ref(false)
const roleGraph=ref<MysqlRoleGraph>(),roleMode=ref<MysqlRoleChange['mode']|''>(''),roleUser=ref(''),roleHost=ref('%'),roleTyped=ref(''),roleChoice=ref<MysqlPrincipal>(),roleDefaults=ref<MysqlPrincipal[]>([]),roleReviewed=ref(false)
const root=ref<HTMLElement>(),sessionId=props.session.id
useDialogFocus(root,()=>root.value?.querySelector<HTMLInputElement>('input[aria-label]:not(:disabled)')||undefined)
const current=()=>!disposed&&props.session.id===sessionId
let disposed=false
const choices=computed(()=>scope.value==='table'?mysqlTablePrivileges:mysqlDatabasePrivileges)
const canEdit=computed(()=>!!page.value&&!page.value.restricted&&!!detail.value?.account&&detail.value.editable&&props.session.writable&&!props.session.transaction&&!busy.value&&!uncertain.value&&!catalogStale.value&&!lifeMode.value&&!roleMode.value)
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
const roleCanEdit=computed(()=>canStartLife.value&&!lifeMode.value)
const roleCanMutate=computed(()=>roleCanEdit.value&&!!roleGraph.value?.editable&&!!detail.value?.account&&sameMysqlPrincipal(roleGraph.value.account,detail.value.account))
const roleCanDrop=computed(()=>roleCanMutate.value&&!!roleGraph.value&&mysqlRoleDropEligible(engine.value,roleGraph.value.account,roleGraph.value.members,page.value?.current||''))
const roleIdentity=computed(()=>roleGraph.value?mysqlPrincipalSql(engine.value,roleGraph.value.account):'')
const roleRequest=computed<MysqlRoleChange|undefined>(()=>{
 if(!roleMode.value||!roleCanEdit.value)return
 try{
  const role={user:roleUser.value,host:engine.value==='mysql'?roleHost.value:'',kind:engine.value==='mysql'?'account':'role'} as MysqlPrincipal
  if(roleMode.value==='create')return normalizeMysqlRoleChange(engine.value,{mode:'create',role})
  const graph=roleGraph.value
  if(!roleCanMutate.value||!graph)return
  if(roleMode.value==='drop')return roleCanDrop.value?normalizeMysqlRoleChange(engine.value,{mode:'drop',role:graph.account,revision:graph.revision,typedIdentity:roleTyped.value}):undefined
  if(roleMode.value==='default')return normalizeMysqlRoleChange(engine.value,{mode:'default',account:graph.account,revision:graph.revision,roles:roleDefaults.value})
  return normalizeMysqlRoleChange(engine.value,{mode:roleMode.value,account:graph.account,revision:graph.revision,role:roleMode.value==='grant'?role:roleChoice.value})
 }catch{return undefined}
})
const rolePreview=computed(()=>roleReviewed.value&&roleRequest.value?mysqlRoleSql(engine.value,roleRequest.value):'')
function clearRoleEditor(){roleMode.value='';roleUser.value='';roleHost.value='%';roleTyped.value='';roleChoice.value=undefined;roleDefaults.value=[];roleReviewed.value=false}
function resetRoles(){roleGraph.value=undefined;clearRoleEditor()}
function resetEditor(){reviewed.value=undefined;privileges.value=[];uncertain.value=false;clearLife();resetRoles()}
async function loadRoles(){
 const account=detail.value?.account
 if(!account)return
 await task(async()=>{
  resetRoles()
  const result=await window.dbex.execute(sessionId,{action:'mysql.roleGraph',account:{user:account.user,host:account.host,kind:account.kind}})
  if(!current())return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mysqlRoleGraph||!sameMysqlPrincipal(account,result.mysqlRoleGraph.account))throw Error('MYSQL_ACCOUNT: 无法完整读取账户或授权信息')
  roleGraph.value=result.mysqlRoleGraph
 })
}
function startRole(mode:MysqlRoleChange['mode'],role?:MysqlPrincipal){
 if(!(mode==='create'?roleCanEdit.value:mode==='drop'?roleCanDrop.value:roleCanMutate.value))return
 clearLife();clearRoleEditor();invalidate();roleMode.value=mode
 if(role)roleChoice.value=role
 if(mode==='default'&&roleGraph.value)roleDefaults.value=roleGraph.value.defaults.filter(d=>roleGraph.value!.granted.some(e=>sameMysqlPrincipal(e.principal,d)))
 notice.value=''
}
function toggleDefault(role:MysqlPrincipal,checked:boolean){
 if(!roleCanMutate.value)return
 roleDefaults.value=checked?(engine.value==='mariadb'?[role]:[...roleDefaults.value.filter(r=>!sameMysqlPrincipal(r,role)),role]):roleDefaults.value.filter(r=>!sameMysqlPrincipal(r,role))
 roleReviewed.value=false
}
async function submitRole(){
 const change=roleRequest.value
 if(!change||!roleReviewed.value)return
 // Role defaults may be reactive arrays; send a plain IPC payload.
 const payload=JSON.parse(JSON.stringify(change)) as MysqlRoleChange
 await task(async()=>{
  try{
   const result=await window.dbex.execute(sessionId,{action:'mysql.changeRole',change:payload,confirmed:true})
   if(!current())return
   resetRoles();catalogStale.value=true;detail.value=undefined;selected.value=undefined
   if(result.disconnected){emit('disconnect');return}
   notice.value=t('角色操作已提交')+' · '+t('请刷新账户列表后继续')
  }catch(e){if(displayOperationError(e)){resetRoles();catalogStale.value=true;throw e}}
 })
}
function startLife(mode:MysqlLifecycleChange['mode']){if(roleMode.value)return;if(!(mode==='create'?canStartLife.value:mode==='password'?canChangePassword.value:canChangeLife.value))return;clearLife();reviewed.value=undefined;lifeMode.value=mode;notice.value=''}
function invalidateLife(){lifeReviewed.value=false}
async function submitLife(){
 const change=lifeRequest.value
 if(!change||!lifeReviewed.value)return
 await task(async()=>{
  try{
   const result=await window.dbex.execute(sessionId,{action:'mysql.accountLifecycle',change,confirmed:true})
   if(!current())return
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
 if(busy.value||!current())return
 busy.value=true;error.value='';emit('busyChange',true)
 try{await fn()}catch(e){if(current())error.value=displayOperationError(e)}
 finally{if(current()){busy.value=false;emit('busyChange',false)}}
}
async function loadPage(next=0,query=appliedSearch.value){
 await task(async()=>{
  page.value=undefined;detail.value=undefined;selected.value=undefined;catalogStale.value=true;resetEditor();notice.value='';offset.value=next;appliedSearch.value=query;search.value=query
  const result=await window.dbex.execute(sessionId,{action:'mysql.accounts',search:query,offset:next})
  if(!current())return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mysqlAccountPage||result.mysqlAccountPage.engine!==engine.value)throw Error('MYSQL_ACCOUNT: 无法完整读取账户或授权信息')
  page.value=result.mysqlAccountPage;catalogStale.value=false;offset.value=next;appliedSearch.value=query;search.value=query;detail.value=undefined;selected.value=undefined;resetEditor()
 })
}
async function loadGrants(row?:MysqlPrincipal){
 await task(async()=>{
  detail.value=undefined;selected.value=undefined;resetEditor();notice.value=''
  const result=await window.dbex.execute(sessionId,{action:'mysql.accountGrants',...(row?{account:{user:row.user,host:row.host,kind:row.kind}}:{})})
  if(!current())return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mysqlGrantSnapshot||row&&(!result.mysqlGrantSnapshot.account||!sameMysqlPrincipal(row,result.mysqlGrantSnapshot.account)))throw Error('MYSQL_ACCOUNT: 无法完整读取账户或授权信息')
  detail.value=result.mysqlGrantSnapshot;selected.value=result.mysqlGrantSnapshot.account;resetEditor();notice.value=''
 })
}
function chooseScope(value:'database'|'table'){scope.value=value;privileges.value=[];invalidate()}
function togglePrivilege(name:MysqlScopedPrivilege,checked:boolean){
 if(!canEdit.value)return
 privileges.value=checked?[...new Set([...privileges.value,name])]:privileges.value.filter(p=>p!==name);invalidate()
}
async function unlock(){
 await task(async()=>{const session=await window.dbex.setWriteAccess(sessionId,!props.session.writable);if(current()){emit('session',session);invalidate();clearLife();resetRoles()}})
}
function prepare(){if(request.value)reviewed.value=request.value;else error.value='MYSQL_ACCOUNT: 账户或授权参数无效'}
async function submit(){
 const change=reviewed.value?JSON.parse(JSON.stringify(reviewed.value)) as MysqlGrantChange:undefined
 if(!change||!request.value||JSON.stringify(change)!==JSON.stringify(request.value))return
 await task(async()=>{
  // The main process independently validates the request and displays a native
  // confirmation containing the exact statement.
  try{
   const result=await window.dbex.execute(sessionId,{action:'mysql.changeGrant',change,confirmed:true})
   if(!current())return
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
 const d=detail.value;if(!d||busy.value||!d.grants.length)return
 await task(async()=>{await window.dbex.copyText(d.grants.join(';\n'));if(current()&&detail.value===d)notice.value=t('已复制到剪贴板')})
}
function close(){if(!busy.value){clearLife();emit('close')}}
onMounted(()=>void loadPage())
onBeforeUnmount(()=>{clearLife();disposed=true;emit('busyChange',false)})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section ref="root" class="dialog mysql-account-dialog" role="dialog" aria-modal="true" :aria-label="t('用户与权限')">
 <header class="dialog-header"><UiIcon name="users"/><div class="admin-title"><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('用户与权限')}} · {{engine==='mysql'?'MySQL':'MariaDB'}}</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
 <div class="editor-toolbar account-top"><span v-if="page">{{t('当前登录账户')}}: {{page.current}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!canStartLife" @click="startLife('create')">{{t('创建用户')}}</button><button class="btn secondary small" :disabled="!roleCanEdit" @click="startRole('create')">{{t('创建角色')}}</button><button class="btn secondary small" :disabled="busy" @click="loadGrants()">{{t('查看当前账户授权')}}</button><button class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{t(session.writable?'写入已启用':'只读 · 启用写入')}}</button></div>
 <p class="compact-help">{{t('授权管理使用原生语句；不会显示或导出认证散列。')}}</p>
 <p v-if="session.transaction" class="inline-message error">{{t('当前已有未完成事务，禁止账户授权变更。')}}</p>
 <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="notice" class="inline-message notice">{{notice}}</p>
 <p v-if="catalogStale" class="inline-message notice">{{t('请刷新账户列表后继续')}}</p>
 <div class="account-body">
  <section class="account-list"><div class="editor-toolbar"><input v-model="search" :placeholder="t('搜索账户或 Host')" :aria-label="t('搜索账户或 Host')" :disabled="busy" @keydown.enter.prevent="loadPage(0,search)"/><button class="btn secondary small" :disabled="busy" @click="loadPage(0,search)">{{t('搜索')}}</button><button class="btn secondary small" :disabled="busy" @click="loadPage(offset)">{{t('刷新')}}</button></div>
   <p v-if="page" class="admin-page-status">{{t('本页账户')}}: {{page.accounts.length}}<span v-if="appliedSearch"> · {{appliedSearch}}</span></p><p v-if="page?.restricted" class="compact-help">{{t('缺少账户目录读取权限，仍可查看当前账户授权。')}}</p>
   <p v-if="engine==='mysql'" class="compact-help">{{t('MySQL 用户与角色均为账户实体，不根据锁定状态推断角色。')}}</p>
   <div class="account-list-table"><table><thead><tr><th>{{t('账户名称')}}</th><th>Host</th><th>{{t('类型')}}</th></tr></thead><tbody><tr v-for="row in page?.accounts||[]" :key="JSON.stringify([row.user,row.host])" tabindex="0" :class="{selected:selected?.user===row.user&&selected?.host===row.host}" :aria-selected="selected?.user===row.user&&selected?.host===row.host" @click="!busy&&loadGrants(row)" @keydown.enter.self="!$event.isComposing&&!busy&&loadGrants(row)" @keydown.space.self.prevent="!busy&&loadGrants(row)"><td>{{row.user||t('匿名账户')}} <span v-if="row.protected" class="muted-text">· {{t('受保护')}}</span></td><td>{{row.host||'—'}}</td><td>{{t(row.kind==='role'?'角色':engine==='mysql'?'账户 / 角色':'用户')}}</td></tr></tbody></table></div>
   <div class="editor-toolbar"><span>{{page?.accounts.length?offset+1:0}}–{{offset+(page?.accounts.length||0)}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||offset===0" @click="loadPage(Math.max(0,offset-100))">{{t('上一页')}}</button><button class="btn secondary small" :disabled="busy||page?.nextOffset===undefined" @click="loadPage(page?.nextOffset)">{{t('下一页')}}</button></div>
  </section>
  <section class="account-details">
   <section v-if="roleMode" class="grant-editor role-editor" @input="roleReviewed=false" @change="roleReviewed=false">
    <h3>{{t(roleMode==='create'?'创建角色':roleMode==='drop'?'删除角色':roleMode==='grant'?'授予角色':roleMode==='revoke'?'撤销角色':'设置默认角色')}}</h3>
    <p class="compact-help">{{t('角色变更可能影响继承权限；请核对角色和成员。')}}</p>
    <div v-if="roleMode==='create'||roleMode==='grant'" class="grant-fields">
     <label class="field">{{t('角色名称')}}<input v-model="roleUser" :aria-label="t('角色名称')" :disabled="busy"/></label>
     <label v-if="engine==='mysql'" class="field">{{t('角色 Host')}}<input v-model="roleHost" :aria-label="t('角色 Host')" :disabled="busy"/></label>
    </div>
    <p v-if="roleMode==='grant'||roleMode==='revoke'||roleMode==='default'" class="compact-help">{{t('目标账户')}}: {{roleIdentity}}</p>
    <p v-if="roleMode==='revoke'&&roleChoice" class="compact-help">{{mysqlPrincipalSql(engine,roleChoice)}}</p>
    <template v-if="roleMode==='default'&&roleGraph">
     <p class="compact-help">{{t(engine==='mysql'?'选择直接授予的默认角色，全部取消将清除默认角色。':'仅可选择一个默认角色，全部取消将清除默认角色。')}}</p>
     <div class="role-edges"><label v-for="edge in roleGraph.granted" :key="mysqlPrincipalSql(engine,edge.principal)" class="inline-field"><input type="checkbox" :checked="roleDefaults.some(r=>sameMysqlPrincipal(r,edge.principal))" :disabled="busy" @change="toggleDefault(edge.principal,($event.target as HTMLInputElement).checked)"/>{{mysqlPrincipalSql(engine,edge.principal)}}</label></div>
    </template>
    <template v-if="roleMode==='drop'">
     <p class="inline-message error">{{t('删除角色可能删除账户及其授权；请检查依赖对象。')}}</p>
     <p v-if="engine==='mariadb'&&roleGraph?.members.length" class="compact-help">{{t('删除此角色也会移除当前管理员的原生管理授权。')}}</p>
     <label class="field">{{t('输入完整账户标识以确认删除')}}<input v-model="roleTyped" :aria-label="t('输入完整账户标识以确认删除')" :placeholder="roleIdentity" :disabled="busy"/></label>
    </template>
    <pre v-if="rolePreview" class="grant-review">{{rolePreview}}</pre>
    <div class="editor-toolbar"><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="clearRoleEditor">{{t('取消')}}</button><button class="btn secondary small" :disabled="!roleRequest" @click="roleReviewed=true">{{t('审阅角色操作')}}</button><button class="btn primary small" :disabled="!roleReviewed||!roleRequest||busy" @click="submitRole">{{t('确认执行')}}</button></div>
   </section>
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
    <div class="editor-toolbar"><strong>{{detail.account?detail.account.user+' @ '+detail.account.host:detail.current}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="loadGrants(selected)">{{t('刷新授权')}}</button><button class="btn secondary small" :disabled="busy||!detail.grants.length" @click="copyGrants">{{t('复制授权语句')}}</button></div>
    <div v-if="detail.account" class="account-metadata"><span>Plugin: {{detail.account.plugin||'—'}}</span><span v-if="detail.account.locked!==undefined">{{t('账户状态')}}: {{t(detail.account.locked?'已锁定':'未锁定')}}</span><span v-if="detail.account.passwordExpired!==undefined">{{t('密码状态')}}: {{t(detail.account.passwordExpired?'已过期':'未过期')}}</span><span v-if="detail.account.defaultRole">{{t('默认角色')}}: {{detail.account.defaultRole}}</span></div>
    <div v-if="detail.account?.kind==='account'&&!detail.account.protected" class="editor-toolbar account-actions">
     <button class="btn secondary small" :disabled="!canChangePassword" @click="startLife('password')">{{t('修改用户密码')}}</button>
     <button class="btn secondary small" :disabled="!canChangeLife||detail.account.locked===true" @click="startLife('lock')">{{t('锁定账户')}}</button>
     <button class="btn secondary small" :disabled="!canChangeLife||detail.account.locked===false" @click="startLife('unlock')">{{t('解锁账户')}}</button>
     <button class="btn secondary small" :disabled="!canChangeLife" @click="startLife('drop')">{{t('删除用户')}}</button>
    </div>
    <p v-if="detail.redacted" class="inline-message error">{{t('含认证信息或不支持的授权语句已隐藏。')}} · {{detail.redacted}}</p>
    <div class="account-grants"><h3>{{t('原生授权语句')}}</h3><pre v-for="(grant,i) in detail.grants" :key="i">{{grant}}</pre><p v-if="!detail.grants.length" class="muted-text">{{t('没有可显示的授权语句')}}</p></div>
    <section v-if="detail.account" class="grant-editor role-panel">
     <div class="editor-toolbar"><h3>{{t('角色关系')}}</h3><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||!!lifeMode||!!roleMode" @click="loadRoles">{{t(roleGraph?'刷新角色关系':'加载角色关系')}}</button></div>
     <p class="compact-help">{{t('仅显示直接授予关系，不计算继承或全局强制角色。')}}</p>
     <template v-if="roleGraph">
      <h3>{{t('已授予角色')}}</h3>
      <div class="role-edges"><div v-for="edge in roleGraph.granted" :key="mysqlPrincipalSql(engine,edge.principal)" class="editor-toolbar"><span>{{mysqlPrincipalSql(engine,edge.principal)}} <span v-if="edge.admin" class="muted-text">· ADMIN OPTION</span></span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!roleCanMutate||!!roleMode" @click="startRole('revoke',edge.principal)">{{t('撤销角色')}}</button></div><p v-if="!roleGraph.granted.length" class="muted-text">—</p></div>
      <h3>{{t('默认角色')}}</h3><div class="role-edges"><span v-for="role in roleGraph.defaults" :key="mysqlPrincipalSql(engine,role)">{{mysqlPrincipalSql(engine,role)}}</span><span v-if="!roleGraph.defaults.length">—</span></div>
      <h3>{{t('直接角色成员')}}</h3>
      <div class="role-edges"><div v-for="edge in roleGraph.members" :key="mysqlPrincipalSql(engine,edge.principal)" class="editor-toolbar"><span>{{mysqlPrincipalSql(engine,edge.principal)}} <span v-if="edge.admin" class="muted-text">· ADMIN OPTION</span></span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||!!lifeMode||!!roleMode" @click="loadGrants(edge.principal)">{{t('查看成员')}}</button></div><p v-if="!roleGraph.members.length" class="muted-text">—</p></div>
      <div class="editor-toolbar"><button class="btn secondary small" :disabled="!roleCanMutate||!!roleMode" @click="startRole('grant')">{{t('授予角色')}}</button><button v-if="roleGraph.account.kind==='account'" class="btn secondary small" :disabled="!roleCanMutate||!!roleMode" @click="startRole('default')">{{t('设置默认角色')}}</button><button v-if="roleGraph.account.kind==='role'||engine==='mysql'&&roleGraph.account.locked" class="btn secondary small" :disabled="!roleCanDrop||!!roleMode" @click="startRole('drop')">{{t('删除角色')}}</button></div>
     </template>
    </section>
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
   <div v-else-if="!lifeMode&&!roleMode" class="empty-state"><span>{{t('选择账户查看原生授权')}}</span></div>
  </section>
 </div>
 <footer class="dialog-footer"><span class="muted-text">{{t('服务端权限检查始终生效。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.mysql-account-dialog .dialog-header{padding:12px 16px;gap:8px;background:var(--panel-raised)}
.admin-title{flex:1;min-width:0}.admin-title h2{font-size:16px}
.mysql-account-dialog .editor-toolbar{flex-wrap:wrap;gap:6px}
.admin-page-status{padding:5px 8px;margin:0;background:var(--panel-raised);font-size:12px;color:var(--muted);border-bottom:1px solid var(--border)}
.mysql-account-dialog tbody tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.mysql-account-dialog tbody tr[aria-selected=true]{background:var(--selected)}

.mysql-account-dialog{width:min(1180px,96vw);height:min(880px,94vh);display:flex;flex-direction:column;overflow:hidden}.account-body{display:grid;grid-template-columns:minmax(280px,35%) minmax(0,1fr);min-height:0;flex:1;overflow:hidden}.account-list{display:flex;min-height:0;flex-direction:column;border-inline-end:1px solid var(--border)}.account-list-table{flex:1;min-height:0;overflow:auto}.account-list-table table{width:100%;border-collapse:collapse;font-size:12px}.account-list-table th,.account-list-table td{text-align:start;padding:8px;border-bottom:1px solid var(--border);overflow-wrap:anywhere;max-width:180px}.account-list-table th{position:sticky;top:0;background:var(--toolbar-bg)}.account-list-table tr.selected{background:var(--selected)}.account-list-table tbody tr{cursor:pointer}.account-list input{min-width:70px;flex:1}.account-details{min-width:0;overflow:auto;padding:8px 12px;display:flex;flex-direction:column;gap:8px}.account-details h3{font-size:13px;margin:5px 0 8px}.account-grants{border:1px solid var(--border);padding:8px;max-height:230px;overflow:auto}.account-grants pre,.grant-review{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font:12px ui-monospace,monospace;background:var(--input);padding:8px;margin:4px 0}.account-metadata{display:flex;flex-wrap:wrap;gap:8px 16px;font-size:12px}.grant-editor{border:1px solid var(--border);padding:8px}.grant-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.privilege-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:8px 0}.privilege-grid label{display:flex;align-items:center;gap:5px;font:12px ui-monospace,monospace}
.role-edges{display:flex;flex-direction:column;gap:4px;max-height:180px;overflow:auto;padding:4px 0;font-size:12px;overflow-wrap:anywhere}.role-editor{flex:none}.role-panel{flex:none}
</style>
