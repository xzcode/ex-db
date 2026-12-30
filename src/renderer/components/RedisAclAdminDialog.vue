<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue'
import {useDialogFocus} from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {normalizeRedisAclChange,redisAclPreview,redisAclCommands,redisAclProtected,type RedisAclCatalog,type RedisAclSnapshot,type RedisAclChange,type RedisAclCommand} from '../../shared/redis-acl-admin'
import type {SessionInfo} from '../../shared/types'
const props=defineProps<{session:SessionInfo}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];busyChange:[value:boolean];disconnect:[]}>()
const nodes=ref<string[]>([]),node=ref(''),search=ref(''),appliedSearch=ref(''),offset=ref(0),page=ref<RedisAclCatalog>(),detail=ref<RedisAclSnapshot>(),busy=ref(false),stale=ref(false),error=ref(''),notice=ref('')
const mode=ref<RedisAclChange['mode']|''>(''),user=ref(''),password=ref(''),again=ref(''),enabled=ref(false),typed=ref(''),pattern=ref(''),commands=ref<RedisAclCommand[]>([]),reviewed=ref(false)
const root=ref<HTMLElement>(),sessionId=props.session.id
useDialogFocus(root,()=>root.value?.querySelector<HTMLInputElement>('input[aria-label]:not(:disabled)')||undefined)
const current=()=>!disposed&&props.session.id===sessionId
let disposed=false
const baseWrite=computed(()=>!!page.value&&page.value.node===node.value&&props.session.writable&&!props.session.transaction&&!busy.value&&!stale.value)
const canEdit=computed(()=>baseWrite.value&&!!detail.value?.editable)
const needsPassword=computed(()=>mode.value==='create'||mode.value==='password')
const needsCommands=computed(()=>mode.value==='allow'||mode.value==='deny')
const request=computed<RedisAclChange|undefined>(()=>{
 if(!mode.value||!baseWrite.value||needsPassword.value&&password.value!==again.value)return
 try{
  if(mode.value==='create')return normalizeRedisAclChange({mode:mode.value,user:user.value,password:password.value,enabled:enabled.value})
  if(!canEdit.value||!detail.value)return
  return normalizeRedisAclChange({mode:mode.value,user:detail.value.user,revision:detail.value.revision,password:password.value,typedIdentity:typed.value,pattern:pattern.value,commands:commands.value})
 }catch{return undefined}
})
const preview=computed(()=>reviewed.value&&request.value&&page.value?redisAclPreview(page.value,request.value):'')
const labels:Record<RedisAclChange['mode'],string>={create:'创建用户',password:'修改用户密码',enable:'启用账户',disable:'禁用账户',delete:'删除用户',allow:'允许指定命令',deny:'禁止指定命令',addKey:'添加 Key 匹配规则',addChannel:'添加频道匹配规则',clearKeys:'清除全部 Key 规则',clearChannels:'清除全部频道规则'}
function clear(){mode.value='';user.value='';password.value='';again.value='';enabled.value=false;typed.value='';pattern.value='';commands.value=[];reviewed.value=false}
async function task(fn:()=>Promise<void>){if(busy.value||!current())return;busy.value=true;error.value='';emit('busyChange',true);try{await fn()}catch(e){if(current())error.value=displayOperationError(e)}finally{if(current()){busy.value=false;emit('busyChange',false)}}}
async function load(next=0,q=search.value){await task(async()=>{
 clear();detail.value=undefined;page.value=undefined;stale.value=true;notice.value='';offset.value=next;appliedSearch.value=q;search.value=q
 const result=await window.dbex.execute(sessionId,{action:'redis.aclCatalog',...(node.value?{node:node.value}:{}),search:q,offset:next})
 if(!current())return
 if(result.disconnected){emit('disconnect');return}if(!result.redisAclCatalog||node.value&&result.redisAclCatalog.node!==node.value)throw Error('REDIS_ACL: 无法完整读取 ACL 用户或节点信息')
 page.value=result.redisAclCatalog;node.value=result.redisAclCatalog.node;offset.value=next;appliedSearch.value=q;stale.value=false
})}
async function initialize(){let ready=false;await task(async()=>{nodes.value=[];node.value='';page.value=undefined;detail.value=undefined;clear();const result=await window.dbex.execute(sessionId,{action:'redis.nodes'});if(!current())return;if(result.disconnected){emit('disconnect');return}nodes.value=result.rows.map(r=>r.id).filter((v):v is string=>!!v);node.value=nodes.value[0]||'';ready=true});if(current()&&ready)await load()}
async function inspect(name:string){await task(async()=>{clear();detail.value=undefined;const result=await window.dbex.execute(sessionId,{action:'redis.aclDetail',node:node.value,user:name});if(!current())return;if(result.disconnected){emit('disconnect');return}if(!result.redisAclSnapshot||result.redisAclSnapshot.user!==name||result.redisAclSnapshot.node!==node.value)throw Error('REDIS_ACL: 无法完整读取 ACL 用户或节点信息');if(!page.value||result.redisAclSnapshot.serverId!==page.value.serverId||result.redisAclSnapshot.current!==page.value.current){stale.value=true;throw Error('EDIT_CONFLICT: Redis 节点或登录用户已变化，请刷新')}detail.value=result.redisAclSnapshot;notice.value=''})}
function start(v:RedisAclChange['mode']){if(!(v==='create'?baseWrite.value:canEdit.value))return;clear();mode.value=v;notice.value=''}
function toggle(c:RedisAclCommand,checked:boolean){commands.value=checked?[...commands.value.filter(v=>v!==c),c]:commands.value.filter(v=>v!==c);reviewed.value=false}
async function unlock(){if(props.session.transaction)return;await task(async()=>{const session=await window.dbex.setWriteAccess(sessionId,!props.session.writable);if(current()){emit('session',session);clear()}})}
async function submit(){
 const change=request.value,p=page.value
 if(!change||!p||!reviewed.value)return
 const scope={node:p.node,serverId:p.serverId,current:p.current}
 await task(async()=>{try{const result=await window.dbex.execute(sessionId,{action:'redis.aclChange',scope,change:JSON.parse(JSON.stringify(change)),confirmed:true});if(!current())return;clear();detail.value=undefined;stale.value=true;if(result.disconnected){emit('disconnect');return}notice.value=t('Redis ACL 操作已提交')+' · '+t('请刷新账户列表后继续')}catch(e){if(displayOperationError(e)){clear();detail.value=undefined;stale.value=true;throw e}}})
}
function close(){if(!busy.value){clear();emit('close')}}
onMounted(()=>void initialize())
onBeforeUnmount(()=>{disposed=true;clear();emit('busyChange',false)})
</script>
<template>
<Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section ref="root" class="dialog acl-dialog" role="dialog" aria-modal="true" :aria-label="t('用户与权限')">
<header class="dialog-header"><UiIcon name="users"/><div class="admin-title"><span class="eyebrow">{{session.name}} · {{session.displayHost}}</span><h2>{{t('用户与权限')}} · Redis ACL</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
<div class="editor-toolbar"><label class="inline-field">{{t('节点')}}<select v-model="node" :aria-label="t('节点')" :disabled="busy" @change="load()"><option v-for="n in [...new Set([...nodes,node])]" :key="n" :value="n">{{n}}</option></select></label><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!baseWrite" @click="start('create')">{{t('创建用户')}}</button><button class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{t(session.writable?'写入已启用':'只读 · 启用写入')}}</button></div>
<p class="compact-help">{{t('ACL 仅作用于所选 Redis 节点；不会自动同步其他节点或保存 ACL 文件。')}}</p>
<p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p><p v-if="notice" class="inline-message notice">{{notice}}</p><p v-if="stale" class="inline-message notice">{{t('请刷新账户列表后继续')}}</p>
<div class="acl-body"><section class="acl-list">
<div class="editor-toolbar"><input v-model="search" :aria-label="t('搜索')" :disabled="busy" @keydown.enter.prevent="load()"/><button class="btn secondary small" :disabled="busy" @click="load()">{{t('搜索')}}</button><button class="btn secondary small" :disabled="busy" @click="nodes.length||page?load(offset,appliedSearch):initialize()">{{t('刷新')}}</button></div>
<p v-if="page" class="compact-help">{{t('当前登录账户')}}: {{page.current}}</p>
<p v-if="page" class="admin-page-status">{{t('本页账户')}}: {{page.users.length}}<span v-if="appliedSearch"> · {{appliedSearch}}</span></p><div class="acl-users"><button v-for="name in page?.users||[]" :key="name" class="context-action" :class="{selected:detail?.user===name}" :disabled="busy" @click="inspect(name)">{{name}} <span v-if="redisAclProtected(name,page?.current||'')" class="muted-text">· {{t('受保护')}}</span></button></div>
<div class="editor-toolbar"><span>{{page?.users.length?offset+1:0}}–{{offset+(page?.users.length||0)}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||offset===0" @click="load(Math.max(0,offset-100),appliedSearch)">{{t('上一页')}}</button><button class="btn secondary small" :disabled="busy||page?.nextOffset===undefined" @click="load(page?.nextOffset,appliedSearch)">{{t('下一页')}}</button></div></section>
<section class="acl-details">
<section v-if="mode" class="acl-section acl-editor" @input="reviewed=false" @change="reviewed=false"><h3>{{t(labels[mode])}}</h3>
<label v-if="mode==='create'" class="field">{{t('账户名称')}}<input v-model="user" :aria-label="t('账户名称')" :disabled="busy"/></label><p v-else>{{detail?.user}}</p>
<div v-if="needsPassword" class="acl-fields"><label class="field">{{t('新密码')}}<input v-model="password" type="password" autocomplete="new-password" :aria-label="t('新密码')" :disabled="busy"/></label><label class="field">{{t('确认新密码')}}<input v-model="again" type="password" autocomplete="new-password" :aria-label="t('确认新密码')" :disabled="busy"/></label></div>
<p v-if="mode==='password'" class="compact-help">{{t('修改密码将替换此用户的全部现有密码。')}}</p>
<label v-if="mode==='create'" class="inline-field"><input type="checkbox" v-model="enabled" :disabled="busy"/>{{t('创建后启用账户')}}</label>
<div v-if="needsCommands" class="acl-actions"><label v-for="c in redisAclCommands" :key="c"><input type="checkbox" :checked="commands.includes(c)" :disabled="busy" @change="toggle(c,($event.target as HTMLInputElement).checked)"/>{{c}}</label></div>
<label v-if="mode==='addKey'||mode==='addChannel'" class="field">{{t('匹配规则')}}<input v-model="pattern" :aria-label="t('匹配规则')" :disabled="busy" placeholder="app:*"/></label>
<p v-if="mode==='disable'" class="compact-help">{{t('禁用账户不会断开已经认证的连接。')}}</p>
<template v-if="mode==='delete'"><p class="inline-message error">{{t('删除 ACL 用户会断开该用户的已认证连接。')}}</p><label class="field">{{t('输入完整账户标识以确认删除')}}<input v-model="typed" :aria-label="t('输入完整账户标识以确认删除')" :placeholder="detail?.user" :disabled="busy"/></label></template>
<p v-if="mode==='clearKeys'||mode==='clearChannels'" class="compact-help">{{t('只修改根权限；已有选择器可能仍授予访问权限。')}}</p>
<pre v-if="preview">{{preview}}</pre><div class="editor-toolbar"><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="clear">{{t('取消')}}</button><button class="btn secondary small" :disabled="!request" @click="reviewed=true">{{t('审阅账户操作')}}</button><button class="btn primary small" :disabled="!request||!reviewed||busy" @click="submit">{{t('确认执行')}}</button></div></section>
<template v-if="detail"><div class="editor-toolbar"><strong>{{detail.user}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="inspect(detail.user)">{{t('刷新授权')}}</button></div><p v-if="!detail.editable" class="compact-help">{{t('当前身份仅供查看。')}}</p>
<div class="editor-toolbar" v-if="detail.editable"><button v-for="v in (['password','enable','disable','allow','deny','addKey','addChannel','clearKeys','clearChannels','delete'] as const)" :key="v" class="btn secondary small" :disabled="!canEdit||!!mode" @click="start(v)">{{t(labels[v])}}</button></div>
<section class="acl-section"><h3>{{t('账户状态')}}</h3><p>{{detail.flags.join(' · ')}}</p><p>{{t('密码数量')}}: {{detail.passwordCount}}</p><h3>{{t('直接权限')}}</h3><pre>Commands: {{detail.commands}}
Keys: {{detail.keys}}
Channels: {{detail.channels}}</pre></section>
<section class="acl-section"><h3>{{t('ACL 选择器（只读）')}}</h3><pre>{{JSON.stringify(detail.selectors,null,2)}}</pre><p class="compact-help">{{t('只修改根权限；已有选择器可能仍授予访问权限。')}}</p></section></template>
<div v-else-if="!mode" class="empty-state">{{t('选择用户查看权限')}}</div></section></div>
<footer class="dialog-footer"><span class="muted-text">{{t('服务端权限检查始终生效。')}}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button></footer>
</section></div></Teleport>
</template>
<style scoped>
.acl-dialog .dialog-header{padding:12px 16px;gap:8px;background:var(--panel-raised)}
.admin-title{flex:1;min-width:0}.admin-title h2{font-size:16px}
.acl-dialog .editor-toolbar{flex-wrap:wrap;gap:6px}
.admin-page-status{padding:5px 8px;margin:0;background:var(--panel-raised);font-size:12px;color:var(--muted);border-bottom:1px solid var(--border)}
.acl-dialog tbody tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.acl-dialog tbody tr[aria-selected=true]{background:var(--selected)}

.acl-dialog{width:min(1100px,96vw);height:min(850px,94vh);display:flex;flex-direction:column;overflow:hidden}.acl-body{display:grid;grid-template-columns:30% minmax(0,1fr);flex:1;min-height:0;overflow:hidden}.acl-list{display:flex;flex-direction:column;min-height:0;border-inline-end:1px solid var(--border)}.acl-list input{min-width:60px;flex:1}.acl-users{flex:1;overflow:auto;display:flex;flex-direction:column;gap:2px}.acl-users button{width:100%;text-align:start;overflow-wrap:anywhere}.acl-users button.selected{background:var(--selected)}.acl-details{overflow:auto;display:flex;flex-direction:column;gap:8px;padding:8px 12px;font-size:12px}.acl-details .editor-toolbar{flex-wrap:wrap}.acl-section{border:1px solid var(--border);padding:8px;flex:none}.acl-section h3{font-size:13px;margin:5px 0 8px}.acl-section pre{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;background:var(--input);padding:8px;max-height:240px;overflow:auto}.acl-fields,.acl-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.acl-actions{grid-template-columns:repeat(4,minmax(0,1fr))}.acl-actions label{display:flex;align-items:center;gap:4px}
</style>
