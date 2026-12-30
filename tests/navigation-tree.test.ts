import test from 'node:test'
import assert from 'node:assert/strict'
import {buildTableElements,connectionMatches,navigationPath,navigationRows,tableElementsSupported,type NavigationState} from '../src/shared/navigation-tree'
import type {ExplorerNode} from '../src/shared/types'
import type {TableDesignSnapshot} from '../src/shared/object-design'
const db:ExplorerNode={id:'app',label:'app',kind:'database',database:'app'}
const folder:ExplorerNode={id:'tables',label:'表',kind:'sql-category',sqlCategory:'tables',database:'app'}
const users:ExplorerNode={id:'users',label:'users',kind:'table',database:'app',entity:'users'}
const logs:ExplorerNode={id:'logs',label:'logs',kind:'table',database:'app',entity:'logs'}
const queries:ExplorerNode={id:'queries',label:'查询',kind:'query-folder',database:'app',queryMode:'sql'}
const saved:ExplorerNode={id:'saved-canonical',label:'recent sales',kind:'saved-query',database:'app',queryId:'saved-id'}
const snapshot:TableDesignSnapshot={kind:'mysql',database:'app',entity:'users',engine:'InnoDB',definition:'',revision:'r1',writable:true,options:{},columns:[{name:'id',type:'BIGINT',key:true,nullable:false},{name:'customer_email',type:'VARCHAR(255)',nullable:true,key:false}],indexes:[{name:'PRIMARY',definition:'PRIMARY KEY (id)',primary:true,columns:['id'],droppable:false}],constraints:[{name:'fk_owner',kind:'foreign',definition:'FOREIGN KEY(owner) REFERENCES owner(id)',droppable:true}]}
const state:NavigationState={roots:[db],children:{app:[folder,queries],tables:[users,logs],queries:[saved]},expanded:[],tableElements:{users:buildTableElements(users,snapshot)},tabs:[{node:users},{node:{...saved,id:'open-tab'}}],selected:users}
const rows=(query='',active=false)=>navigationRows(state,query,active,n=>n.label,n=>['database','sql-category','query-folder','table'].includes(n.kind))
test('navigation search reveals loaded matching ancestors without changing normal expansion or opening data',()=>{
 assert.deepEqual(rows().map(r=>r.id),['app'])
 assert.deepEqual(rows('users').filter(r=>!r.element&&!r.section).map(r=>r.id),['app','tables','users'])
 const field=rows('customer_email')
 assert.deepEqual(field.filter(r=>!r.element&&!r.section).map(r=>r.id),['app','tables','users'])
 assert.equal(field.find(r=>r.element)?.element?.name,'customer_email')
 assert.deepEqual(state.expanded,[])
 assert.deepEqual(rows('unloaded_table'),[])
 assert.equal(connectionMatches({name:'MySQL Main',host:'example.test',kind:'mysql',group:'DEV'},'dev'),true)
})
test('active-only view preserves ancestor paths, supports saved-query identity and excludes unrelated objects',()=>{
 const active=rows('',true)
 assert.deepEqual(active.map(r=>r.id),['app','tables','users','queries','saved-canonical'])
 assert.deepEqual(navigationPath(state,{...saved,id:'open-tab'})?.map(n=>n.id),['app','queries','saved-canonical'])
 assert.equal(rows('logs',true).length,0)
})
test('table metadata groups use exact native definitions and engine eligibility, not synthetic document schema',()=>{
 const built=buildTableElements(users,snapshot)
 assert.deepEqual(built.groups.map(g=>g.section),['fields','indexes','constraints'])
 assert.equal(built.groups[0]?.items[0]?.primary,true)
 assert.equal(built.groups[0]?.items[1]?.detail,'VARCHAR(255)')
 assert.equal(built.groups[2]?.items[0]?.label,'fk_owner')
 assert.throws(()=>buildTableElements(logs,snapshot))
 assert(tableElementsSupported('mysql',users))
 assert(tableElementsSupported('sqlite',{...users,database:'main'}))
 assert(!tableElementsSupported('mongodb',{...users,kind:'collection'}))
 assert(!tableElementsSupported('mysql',{...users,database:'mysql'}))
 assert(!tableElementsSupported('mariadb',{...users,objectType:'sequence'}))
})

test('B21 collapsed catalog visits only visible branches while search reaches cached descendants',()=>{
 const nodes:ExplorerNode[]=Array.from({length:10000},(_,i)=>({id:'item-'+i,kind:'table',label:'table_'+i,database:'app',entity:'table_'+i}))
 const sample:NavigationState={roots:[db],children:{app:nodes},expanded:[]}
 let visits=0
 const label=(n:ExplorerNode)=>{visits++;return n.label}
 assert.deepEqual(navigationRows(sample,'',false,label,n=>n.kind==='database').map(r=>r.id),['app'])
 assert.equal(visits,1)
 assert.deepEqual(navigationRows(sample,'table_9999',false,label,n=>n.kind==='database').map(r=>r.id),['app','item-9999'])
 sample.expanded=['app']
 assert.equal(navigationRows(sample,'',false,label,n=>n.kind==='database').length,10001)
})
