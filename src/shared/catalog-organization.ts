import type {DatabaseKind,ExplorerNode} from './types'
export interface ObjectGroup {id:string;name:string;members:string[]}
export interface CatalogOrganization {groups:ObjectGroup[];flatten:boolean;collapsed:string[]}
const empty=():CatalogOrganization=>({groups:[],flatten:false,collapsed:[]})
const name=(v:unknown)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=80&&!/[\u0000-\u001f\u007f]/.test(v)
export function objectIdentity(node:ExplorerNode):string|undefined{
 if(node.kind==='saved-query'&&node.queryId)return JSON.stringify(['query',node.queryId])
 if(!node.entity||!node.database||!['table','view','collection','sql-program','sql-event','mongo-function','mongo-indexes','gridfs-bucket','clickhouse-dictionary'].includes(node.kind))return
 return JSON.stringify([node.kind,node.sqlCategory||node.category||'',node.database,node.entity])
}
export function organizationScope(connectionId:string,kind:DatabaseKind,node?:ExplorerNode):string|undefined{
 if(!node?.database||!connectionId||node.kind==='saved-query')return
 return JSON.stringify([connectionId,kind,node.database,node.kind,node.sqlCategory||node.category||node.queryMode||''])
}
export function normalizeOrganization(input:unknown):CatalogOrganization{
 if(!input||typeof input!=='object'||Array.isArray(input))return empty()
 const v=input as Partial<CatalogOrganization>,groups:ObjectGroup[]=[],ids=new Set<string>(),names=new Set<string>(),members=new Set<string>()
 if(Array.isArray(v.groups))for(const g of v.groups.slice(0,100)){
  if(!g||typeof g.id!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(g.id)||ids.has(g.id)||!name(g.name)||names.has(g.name.toLocaleLowerCase())||!Array.isArray(g.members))continue
  ids.add(g.id);names.add(g.name.toLocaleLowerCase())
  const items:string[]=[]
  for(const m of g.members.slice(0,5000)){if(typeof m==='string'&&m.length<=1000&&!members.has(m)&&members.size<5000){items.push(m);members.add(m)}}
  groups.push({id:g.id,name:g.name,members:items})
 }
 return {groups,flatten:v.flatten===true,collapsed:Array.isArray(v.collapsed)?[...new Set(v.collapsed.filter(id=>ids.has(id)))]:[]}
}
export function editOrganization(current:CatalogOrganization,action:{type:'create'|'rename';id:string;name:string}|{type:'remove';id:string}|{type:'move';id?:string;members:string[]}):CatalogOrganization{
 const result=normalizeOrganization(current)
 if(action.type==='create'||action.type==='rename'){
  const title=action.name.trim()
  if(!name(title)||result.groups.some(g=>g.id!==action.id&&g.name.toLocaleLowerCase()===title.toLocaleLowerCase()))throw Error('INVALID_INPUT: 分组名称无效或已存在')
  if(action.type==='create'){if(result.groups.length>=100||result.groups.some(g=>g.id===action.id))throw Error('INVALID_INPUT: 分组名称无效或已存在');result.groups.push({id:action.id,name:title,members:[]})}
  else{const g=result.groups.find(g=>g.id===action.id);if(!g)throw Error('INVALID_INPUT: 分组不存在');g.name=title}
 }else if(action.type==='remove'){result.groups=result.groups.filter(g=>g.id!==action.id)}
 else if(action.type==='move'){
  const target=result.groups.find(g=>g.id===action.id)
  if(action.id&&!target)throw Error('INVALID_INPUT: 分组不存在')
  const moved=new Set(action.members)
  for(const g of result.groups)g.members=g.members.filter(id=>!moved.has(id))
  if(target)target.members.push(...moved)
 }
 return normalizeOrganization(result)
}
export function groupedObjects(nodes:ExplorerNode[],organization:CatalogOrganization){
 if(organization.flatten||!organization.groups.length)return [{id:'',name:'',nodes}]
 const grouped=new Map<string,ExplorerNode[]>(),membership=new Map(organization.groups.flatMap(g=>g.members.map(id=>[id,g.id] as const)))
 for(const n of nodes){const id=membership.get(objectIdentity(n)||'')||'';const items=grouped.get(id)||[];items.push(n);grouped.set(id,items)}
 return [{id:'',name:'',nodes:grouped.get('')||[]},...organization.groups.map(g=>({id:g.id,name:g.name,nodes:grouped.get(g.id)||[]}))]
}
/** Range is in current visual order; hidden/filtered rows are never selected. */
export function selectCatalogRows(visible:string[],current:string[],clicked:string,anchor:string,mode:'single'|'toggle'|'range'|'extend'){
 if(mode==='single'&&visible.includes(clicked))return [clicked]
 const ids=new Set(visible),old=current.filter(id=>ids.has(id))
 if(!ids.has(clicked))return old
 if(mode==='toggle')return old.includes(clicked)?old.filter(id=>id!==clicked):[...old,clicked]
 const a=visible.indexOf(anchor),b=visible.indexOf(clicked),range=visible.slice(Math.min(a<0?b:a,b),Math.max(a<0?b:a,b)+1)
 return mode==='extend'?[...new Set([...old,...range])]:range
}
