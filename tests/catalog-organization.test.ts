import test from 'node:test'
import assert from 'node:assert/strict'
import type {ExplorerNode} from '../src/shared/types'
import {editOrganization,normalizeOrganization,groupedObjects,objectIdentity,organizationScope,selectCatalogRows} from '../src/shared/catalog-organization'
import {batchObjectMenu,objectMenu} from '../src/shared/object-menu'
import {normalizeObjectBatch,objectBatchSql} from '../src/shared/object-batch'
import {adapterOperationWrites,adapterAllowsAction} from '../src/main/connections/adapters'
const table=(entity:string):ExplorerNode=>({id:entity,label:entity,database:'app',entity,kind:'table'})
const a=table('a'),b=table('b'),c=table('c')
test('object organization is scoped, stable across reload and independent of real object metadata',()=>{
 let state=editOrganization(normalizeOrganization(null),{type:'create',id:'g1',name:'Project'})
 state=editOrganization(state,{type:'create',id:'g2',name:'Archive'})
 state=editOrganization(state,{type:'move',id:'g1',members:[objectIdentity(a)!,objectIdentity(c)!]})
 assert.deepEqual(groupedObjects([a,b,c],state).map(g=>g.nodes.map(n=>n.id)),[['b'],['a','c'],[]])
 state=editOrganization(state,{type:'move',id:'g2',members:[objectIdentity(a)!]})
 assert.deepEqual(groupedObjects([a,b,c],state).map(g=>g.nodes.map(n=>n.id)),[['b'],['c'],['a']])
 assert.throws(()=>editOrganization(state,{type:'rename',id:'g2',name:'project'}))
 assert.deepEqual(groupedObjects([a,b,c],{...state,flatten:true})[0]?.nodes,[a,b,c])
 state=editOrganization(state,{type:'remove',id:'g1'})
 assert.deepEqual(groupedObjects([a,b,c],state)[0]?.nodes,[b,c])
 assert.notEqual(organizationScope('one','mysql',{...a,kind:'database'}),organizationScope('two','mysql',{...a,kind:'database'}))
 assert.notEqual(objectIdentity(a),objectIdentity({...a,database:'other'}))
 assert.equal(objectIdentity({...a,kind:'saved-query',queryId:'id'}),objectIdentity({...b,kind:'saved-query',queryId:'id'}))
 assert.deepEqual(normalizeOrganization(JSON.parse(JSON.stringify(state))),state)
 assert.equal(a.entity,'a')
})
test('selection uses visible order, toggles, ranges and never includes hidden rows',()=>{
 const visible=['a','c','b']
 assert.deepEqual(selectCatalogRows(visible,[],'a','','single'),['a'])
 assert.deepEqual(selectCatalogRows(visible,['a'],'b','a','range'),['a','c','b'])
 assert.deepEqual(selectCatalogRows(visible,['a','c'],'a','c','toggle'),['c'])
 assert.deepEqual(selectCatalogRows(visible,['hidden','a'],'b','c','extend'),['a','c','b'])
 assert.deepEqual(selectCatalogRows(['c','b'],['a','c'],'b','a','range'),['b'])
})
test('multi-object menus expose intersection only and preserve read-only and transaction restrictions',()=>{
 const menus=batchObjectMenu('mysql',[a,b],true,false)
 for(const action of ['batch-drop','batch-clear','batch-truncate','batch-copy-structure','batch-copy-data','transfer-data'])assert(menus.some(x=>x.action===action&&!x.disabled))
 assert(!batchObjectMenu('mysql',[a,{...b,kind:'view',readOnly:true}],true,false).some(x=>x.action.startsWith('batch-')))
 assert(batchObjectMenu('mysql',[a,b],true,true).find(x=>x.action==='batch-drop')?.disabled)
 assert(!batchObjectMenu('mysql',[a,{...b,database:'other'}],true,false).length)
 const mongo=batchObjectMenu('mongodb',[{...a,kind:'collection'},{...b,kind:'collection'}],true,false)
 assert(mongo.some(x=>x.action==='batch-drop'))
 assert(!mongo.some(x=>x.action==='batch-truncate'))
 assert(objectMenu('mysql',a,true).some(x=>x.action==='batch-clear'))
 assert(adapterOperationWrites('mysql',{action:'mysql.objectBatch',database:'app',mode:'drop',items:[{entity:'a'}],confirmed:true},true))
 assert(adapterOperationWrites('mongodb',{action:'mongo.objectBatch',database:'app',mode:'drop',items:[{entity:'a'}],confirmed:true},true))
 assert(!adapterAllowsAction('sqlite','mysql.objectBatch'))
})
test('native batch normalizes bounded explicit objects and refuses destructive or conflicting targets',()=>{
 assert.deepEqual(objectBatchSql('mysql','app','clear',[{entity:'a'}]),['DELETE FROM \x60app\x60.\x60a\x60'])
 assert.deepEqual(objectBatchSql('mysql','app','truncate',[{entity:'a'}]),['TRUNCATE TABLE \x60app\x60.\x60a\x60'])
 assert.throws(()=>normalizeObjectBatch('mysql','mysql','drop',[{entity:'a'}]))
 assert.throws(()=>normalizeObjectBatch('mysql','app','drop',[{entity:'a'},{entity:'A'}]))
 assert.throws(()=>normalizeObjectBatch('mysql','app','copy-data',[{entity:'a',target:'b'},{entity:'b',target:'c'}]))
 assert.throws(()=>normalizeObjectBatch('mysql','app','copy-data',[{entity:'a',target:'a'}]))
 assert.throws(()=>normalizeObjectBatch('mongodb','app','truncate',[{entity:'a'}]))
 assert.throws(()=>normalizeObjectBatch('mongodb','app','drop',[{entity:'fs.files'}]))
 assert.throws(()=>normalizeObjectBatch('mysql','app','drop',Array.from({length:101},(_,i)=>({entity:'t'+i}))))
})
