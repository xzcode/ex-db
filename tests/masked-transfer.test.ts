import assert from 'node:assert/strict'
import test from 'node:test'
import {normalizeMaskTransfer,type MaskTransferRequest} from '../src/shared/masked-transfer'
import {prepareMaskedTransfer,rejectMaskSameTarget} from '../src/main/migration/masked-transfer'
import {makeSchemaObject,type SchemaObject} from '../src/main/migration/mysql-schema'
import {MigrationService} from '../src/main/migration/service'
import {MongoMigrationEndpoint} from '../src/main/migration/mongo-endpoint'
import type {ConnectionConfig} from '../src/shared/types'
const q=(name:string)=>String.fromCharCode(96)+name+String.fromCharCode(96)
const sql=makeSchemaObject('masked','BASE TABLE','InnoDB','CREATE TABLE '+q('masked')+' ('+q('id')+' bigint NOT NULL AUTO_INCREMENT, '+q('alias')+' varchar(64) NOT NULL, '+q('amount')+' decimal(30,8) NOT NULL, PRIMARY KEY ('+q('id')+')) ENGINE=InnoDB',[])
sql.shape!.columns[0]!.semantic=JSON.stringify(['bigint','NO',null,'auto_increment'])
sql.shape!.columns[1]!.semantic=JSON.stringify(['varchar(64)','NO',null,''])
sql.shape!.columns[2]!.semantic=JSON.stringify(['decimal(30,8)','NO',null,''])
const mongo:SchemaObject={name:'masked',type:'collection',engine:'MongoDB',definition:'{"type":"collection","options":{}}',triggerNames:[],details:{ordinary:true,safe:true,uuid:'target-uuid'}}
const request:MaskTransferRequest={sourceDatabase:'production',sourceEntity:'users',targetConnectionId:'destination',targetDatabase:'test_db',targetEntity:'masked',fields:[{source:'name',target:'alias',sourceType:'TEXT',conversion:'auto'},{source:'money',target:'amount',sourceType:'DECIMAL(30,8)',conversion:'auto'}],rows:[{name:'person-1',money:'9007199254740993.12345678'}]}
test('masked transfer preserves decimal precision and explicit field renames in both engine directions',()=>{
 const normalized=normalizeMaskTransfer(request,'mongodb')
 const docs=prepareMaskedTransfer('mysql','mongodb',normalized,mongo)
 assert.deepEqual(JSON.parse(JSON.stringify(docs)),[{alias:'person-1',amount:{$numberDecimal:'9007199254740993.12345678'}}])
 const back=normalizeMaskTransfer({...request,rows:[{name:'person-1',money:{$numberDecimal:'9007199254740993.12345678'}}]},'mysql')
 assert.deepEqual(JSON.parse(JSON.stringify(prepareMaskedTransfer('mongodb','mysql',back,sql))),[{alias:'person-1',amount:'9007199254740993.12345678'}])
 assert.throws(()=>normalizeMaskTransfer({...request,rows:[{name:'person-1',money:'1',unselected:'private'}]},'mysql'),/映射不一致/)
 assert.throws(()=>normalizeMaskTransfer({...request,fields:[request.fields[0],{...request.fields[1],target:'ALIAS'}]},'mysql'))
 assert.throws(()=>prepareMaskedTransfer('mysql','mysql',normalizeMaskTransfer({...request,rows:[{name:'person-1'}]},'mysql'),sql),/转换失败/)
 assert.throws(()=>prepareMaskedTransfer('mongodb','mysql',normalizeMaskTransfer({...request,rows:[{name:'person-1',money:{$numberDecimal:'9007199254740993.123456789'}}]},'mysql'),sql),/转换失败/)
 assert.throws(()=>prepareMaskedTransfer('mysql','mysql',normalizeMaskTransfer(request,'mysql'),{...sql,triggerNames:['audit']}),/人工审核/)
 assert.throws(()=>prepareMaskedTransfer('mysql','mongodb',normalized,{...mongo,definition:'{"type":"collection","options":{"capped":true}}'}),/人工审核/)
 assert.throws(()=>prepareMaskedTransfer('mysql','mongodb',normalized,undefined),/人工审核/)
})
test('mask transfer rejects physical aliases even when saved connection ids differ',()=>{
 assert.throws(()=>rejectMaskSameTarget('mysql','mariadb','server-a','server-a','App','app'),/同一数据库/)
 assert.throws(()=>rejectMaskSameTarget('mongodb','mongodb','a','b','src','dst',{...mongo,details:{uuid:'same'}},{...mongo,details:{uuid:'same'}}),/同一数据库/)
 assert.doesNotThrow(()=>rejectMaskSameTarget('mysql','mysql','server-a','server-b','app','app'))
})
const config=(kind:'mysql'|'mongodb',name:string):ConnectionConfig=>({kind,name,host:'localhost',port:kind==='mysql'?3306:27017,ssh:{enabled:false,host:'',port:22,username:'',authMode:'password'},tls:{enabled:false}})
test('prepared masked transfers bind source session, target identity and exact converted payload; consume once',async()=>{
 const source=config('mysql','Source'),target=config('mongodb','Target'),service=new MigrationService(()=>target)
 let actualTarget=mongo,actualIdentity='target-server',written:unknown[]=[]
 const s={kind:'mysql',identity:'source-server'}
 const t=Object.create(MongoMigrationEndpoint.prototype)
 Object.defineProperties(t,{kind:{value:'mongodb'},identity:{get:()=>actualIdentity}})
 t.schema=async()=>({objects:[actualTarget]})
 t.fileWrite=async(_db:string,_entity:string,policy:string,records:AsyncIterable<unknown>,before:()=>void,ack:(n:number)=>void)=>{
  assert.equal(policy,'append');before();for await(const row of records)written.push(row);ack(written.length)
 }
 ;(service as any).pair=async(_s:unknown,_t:unknown,_signal:unknown,fn:Function)=>fn(s,t)
 const plan=await service.previewMasked(1,'source-session',source,request)
 assert.equal(plan.count,1);assert.equal(written.length,0)
 assert.throws(()=>service.maskedConfirmation(2,'source-session',plan.id),/失效/)
 const reviewed=JSON.parse(JSON.stringify(plan.sample))
 assert.equal(await service.runMasked(1,'source-session',source,plan.id),1)
 assert.deepEqual(JSON.parse(JSON.stringify(written)),reviewed)
 await assert.rejects(service.runMasked(1,'source-session',source,plan.id),/失效/)
 const stale=await service.previewMasked(1,'source-session',source,request)
 actualIdentity='other-target'
 await assert.rejects(service.runMasked(1,'source-session',source,stale.id),/失效/)
 actualIdentity='target-server'
 const changed=await service.previewMasked(1,'source-session',source,request)
 actualTarget={...mongo,definition:'{"type":"collection","options":{"validator":{}}}'}
 await assert.rejects(service.runMasked(1,'source-session',source,changed.id),/失效/)
 actualTarget=mongo
 const partial=await service.previewMasked(1,'source-session',source,request)
 t.fileWrite=async(_db:string,_entity:string,_policy:string,_records:AsyncIterable<unknown>,before:()=>void)=>{before();throw Error('fixture write failed')}
 await assert.rejects(service.runMasked(1,'source-session',source,partial.id),/可能已写入部分/)
 await assert.rejects(service.runMasked(1,'source-session',source,partial.id),/失效/)
 const discard=await service.previewMasked(1,'source-session',source,request)
 await service.closeOwner(1)
 assert.throws(()=>service.maskedConfirmation(1,'source-session',discard.id),/失效/)
})
