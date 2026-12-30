<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {mongoAuthDatabase,normalizeMongoAdminChange,mongoAdminPreview,mongoIdentity,mongoRoleKey,mongoAccountProtected,mongoScopedActions,type MongoAccountPage,type MongoAccountSnapshot,type MongoAdminChange,type MongoPrincipal,type MongoPrincipalKind,type MongoRoleRef,type MongoScopedAction} from '../../shared/mongo-account-admin'
import type {SessionInfo} from '../../shared/types'
const props=defineProps<{session:SessionInfo;databases:string[];initialDatabase?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];busyChange:[value:boolean];disconnect:[]}>()
const database=ref(props.initialDatabase||'admin'),kind=ref<MongoPrincipalKind>('user'),search=ref(''),appliedSearch=ref(''),offset=ref(0),page=ref<MongoAccountPage>(),detail=ref<MongoAccountSnapshot>()
const busy=ref(false),error=ref(''),notice=ref(''),stale=ref(false)
const mode=ref<MongoAdminChange['mode']|''>(''),name=ref(''),password=ref(''),again=ref(''),typed=ref(''),roleName=ref(''),roleDb=ref(database.value),initialRole=ref(false),privDb=ref(database.value),collection=ref(''),actions=ref<MongoScopedAction[]>([]),reviewed=ref(false)
const root=ref<HTMLElement>(),sessionId=props.session.id
useDialogFocus(root,()=>root.value?.querySelector<HTMLInputElement>('input[aria-label]:not(:disabled)')||undefined)
const current=()=>!disposed&&props.session.id===sessionId
let disposed=false
const databases=computed(()=>[...new Set(['admin',...props.databases,database.value])].sort())
const scopeReady=computed(()=>{try{mongoAuthDatabase(database.value);return true}catch{return false}})
const baseWrite=computed(()=>scopeReady.value&&!!page.value&&page.value.database===database.value&&page.value.kind===kind.value&&props.session.writable&&!props.session.transaction&&!busy.value&&!stale.value&&!['local','config','$external'].includes(database.value))
const canEdit=computed(()=>baseWrite.value&&!!detail.value?.editable&&detail.value.account.db===database.value)
const needsPassword=computed(()=>mode.value==='createUser'||mode.value==='password')
const needsRole=computed(()=>mode.value==='grantRole'||mode.value==='revokeRole'||(mode.value==='createUser'||mode.value==='createRole')&&initialRole.value)
const needsPrivilege=computed(()=>mode.value==='grantPrivilege'||mode.value==='revokePrivilege')
const selectedIdentity=computed(()=>detail.value?mongoIdentity(detail.value.account):'')
const request=computed<MongoAdminChange|undefined>(()=>{
 if(!mode.value||!baseWrite.value||needsPassword.value&&password.value!==again.value)return
 try{
  const role:MongoRoleRef={role:roleName.value,db:roleDb.value}
  if(mode.value==='createUser'||mode.value==='createRole')return normalizeMongoAdminChange({mode:mode.value,target:{kind:mode.value==='createUser'?'user':'role',db:database.value,name:name.value},roles:initialRole.value?[role]:[],...(mode.value==='createUser'?{password:password.value}:{})})
  if(!canEdit.value||!detail.value||mode.value==='password'&&!detail.value.passwordEditable)return
  return normalizeMongoAdminChange({mode:mode.value,target:detail.value.account,revision:detail.value.revision,...(mode.value==='password'?{password:password.value}:mode.value==='drop'?{typedIdentity:typed.value}:needsRole.value?{role}:{privilege:{resource:{db:privDb.value,collection:collection.value},actions:actions.value}})})
 }catch{return undefined}
})
const preview=computed(()=>reviewed.value&&request.value?mongoAdminPreview(request.value):'')
const titleFor=(v:MongoAdminChange['mode']|'')=>v==='createUser'?'创建用户':v==='createRole'?'创建角色':v==='password'?'修改用户密码':v==='drop'?(detail.value?.account.kind==='role'?'删除角色':'删除用户'):v==='grantRole'?'授予角色':v==='revokeRole'?'撤销角色':v==='grantPrivilege'?'授予权限':'撤销权限'
function clearEditor(){mode.value='';name.value='';password.value='';again.value='';typed.value='';roleName.value='';roleDb.value=database.value;initialRole.value=false;privDb.value=database.value;collection.value='';actions.value=[];reviewed.value=false}
function invalidateScope(){page.value=undefined;detail.value=undefined;offset.value=0;appliedSearch.value='';clearEditor();notice.value=''}
async function task(fn:()=>Promise<void>){
 if(busy.value||!current())return
 busy.value=true;error.value='';emit('busyChange',true)
 try{await fn()}catch(e){if(current())error.value=displayOperationError(e)}
 finally{if(current()){busy.value=false;emit('busyChange',false)}}
}
async function load(next=0,query=search.value){
 if(!scopeReady.value)return
 await task(async()=>{
  clearEditor();detail.value=undefined;page.value=undefined;stale.value=true;notice.value='';offset.value=next;appliedSearch.value=query;search.value=query
  const result=await window.dbex.execute(sessionId,{action:'mongo.accountCatalog',database:database.value,kind:kind.value,search:query,offset:next})
  if(!current())return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mongoAccountPage||result.mongoAccountPage.database!==database.value||result.mongoAccountPage.kind!==kind.value)throw Error('MONGO_ACCOUNT: 无法完整读取用户或角色信息')
  page.value=result.mongoAccountPage;appliedSearch.value=query;offset.value=next;stale.value=false
 })
}
async function loadDetail(target:MongoPrincipal){
 await task(async()=>{
  clearEditor();detail.value=undefined
  const result=await window.dbex.execute(sessionId,{action:'mongo.accountDetail',database:target.db,target:{kind:target.kind,db:target.db,name:target.name}})
  if(!current())return
  if(result.disconnected){emit('disconnect');return}
  if(!result.mongoAccountSnapshot||result.mongoAccountSnapshot.account.db!==target.db||result.mongoAccountSnapshot.account.kind!==target.kind||result.mongoAccountSnapshot.account.name!==target.name)throw Error('MONGO_ACCOUNT: 无法完整读取用户或角色信息')
  detail.value=result.mongoAccountSnapshot;notice.value=''
 })
}
function changeKind(v:MongoPrincipalKind){if(busy.value||kind.value===v)return;kind.value=v;search.value='';invalidateScope();void load()}
function start(v:MongoAdminChange['mode'],role?:MongoRoleRef){
 if(!(v==='createUser'||v==='createRole'?baseWrite.value&&!!page.value:canEdit.value))return
 clearEditor();mode.value=v
 if(role){roleName.value=role.role;roleDb.value=role.db}
 notice.value=''
}
function toggleAction(action:MongoScopedAction,checked:boolean){actions.value=checked?[...actions.value.filter(a=>a!==action),action]:actions.value.filter(a=>a!==action);reviewed.value=false}
async function unlock(){
 if(props.session.transaction)return
 await task(async()=>{const session=await window.dbex.setWriteAccess(sessionId,!props.session.writable);if(current()){emit('session',session);clearEditor()}})
}
async function submit(){
 const change=request.value
 if(!change||!reviewed.value)return
 const payload=JSON.parse(JSON.stringify(change)) as MongoAdminChange
 await task(async()=>{
  try{
   const result=await window.dbex.execute(sessionId,{action:'mongo.changeAccount',database:change.target.db,change:payload,confirmed:true})
   if(!current())return
   clearEditor();detail.value=undefined;stale.value=true
   if(result.disconnected){emit('disconnect');return}
   notice.value=t('MongoDB 用户或角色操作已提交')+' · '+t('请刷新账户列表后继续')
  }catch(e){if(displayOperationError(e)){clearEditor();detail.value=undefined;stale.value=true;throw e}}
 })
}
function close(){if(!busy.value){clearEditor();emit('close')}}
onMounted(()=>void load())
onBeforeUnmount(()=>{clearEditor();disposed=true;emit('busyChange',false)})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section ref="root" class="dialog mongo-account-dialog" role="dialog" aria-modal="true" :aria-label="t('用户与权限')">
  <header class="dialog-header"><UiIcon name="users"/><div class="admin-title"><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('用户与权限')}} · MongoDB</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
  <div class="editor-toolbar"><label class="inline-field">{{t('认证数据库')}}<input v-model="database" list="mongo-auth-databases" :aria-label="t('认证数据库')" :disabled="busy" @input="invalidateScope" @keydown.enter.prevent="load()"/></label><datalist id="mongo-auth-databases"><option v-for="db in databases" :key="db" :value="db"/></datalist><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!baseWrite||!page" @click="start('createUser')">{{t('创建用户')}}</button><button class="btn secondary small" :disabled="!baseWrite||!page" @click="start('createRole')">{{t('创建角色')}}</button><button class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{t(session.writable?'写入已启用':'只读 · 启用写入')}}</button></div>
  <p class="compact-help">{{t('MongoDB 身份以数据库和名称共同标识；内置角色及当前登录身份受保护。')}}</p>
  <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="notice" class="inline-message notice">{{notice}}</p><p v-if="stale" class="inline-message notice">{{t('请刷新账户列表后继续')}}</p>
  <div class="mongo-account-body">
   <section class="mongo-account-list">
    <div class="editor-toolbar"><button class="btn secondary small" :class="{selected:kind==='user'}" :disabled="busy" @click="changeKind('user')">{{t('用户')}}</button><button class="btn secondary small" :class="{selected:kind==='role'}" :disabled="busy" @click="changeKind('role')">{{t('角色')}}</button></div>
    <div class="editor-toolbar"><input v-model="search" :aria-label="t('搜索')" :placeholder="t('搜索')" :disabled="busy" @keydown.enter.prevent="load()"/><button class="btn secondary small" :disabled="busy||!scopeReady" @click="load()">{{t('搜索')}}</button><button class="btn secondary small" :disabled="busy||!scopeReady" @click="load(offset,appliedSearch)">{{t('刷新')}}</button></div>
    <div class="editor-toolbar"><button class="btn secondary small" :disabled="busy||!scopeReady||!search" @click="loadDetail({kind,db:database,name:search})">{{t('按完整名称查看')}}</button></div>
    <p v-if="page" class="admin-page-status">{{t('本页账户')}}: {{page.accounts.length}}<span v-if="appliedSearch"> · {{appliedSearch}}</span></p><div v-if="page?.current.length" class="compact-help">{{t('当前登录账户')}}: {{page.current.map(mongoIdentity).join(', ')}}</div>
    <div class="mongo-account-table"><table><thead><tr><th>{{t('账户名称')}}</th><th>{{t('类型')}}</th></tr></thead><tbody><tr v-for="row in page?.accounts||[]" :key="JSON.stringify([row.kind,row.db,row.name])" tabindex="0" :class="{selected:detail?.account.name===row.name&&detail?.account.kind===row.kind&&detail?.account.db===row.db}" :aria-selected="detail?.account.name===row.name&&detail?.account.kind===row.kind&&detail?.account.db===row.db" @click="!busy&&loadDetail(row)" @keydown.enter.self="!$event.isComposing&&!busy&&loadDetail(row)" @keydown.space.self.prevent="!busy&&loadDetail(row)"><td>{{row.name}}</td><td>{{t(row.builtin?'内置角色':row.protected?'受保护':row.kind==='user'?'用户':'角色')}}</td></tr></tbody></table></div>
    <div class="editor-toolbar"><span>{{page?.accounts.length?offset+1:0}}–{{offset+(page?.accounts.length||0)}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||offset===0" @click="load(Math.max(0,offset-100),appliedSearch)">{{t('上一页')}}</button><button class="btn secondary small" :disabled="busy||page?.nextOffset===undefined" @click="load(page?.nextOffset,appliedSearch)">{{t('下一页')}}</button></div>
   </section>
   <section class="mongo-account-details">
    <section v-if="mode" class="grant-editor mongo-account-editor" @input="reviewed=false" @change="reviewed=false">
     <h3>{{t(titleFor(mode))}}</h3>
     <div v-if="mode==='createUser'||mode==='createRole'" class="grant-fields"><label class="field">{{t('账户名称')}}<input v-model="name" :aria-label="t('账户名称')" :disabled="busy" autocomplete="off"/></label><label class="inline-field"><input v-model="initialRole" type="checkbox" :disabled="busy"/>{{t('同时授予初始角色')}}</label></div>
     <p v-else>{{selectedIdentity}}</p>
     <div v-if="needsPassword" class="grant-fields"><label class="field">{{t('新密码')}}<input v-model="password" type="password" :aria-label="t('新密码')" autocomplete="new-password" :disabled="busy"/></label><label class="field">{{t('确认新密码')}}<input v-model="again" type="password" :aria-label="t('确认新密码')" autocomplete="new-password" :disabled="busy"/></label></div>
     <p v-if="needsPassword" class="compact-help">{{t('密码仅用于当前操作，不会出现在预览、剪贴板或应用诊断中。')}}</p>
     <div v-if="needsRole" class="grant-fields"><label class="field">{{t('角色名称')}}<input v-model="roleName" :aria-label="t('角色名称')" :disabled="busy"/></label><label class="field">{{t('角色数据库')}}<input v-model="roleDb" list="mongo-auth-databases" :aria-label="t('角色数据库')" :disabled="busy"/></label></div>
     <p v-if="needsRole" class="compact-help">{{t('角色可能包含高权限和继承权限；请核对完整角色身份。')}}</p>
     <template v-if="needsPrivilege"><div class="grant-fields"><label class="field">{{t('目标数据库')}}<input v-model="privDb" :aria-label="t('目标数据库')" :disabled="busy"/></label><label class="field">{{t('目标集合')}}<input v-model="collection" :aria-label="t('目标集合')" :disabled="busy"/></label></div><p class="compact-help">{{t('集合留空表示指定数据库的普通集合；不支持全局、集群及系统集合权限编辑。')}}</p><div class="mongo-privilege-actions"><label v-for="action in mongoScopedActions" :key="action"><input type="checkbox" :checked="actions.includes(action)" :disabled="busy" @change="toggleAction(action,($event.target as HTMLInputElement).checked)"/>{{action}}</label></div></template>
     <template v-if="mode==='drop'"><p class="inline-message error">{{t(detail?.account.kind==='role'?'删除角色会撤销用户和其他角色对它的引用，可能影响继承权限。':'删除用户将移除其认证身份及授权。')}}</p><label class="field">{{t('输入完整账户标识以确认删除')}}<input v-model="typed" :aria-label="t('输入完整账户标识以确认删除')" :placeholder="selectedIdentity" :disabled="busy"/></label></template>
     <pre v-if="preview" class="grant-review">{{preview}}</pre>
     <div class="editor-toolbar"><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="clearEditor">{{t('取消')}}</button><button class="btn secondary small" :disabled="!request" @click="reviewed=true">{{t('审阅账户操作')}}</button><button class="btn primary small" :disabled="!preview||!request||busy" @click="submit">{{t('确认执行')}}</button></div>
    </section>
    <template v-if="detail">
     <div class="editor-toolbar"><strong>{{selectedIdentity}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="loadDetail(detail.account)">{{t('刷新授权')}}</button></div>
     <p v-if="!detail.editable" class="compact-help">{{t('当前身份仅供查看。')}}</p>
     <p v-if="detail.mechanisms.length" class="compact-help">Mechanisms: {{detail.mechanisms.join(', ')}}</p>
     <div class="editor-toolbar" v-if="detail.editable"><button v-if="detail.account.kind==='user'" class="btn secondary small" :disabled="!canEdit||!detail.passwordEditable||!!mode" @click="start('password')">{{t('修改用户密码')}}</button><button class="btn secondary small" :disabled="!canEdit||!!mode" @click="start('grantRole')">{{t('授予角色')}}</button><button v-if="detail.account.kind==='role'" class="btn secondary small" :disabled="!canEdit||!!mode" @click="start('grantPrivilege')">{{t('授予权限')}}</button><button v-if="detail.account.kind==='role'" class="btn secondary small" :disabled="!canEdit||!!mode" @click="start('revokePrivilege')">{{t('撤销权限')}}</button><button class="btn secondary small" :disabled="!canEdit||!!mode" @click="start('drop')">{{t(detail.account.kind==='role'?'删除角色':'删除用户')}}</button></div>
     <section class="grant-editor"><h3>{{t('已授予角色')}}</h3><div v-for="role in detail.account.roles" :key="mongoRoleKey(role)" class="editor-toolbar"><span>{{role.db}} / {{role.role}}</span><span class="toolbar-spacer"/><button v-if="detail.editable" class="btn secondary small" :disabled="!canEdit||!!mode" @click="start('revokeRole',role)">{{t('撤销角色')}}</button></div><span v-if="!detail.account.roles.length" class="muted-text">—</span></section>
     <section class="grant-editor"><h3>{{t('继承角色')}}</h3><div v-for="role in detail.inheritedRoles" :key="mongoRoleKey(role)">{{role.db}} / {{role.role}}</div><span v-if="!detail.inheritedRoles.length" class="muted-text">—</span></section>
     <section v-if="detail.account.kind==='role'" class="grant-editor"><h3>{{t('直接权限')}}</h3><pre class="account-privileges">{{JSON.stringify(detail.privileges,null,2)}}</pre></section>
     <section class="grant-editor"><h3>{{t('有效权限（含继承）')}}</h3><pre class="account-privileges">{{JSON.stringify(detail.inheritedPrivileges,null,2)}}</pre></section>
    </template>
    <div v-else-if="!mode" class="empty-state">{{t('选择用户或角色查看权限')}}</div>
   </section>
  </div>
  <footer class="dialog-footer"><span class="muted-text">{{t('服务端权限检查始终生效。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.mongo-account-dialog .dialog-header{padding:12px 16px;gap:8px;background:var(--panel-raised)}
.admin-title{flex:1;min-width:0}.admin-title h2{font-size:16px}
.mongo-account-dialog .editor-toolbar{flex-wrap:wrap;gap:6px}
.admin-page-status{padding:5px 8px;margin:0;background:var(--panel-raised);font-size:12px;color:var(--muted);border-bottom:1px solid var(--border)}
.mongo-account-dialog tbody tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.mongo-account-dialog tbody tr[aria-selected=true]{background:var(--selected)}

.mongo-account-dialog{width:min(1180px,96vw);height:min(880px,94vh);display:flex;flex-direction:column;overflow:hidden}.mongo-account-body{display:grid;grid-template-columns:minmax(260px,34%) minmax(0,1fr);min-height:0;flex:1;overflow:hidden}.mongo-account-list{display:flex;min-height:0;flex-direction:column;border-inline-end:1px solid var(--border)}.mongo-account-list input{min-width:60px;flex:1}.mongo-account-table{flex:1;overflow:auto;min-height:0}.mongo-account-table table{width:100%;border-collapse:collapse;font-size:12px}.mongo-account-table th,.mongo-account-table td{text-align:start;padding:8px;border-bottom:1px solid var(--border);overflow-wrap:anywhere}.mongo-account-table th{position:sticky;top:0;background:var(--toolbar-bg)}.mongo-account-table tr.selected{background:var(--selected)}.mongo-account-table tbody tr{cursor:pointer}.mongo-account-details{min-width:0;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:8px 12px;font-size:12px}.mongo-account-details h3{font-size:13px;margin:4px 0 8px}.grant-editor{border:1px solid var(--border);padding:8px;flex:none}.grant-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.grant-review,.account-privileges{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font:12px ui-monospace,monospace;background:var(--input);padding:8px;margin:4px 0;max-height:260px;overflow:auto}.mongo-privilege-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:8px 0}.mongo-privilege-actions label{display:flex;align-items:center;gap:5px;font:12px ui-monospace,monospace}
</style>
