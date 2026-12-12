import type {MongoOperation,OperationResult} from './types'
import type {QueryPlan,QueryPlanNode} from './query-plan'

/** Only the same native read operations already understood by the editor. */
export function mongoExplainOperation(op:MongoOperation):Extract<MongoOperation,{action:'mongo.explain'}>{
 if(op.action==='mongo.find'){
  const {database,entity,filter,projection,sort,offset,limit,settings}=op
  return {action:'mongo.explain',database,entity,query:{mode:'find',filter,projection,sort,offset,limit,settings}}
 }
 if(op.action==='mongo.aggregate')return {action:'mongo.explain',database:op.database,entity:op.entity,query:{mode:'aggregate',pipeline:op.pipeline,limit:op.limit}}
 throw Error('MONGO_POLICY: 只支持 find / aggregate 的查询计划')
}
const fields=['stage','indexName','direction','namespace','isMultiKey','isUnique','isSparse','isPartial','strategy','indexBounds','filter','keyPattern','planNodeId','sortPattern']
function display(v:unknown):string|undefined{
 if(v===undefined)return
 return (typeof v==='string'?v:JSON.stringify(v))?.slice(0,2000)
}
/** MongoDB version-specific and sharded plans are retained as native EJSON.
 * The visual tree is bounded; never identify a rejected plan as the winning one. */
export function parseMongoQueryPlan(result:OperationResult):QueryPlan{
 const native=typeof result.mongoPlan==='string'?result.mongoPlan:''
 const nodes:QueryPlanNode[]=[]
 let truncated=!!result.truncated
 if(!native||native.length>1024*1024)return {kind:'mongodb',native:native.slice(0,1024*1024),nodes,truncated:true}
 let value:unknown
 try{value=JSON.parse(native)}catch{return {kind:'mongodb',native,nodes,truncated:true}}
 const structural=new Set(['queryPlanner','winningPlan','rejectedPlans','queryPlan','slotBasedPlan','inputStage','inputStages','outerStage','innerStage','thenStage','elseStage','child','children','stages','shards','executionStages'])
 function walk(v:unknown,key:string,parent?:string,depth=0){
  if(!v||typeof v!=='object')return
  if(nodes.length>=300||depth>32){truncated=true;return}
  if(Array.isArray(v)){for(const [i,item] of v.entries()){if(nodes.length>=300){truncated=true;break}walk(item,key+' '+(i+1),parent,depth+1)}return}
  const o=v as Record<string,unknown>,id=String(nodes.length+1)
  const stage=typeof o.stage==='string'?o.stage:Object.keys(o).find(k=>k.startsWith('$')&&!k.startsWith('$number'))
  const details=fields.flatMap(name=>{const text=display(o[name]);return text===undefined?[]:[{name,value:text}]})
  nodes.push({id,parent,label:(key+(stage?' · '+stage:'')).slice(0,500),details,...(stage==='COLLSCAN'?{warning:'scan' as const}:stage==='SORT'||stage==='$sort'?{warning:'sort' as const}:{})})
  for(const [k,child] of Object.entries(o)){
   if(nodes.length>=300){truncated=true;break}
   if(structural.has(k)||k.startsWith('$')||k.endsWith('Stage')||k.endsWith('Stages'))walk(child,k,id,depth+1)
   else if(key==='shards'&&child&&typeof child==='object')walk(child,k,id,depth+1)
  }
 }
 walk(value,'EXPLAIN')
 if(!nodes.length||nodes.length===1)truncated=true
 return {kind:'mongodb',native,nodes,truncated}
}
