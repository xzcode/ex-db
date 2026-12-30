import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {SessionManager} from '../src/main/connections/manager'
import {validateConnection} from '../src/main/connections/validation'
import {createTransport} from '../src/main/connections/transport'
import {loadConnectionTls} from '../src/main/connections/tls-material'
import {openExtendedSql} from '../src/main/connections/extended-sql-client'
import {newConnectionConfig} from '../src/shared/connection-form'
import {detailedNativeReview} from '../src/shared/native-structure-review'
import {isExtendedSql} from '../src/shared/extended-sql'
import {quoteExtendedIdentifier} from '../src/main/operations/extended-sql-policy'
import type {ConnectionConfig} from '../src/shared/types'

// Deliberately requires a disposable fixture, never a default saved account.
const kind=process.env.DBEX_NATIVE_KIND
if(!isExtendedSql(kind)||!detailedNativeReview(kind))throw Error('B23 requires a PostgreSQL, Oracle or SQL Server fixture')
const supplied=process.env.DBEX_NATIVE_CONFIG_FILE?readFileSync(process.env.DBEX_NATIVE_CONFIG_FILE,'utf8'):process.env.DBEX_NATIVE_CONFIG
if(!supplied)throw Error('Supply a disposable native fixture')
const config:ConnectionConfig=validateConnection({...newConnectionConfig(kind),...JSON.parse(supplied),kind,name:'B23 isolated catalog fixture'})
const schema=config.sqlOptions?.schema
if(!schema)throw Error('The fixture schema must be explicit')
const tag='b23_'+randomBytes(4).toString('hex')
const parent=tag+'_parent',child=tag+'_child',index=tag+'_ix',pk=tag+'_pk',fk=tag+'_fk',uq=tag+'_uq',ck=tag+'_ck'
const q=(name:string)=>quoteExtendedIdentifier(kind,name)
const qualified=(name:string)=>q(schema)+'.'+q(name)
const transport=await createTransport({ssh:config.ssh})
const fixture=await openExtendedSql({config,transport,tls:await loadConnectionTls(config)})
const manager=new SessionManager()
const ddl=async(sql:string)=>{await fixture.begin(false);try{const result=await fixture.query({sql,maxRows:1,maxBytes:16384,timeoutMs:30000});await fixture.commit();return result}catch(e){await fixture.rollback().catch(()=>{});throw e}}
let parentCreated=false,childCreated=false,sessionId:string|undefined
try{
 const numeric=kind==='oracle'?'NUMBER(19)':'BIGINT',text=kind==='oracle'?'VARCHAR2(40)':kind==='sqlserver'?'NVARCHAR(40)':'VARCHAR(40)'
 await ddl('CREATE TABLE '+qualified(parent)+' ('+q('id')+' '+numeric+' PRIMARY KEY)')
 parentCreated=true
 await ddl('CREATE TABLE '+qualified(child)+' ('+q('id')+' '+numeric+' NOT NULL, '+q('owner_id')+' '+numeric+', '+q('amount')+' DECIMAL(18,3) DEFAULT 0, '+q('note')+' '+text+', CONSTRAINT '+q(pk)+' PRIMARY KEY ('+q('id')+'), CONSTRAINT '+q(uq)+' UNIQUE ('+q('note')+'), CONSTRAINT '+q(fk)+' FOREIGN KEY ('+q('owner_id')+') REFERENCES '+qualified(parent)+' ('+q('id')+'), CONSTRAINT '+q(ck)+' CHECK ('+q('amount')+'>=0))')
 childCreated=true
 await ddl('CREATE INDEX '+(kind==='oracle'?qualified(index):q(index))+' ON '+qualified(child)+' ('+q('amount')+' DESC)'+(kind==='oracle'?'':' INCLUDE ('+q('owner_id')+') WHERE '+q('amount')+' IS NOT NULL'))
 const session=await manager.connect(config);sessionId=session.id
 assert.equal(session.writable,false)
 const result=await manager.execute(session.id,{action:'nativeSql.structureReview',database:schema,entity:child})
 const review=result.nativeStructureReview
 assert(review);assert.equal(review.engine,kind);assert.equal(review.schema,schema);assert.equal(review.entity,child)
 assert.equal(review.objectType,'table');assert.equal(review.indexes.availability,'native');assert.equal(review.constraints.availability,'native')
 const rowBy=(section:typeof review.indexes,field:string,value:string)=>{const at=section.columns.indexOf(field);assert(at>=0,field);return section.rows.filter(r=>r[at]===value)}
 assert.equal(rowBy(review.fields,'字段','amount').length,1)
 const indexRows=rowBy(review.indexes,'索引名称',index)
 assert(indexRows.length>0,'ordinary index absent')
 if(kind==='postgresql')assert.match(indexRows[0]![review.indexes.columns.indexOf('索引定义')]||'',/INCLUDE.*owner_id/i)
 if(kind==='sqlserver')assert(indexRows.some(r=>r[review.indexes.columns.indexOf('字段')]==='owner_id'&&['true','1'].includes(r[review.indexes.columns.indexOf('包含列')]||'')))
 for(const name of [pk,uq,fk,ck])assert(rowBy(review.constraints,'约束名称',name).length>0,'missing constraint '+name)
 const foreign=rowBy(review.constraints,'约束名称',fk)[0]!
 if(kind==='postgresql')assert.match(foreign[review.constraints.columns.indexOf('约束定义')]||'',new RegExp(parent))
 else {assert.equal(foreign[review.constraints.columns.indexOf('引用对象')],parent);assert.equal(foreign[review.constraints.columns.indexOf('引用字段')],'id')}
 const other=await manager.execute(session.id,{action:'nativeSql.structureReview',database:schema,entity:parent})
 assert.equal(other.nativeStructureReview?.entity,parent)
 assert(!other.nativeStructureReview?.constraints.rows.some(row=>row.includes(fk)))
 await assert.rejects(()=>manager.execute(session.id,{action:'nativeSql.structureReview',database:schema,entity:tag+'_missing'}),/OBJECT_NOT_FOUND/)
 await manager.setWriteAccess(session.id,true)
 await manager.execute(session.id,{action:'mysql.begin',confirmed:true})
 await assert.rejects(()=>manager.execute(session.id,{action:'nativeSql.structureReview',database:schema,entity:child}),/TRANSACTION_ACTIVE/)
 await manager.execute(session.id,{action:'mysql.rollback'})
 console.log(kind+': B23 native read-only index/constraint review passed (exact object, PK/UQ/FK/CHECK, index attributes, missing object, transaction gate)')
}finally{
 try{if(sessionId)await manager.disconnect(sessionId)}finally{
  try{if(childCreated)await ddl('DROP TABLE '+qualified(child));if(parentCreated)await ddl('DROP TABLE '+qualified(parent))}
  finally{await fixture.close();await transport.close()}
 }
}
