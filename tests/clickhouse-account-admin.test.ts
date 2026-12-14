import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createClient} from '@clickhouse/client'
import {ClickHouseOperations} from '../src/main/operations/clickhouse'
import {executeChAccount,type ChAccountDriver} from '../src/main/operations/clickhouse-account-admin'
import {chAccountSql,normalizeChAccountChange,chIdentity,type ChPrincipal,type ChAccountChange} from '../src/shared/clickhouse-account-admin'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'
import type {SqlRow} from '../src/shared/types'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true},rev='a'.repeat(64)
const user:ChPrincipal={kind:'user',name:'reader'},role:ChPrincipal={kind:'role',name:'reporter'}
test('B8 ClickHouse compiles typed scoped access changes and redacts credentials',()=>{
 const password=randomUUID()+String.fromCharCode(39,92),create:ChAccountChange={mode:'createUser',target:user,password,host:'LOCAL'}
 assert(!chAccountSql(create).includes(password))
 assert(chAccountSql(create,false).includes('IDENTIFIED WITH sha256_password'))
 assert.equal(chAccountSql({mode:'defaultRoles',target:user,revision:rev,roles:[]}), 'SET DEFAULT ROLE NONE TO "reader"')
 assert.throws(()=>normalizeChAccountChange({...create,target:{kind:'user',name:'default'}}))
 assert.throws(()=>normalizeChAccountChange({mode:'grantPrivilege',target:role,revision:rev,database:'system',privileges:['SELECT']}))
 assert.throws(()=>normalizeChAccountChange({mode:'grantPrivilege',target:role,revision:rev,database:'app',table:'*',privileges:['SELECT']}))
 assert.throws(()=>normalizeChAccountChange({mode:'grantPrivilege',target:role,revision:rev,database:'app',privileges:['ACCESS MANAGEMENT']}))
 assert.throws(()=>normalizeChAccountChange({mode:'drop',target:user,revision:rev,typedIdentity:'reader'}))
 assert.equal(adapterAllowsAction('redis','clickhouse.accountCatalog'),false)
 assert.equal(adapterOperationWrites('clickhouse',{action:'clickhouse.changeAccount',change:create},true),true)
})
test('B8 ClickHouse metadata guards revisions, current identity, config storage and native errors',async()=>{
 let grants=false,broken=false,storage='local_directory'
 const secret=randomUUID(),id='11111111-2222-3333-4444-555555555555'
 const result=(rows:SqlRow[])=>({columns:[],rows:[],rawRows:rows})
 const driver:ChAccountDriver={query:async(sql,params)=>{
  if(sql.startsWith('SELECT currentUser'))return result([{name:'operator'}])
  if(sql.includes('FROM system.users')||sql.includes('FROM system.roles'))return result([{name:String(params.name),id,storage,auth_types:'["sha256_password"]',host_ips:'[]',host_names_json:'[]',host_regex:'[]',host_like:'[]'}])
  if(sql.includes('FROM system.role_grants'))return result([])
  if(sql.includes('FROM system.grants'))return result(grants?[{access:'SELECT',database:'app',table:'records',column:null,is_partial_revoke:'0',grant_option:'0'}]:[])
  if(sql.includes('FROM system.databases')||sql.includes('FROM system.tables'))return result([{name:'records'}])
  throw Error('unexpected')
 },command:async(sql)=>{if(broken)throw Object.assign(Error('LEAK '+secret),{code:42});if(sql.startsWith('GRANT '))grants=true;return undefined}}
 const detail=async(p=role)=>(await executeChAccount({action:'clickhouse.accountDetail',target:p},read,driver)).chAccountSnapshot!
 const change=(c:ChAccountChange,ctx=write)=>executeChAccount({action:'clickhouse.changeAccount',change:c},ctx,driver)
 const snap=await detail()
 const grant:ChAccountChange={mode:'grantPrivilege',target:role,revision:snap.revision,database:'app',table:'records',privileges:['SELECT']}
 await assert.rejects(change(grant,read),/READ_ONLY/)
 await assert.rejects(change(grant,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
 await change(grant)
 await assert.rejects(change(grant),/EDIT_CONFLICT/)
 storage='users_xml'
 assert.equal((await detail()).editable,false)
 storage='local_directory'
 broken=true
 await assert.rejects(change({mode:'password',target:user,revision:(await detail(user)).revision,password:secret}),e=>e instanceof Error&&!e.message.includes(secret)&&e.message.includes('42'))
})
test('B8 real ClickHouse RBAC lifecycle on disposable loopback fixture',{skip:process.env.DB_EX_ACCOUNT_CH!=='1',timeout:90000},async()=>{
 const port=Number(process.env.DBEX_CH_PORT)
 assert(Number.isInteger(port)&&port>0)
 const password=process.env.DBEX_CH_PASSWORD!
 const url='http://127.0.0.1:'+port
 const client=createClient({url,username:'dbex',password})
 const make=(database:string)=>createClient({url,username:'dbex',password,database})
 const ops=new ClickHouseOperations(client,make)
 const suffix=randomUUID().replace(/-/g,'').slice(0,12),db='dbex_acl_'+suffix
 const user:ChPrincipal={kind:'user',name:'u_'+suffix},role:ChPrincipal={kind:'role',name:'r_'+suffix}
 const secret=randomUUID()+String.fromCharCode(39,92),next=randomUUID()
 const detail=async(target:ChPrincipal)=>(await ops.execute({action:'clickhouse.accountDetail',target},read)).chAccountSnapshot!
 const change=(c:ChAccountChange)=>ops.execute({action:'clickhouse.changeAccount',change:c},write)
 const cmd=(query:string)=>client.command({query})
 const auth=async(pwd:string)=>{const c=createClient({url,username:user.name,password:pwd});try{const r=await c.query({query:'SELECT 1',format:'JSONEachRow'});await r.json()}finally{await c.close()}}
 try{
  await cmd('CREATE DATABASE '+db)
  await cmd('CREATE TABLE '+db+'.records (id UInt32) ENGINE=Memory')
  await change({mode:'createRole',target:role})
  const r=await detail(role)
  assert(r.editable)
  await change({mode:'grantPrivilege',target:role,revision:r.revision,database:db,table:'records',privileges:['SELECT']})
  assert((await detail(role)).privileges.some(p=>p.access==='SELECT'&&p.table==='records'))
  await change({mode:'createUser',target:user,password:secret,host:'ANY'})
  await auth(secret)
  await change({mode:'grantRole',target:user,revision:(await detail(user)).revision,role:role.name})
  await change({mode:'defaultRoles',target:user,revision:(await detail(user)).revision,roles:[role.name]})
  assert((await detail(user)).granted.some(r=>r.role===role.name&&r.default))
  assert((await detail(role)).members.some(r=>r.name===user.name))
  await change({mode:'password',target:user,revision:(await detail(user)).revision,password:next})
  await assert.rejects(auth(secret));await auth(next)
  await change({mode:'defaultRoles',target:user,revision:(await detail(user)).revision,roles:[]})
  await change({mode:'revokeRole',target:user,revision:(await detail(user)).revision,role:role.name})
  await change({mode:'drop',target:user,revision:(await detail(user)).revision,typedIdentity:chIdentity(user)})
  await change({mode:'revokePrivilege',target:role,revision:(await detail(role)).revision,database:db,table:'records',privileges:['SELECT']})
  await change({mode:'drop',target:role,revision:(await detail(role)).revision,typedIdentity:chIdentity(role)})
 }finally{await cmd('DROP USER IF EXISTS '+user.name).catch(()=>{});await cmd('DROP ROLE IF EXISTS '+role.name).catch(()=>{});await cmd('DROP DATABASE IF EXISTS '+db).catch(()=>{});await client.close()}
})
