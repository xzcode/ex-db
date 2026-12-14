/** Native MongoDB account management. Only structured, explicitly scoped commands. */
export type MongoPrincipalKind='user'|'role'
export interface MongoPrincipal{kind:MongoPrincipalKind;db:string;name:string}
export interface MongoRoleRef{role:string;db:string}
export interface MongoAccountSummary extends MongoPrincipal{builtin:boolean;protected:boolean;roles:MongoRoleRef[]}
export interface MongoAccountPage{database:string;kind:MongoPrincipalKind;accounts:MongoAccountSummary[];current:MongoPrincipal[];nextOffset?:number}
export interface MongoPrivilege{resource:Record<string,string|boolean>;actions:string[]}
export interface MongoAccountSnapshot{account:MongoAccountSummary;mechanisms:string[];inheritedRoles:MongoRoleRef[];privileges:MongoPrivilege[];inheritedPrivileges:MongoPrivilege[];revision:string;editable:boolean;passwordEditable:boolean}
export const mongoScopedActions=['find','insert','update','remove','createIndex','dropIndex','listIndexes','collStats','listCollections','createCollection','dropCollection'] as const
export type MongoScopedAction=typeof mongoScopedActions[number]
export interface MongoScopedPrivilege{resource:{db:string;collection:string};actions:MongoScopedAction[]}
export type MongoAdminChange=
 | {mode:'createUser';target:MongoPrincipal;password:string;roles:MongoRoleRef[]}
 | {mode:'createRole';target:MongoPrincipal;roles:MongoRoleRef[]}
 | {mode:'password';target:MongoPrincipal;revision:string;password:string}
 | {mode:'drop';target:MongoPrincipal;revision:string;typedIdentity:string}
 | {mode:'grantRole';target:MongoPrincipal;revision:string;role:MongoRoleRef}
 | {mode:'revokeRole';target:MongoPrincipal;revision:string;role:MongoRoleRef}
 | {mode:'grantPrivilege';target:MongoPrincipal;revision:string;privilege:MongoScopedPrivilege}
 | {mode:'revokePrivilege';target:MongoPrincipal;revision:string;privilege:MongoScopedPrivilege}
export type MongoAdminOperation=
 | {action:'mongo.accountCatalog';database:string;kind:MongoPrincipalKind;search?:string;offset?:number}
 | {action:'mongo.accountDetail';database:string;target:MongoPrincipal}
 | {action:'mongo.changeAccount';database:string;change:MongoAdminChange;confirmed?:boolean}
export const mongoAccountActions=['mongo.accountCatalog','mongo.accountDetail','mongo.changeAccount'] as const
const invalid=()=>Error('MONGO_ACCOUNT: 用户、角色或权限参数无效')
function record(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid()
 return value as Record<string,unknown>
}
const str=(value:unknown,max:number,empty=false):string=>{
 if(typeof value!=='string'||!empty&&!value||new TextEncoder().encode(value).length>max||/[\u0000-\u001f\u007f]/.test(value))throw invalid()
 return value
}
export function mongoAuthDatabase(input:unknown){
 const db=str(input,63)
 // $external can be inspected, not changed. Other dollar-containing names
 // and platform-dependent invalid database characters are refused.
 if(db!=='$external'&&/[/\\.$"<>:|?* ]/.test(db))throw invalid()
 return db
}
export function normalizeMongoPrincipal(value:unknown):MongoPrincipal{
 const p=record(value)
 if(p.kind!=='user'&&p.kind!=='role')throw invalid()
 return {kind:p.kind,db:mongoAuthDatabase(p.db),name:str(p.name,256)}
}
export function normalizeMongoRoleRef(value:unknown):MongoRoleRef{
 const p=record(value)
 return {role:str(p.role,256),db:mongoAuthDatabase(p.db)}
}
export const mongoRoleKey=(r:MongoRoleRef)=>JSON.stringify([r.db,r.role])
export const mongoIdentity=(p:MongoPrincipal)=>p.db+'/'+p.name
export const sameMongoPrincipal=(a:MongoPrincipal,b:MongoPrincipal)=>a.kind===b.kind&&a.db===b.db&&a.name===b.name
export const mongoAccountProtected=(p:MongoPrincipal)=>['local','config','$external'].includes(p.db)||p.name==='__system'
function roleList(value:unknown){
 if(!Array.isArray(value)||value.length>50)throw invalid()
 const roles=value.map(normalizeMongoRoleRef)
 if(new Set(roles.map(mongoRoleKey)).size!==roles.length||roles.some(r=>r.role==='__system'||['local','config','$external'].includes(r.db)))throw invalid()
 return roles
}
function normalizePrivilege(value:unknown,target:MongoPrincipal):MongoScopedPrivilege{
 const p=record(value),r=record(p.resource)
 if(target.kind!=='role'||Object.keys(r).some(k=>!['db','collection'].includes(k)))throw invalid()
 const db=mongoAuthDatabase(r.db),collection=str(r.collection,256,true)
 if(['admin','local','config','$external'].includes(db)||target.db!=='admin'&&db!==target.db||collection.startsWith('system.')||collection.includes('$'))throw invalid()
 if(!Array.isArray(p.actions)||!p.actions.length||p.actions.length>mongoScopedActions.length||p.actions.some(a=>!mongoScopedActions.includes(a as MongoScopedAction))||new Set(p.actions).size!==p.actions.length)throw invalid()
 return {resource:{db,collection},actions:[...p.actions].sort() as MongoScopedAction[]}
}
export function normalizeMongoAdminChange(input:unknown):MongoAdminChange{
 const c=record(input),target=normalizeMongoPrincipal(c.target)
 if(mongoAccountProtected(target))throw Error('MONGO_ACCOUNT: 当前身份、系统身份或外部认证身份受保护')
 const mode=c.mode
 const checkRoles=(roles:MongoRoleRef[])=>{
  if(target.kind==='role'&&roles.some(r=>r.role===target.name&&r.db===target.db||target.db!=='admin'&&r.db!==target.db))throw invalid()
  return roles
 }
 if(mode==='createUser'){
  if(target.kind!=='user')throw invalid()
  return {mode,target,password:str(c.password,512),roles:roleList(c.roles)}
 }
 if(mode==='createRole'){
  if(target.kind!=='role')throw invalid()
  return {mode,target,roles:checkRoles(roleList(c.roles))}
 }
 if(typeof c.revision!=='string'||!/^[a-f0-9]{64}$/.test(c.revision))throw invalid()
 const revision=c.revision
 if(mode==='password'){
  if(target.kind!=='user')throw invalid()
  return {mode,target,revision,password:str(c.password,512)}
 }
 if(mode==='drop'){
  if(c.typedIdentity!==mongoIdentity(target))throw Error('MONGO_ACCOUNT: 请准确输入数据库及身份名称以确认删除')
  return {mode,target,revision,typedIdentity:c.typedIdentity}
 }
 if(mode==='grantRole'||mode==='revokeRole'){
  const role=checkRoles(roleList([c.role]))[0]!
  return mode==='grantRole'?{mode,target,revision,role}:{mode,target,revision,role}
 }
 if(mode==='grantPrivilege'||mode==='revokePrivilege'){
  const privilege=normalizePrivilege(c.privilege,target)
  return mode==='grantPrivilege'?{mode,target,revision,privilege}:{mode,target,revision,privilege}
 }
 throw invalid()
}
/** Default to masked preview. Actual credentials are used only in main. */
export function mongoAdminCommand(input:unknown,redact=true):Record<string,unknown>{
 const c=normalizeMongoAdminChange(input),name=c.target.name
 switch(c.mode){
  case 'createUser':return {createUser:name,pwd:redact?'[REDACTED]':c.password,roles:c.roles}
  case 'createRole':return {createRole:name,roles:c.roles,privileges:[]}
  case 'password':return {updateUser:name,pwd:redact?'[REDACTED]':c.password}
  case 'drop':return c.target.kind==='user'?{dropUser:name}:{dropRole:name}
  case 'grantRole':return c.target.kind==='user'?{grantRolesToUser:name,roles:[c.role]}:{grantRolesToRole:name,roles:[c.role]}
  case 'revokeRole':return c.target.kind==='user'?{revokeRolesFromUser:name,roles:[c.role]}:{revokeRolesFromRole:name,roles:[c.role]}
  case 'grantPrivilege':return {grantPrivilegesToRole:name,privileges:[c.privilege]}
  case 'revokePrivilege':return {revokePrivilegesFromRole:name,privileges:[c.privilege]}
 }
}
export function mongoAdminPreview(input:unknown){
 const c=normalizeMongoAdminChange(input)
 return JSON.stringify({database:c.target.db,command:mongoAdminCommand(c)},null,2)
}
