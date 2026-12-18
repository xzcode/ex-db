export type ChAccountKind='user'|'role'
export interface ChPrincipal{kind:ChAccountKind;name:string}
export interface ChAccountRow extends ChPrincipal{id:string;storage:string;protected:boolean}
export interface ChAccountPage{current:string;kind:ChAccountKind;accounts:ChAccountRow[];nextOffset?:number}
export interface ChRoleGrant{role:string;default:boolean;admin:boolean}
export interface ChRoleMember{kind:ChAccountKind;name:string;default:boolean;admin:boolean}
export interface ChPrivilege{access:string;database:string|null;table:string|null;column:string|null;partial:boolean;grantOption:boolean}
export interface ChAccountSnapshot{account:ChAccountRow;authTypes:string[];hostIps:string[];hostNames:string[];hostRegex:string[];hostLike:string[];granted:ChRoleGrant[];members:ChRoleMember[];privileges:ChPrivilege[];revision:string;editable:boolean;passwordEditable:boolean}
export const chPrivileges=['SELECT','INSERT','ALTER UPDATE','ALTER DELETE','CREATE TABLE','DROP TABLE'] as const
export type ChScopedPrivilege=typeof chPrivileges[number]
export type ChAccountChange=
 | {mode:'createUser';target:ChPrincipal;password:string;host:'LOCAL'|'ANY'}
 | {mode:'createRole';target:ChPrincipal}
 | {mode:'password';target:ChPrincipal;revision:string;password:string}
 | {mode:'host';target:ChPrincipal;revision:string;host:'LOCAL'|'ANY'}
 | {mode:'drop';target:ChPrincipal;revision:string;typedIdentity:string}
 | {mode:'grantRole';target:ChPrincipal;revision:string;role:string}
 | {mode:'revokeRole';target:ChPrincipal;revision:string;role:string}
 | {mode:'defaultRoles';target:ChPrincipal;revision:string;roles:string[]}
 | {mode:'grantPrivilege';target:ChPrincipal;revision:string;database:string;table?:string;privileges:ChScopedPrivilege[]}
 | {mode:'revokePrivilege';target:ChPrincipal;revision:string;database:string;table?:string;privileges:ChScopedPrivilege[]}
export type ChAccountOperation=
 | {action:'clickhouse.accountCatalog';kind:ChAccountKind;search?:string;offset?:number}
 | {action:'clickhouse.accountDetail';target:ChPrincipal}
 | {action:'clickhouse.changeAccount';change:ChAccountChange;confirmed?:boolean}
export const chAccountActions=['clickhouse.accountCatalog','clickhouse.accountDetail','clickhouse.changeAccount'] as const
const invalid=()=>Error('CH_ACCOUNT: 用户、角色或权限参数无效')
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw invalid();return v as Record<string,unknown>}
const str=(v:unknown,max:number)=>{if(typeof v!=='string'||!v||new TextEncoder().encode(v).length>max||/[\u0000-\u001f\u007f]/.test(v))throw invalid();return v}
export function chPrincipal(v:unknown):ChPrincipal{const p=record(v);if(p.kind!=='user'&&p.kind!=='role')throw invalid();return {kind:p.kind,name:str(p.name,200)}}
export const chAccountProtected=(p:ChPrincipal,current:string)=>p.name==='default'||p.kind==='user'&&p.name===current
export const chIdentity=(p:ChPrincipal)=>p.kind+'/'+p.name
const quote=(v:string)=>'"'+v.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"'
const literal=(v:string)=>"'"+v.replaceAll('\\','\\\\').replaceAll("'","\\'")+"'"
function names(v:unknown){if(!Array.isArray(v)||v.length>50)throw invalid();const list=v.map(x=>str(x,200));if(new Set(list).size!==list.length||list.includes('default'))throw invalid();return list.sort()}
export function normalizeChAccountChange(v:unknown):ChAccountChange{
 const c=record(v),target=chPrincipal(c.target),mode=c.mode
 if(chAccountProtected(target,''))throw Error('CH_ACCOUNT: default 及当前登录身份受保护')
 const host=()=>{if(c.host!=='ANY'&&c.host!=='LOCAL')throw invalid();return c.host}
 if(mode==='createUser'){if(target.kind!=='user')throw invalid();return {mode,target,password:str(c.password,512),host:host()}}
 if(mode==='createRole'){if(target.kind!=='role')throw invalid();return {mode,target}}
 if(typeof c.revision!=='string'||!/^[a-f0-9]{64}$/.test(c.revision))throw invalid()
 const revision=c.revision
 if(mode==='password'){if(target.kind!=='user')throw invalid();return {mode,target,revision,password:str(c.password,512)}}
 if(mode==='host'){if(target.kind!=='user')throw invalid();return {mode,target,revision,host:host()}}
 if(mode==='drop'){if(c.typedIdentity!==chIdentity(target))throw Error('CH_ACCOUNT: 请准确输入身份名称以确认删除');return {mode,target,revision,typedIdentity:c.typedIdentity}}
 if(mode==='grantRole'||mode==='revokeRole'){
  const role=names([c.role])[0]!
  if(role===target.name)throw invalid()
  return mode==='grantRole'?{mode,target,revision,role}:{mode,target,revision,role}
 }
 if(mode==='defaultRoles'){if(target.kind!=='user')throw invalid();return {mode,target,revision,roles:names(c.roles)}}
 if(mode==='grantPrivilege'||mode==='revokePrivilege'){
  const database=str(c.database,200),table=c.table===undefined?undefined:str(c.table,200)
  if(['system','information_schema'].includes(database.toLowerCase())||database.includes('*')||table?.includes('*'))throw invalid()
  if(!Array.isArray(c.privileges)||!c.privileges.length||c.privileges.length>chPrivileges.length||new Set(c.privileges).size!==c.privileges.length||c.privileges.some(x=>!chPrivileges.includes(x as ChScopedPrivilege)))throw invalid()
  const privileges=[...c.privileges].sort() as ChScopedPrivilege[]
  return mode==='grantPrivilege'?{mode,target,revision,database,table,privileges}:{mode,target,revision,database,table,privileges}
 }
 throw invalid()
}
export function chAccountSql(input:unknown,redact=true):string{
 const c=normalizeChAccountChange(input),target=quote(c.target.name)
 switch(c.mode){
  case 'createUser':return 'CREATE USER '+target+' IDENTIFIED WITH sha256_password BY '+literal(redact?'[REDACTED]':c.password)+' HOST '+c.host+' DEFAULT ROLE NONE'
  case 'createRole':return 'CREATE ROLE '+target
  case 'password':return 'ALTER USER '+target+' IDENTIFIED WITH sha256_password BY '+literal(redact?'[REDACTED]':c.password)
  case 'host':return 'ALTER USER '+target+' HOST '+c.host
  case 'drop':return 'DROP '+(c.target.kind==='user'?'USER ':'ROLE ')+target
  case 'grantRole':return 'GRANT '+quote(c.role)+' TO '+target
  case 'revokeRole':return 'REVOKE '+quote(c.role)+' FROM '+target
  case 'defaultRoles':return 'SET DEFAULT ROLE '+(c.roles.length?c.roles.map(quote).join(', '):'NONE')+' TO '+target
  case 'grantPrivilege':case 'revokePrivilege':return (c.mode==='grantPrivilege'?'GRANT ':'REVOKE ')+c.privileges.join(', ')+' ON '+quote(c.database)+'.'+(c.table===undefined?'*':quote(c.table))+(c.mode==='grantPrivilege'?' TO ':' FROM ')+target
 }
}
