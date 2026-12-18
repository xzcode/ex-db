import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SchemaModelStore,schemaModelId} from '../src/main/storage/schema-models'
import {schemaModelPng,schemaModelFilename} from '../src/main/operations/schema-model-files'
import type {SchemaModelDocument} from '../src/shared/schema-model'
function model(id='test-model'):SchemaModelDocument{return {format:'ex-db-schema-model',version:1,id,name:'Sales',kind:'sqlite',database:'main',createdAt:'2026-12-16T00:00:00.000Z',updatedAt:'2026-12-16T00:00:00.000Z',view:{x:0,y:0,zoom:1},tables:[]}}
function memory(){
 const files=new Map<string,unknown>()
 const store=new SchemaModelStore({ids:async()=>[...files.keys()],read:async id=>structuredClone(files.get(id)),write:async(id,value)=>{files.set(id,structuredClone(value))},remove:async id=>{files.delete(id)}})
 return {files,store}
}
test('model library roundtrips independent documents and returns detached values',async()=>{
 const {files,store}=memory(),saved=await store.save(model()),second=await store.save({...model('another-model'),name:'Inventory'})
 assert.equal(files.size,2)
 assert.equal((await store.list()).length,2)
 const fetched=await store.get(saved.id);fetched.name='not saved'
 assert.equal((await store.get(saved.id)).name,'Sales')
 await store.remove(second.id,second.updatedAt)
 assert.deepEqual((await store.list()).map(v=>v.id),[saved.id])
})
test('model library serializes competing saves and rejects stale save/delete',async()=>{
 const {store}=memory(),saved=await store.save(model())
 const attempts=await Promise.allSettled([store.save({...saved,name:'First edit'}),store.save({...saved,name:'Second edit'})])
 assert.equal(attempts.filter(v=>v.status==='fulfilled').length,1)
 assert.equal(attempts.filter(v=>v.status==='rejected').length,1)
 await assert.rejects(store.remove(saved.id,saved.updatedAt),/其他窗口/)
 const latest=await store.get(saved.id)
 assert.equal(latest.name,'First edit')
 assert.ok(latest.updatedAt>saved.updatedAt)
 await store.remove(latest.id,latest.updatedAt)
 await assert.rejects(store.get(latest.id),/未找到/)
})
test('model library rejects unsafe identities, mismatched file IDs, and malformed entries',async()=>{
 const {files,store}=memory()
 for(const id of ['../model','model/path','', 'a'.repeat(101)])assert.throws(()=>schemaModelId(id),/标识/)
 files.set('expected',model('different'))
 await assert.rejects(store.get('expected'),/不一致/)
 files.clear();files.set('broken',{format:'ex-db-schema-model',version:999})
 await assert.rejects(store.list(),/SCHEMA_MODEL/)
})
test('PNG export bounds decoded image area before native decoding',()=>{
 const tiny='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKJkAAAAASUVORK5CYII='
 assert.equal(schemaModelPng(tiny).readUInt32BE(16),1)
 for(const invalid of ['',tiny+' ',Buffer.from('<svg/>').toString('base64')])assert.throws(()=>schemaModelPng(invalid),/PNG/)
 const huge=Buffer.from(tiny,'base64');huge.writeUInt32BE(16000,16);huge.writeUInt32BE(16000,20)
 assert.throws(()=>schemaModelPng(huge.toString('base64')),/尺寸/)
 const badHeader=Buffer.from(tiny,'base64');badHeader.writeUInt32BE(12,8)
 assert.throws(()=>schemaModelPng(badHeader.toString('base64')),/PNG/)
 assert.equal(schemaModelFilename('../Sales: model?'),'.._Sales_ model_')
})
