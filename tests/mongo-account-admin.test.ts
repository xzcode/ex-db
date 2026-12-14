import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {MongoClient,type Document} from 'mongodb'
import {executeMongoAccount,type MongoAccountDriver} from '../src/main/operations/mongo-account-admin'
import {MongoOperations} from '../src/main/operations/mongodb'
import {mongoAdminCommand,mongoAdminPreview,normalizeMongoAdminChange,mongoIdentity,type MongoPrincipal,type MongoAdminChange,type MongoRoleRef} from '../src/shared/mongo-account-admin'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const user:MongoPrincipal={kind:'user',db:'app',name:'reader'},role:MongoPrincipal={kind:'role',db:'app',name:'reporter'},ref:MongoRoleRef={db:'app',role:'reporter'}
const rev='a'.repeat(64)
test('B8 Mongo account command compilation masks credentials, exact identities and scoped privileges',()=>{
 const password=randomUUID(),create:MongoAdminChange={mode:'createUser',target:user,password,roles:[ref]}
 assert(!mongoAdminPreview(create).includes(password))
 assert.equal(mongoAdminCommand(create,false).pwd,password)
 assert.deepEqual(mongoAdminCommand({mode:'grantRole',target:user,revision:rev,role:ref}),{grantRolesToUser:user.name,roles:[ref]})
 assert.deepEqual(mongoAdminCommand({mode:'revokeRole',target:role,revision:rev,role:{db:'app',role:'read'}}),{revokeRolesFromRole:role.name,roles:[{db:'app',role:'read'}]})
 assert.throws(()=>normalizeMongoAdminChange({mode:'drop',target:user,revision:rev,typedIdentity:'reader'}))
 assert.throws(()=>normalizeMongoAdminChange({...create,target:{...user,db:'$external'}}))
 assert.throws(()=>normalizeMongoAdminChange({mode:'grantRole',target:role,revision:rev,role:ref}))
 assert.throws(()=>normalizeMongoAdminChange({mode:'grantPrivilege',target:role,revision:rev,privilege:{resource:{db:'',collection:''},actions:['find']}}))
 assert.throws(()=>normalizeMongoAdminChange({mode:'grantPrivilege',target:role,revision:rev,privilege:{resource:{db:'app',collection:'system.users'},actions:['find']}}))
 assert.throws(()=>normalizeMongoAdminChange({mode:'grantPrivilege',target:role,revision:rev,privilege:{resource:{db:'app',collection:''},actions:['grantRole']}}))
 assert.equal(adapterAllowsAction('mongodb','mongo.accountCatalog'),true)
 assert.equal(adapterAllowsAction('mysql','mongo.changeAccount'),false)
 assert.equal(adapterOperationWrites('mongodb',{action:'mongo.changeAccount',database:'app',change:create},true),true)
})
test('B8 Mongo account driver masks native data and verifies current identity, role graph, revision and write consent',async()=>{
 const secret=randomUUID()
 let assigned:MongoRoleRef[]=[],failWrite=false,exists=true
 const calls:string[]=[]
 const rawRole={role:role.name,db:role.db,isBuiltin:false,roles:[],inheritedRoles:[],privileges:[],inheritedPrivileges:[]}
 const driver:MongoAccountDriver={command:async(db,cmd)=>{
  calls.push(Object.keys(cmd)[0]!)
  if(cmd.connectionStatus)return {ok:1,authInfo:{authenticatedUsers:[{user:'operator',db:'app'}],authenticatedUserRoles:[{role:'operatorRole',db:'app'}]}}
  if(cmd.rolesInfo){
   if(Array.isArray(cmd.rolesInfo))return {ok:1,roles:[{role:'operatorRole',db:'app',inheritedRoles:[{role:'protectedRole',db:'app'}]}]}
   const target=cmd.rolesInfo
   return {ok:1,roles:[{...rawRole,role:target.role,db:target.db}]}
  }
  if(cmd.usersInfo){
   assert.equal(cmd.showCredentials,false)
   assert.equal(cmd.showCustomData,false)
   const target=cmd.usersInfo
   return {ok:1,users:exists?[{user:target.user??user.name,db,roles:assigned,inheritedRoles:assigned,inheritedPrivileges:[],mechanisms:['SCRAM-SHA-256'],credentials:{password:secret},customData:{secret}}]:[]}
  }
  if(cmd.grantRolesToUser){assigned=[ref];return {ok:1}}
  if(cmd.updateUser){if(failWrite)throw Object.assign(Error('LEAK: '+secret),{code:42});return {ok:1}}
  if(cmd.dropUser){exists=false;return {ok:1}}
  throw Error('unexpected command')
 }}
 const run=(change:MongoAdminChange,ctx=write)=>executeMongoAccount({action:'mongo.changeAccount',database:change.target.db,change},ctx,driver)
 const detail=async(target=user)=>(await executeMongoAccount({action:'mongo.accountDetail',database:target.db,target},read,driver)).mongoAccountSnapshot!
 const snap=await detail()
 assert(!JSON.stringify(snap).includes(secret))
 assert(snap.passwordEditable)
 assert.equal((await detail({...role,name:'protectedRole'})).editable,false)
 const grant:MongoAdminChange={mode:'grantRole',target:user,role:ref,revision:snap.revision}
 await assert.rejects(run(grant,read),/READ_ONLY/)
 await assert.rejects(run(grant,{writable:true,confirmed:false}),/CONFIRMATION_REQUIRED/)
 await assert.rejects(run({...grant,target:{...user,name:'operator'}}),/受保护/)
 await run(grant)
 await assert.rejects(run(grant),/EDIT_CONFLICT/)
 failWrite=true
 await assert.rejects(run({mode:'password',target:user,password:secret,revision:(await detail()).revision}),e=>e instanceof Error&&!e.message.includes(secret)&&e.message.includes('42'))
 await run({mode:'drop',target:user,revision:(await detail()).revision,typedIdentity:mongoIdentity(user)})
 assert(!exists)
 assert(!calls.includes('update'))
})
test('B8 real MongoDB user and role lifecycle with native privileges',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname))
 const client=await new MongoClient(uri).connect()
 const database='dbex_account_'+randomUUID().replace(/-/g,'').slice(0,12)
 const user:MongoPrincipal={kind:'user',db:database,name:'reader'},role:MongoPrincipal={kind:'role',db:database,name:'reporter'},ref:MongoRoleRef={db:database,role:role.name}
 const ops=new MongoOperations(client),password=randomUUID()
 const detail=async(target:MongoPrincipal)=>(await ops.execute({action:'mongo.accountDetail',database,target},read)).mongoAccountSnapshot!
 const change=(c:MongoAdminChange)=>ops.execute({action:'mongo.changeAccount',database,change:c},write)
 const privilege={resource:{db:database,collection:'records'},actions:['find' as const]}
 try{
  await change({mode:'createRole',target:role,roles:[]})
  const baseline=await detail(role)
  assert(baseline.editable)
  await change({mode:'grantPrivilege',target:role,revision:baseline.revision,privilege})
  assert((await detail(role)).privileges.some(p=>p.resource.collection==='records'&&p.actions.includes('find')))
  await change({mode:'createUser',target:user,password,roles:[ref]})
  const initial=await detail(user)
  assert(initial.account.roles.some(r=>r.role===role.name))
  assert(!JSON.stringify(initial).includes(password))
  assert(initial.inheritedPrivileges.some(p=>p.resource.collection==='records'&&p.actions.includes('find')))
  await change({mode:'revokeRole',target:user,revision:initial.revision,role:ref})
  assert.equal((await detail(user)).account.roles.length,0)
  await assert.rejects(change({mode:'grantRole',target:user,revision:initial.revision,role:ref}),/EDIT_CONFLICT/)
  await change({mode:'grantRole',target:user,revision:(await detail(user)).revision,role:ref})
  await change({mode:'password',target:user,revision:(await detail(user)).revision,password:randomUUID()})
  const users=(await ops.execute({action:'mongo.accountCatalog',database,kind:'user',search:'reader'},read)).mongoAccountPage!
  assert.equal(users.accounts.length,1)
  const built=(await detail({kind:'role',db:database,name:'read'}))
  assert.equal(built.editable,false)
  await change({mode:'drop',target:user,revision:(await detail(user)).revision,typedIdentity:mongoIdentity(user)})
  await change({mode:'revokePrivilege',target:role,revision:(await detail(role)).revision,privilege})
  await change({mode:'drop',target:role,revision:(await detail(role)).revision,typedIdentity:mongoIdentity(role)})
  assert(!(await ops.execute({action:'mongo.accountCatalog',database,kind:'role'},read)).mongoAccountPage!.accounts.some(r=>r.name===role.name))
 }finally{await client.db(database).command({dropUser:user.name}).catch(()=>{});await client.db(database).command({dropRole:role.name}).catch(()=>{});await client.close()}
})
