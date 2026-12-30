import type {ExplorerNode,DatabaseKind,SavedConnection,SessionInfo} from './types'
import type {TableDesignSnapshot} from './object-design'
import {canDesignObject} from './database-admin'

export interface TableElement{ id:string; label:string; section:'fields'|'indexes'|'constraints'; detail:string; name?:string; primary?:boolean }
export interface TableElements{groups:{id:string;label:string;section:TableElement['section'];items:TableElement[]}[]}
export interface NavigationRow {id:string;node:ExplorerNode;depth:number;label:string;expanded:boolean;expandable:boolean;empty?:boolean;element?:TableElement;section?:TableElement['section'];detail?:string}
export interface NavigationState {roots:ExplorerNode[];children:Record<string,ExplorerNode[]>;expanded:string[];tableElements?:Record<string,TableElements>;loading?:Set<string>;selected?:ExplorerNode;tabs?:{node:ExplorerNode}[]}
const key=(...parts:string[])=>JSON.stringify(['navigation',...parts])
export const tableElementsSupported=(kind:DatabaseKind,node:ExplorerNode)=>['mysql','mariadb','sqlite','clickhouse'].includes(kind)&&node.kind==='table'&&!!node.database&&!!node.entity&&!node.objectType&&canDesignObject(kind,node)
export function buildTableElements(node:ExplorerNode,snapshot:TableDesignSnapshot):TableElements{
 if(snapshot.database!==node.database||snapshot.entity!==node.entity)throw Error('OBJECT_DESIGN: 无法完整读取对象结构')
 const items=(section:TableElement['section'],values:{name:string;detail:string;primary?:boolean}[])=>values.map(v=>({id:key(node.id,section,v.name),label:v.name,name:v.name,detail:v.detail,section,...(v.primary?{primary:true}:{})}))
 const groups:TableElements['groups']=[
  {id:key(node.id,'fields'),label:'字段',section:'fields',items:items('fields',snapshot.columns.map(c=>({name:c.name,detail:c.type+(c.nullable?'':' · NOT NULL'),primary:!!c.key})))},
  {id:key(node.id,'indexes'),label:'索引',section:'indexes',items:items('indexes',snapshot.indexes.map(i=>({name:i.name,detail:i.definition,primary:i.primary})))},
  {id:key(node.id,'constraints'),label:'外键与约束',section:'constraints',items:items('constraints',snapshot.constraints.map(c=>({name:c.name,detail:c.definition})))}
 ]
 return {groups}
}
export function navigationPath(state:NavigationState,target:ExplorerNode):ExplorerNode[]|undefined{
 const seen=new Set<string>()
 function visit(node:ExplorerNode,path:ExplorerNode[]):ExplorerNode[]|undefined{
  if(seen.has(node.id))return
  seen.add(node.id)
  const next=[...path,node]
  if(node.id===target.id||!!target.queryId&&target.queryId===node.queryId)return next
  for(const child of state.children[node.id]||[]){const found=visit(child,next);if(found)return found}
 }
 for(const root of state.roots){const found=visit(root,[]);if(found)return found}
}
const matches=(query:string,...values:(string|undefined)[])=>!query||values.some(v=>v?.toLocaleLowerCase().includes(query))
export function connectionMatches(connection:Pick<SavedConnection,'name'|'host'|'kind'|'group'>,query:string){return matches(query.trim().toLocaleLowerCase(),connection.name,connection.host,connection.kind,connection.group)}
/** Navigation search sees only already-loaded catalog/metadata, not data rows.
 * It reveals matching ancestors without permanently changing expanded state. */
export function navigationRows(state:NavigationState,query:string,activeOnly:boolean,label:(n:ExplorerNode)=>string,isExpandable:(n:ExplorerNode)=>boolean,sectionLabel:(s:string)=>string=(s=>s)):NavigationRow[]{
 const search=query.trim().toLocaleLowerCase(),exp=new Set(state.expanded),openNodes=new Set<string>()
 if(activeOnly){if(state.selected)openNodes.add(state.selected.id);for(const t of state.tabs||[]){openNodes.add(t.node.id);if(t.node.queryId)openNodes.add(t.node.queryId)}}
 if(!search&&!activeOnly){
  const result:NavigationRow[]=[],seen=new Set<string>()
  function visitVisible(node:ExplorerNode,depth:number){
   if(seen.has(node.id))return
   seen.add(node.id)
   const expandable=isExpandable(node),expanded=expandable&&exp.has(node.id)
   result.push({id:node.id,node,depth,label:label(node),expandable,expanded})
   if(!expanded)return
   const start=result.length
   for(const child of state.children[node.id]||[])visitVisible(child,depth+1)
   for(const group of state.tableElements?.[node.id]?.groups||[]){
    const expanded=exp.has(group.id)
    result.push({id:group.id,node,depth:depth+1,label:sectionLabel(group.label),section:group.section,expandable:true,expanded})
    if(expanded){
     for(const item of group.items)result.push({id:item.id,node,depth:depth+2,label:item.label,element:item,detail:item.detail,expandable:false,expanded:false})
     if(!group.items.length)result.push({id:group.id+':empty',node,depth:depth+2,label:'',empty:true,expandable:false,expanded:false})
    }
   }
   if(result.length===start&&Object.hasOwn(state.children,node.id)&&!state.loading?.has(node.id))result.push({id:node.id+':empty',node,depth:depth+1,label:'',empty:true,expandable:false,expanded:false})
  }
  for(const root of state.roots)visitVisible(root,0)
  return result
 }
 const seen=new Set<string>()
 function visit(node:ExplorerNode,depth:number,inheritedMatch=false):{rows:NavigationRow[];matched:boolean;active:boolean}{
  if(seen.has(node.id))return {rows:[],matched:false,active:false}
  seen.add(node.id)
  const own=matches(search,label(node),node.entity),match=inheritedMatch||own
  const children=state.children[node.id]||[],elementGroups=state.tableElements?.[node.id]?.groups||[]
  const childRows:NavigationRow[]=[];let descendantMatch=false,descendantActive=false
  for(const child of children){const result=visit(child,depth+1,!!search&&match);if(result.matched)descendantMatch=true;if(result.active)descendantActive=true;for(const row of result.rows)childRows.push(row)}
  for(const group of elementGroups){
   const groupMatch=match||matches(search,sectionLabel(group.label))
   const elements=group.items.filter(item=>groupMatch||matches(search,item.label,item.detail))
   const included=!search||groupMatch||elements.length>0
   if(!included)continue
   if(search)descendantMatch=true
   const expanded=exp.has(group.id)||!!search
   childRows.push({id:group.id,node,depth:depth+1,label:sectionLabel(group.label),section:group.section,expandable:true,expanded})
   if(expanded){for(const item of elements)childRows.push({id:item.id,node,depth:depth+2,label:item.label,element:item,detail:item.detail,expandable:false,expanded:false})
    if(!elements.length&&!search)childRows.push({id:group.id+':empty',node,depth:depth+2,label:'',empty:true,expandable:false,expanded:false})}
  }
  const active=openNodes.has(node.id)||!!node.queryId&&openNodes.has(node.queryId)||descendantActive
  const visible=(!search||match||descendantMatch)&&(!activeOnly||active)
  if(!visible)return {rows:[],matched:(!activeOnly||active)&&(match||descendantMatch),active}
  const expandable=isExpandable(node)
  const expanded=expandable&&(exp.has(node.id)||!!search&&(descendantMatch||match&&childRows.length>0)||activeOnly&&descendantActive)
  const row:NavigationRow={id:node.id,node,depth,label:label(node),expandable,expanded}
  const result=[row]
  if(expanded){for(const row of childRows)if(!activeOnly||!row.element&&!row.section)result.push(row)
   if(!search&&!activeOnly&&!childRows.length&&Object.hasOwn(state.children,node.id)&&!state.loading?.has(node.id))result.push({id:node.id+':empty',node,depth:depth+1,label:'',empty:true,expandable:false,expanded:false})
  }
  return {rows:result,matched:match||descendantMatch,active}
 }
 return state.roots.flatMap(node=>visit(node,0).rows)
}
export function sessionMatches(session:SessionInfo,query:string){return matches(query.trim().toLocaleLowerCase(),session.name,session.displayHost,session.kind)}
