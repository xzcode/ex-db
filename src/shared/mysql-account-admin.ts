import {protectedDatabase} from './database-admin'
export type MysqlAccountEngine='mysql'|'mariadb'
export interface MysqlPrincipal{user:string;host:string;kind:'account'|'role'}
export interface MysqlAccountRow extends MysqlPrincipal{plugin:string;locked?:boolean;passwordExpired?:boolean;defaultRole?:string;protected:boolean}
export interface MysqlAccountPage{current:string;engine:MysqlAccountEngine;accounts:MysqlAccountRow[];nextOffset?:number;restricted:boolean}
export interface MysqlGrantSnapshot{account?:MysqlAccountRow;current:string;grants:string[];redacted:number;revision:string;editable:boolean}
export const mysqlTablePrivileges=['SELECT','INSERT','UPDATE','DELETE','CREATE','ALTER','DROP','INDEX','REFERENCES','CREATE VIEW','SHOW VIEW','TRIGGER'] as const
export const mysqlDatabasePrivileges=[...mysqlTablePrivileges,'EXECUTE','CREATE ROUTINE','ALTER ROUTINE','EVENT','CREATE TEMPORARY TABLES','LOCK TABLES'] as const
export type MysqlScopedPrivilege=typeof mysqlDatabasePrivileges[number]
export type MysqlGrantChange={account:MysqlPrincipal;revision:string;mode:'grant'|'revoke';database:string;table?:string;privileges:MysqlScopedPrivilege[]}
export type MysqlLifecycleChange =
 | {mode:'create';account:MysqlPrincipal;password:string;locked:boolean}
 | {mode:'password';account:MysqlPrincipal;revision:string;password:string}
 | {mode:'lock'|'unlock';account:MysqlPrincipal;revision:string}
 | {mode:'drop';account:MysqlPrincipal;revision:string;typedIdentity:string}
export interface MysqlRoleEdge{principal:MysqlPrincipal;admin:boolean}
export interface MysqlRoleGraph{account:MysqlAccountRow;granted:MysqlRoleEdge[];members:MysqlRoleEdge[];defaults:MysqlPrincipal[];revision:string;editable:boolean}
export type MysqlRoleChange=
 | {mode:'create';role:MysqlPrincipal}
 | {mode:'drop';role:MysqlPrincipal;revision:string;typedIdentity:string}
 | {mode:'grant';account:MysqlPrincipal;role:MysqlPrincipal;revision:string}
 | {mode:'revoke';account:MysqlPrincipal;role:MysqlPrincipal;revision:string}
 | {mode:'default';account:MysqlPrincipal;roles:MysqlPrincipal[];revision:string}
export type MysqlAccountOperation={action:'mysql.accounts';search?:string;offset?:number}|{action:'mysql.accountGrants';account?:MysqlPrincipal}|({action:'mysql.changeGrant';change:MysqlGrantChange;confirmed?:boolean})|({action:'mysql.accountLifecycle';change:MysqlLifecycleChange;confirmed?:boolean})|{action:'mysql.roleGraph';account:MysqlPrincipal}|{action:'mysql.changeRole';change:MysqlRoleChange;confirmed?:boolean}
export const mysqlAccountActions=['mysql.accounts','mysql.accountGrants','mysql.changeGrant','mysql.accountLifecycle','mysql.roleGraph','mysql.changeRole'] as const
const invalid=()=>Error('MYSQL_ACCOUNT: 账户或授权参数无效')
const text=(value:unknown,max:number,empty=false):string=>{
 if(typeof value!=='string'||(!empty&&!value)||new TextEncoder().encode(value).length>max||/[\u0000-\u001f\u007f]/.test(value))throw invalid()
 return value
}
export function normalizeMysqlPrincipal(value:unknown,engine:MysqlAccountEngine):MysqlPrincipal{
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid()
 const p=value as MysqlPrincipal
 if(!['account','role'].includes(p.kind)||p.kind==='role'&&engine!=='mariadb')throw invalid()
 const user=text(p.user,320,true),host=text(p.host,1024,true)
 if(p.kind==='role'&&(!user||host!==''))throw invalid()
 return {user,host,kind:p.kind}
}
const quote=(value:string)=>String.fromCharCode(96)+value.replaceAll(String.fromCharCode(96),String.fromCharCode(96).repeat(2))+String.fromCharCode(96)
export function mysqlPrincipalSql(engine:MysqlAccountEngine,input:unknown){
 const p=normalizeMysqlPrincipal(input,engine)
 return p.kind==='role'?quote(p.user):quote(p.user)+'@'+quote(p.host)
}
export function mysqlAccountProtected(account:MysqlPrincipal,current:string){
 return !account.user||['root','mysql.sys','mysql.session','mysql.infoschema','mariadb.sys','public'].includes(account.user.toLowerCase())||account.user+'@'+account.host===current
}
export function mysqlAccountSearch(search:unknown,offset:unknown){
 const query=search===undefined?'':text(search,400,true)
 const start=offset===undefined?0:offset
 if(typeof start!=='number'||!Number.isSafeInteger(start)||start<0||start>1000000)throw invalid()
 return {query,offset:start}
}
/** MariaDB SHOW GRANTS can embed authentication clauses with password hashes.
 * Fail closed for credential-bearing and unexpected statements. Never return
 * the original statement to a renderer, error message or exported report. */
export function sanitizeMysqlGrants(values:unknown[]){
 if(!Array.isArray(values)||values.length>500)throw invalid()
 const grants:string[]=[]
 let redacted=0
 for(const value of values){
  if(typeof value!=='string'||new TextEncoder().encode(value).length>128*1024)throw invalid()
  if(!/^(?:GRANT|REVOKE|SET DEFAULT ROLE)\b/i.test(value)||/\b(?:IDENTIFIED|PASSWORD|AUTHENTICATION_STRING|AUTHENTICATION)\b/i.test(value)||/[\u0000-\u001f\u007f]/.test(value)){redacted++;continue}
  grants.push(value)
 }
 return {grants:grants.sort(),redacted}
}
export function normalizeMysqlGrantChange(engine:MysqlAccountEngine,input:unknown):MysqlGrantChange{
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const c=input as MysqlGrantChange
 const account=normalizeMysqlPrincipal(c.account,engine),database=text(c.database,256)
 const table=c.table===undefined?undefined:text(c.table,256)
 // Native database-scope GRANT treats _ and % as patterns on some servers.
 // Reject these names at database scope rather than guessing server semantics.
 if(protectedDatabase(engine,database)||database==='*'||database.includes('\\')||table===undefined&&/[_%]/.test(database)||table==='*')throw Error('MYSQL_ACCOUNT: 仅支持明确的非系统数据库或数据表范围；含通配符的库名请选择具体表')
 if(!/^[a-f0-9]{64}$/.test(c.revision)||!['grant','revoke'].includes(c.mode)||!Array.isArray(c.privileges)||!c.privileges.length||c.privileges.length>mysqlDatabasePrivileges.length)throw invalid()
 const allowed=table===undefined?mysqlDatabasePrivileges:mysqlTablePrivileges
 if(c.privileges.some(p=>!allowed.some(v=>v===p))||new Set(c.privileges).size!==c.privileges.length)throw invalid()
 return {account,revision:c.revision,mode:c.mode,database,...(table===undefined?{}:{table}),privileges:[...c.privileges].sort()}
}
export function mysqlGrantSql(engine:MysqlAccountEngine,input:unknown){
 const c=normalizeMysqlGrantChange(engine,input)
 return (c.mode==='grant'?'GRANT ':'REVOKE ')+c.privileges.join(', ')+' ON '+quote(c.database)+'.'+(c.table===undefined?'*':quote(c.table))+(c.mode==='grant'?' TO ':' FROM ')+mysqlPrincipalSql(engine,c.account)
}

/** Typed lifecycle operations; never accept arbitrary SQL or authentication plugins. */
export function normalizeMysqlLifecycle(engine:MysqlAccountEngine,input:unknown):MysqlLifecycleChange{
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const c=input as MysqlLifecycleChange
 const account=normalizeMysqlPrincipal(c.account,engine)
 if(account.kind!=='account'||!account.host||mysqlAccountProtected(account,''))throw Error('MYSQL_ACCOUNT: 当前登录账户及系统账户不允许在此修改')
 if(c.mode==='create'){
  const password=text(c.password,512)
  if(typeof c.locked!=='boolean')throw invalid()
  return {mode:c.mode,account,password,locked:c.locked}
 }
 if(!['password','lock','unlock','drop'].includes(c.mode)||!/^[a-f0-9]{64}$/.test(c.revision))throw invalid()
 if(c.mode==='password')return {mode:c.mode,account,revision:c.revision,password:text(c.password,512)}
 if(c.mode==='drop'){
  if(c.typedIdentity!==mysqlPrincipalSql(engine,account))throw Error('MYSQL_ACCOUNT: 请准确输入账户标识以确认删除')
  return {mode:c.mode,account,revision:c.revision,typedIdentity:c.typedIdentity}
 }
 return {mode:c.mode,account,revision:c.revision}
}
function lifecycleStatement(engine:MysqlAccountEngine,c:MysqlLifecycleChange,secretLiteral:string){
 const identity=mysqlPrincipalSql(engine,c.account)
 switch(c.mode){
  case 'create':return 'CREATE USER '+identity+' IDENTIFIED BY '+secretLiteral+(c.locked?' ACCOUNT LOCK':'')
  case 'password':return 'ALTER USER '+identity+' IDENTIFIED BY '+secretLiteral
  case 'lock':return 'ALTER USER '+identity+' ACCOUNT LOCK'
  case 'unlock':return 'ALTER USER '+identity+' ACCOUNT UNLOCK'
  case 'drop':return 'DROP USER '+identity
 }
}
/** Safe for renderer/native confirmation previews and copy. Never contains the password. */
export function mysqlLifecyclePreview(engine:MysqlAccountEngine,input:unknown){
 return lifecycleStatement(engine,normalizeMysqlLifecycle(engine,input),"'[REDACTED]'")
}

export function sameMysqlPrincipal(a:MysqlPrincipal,b:MysqlPrincipal){return a.user===b.user&&a.host===b.host&&a.kind===b.kind}
/** MariaDB CREATE ROLE normally grants admin membership to its creator.
 * An explicit drop may remove that sole current-admin edge, but not any
 * unrelated member or a current/system role identity. Default references
 * are checked separately on the server. */
export function mysqlRoleDropEligible(engine:MysqlAccountEngine,account:MysqlAccountRow,members:MysqlRoleEdge[],current:string){
 if(account.protected||mysqlAccountProtected(account,current))return false
 if(engine==='mysql')return account.locked===true&&members.length===0
 return account.kind==='role'&&(members.length===0||members.length===1&&members[0]!.admin&&members[0]!.principal.kind==='account'&&members[0]!.principal.user+'@'+members[0]!.principal.host===current)
}
export function normalizeMysqlRoleChange(engine:MysqlAccountEngine,input:unknown):MysqlRoleChange{
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const c=input as MysqlRoleChange
 const principal=(value:unknown,role=false)=>{
  const p=normalizeMysqlPrincipal(value,engine)
  if(mysqlAccountProtected(p,'')||p.kind==='account'&&!p.host||role&&engine==='mariadb'&&p.kind!=='role')throw invalid()
  return p
 }
 if(c.mode==='create')return {mode:'create',role:principal(c.role,true)}
 if(!/^[a-f0-9]{64}$/.test(c.revision))throw invalid()
 if(c.mode==='drop'){
  const role=principal(c.role,true)
  if(c.typedIdentity!==mysqlPrincipalSql(engine,role))throw Error('MYSQL_ACCOUNT: 请准确输入账户标识以确认删除')
  return {mode:'drop',role,revision:c.revision,typedIdentity:c.typedIdentity}
 }
 const account=principal(c.account)
 if(c.mode==='grant'||c.mode==='revoke'){
  const role=principal(c.role,true)
  if(sameMysqlPrincipal(account,role))throw invalid()
  return {mode:c.mode,account,role,revision:c.revision}
 }
 if(c.mode!=='default'||account.kind!=='account'||!Array.isArray(c.roles)||c.roles.length>(engine==='mariadb'?1:50))throw invalid()
 const roles=c.roles.map(role=>principal(role,true))
 if(roles.some(role=>sameMysqlPrincipal(account,role))||new Set(roles.map(r=>JSON.stringify(r))).size!==roles.length)throw invalid()
 return {mode:'default',account,roles,revision:c.revision}
}
export function mysqlRoleSql(engine:MysqlAccountEngine,input:unknown){
 const c=normalizeMysqlRoleChange(engine,input)
 if(c.mode==='create'||c.mode==='drop')return (c.mode==='create'?'CREATE ROLE ':'DROP ROLE ')+mysqlPrincipalSql(engine,c.role)
 const account=mysqlPrincipalSql(engine,c.account)
 if(c.mode==='grant'||c.mode==='revoke')return (c.mode==='grant'?'GRANT ':'REVOKE ')+mysqlPrincipalSql(engine,c.role)+(c.mode==='grant'?' TO ':' FROM ')+account
 return 'SET DEFAULT ROLE '+(c.roles.length?c.roles.map(role=>mysqlPrincipalSql(engine,role)).join(', '):'NONE')+(engine==='mysql'?' TO ':' FOR ')+account
}
