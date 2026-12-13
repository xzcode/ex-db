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
export type MysqlAccountOperation={action:'mysql.accounts';search?:string;offset?:number}|{action:'mysql.accountGrants';account?:MysqlPrincipal}|({action:'mysql.changeGrant';change:MysqlGrantChange;confirmed?:boolean})
export const mysqlAccountActions=['mysql.accounts','mysql.accountGrants','mysql.changeGrant'] as const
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
 return !account.user||['root','mysql.sys','mysql.session','mysql.infoschema','mariadb.sys'].includes(account.user.toLowerCase())||account.user+'@'+account.host===current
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
