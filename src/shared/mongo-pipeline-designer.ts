import {parse} from 'acorn'
import {compileMongoScript} from './mongo-query-script'

import {mongoReadStages} from './mongo-read-stages'
export {mongoReadStages} from './mongo-read-stages'
const allowed=new Set<string>(mongoReadStages)
const forbidden=new Set(['$out','$merge','$where','$function','$accumulator','$code','__proto__','constructor','prototype'])
const invalid=()=>Error('MONGO_PIPELINE: 管道阶段或 Extended JSON 无效')
export interface PipelineStageDraft {text:string;enabled:boolean}
export const pipelineTemplates:Readonly<Record<string,string>>={
 '$match':'{}','$project':'{"_id":1}','$sort':'{"_id":1}','$limit':'10','$skip':'0','$group':'{"_id":null,"count":{"$sum":1}}','$count':'"count"','$set':'{}','$addFields':'{}','$unset':'"field"','$unwind':'"$field"','$lookup':'{"from":"collection","localField":"field","foreignField":"field","as":"matches"}','$sample':'{"size":10}','$sortByCount':'"$field"','$facet':'{"results":[{"$limit":10}]}','$replaceRoot':'{"newRoot":"$$ROOT"}','$replaceWith':'"$$ROOT"','$indexStats':'{}','$collStats':'{"count":{}}'
}
export function newPipelineStage(operator:string):PipelineStageDraft{
 if(!allowed.has(operator))throw invalid()
 return {text:'{'+JSON.stringify(operator)+':'+(pipelineTemplates[operator]??'{}')+'}',enabled:true}
}
function validateValue(value:unknown){
 let nodes=0
 function walk(v:unknown,depth:number){
  if(++nodes>20000||depth>64)throw invalid()
  if(!v||typeof v!=='object')return
  if(Array.isArray(v)){for(const item of v)walk(item,depth+1);return}
  for(const [key,item] of Object.entries(v)){
   if(forbidden.has(key))throw invalid()
   walk(item,depth+1)
  }
 }
 walk(value,0)
}
/** Split strict JSON using AST source ranges, not JSON.stringify(parsed).
 * Canonical BSON wrappers and numeric spelling survive unchanged. */
export function splitPipeline(text:string):PipelineStageDraft[]{
 if(typeof text!=='string'||text.length>90000)throw invalid()
 try{
  const data:unknown=JSON.parse(text)
  if(!Array.isArray(data)||data.length>100)throw invalid()
  validateValue(data)
  const ast=parse('('+text+')',{ecmaVersion:2022}) as unknown as {body:{expression?:{type:string;elements:{start:number;end:number;type:string}[]}}[]}
  const array=ast.body[0]?.expression
  if(array?.type!=='ArrayExpression'||array.elements.length!==data.length)throw invalid()
  // The existing script compiler checks duplicate keys and unsafe numeric tokens.
  compileMongoScript('db.fixture.aggregate('+text+')','fixture')
  return array.elements.map((element,i)=>{
   const stage=data[i]
   if(element.type!=='ObjectExpression'||!stage||typeof stage!=='object'||Array.isArray(stage)||Object.keys(stage).length!==1||!allowed.has(Object.keys(stage)[0]!))throw invalid()
   return {text:text.slice(element.start-1,element.end-1),enabled:true}
  })
 }catch{throw invalid()}
}
export function pipelineStageName(text:string):string{
 try{const stage=splitPipeline('['+text+']')[0];return stage?Object.keys(JSON.parse(stage.text))[0]||'—':'—'}catch{return '—'}
}
export function buildPipeline(stages:readonly PipelineStageDraft[],through?:number):string{
 if(!Array.isArray(stages)||stages.length>100||through!==undefined&&(!Number.isInteger(through)||through<0||through>=stages.length))throw invalid()
 // Validate every enabled stage individually: no injected extra stage or
 // duplicate object keys. Disabled local drafts are deliberately omitted.
 const active=stages.slice(0,through===undefined?stages.length:through+1).filter(s=>s.enabled)
 for(const item of active)if(splitPipeline('['+item.text+']').length!==1)throw invalid()
 const text='[\n'+active.map(s=>s.text.trim()).join(',\n')+'\n]'
 splitPipeline(text)
 return text
}
export function pipelineScript(entity:string,pipeline:string):string{
 if(typeof entity!=='string'||!entity||entity.length>200||entity.includes('\0'))throw invalid()
 splitPipeline(pipeline)
 return 'db.getCollection('+JSON.stringify(entity)+').aggregate('+pipeline+')'
}
export function openPipelineScript(script:string,database:string){
 const {operation}=compileMongoScript(script,database)
 if(operation.action!=='mongo.aggregate')throw Error('MONGO_PIPELINE: 请选择一条 aggregate 查询')
 return {entity:operation.entity,pipeline:operation.pipeline,stages:splitPipeline(operation.pipeline)}
}
