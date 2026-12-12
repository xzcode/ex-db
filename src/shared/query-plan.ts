import type {DatabaseKind,OperationResult,SqlValue} from './types'
import {sqlStatements} from './sql-statements'
export type PlanKind='mysql'|'mariadb'|'sqlite'
export interface QueryPlanNode{id:string;parent?:string;label:string;details:{name:string;value:string}[];warning?:'scan'|'sort'}
export interface QueryPlan{kind:PlanKind|'mongodb';native:string;nodes:QueryPlanNode[];truncated:boolean}
export const supportsQueryPlan=(kind:DatabaseKind):kind is PlanKind=>['mysql','mariadb','sqlite'].includes(kind)
const invalid=(msg='请选择一条可分析的 SELECT 查询')=>Error('QUERY_PLAN: '+msg)
/** The resulting statement still passes the main-process native SQL policy.
 * No ANALYZE, execution of DML, raw substitution or session-variable access. */
export function explainStatement(kind:PlanKind,text:string,parameters:unknown){
 if(!supportsQueryPlan(kind)||typeof text!=='string'||text.length>120000)throw invalid()
 const spans=sqlStatements(text,kind)
 if(spans.length!==1)throw invalid()
 const sql=spans[0]!.text
 // Ignore ordinary leading comments only. The SQL policy independently
 // rejects executable comments and checks the entire statement.
 const head=sql.replace(/^(?:\s+|--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*(?![!+]|M!)[\s\S]*?\*\/)*/i,'')
 if(!/^(SELECT|WITH)\b/i.test(head)||!Array.isArray(parameters)||parameters.length!==spans[0]!.parameters||parameters.length>1000||parameters.some(v=>v!==null&&!['string','number','boolean'].includes(typeof v)||typeof v==='number'&&(!Number.isFinite(v)||Number.isInteger(v)&&!Number.isSafeInteger(v))))throw invalid('查询语句或参数数量无效')
 return {sql:(kind==='sqlite'?'EXPLAIN QUERY PLAN ':'EXPLAIN FORMAT=JSON ')+sql,parameters:parameters as SqlValue[]}
}
const scalar=(v:unknown):string|undefined=>v===null?'NULL':typeof v==='number'?Number.isInteger(v)&&!Number.isSafeInteger(v)?'≈ '+String(v):String(v):typeof v==='string'||typeof v==='boolean'?String(v):Array.isArray(v)&&v.every(x=>typeof x==='string')?v.join(', '):undefined
const metrics=['table_name','access_type','key','possible_keys','used_key_parts','rows_examined_per_scan','rows_produced_per_join','rows','filtered','query_cost','read_cost','eval_cost','prefix_cost','attached_condition','using_temporary_table','using_filesort','filesort','select_id','operation']
const cap=300
export function parseQueryPlan(kind:PlanKind,result:OperationResult):QueryPlan{
 const nodes:QueryPlanNode[]=[]
 let truncated=!!result.truncated
 if(kind==='sqlite'){
  const native=result.rows.map(r=>[r.id,r.parent,r.detail].join(' | ')).join('\n')
  const ids=new Set<string>()
  for(const [i,r] of result.rows.entries()){
   if(i>=cap){truncated=true;break}
   if(typeof r.id!=='string'||!/^\d+$/.test(r.id)||ids.has(r.id)||typeof r.detail!=='string'){truncated=true;continue}
   ids.add(r.id)
   nodes.push({id:r.id,parent:r.parent!==r.id?r.parent:undefined,label:r.detail,details:[{name:'id',value:r.id},{name:'parent',value:r.parent||'0'}],...(/^SCAN\b/i.test(r.detail)?{warning:'scan' as const}:/TEMP B-TREE/i.test(r.detail)?{warning:'sort' as const}:{})})
  }
  const known=new Set(nodes.map(n=>n.id))
  for(const n of nodes){let p=n.parent,seen=new Set([n.id]);while(p&&known.has(p)){if(seen.has(p)){n.parent=undefined;break}seen.add(p);p=nodes.find(r=>r.id===p)?.parent}if(n.parent&&!known.has(n.parent))n.parent=undefined}
  return {kind,native,nodes,truncated}
 }
 const raw=result.rawRows?.[0],column=result.columns.find(c=>c.toLowerCase()==='explain')||result.columns[0]
 const exact=column?raw?.[column]:undefined
 const native=typeof exact==='string'?exact:column?result.rows[0]?.[column]||'':''
 if(typeof exact!=='string')truncated=true
 if(!native||native.length>1024*1024)return {kind,native:native.slice(0,1024*1024),nodes,truncated:true}
 let value:unknown
 try{value=JSON.parse(native)}catch{return {kind,native,nodes,truncated:true}}
 function walk(v:unknown,key:string,parent?:string,depth=0){
  if(!v||typeof v!=='object')return
  if(nodes.length>=cap||depth>32){truncated=true;return}
  if(Array.isArray(v)){for(const [i,child] of v.entries()){if(nodes.length>=cap){truncated=true;break}walk(child,key+' '+(i+1),parent,depth+1)}return}
  const o=v as Record<string,unknown>,id=String(nodes.length+1),details:{name:string;value:string}[]=[]
  for(const name of metrics){const val=scalar(o[name]);if(val!==undefined)details.push({name,value:val.slice(0,2000)})}
  const name=typeof o.table_name==='string'?key+' · '+o.table_name:key
  nodes.push({id,parent,label:name.slice(0,500),details,...(o.access_type==='ALL'?{warning:'scan' as const}:o.using_filesort===true||key==='filesort'?{warning:'sort' as const}:{})})
  for(const [k,child] of Object.entries(o)){if(nodes.length>=cap){truncated=true;break}if(child&&typeof child==='object'&&!(Array.isArray(child)&&child.every(x=>typeof x!=='object')))walk(child,k,id,depth+1)}
 }
 walk(value,'EXPLAIN')
 return {kind,native,nodes,truncated}
}
export function orderedPlanNodes(nodes:QueryPlanNode[]){
 const children=new Map<string,QueryPlanNode[]>(),ids=new Set(nodes.map(n=>n.id))
 for(const node of nodes){const key=node.parent&&ids.has(node.parent)?node.parent:'';const list=children.get(key)||[];list.push(node);children.set(key,list)}
 const out:{node:QueryPlanNode;depth:number}[]=[],seen=new Set<string>()
 function visit(n:QueryPlanNode,depth:number){if(seen.has(n.id))return;seen.add(n.id);out.push({node:n,depth});for(const child of children.get(n.id)||[])visit(child,Math.min(depth+1,32))}
 for(const n of children.get('')||[])visit(n,0)
 for(const n of nodes)visit(n,0)
 return out
}
