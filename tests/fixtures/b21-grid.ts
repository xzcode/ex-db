import {createApp,defineComponent,h,shallowRef,nextTick} from 'vue'
import ResultGrid from '../../src/renderer/components/ResultGrid.vue'
import ObjectList from '../../src/renderer/components/ObjectList.vue'
import type {ExplorerNode} from '../../src/shared/types'
import '../../src/renderer/style.css'
import '../../src/renderer/toolbar.css'
import type {BsonTypeBranch} from '../../src/shared/bson-types'
const root=document.querySelector<HTMLElement>('#fixture')!
const columns=['_id','name','count','price','note']
let app:ReturnType<typeof createApp>|undefined
const model=shallowRef<{rows:Record<string,unknown>[];documents:string[];types:BsonTypeBranch[]}>({rows:[],documents:[],types:[]})
function fixture(n:number){
 const rows:Record<string,unknown>[]=[],documents:string[]=[],types:BsonTypeBranch[]=[]
 for(let i=0;i<n;i++){
  const row={_id:String(i),name:'record '+i,count:'9007199254740993',price:'1234567890.123456789',note:i===n-1?'tail marker':'sample'}
  rows.push(row);documents.push(JSON.stringify({...row,count:{$numberLong:row.count},price:{$numberDecimal:row.price}}))
  types.push({type:'Document',children:{_id:'String',name:'String',count:'Int64',price:'Decimal128',note:'String'}})
 }
 return {rows,documents,types}
}
const paint=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
async function mountGrid(n:number){
 app?.unmount()
 model.value=fixture(n)
 const start=performance.now()
 app=createApp(defineComponent({setup:()=>()=>h(ResultGrid,{columns,rows:model.value.rows,documents:model.value.documents,bsonTypes:model.value.types,resizeAll:true,workspaceTools:true,active:true})}))
 app.mount(root)
 await nextTick();await paint()
 const host=root.querySelector<HTMLElement>('.table-scroll')||root.querySelector<HTMLElement>('.result-grid')||root.querySelector<HTMLElement>('.grid-scroll')||root.querySelector<HTMLElement>('.data-table')?.parentElement
 const mountMs=performance.now()-start
 return {mountMs,rendered:root.querySelectorAll('tr[data-row-index]').length,scrollHeight:host?.scrollHeight||0}
}
async function scrollEnd(){
 const last=root.querySelector<HTMLElement>('.data-table')
 let host=last?.parentElement
 while(host&&host!==root&&host.scrollHeight<=host.clientHeight)host=host.parentElement
 if(!host||host===root)throw Error('Scrollable grid not found')
 const start=performance.now();host.scrollTop=host.scrollHeight
 host.dispatchEvent(new Event('scroll'));await paint();await nextTick();await paint()
 return {scrollMs:performance.now()-start,rendered:root.querySelectorAll('tr[data-row-index]').length,tail:root.textContent?.includes('tail marker')}
}
async function mountCatalog(n:number){
 app?.unmount();model.value={rows:[],documents:[],types:[]}
 const node:ExplorerNode={id:'db',kind:'database',database:'fixture',label:'fixture'}
 const nodes:ExplorerNode[]=Array.from({length:n},(_,i)=>({id:'t'+i,kind:'table',database:'fixture',entity:'table_'+String(i).padStart(5,'0'),label:'table_'+String(i).padStart(5,'0')}))
 const start=performance.now()
 app=createApp(defineComponent({setup:()=>()=>h(ObjectList,{kind:'mysql',node,nodes})}))
 app.mount(root);await nextTick();await paint()
 return {mountMs:performance.now()-start,rendered:root.querySelectorAll('[data-catalog-id]').length}
}
async function scrollCatalogEnd(){
 const host=root.querySelector<HTMLElement>('.object-list-scroll')!
 const start=performance.now();host.scrollTop=host.scrollHeight
 host.dispatchEvent(new Event('scroll'));await paint();await nextTick();await paint()
 return {scrollMs:performance.now()-start,rendered:root.querySelectorAll('[data-catalog-id]').length,tail:!!root.querySelector('[data-catalog-id="t9999"]')}
}
Object.assign(window,{b21:{mountGrid,scrollEnd,mountCatalog,scrollCatalogEnd}})
