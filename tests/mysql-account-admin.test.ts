import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import mysql from 'mysql2/promise'
import {MysqlOperations} from '../src/main/operations/mysql'
import {executeMysqlAccount,type MysqlAccountDriver} from '../src/main/operations/mysql-account-admin'
import {mysqlPrincipalSql,mysqlGrantSql,mysqlAccountProtected,sanitizeMysqlGrants,normalizeMysqlGrantChange,normalizeMysqlLifecycle,mysqlLifecyclePreview,normalizeMysqlRoleChange,mysqlRoleSql,mysqlRoleDropEligible,type MysqlRoleChange,type MysqlLifecycleChange,type MysqlGrantChange,type MysqlPrincipal} from '../src/shared/mysql-account-admin'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const principal:MysqlPrincipal={user:'app_reader',host:'localhost',kind:'account'}
const sample:MysqlGrantChange={account:principal,revision:'a'.repeat(64),mode:'grant',database:'app',table:'users',privileges:['SELECT','INSERT']}
const data=(values:unknown[][])=>({values,truncated:false})
test('B8 scoped DCL quotes identities, rejects global/system scopes and does not accept arbitrary privilege text',()=>{
 assert.equal(mysqlGrantSql('mysql',sample),'GRANT INSERT, SELECT ON '+String.fromCharCode(96)+'app'+String.fromCharCode(96)+'.'+String.fromCharCode(96)+'users'+String.fromCharCode(96)+' TO '+mysqlPrincipalSql('mysql',principal))
 assert.equal(mysqlPrincipalSql('mariadb',{user:'reporting',host:'',kind:'role'}),String.fromCharCode(96)+'reporting'+String.fromCharCode(96))
 assert.throws(()=>mysqlPrincipalSql('mysql',{user:'role',host:'',kind:'role'}))
 assert.throws(()=>mysqlGrantSql('mysql',{...sample,database:'mysql'}),/MYSQL_ACCOUNT/)
 assert.throws(()=>mysqlGrantSql('mysql',{...sample,database:'*',table:undefined}),/MYSQL_ACCOUNT/)
 assert.throws(()=>mysqlGrantSql('mysql',{...sample,database:'app_users',table:undefined}),/MYSQL_ACCOUNT/)
 assert.doesNotThrow(()=>mysqlGrantSql('mysql',{...sample,database:'app_users'}))
 for(const privilege of ['ALL PRIVILEGES','GRANT OPTION','SELECT; DROP USER root','FILE','CREATE USER'])assert.throws(()=>normalizeMysqlGrantChange('mysql',{...sample,privileges:[privilege]}))
 assert(mysqlAccountProtected({user:'root',host:'%',kind:'account'},'admin@localhost'))
 assert(mysqlAccountProtected(principal,'app_reader@localhost'))
 assert.equal(adapterAllowsAction('sqlite','mysql.accounts'),false)
 assert.equal(adapterAllowsAction('mysql','mysql.accounts'),true)
 assert.equal(adapterOperationWrites('mysql',{action:'mysql.changeGrant',change:sample},true),true)
 assert.equal(adapterOperationWrites('mariadb',{action:'mysql.accountGrants',account:principal},false),false)
})
test('B8 sanitizes credential-bearing MariaDB grant lines rather than returning authentication hashes',()=>{
 const safe=sanitizeMysqlGrants(["GRANT USAGE ON *.* TO 'u'@'localhost' IDENTIFIED BY PASSWORD '*FIXTURE_SECRET_HASH'","GRANT SELECT ON app.users TO 'u'@'localhost'","GRANT reporting TO 'u'@'localhost'","SET DEFAULT ROLE reporting FOR 'u'@'localhost'"])
 assert.equal(safe.redacted,1)
 assert.equal(safe.grants.length,3)
 assert(!JSON.stringify(safe).includes('FIXTURE_SECRET_HASH'))
})
function fixture(){
 const commands:string[]=[]
 let nativeGrants=["GRANT USAGE ON *.* TO 'app_reader'@'localhost'"]
 const driver:MysqlAccountDriver={transactionActive:false,query:async(sql,params)=>{
  commands.push(sql)
  if(sql==='SELECT CURRENT_USER()')return data([['root@localhost']])
  if(sql.startsWith('SELECT User,Host,plugin'))return data([['app_reader','localhost','caching_sha2_password','N','N']])
  if(sql.startsWith('SHOW GRANTS'))return data(nativeGrants.map(s=>[s]))
  if(sql.startsWith('SELECT SCHEMA_NAME'))return data([[params[0]]])
  if(sql.startsWith('SELECT TABLE_NAME'))return data([[params[1]]])
  if(sql.startsWith('GRANT ')||sql.startsWith('REVOKE '))return data([])
  throw Error('unexpected query')
 }}
 return {driver,commands,setGrants:(grants:string[])=>{nativeGrants=grants}}
}
test('B8 account writes require explicit confirmation and fresh account snapshot, never modify grant tables',async()=>{
 const f=fixture(),run=(op:Parameters<typeof executeMysqlAccount>[1],ctx=read)=>executeMysqlAccount('mysql',op,ctx,f.driver)
 const list=await run({action:'mysql.accounts',search:'reader'})
 assert.equal(list.mysqlAccountPage?.accounts[0]?.user,'app_reader')
 const snap=(await run({action:'mysql.accountGrants',account:principal})).mysqlGrantSnapshot!
 const change={...sample,revision:snap.revision}
 const count=f.commands.length
 await assert.rejects(run({action:'mysql.changeGrant',change},read),/READ_ONLY/)
 assert.equal(f.commands.length,count)
 await assert.rejects(run({action:'mysql.changeGrant',change},{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
 f.setGrants([...snap.grants,'GRANT SELECT ON app.users TO app_reader@localhost'])
 await assert.rejects(run({action:'mysql.changeGrant',change},write),/EDIT_CONFLICT/)
 assert(!f.commands.some(sql=>sql.startsWith('GRANT ')))
 const fresh=(await run({action:'mysql.accountGrants',account:principal})).mysqlGrantSnapshot!
 await run({action:'mysql.changeGrant',change:{...change,revision:fresh.revision}},write)
 assert.equal(f.commands.at(-1),mysqlGrantSql('mysql',{...change,revision:fresh.revision}))
 assert(!f.commands.some(sql=>/\b(?:UPDATE|INSERT INTO|DELETE FROM)\s+mysql\./i.test(sql)))
 f.driver.transactionActive=true
 await assert.rejects(run({action:'mysql.changeGrant',change},write),/TRANSACTION_ACTIVE/)
})
test('B8 restricted catalog access still permits inspecting current account grants',async()=>{
 const driver:MysqlAccountDriver={transactionActive:false,query:async(sql)=>{
  if(sql==='SELECT CURRENT_USER()')return data([['limited@localhost']])
  if(sql==='SHOW GRANTS')return data([["GRANT USAGE ON *.* TO 'limited'@'localhost'"]])
  throw Object.assign(Error('denied'),{code:'ER_TABLEACCESS_DENIED_ERROR'})
 }}
 const list=await executeMysqlAccount('mysql',{action:'mysql.accounts'},read,driver)
 assert.equal(list.mysqlAccountPage?.restricted,true)
 const grants=await executeMysqlAccount('mysql',{action:'mysql.accountGrants'},read,driver)
 assert.equal(grants.mysqlGrantSnapshot?.editable,false)
 assert.equal(grants.mysqlGrantSnapshot?.current,'limited@localhost')
})
test('B8 MariaDB refuses legacy auto-creation via GRANT and recognizes native roles',async()=>{
 const queries:string[]=[]
 const role:MysqlPrincipal={user:'reporting',host:'',kind:'role'}
 const driver:MysqlAccountDriver={transactionActive:false,query:async(sql,params)=>{
  queries.push(sql)
  if(sql==='SELECT CURRENT_USER()')return data([['admin@localhost']])
  if(sql.startsWith('SELECT User,Host,plugin'))return data([['reporting','','','Y','']])
  if(sql.startsWith('SHOW GRANTS'))return data([['GRANT USAGE ON *.* TO reporting']])
  if(sql.startsWith('SELECT SCHEMA_NAME'))return data([[params[0]]])
  if(sql.startsWith('SELECT TABLE_NAME'))return data([[params[1]]])
  if(sql==='SELECT @@SESSION.sql_mode')return data([['STRICT_TRANS_TABLES']])
  throw Error('unexpected query')
 }}
 const snapshot=(await executeMysqlAccount('mariadb',{action:'mysql.accountGrants',account:role},read,driver)).mysqlGrantSnapshot!
 assert.equal(snapshot.account?.kind,'role')
 await assert.rejects(executeMysqlAccount('mariadb',{action:'mysql.changeGrant',change:{...sample,account:role,revision:snapshot.revision}},write,driver),/NO_AUTO_CREATE_USER/)
 assert(!queries.some(sql=>sql.startsWith('GRANT ')))
})
for(const engine of ['mysql','mariadb'] as const){
 const enabled=engine==='mysql'?process.env.DB_EX_INTEGRATION==='1':process.env.DB_EX_ACCOUNT_MARIADB==='1'
 test('B8 real '+engine+' scoped grants affect only the explicitly reviewed account and table',{skip:!enabled,timeout:90000},async()=>{
  const uri=engine==='mysql'?(process.env.MYSQL_URL||'mysql://root:dbex-test@127.0.0.1:3306'):(process.env.MARIADB_URL||'mysql://root:dbex-test@127.0.0.1:3306')
  assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname))
  const client=await mysql.createConnection({uri,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,multipleStatements:false})
  const id=randomUUID().replace(/-/g,'').slice(0,16),db='dbex_b8_'+id,user='dbex_b8_'+id,account:MysqlPrincipal={user,host:'localhost',kind:'account'}
  const ops=new MysqlOperations(client,engine),q=String.fromCharCode(96),quoted=mysqlPrincipalSql(engine,account)
  try{
   await client.query('CREATE DATABASE '+q+db+q)
   await client.query('CREATE TABLE '+q+db+q+'.records(id INT PRIMARY KEY)')
   await client.query('CREATE TABLE '+q+db+q+'.untouched(id INT PRIMARY KEY)')
   await client.query('CREATE USER '+quoted+' ACCOUNT LOCK')
   const list=(await ops.execute({action:'mysql.accounts',search:user},read)).mysqlAccountPage!
   assert.equal(list.accounts.length,1);assert.equal(list.accounts[0]?.host,'localhost')
   const before=(await ops.execute({action:'mysql.accountGrants',account},read)).mysqlGrantSnapshot!
   assert(before.editable)
   const change:MysqlGrantChange={account,revision:before.revision,mode:'grant',database:db,table:'records',privileges:['SELECT']}
   await assert.rejects(ops.execute({action:'mysql.changeGrant',change},read),/READ_ONLY/)
   await ops.execute({action:'mysql.changeGrant',change},write)
   const after=(await ops.execute({action:'mysql.accountGrants',account},read)).mysqlGrantSnapshot!
   assert(after.grants.some(grant=>/GRANT SELECT/.test(grant)&&grant.includes('records')))
   assert(!after.grants.some(grant=>grant.includes('untouched')))
   await assert.rejects(ops.execute({action:'mysql.changeGrant',change:{...change,mode:'revoke'}},write),/EDIT_CONFLICT/)
   await ops.execute({action:'mysql.changeGrant',change:{...change,mode:'revoke',revision:after.revision}},write)
   const revoked=(await ops.execute({action:'mysql.accountGrants',account},read)).mysqlGrantSnapshot!
   assert(!revoked.grants.some(grant=>/GRANT SELECT/.test(grant)&&grant.includes('records')))
   if(engine==='mysql')assert.equal(list.accounts[0]?.locked,true)
   const current=(await ops.execute({action:'mysql.accountGrants'},read)).mysqlGrantSnapshot!
   assert.equal(current.editable,false)
  }finally{await client.query('DROP USER IF EXISTS '+quoted).catch(()=>{});await client.query('DROP DATABASE IF EXISTS '+q+db+q).catch(()=>{});await client.end().catch(()=>{})}
 })
}

test('B8 lifecycle masks credentials, validates exact identities and requires a typed drop',()=>{
 const secret=randomUUID()+String.fromCharCode(39,92)+'fixture'
 const create:MysqlLifecycleChange={mode:'create',account:principal,password:secret,locked:true}
 const preview=mysqlLifecyclePreview('mysql',create)
 assert.match(preview,/^CREATE USER .* IDENTIFIED BY .* ACCOUNT LOCK$/)
 assert(!preview.includes(secret))
 assert.throws(()=>normalizeMysqlLifecycle('mysql',{...create,account:{...principal,user:'root'}}))
 assert.throws(()=>normalizeMysqlLifecycle('mysql',{...create,account:{...principal,host:''}}))
 assert.throws(()=>normalizeMysqlLifecycle('mysql',{...create,password:''}))
 assert.throws(()=>normalizeMysqlLifecycle('mariadb',{...create,account:{user:'r',host:'',kind:'role'}}))
 assert.throws(()=>normalizeMysqlLifecycle('mysql',{mode:'drop',account:principal,revision:'a'.repeat(64),typedIdentity:principal.user}))
 assert.equal(mysqlLifecyclePreview('mysql',{mode:'drop',account:principal,revision:'a'.repeat(64),typedIdentity:mysqlPrincipalSql('mysql',principal)}),'DROP USER '+mysqlPrincipalSql('mysql',principal))
 assert.equal(adapterOperationWrites('mysql',{action:'mysql.accountLifecycle',change:create},true),true)
 assert.equal(adapterAllowsAction('sqlite','mysql.accountLifecycle'),false)
})
test('B8 lifecycle protects accounts, checks revisions and duplicates, and redacts native errors',async()=>{
 let exists=false,broken=false,mode='',locked='N'
 const queries:string[]=[]
 const secret=randomUUID()+String.fromCharCode(39,92)
 const driver:MysqlAccountDriver={transactionActive:false,query:async(sql)=>{
  queries.push(sql.startsWith('CREATE USER ')||sql.includes(' IDENTIFIED BY ')?'PASSWORD_DCL':sql)
  if(sql==='SELECT CURRENT_USER()')return data([['operator@localhost']])
  if(sql.startsWith('SELECT User,Host FROM mysql.user'))return data(exists?[[principal.user,principal.host]]:[])
  if(sql.startsWith('SELECT User,Host,plugin'))return data(exists?[[principal.user,principal.host,'caching_sha2_password',locked,'N']]:[])
  if(sql.startsWith('SHOW GRANTS'))return data([['GRANT USAGE ON *.* TO fixture']])
  if(sql==='SELECT @@SESSION.sql_mode')return data([[mode]])
  if(sql.startsWith('CREATE USER ')){if(broken)throw Object.assign(Error('LEAK: '+secret),{code:'ER_CANNOT_USER'});exists=true;return data([])}
  if(sql.startsWith('ALTER USER ')){if(sql.endsWith(' ACCOUNT LOCK'))locked='Y';if(sql.endsWith(' ACCOUNT UNLOCK'))locked='N';return data([])}
  if(sql.startsWith('DROP USER ')){exists=false;return data([])}
  throw Error('unexpected query')
 }}
 const run=(change:MysqlLifecycleChange,context=write)=>executeMysqlAccount('mysql',{action:'mysql.accountLifecycle',change},context,driver)
 const create:MysqlLifecycleChange={mode:'create',account:principal,password:secret,locked:false}
 await assert.rejects(run(create,read),/READ_ONLY/)
 await assert.rejects(run(create,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
 await assert.rejects(run({...create,account:{...principal,user:'operator'}}),/MYSQL_ACCOUNT/)
 driver.transactionActive=true
 await assert.rejects(run(create),/TRANSACTION_ACTIVE/)
 driver.transactionActive=false
 broken=true
 await assert.rejects(run(create),e=>e instanceof Error&&!e.message.includes(secret)&&e.message.includes('ER_CANNOT_USER'))
 broken=false
 await run(create)
 await assert.rejects(run(create),/EDIT_CONFLICT/)
 const load=async()=>(await executeMysqlAccount('mysql',{action:'mysql.accountGrants',account:principal},read,driver)).mysqlGrantSnapshot!
 const snap=await load()
 await run({mode:'lock',account:principal,revision:snap.revision})
 await assert.rejects(run({mode:'unlock',account:principal,revision:snap.revision}),/EDIT_CONFLICT/)
 await run({mode:'unlock',account:principal,revision:(await load()).revision})
 mode='NO_BACKSLASH_ESCAPES'
 await run({mode:'password',account:principal,revision:(await load()).revision,password:secret})
 await run({mode:'drop',account:principal,revision:(await load()).revision,typedIdentity:mysqlPrincipalSql('mysql',principal)})
 assert.equal(exists,false)
 assert(!JSON.stringify(queries).includes(secret))
 assert(!queries.some(sql=>/^(UPDATE|INSERT|DELETE) /i.test(sql)))
})
for(const engine of ['mysql','mariadb'] as const){
 const enabled=engine==='mysql'?process.env.DB_EX_INTEGRATION==='1':process.env.DB_EX_ACCOUNT_MARIADB==='1'
 test('B8 real '+engine+' account lifecycle uses exact passwords, lock state and typed drop',{skip:!enabled,timeout:90000},async()=>{
  const uri=engine==='mysql'?(process.env.MYSQL_URL||'mysql://root:dbex-test@127.0.0.1:3306'):(process.env.MARIADB_URL||'mysql://root:dbex-test@127.0.0.1:3306')
  const endpoint=new URL(uri)
  assert(['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname))
  const client=await mysql.createConnection({uri,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,multipleStatements:false})
  const user='dbex_life_'+randomUUID().replace(/-/g,'').slice(0,12),account:MysqlPrincipal={user,host:'%',kind:'account'}
  const ops=new MysqlOperations(client,engine),quoted=mysqlPrincipalSql(engine,account)
  const password1=randomUUID()+String.fromCharCode(39,92)+'Aa1!',password2=randomUUID()+String.fromCharCode(92,39)+'Aa2!'
  const auth=async(password:string)=>{const conn=await mysql.createConnection({host:endpoint.hostname,port:Number(endpoint.port)||3306,user,password,connectTimeout:5000});try{await conn.query('SELECT 1')}finally{await conn.end()}}
  const load=async()=>(await ops.execute({action:'mysql.accountGrants',account},read)).mysqlGrantSnapshot!
  const change=async(c:MysqlLifecycleChange)=>ops.execute({action:'mysql.accountLifecycle',change:c},write)
  try{
   await change({mode:'create',account,password:password1,locked:true})
   await assert.rejects(auth(password1))
   const snap=await load()
   if(engine==='mysql')assert.equal(snap.account?.locked,true)
   await change({mode:'unlock',account,revision:snap.revision})
   await auth(password1)
   await client.query("SET SESSION sql_mode='NO_BACKSLASH_ESCAPES'")
   await change({mode:'password',account,revision:(await load()).revision,password:password2})
   await assert.rejects(auth(password1))
   await auth(password2)
   await change({mode:'lock',account,revision:(await load()).revision})
   await assert.rejects(auth(password2))
   await change({mode:'unlock',account,revision:(await load()).revision})
   await auth(password2)
   await change({mode:'drop',account,revision:(await load()).revision,typedIdentity:quoted})
   await assert.rejects(auth(password2))
   const list=(await ops.execute({action:'mysql.accounts',search:user},read)).mysqlAccountPage!
   assert(!list.accounts.some(a=>a.user===user))
  }finally{await client.query('DROP USER IF EXISTS '+quoted).catch(()=>{});await client.end().catch(()=>{})}
 })
}

test('B8 native role SQL distinguishes MySQL account identity and MariaDB role/default syntax',()=>{
 const myRole:MysqlPrincipal={user:'reporter',host:'%',kind:'account'}
 const mariaRole:MysqlPrincipal={user:'reporter',host:'',kind:'role'}
 const revision='a'.repeat(64)
 assert.equal(mysqlRoleSql('mysql',{mode:'grant',account:principal,role:myRole,revision}),'GRANT '+mysqlPrincipalSql('mysql',myRole)+' TO '+mysqlPrincipalSql('mysql',principal))
 assert.equal(mysqlRoleSql('mariadb',{mode:'default',account:principal,roles:[mariaRole],revision}),'SET DEFAULT ROLE '+mysqlPrincipalSql('mariadb',mariaRole)+' FOR '+mysqlPrincipalSql('mariadb',principal))
 assert.equal(mysqlRoleSql('mysql',{mode:'default',account:principal,roles:[],revision}),'SET DEFAULT ROLE NONE TO '+mysqlPrincipalSql('mysql',principal))
 assert.throws(()=>normalizeMysqlRoleChange('mariadb',{mode:'default',account:principal,roles:[mariaRole,{...mariaRole,user:'other'}],revision}))
 assert.throws(()=>normalizeMysqlRoleChange('mysql',{mode:'grant',account:principal,role:principal,revision}))
 assert.throws(()=>normalizeMysqlRoleChange('mariadb',{mode:'create',role:{...mariaRole,user:'PUBLIC'}}))
 assert.throws(()=>normalizeMysqlRoleChange('mysql',{mode:'drop',role:myRole,revision,typedIdentity:'reporter'}))
 assert.equal(adapterAllowsAction('sqlite','mysql.roleGraph'),false)
 assert.equal(adapterOperationWrites('mysql',{action:'mysql.roleGraph',account:principal},false),false)
 assert.equal(adapterOperationWrites('mariadb',{action:'mysql.changeRole',change:{mode:'create',role:mariaRole}},true),true)
})
test('B8 role graph and writes verify exact direct edges, defaults, snapshot and confirmation',async()=>{
 const role:MysqlPrincipal={user:'reporter',host:'%',kind:'account'}
 const commands:string[]=[]
 let granted=false,defaulted=false
 const driver:MysqlAccountDriver={transactionActive:false,query:async(sql,params)=>{
  commands.push(sql)
  if(sql==='SELECT CURRENT_USER()')return data([['root@localhost']])
  if(sql.startsWith('SELECT User,Host,plugin'))return data([[params[0],params[1],'caching_sha2_password',params[0]===role.user?'Y':'N','N']])
  if(sql.startsWith('SELECT FROM_USER,FROM_HOST'))return data(granted&&params[0]===principal.user?[[role.user,role.host,'N']]:[])
  if(sql.startsWith('SELECT TO_USER,TO_HOST'))return data(granted&&params[0]===role.user?[[principal.user,principal.host,'N']]:[])
  if(sql.startsWith('SELECT DEFAULT_ROLE_USER'))return data(defaulted&&params[0]===principal.user?[[role.user,role.host]]:[])
  if(sql.startsWith('GRANT ')){granted=true;return data([])}
  if(sql.startsWith('REVOKE ')){granted=false;return data([])}
  if(sql.startsWith('SET DEFAULT ROLE ')){defaulted=!sql.startsWith('SET DEFAULT ROLE NONE');return data([])}
  throw Error('unexpected query')
 }}
 const graph=async(account=principal)=>(await executeMysqlAccount('mysql',{action:'mysql.roleGraph',account},read,driver)).mysqlRoleGraph!
 const change=(c:MysqlRoleChange,ctx=write)=>executeMysqlAccount('mysql',{action:'mysql.changeRole',change:c},ctx,driver)
 const old=await graph()
 const grant:MysqlRoleChange={mode:'grant',account:principal,role,revision:old.revision}
 await assert.rejects(change(grant,read),/READ_ONLY/)
 await assert.rejects(change(grant,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
 await assert.rejects(change({...grant,role:{...role,user:'root'}}),/MYSQL_ACCOUNT/)
 await change(grant)
 await assert.rejects(change(grant),/EDIT_CONFLICT/)
 const current=await graph()
 assert.deepEqual(current.granted,[{principal:role,admin:false}])
 assert.deepEqual((await graph(role)).members,[{principal,admin:false}])
 await assert.rejects(change({mode:'default',account:principal,roles:[{...role,user:'other'}],revision:current.revision}),/直接授予/)
 await change({mode:'default',account:principal,roles:[role],revision:current.revision})
 await assert.rejects(change({mode:'revoke',account:principal,role,revision:(await graph()).revision}),/默认角色/)
 await assert.rejects(change({mode:'drop',role,revision:(await graph(role)).revision,typedIdentity:mysqlPrincipalSql('mysql',role)}),/角色成员/)
 await change({mode:'default',account:principal,roles:[],revision:(await graph()).revision})
 await change({mode:'revoke',account:principal,role,revision:(await graph()).revision})
 assert.equal((await graph()).granted.length,0)
 assert(!commands.some(q=>/^(UPDATE|INSERT|DELETE) /i.test(q)))
})
for(const engine of ['mysql','mariadb'] as const){
 const enabled=engine==='mysql'?process.env.DB_EX_INTEGRATION==='1':process.env.DB_EX_ACCOUNT_MARIADB==='1'
 test('B8 real '+engine+' role lifecycle, grant direction and defaults',{skip:!enabled,timeout:90000},async()=>{
  const uri=engine==='mysql'?(process.env.MYSQL_URL||'mysql://root:dbex-test@127.0.0.1:3306'):(process.env.MARIADB_URL||'mysql://root:dbex-test@127.0.0.1:3306')
  assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname))
  const client=await mysql.createConnection({uri,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,multipleStatements:false})
  const suffix=randomUUID().replace(/-/g,'').slice(0,12)
  const account:MysqlPrincipal={user:'dbex_ru_'+suffix,host:'localhost',kind:'account'}
  const role:MysqlPrincipal={user:'dbex_rr_'+suffix,host:engine==='mysql'?'%':'',kind:engine==='mysql'?'account':'role'}
  const accountSql=mysqlPrincipalSql(engine,account),roleSql=mysqlPrincipalSql(engine,role)
  const ops=new MysqlOperations(client,engine)
  const graph=async(p:MysqlPrincipal)=>(await ops.execute({action:'mysql.roleGraph',account:p},read)).mysqlRoleGraph!
  const change=(c:MysqlRoleChange)=>ops.execute({action:'mysql.changeRole',change:c},write)
  try{
   await client.query('CREATE USER '+accountSql+' ACCOUNT LOCK')
   if(engine==='mariadb')await client.query("SET SESSION sql_mode='NO_AUTO_CREATE_USER'")
   await change({mode:'create',role})
   const before=await graph(account)
   await change({mode:'grant',account,role,revision:before.revision})
   const after=await graph(account)
   assert(after.granted.some(e=>e.principal.user===role.user&&e.principal.host===role.host))
   assert((await graph(role)).members.some(e=>e.principal.user===account.user&&e.principal.host===account.host))
   await change({mode:'default',account,roles:[role],revision:after.revision})
   assert((await graph(account)).defaults.some(r=>r.user===role.user))
   await change({mode:'default',account,roles:[],revision:(await graph(account)).revision})
   await change({mode:'revoke',account,role,revision:(await graph(account)).revision})
   assert(!(await graph(account)).granted.some(e=>e.principal.user===role.user))
   await change({mode:'drop',role,revision:(await graph(role)).revision,typedIdentity:roleSql})
   assert(!(await ops.execute({action:'mysql.accounts',search:role.user},read)).mysqlAccountPage!.accounts.some(r=>r.user===role.user))
  }finally{await client.query('DROP USER IF EXISTS '+accountSql).catch(()=>{});await client.query('DROP ROLE IF EXISTS '+roleSql).catch(()=>{});await client.end().catch(()=>{})}
 })
}

test('B8 MariaDB role drop allows only sole current admin assignment and rejects other members',()=>{
 const role={user:'reporter',host:'',kind:'role' as const,plugin:'',protected:false}
 const admin={user:'operator',host:'localhost',kind:'account' as const}
 const sole=[{principal:admin,admin:true}]
 assert(mysqlRoleDropEligible('mariadb',role,sole,'operator@localhost'))
 assert(!mysqlRoleDropEligible('mariadb',role,sole,'other@localhost'))
 assert(!mysqlRoleDropEligible('mariadb',role,[{principal:admin,admin:false}],'operator@localhost'))
 assert(!mysqlRoleDropEligible('mariadb',role,[...sole,{principal:{...admin,user:'other'},admin:false}],'operator@localhost'))
})
