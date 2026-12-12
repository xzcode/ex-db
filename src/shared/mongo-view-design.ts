import {validateManagedCollection} from './database-admin'
import {splitPipeline,buildPipeline} from './mongo-pipeline-designer'
import {indexObjectEntries} from './mongo-index-design'
import {compileMongoScript} from './mongo-query-script'

export interface MongoViewDraft{source:string;pipeline:string;collation:string}
export interface MongoViewSnapshot{database:string;entity:string;definition:MongoViewDraft;revision:string;editable:boolean;raw:string}
const invalid=()=>Error('MONGO_VIEW: 视图定义无效')
export function normalizeMongoView(entity:string,draft:MongoViewDraft):MongoViewDraft{
 if(!draft||typeof draft!=='object'||Array.isArray(draft)||Object.keys(draft).some(k=>!['source','pipeline','collation'].includes(k)))throw invalid()
 const source=validateManagedCollection(draft.source)
 if(source===entity||typeof draft.pipeline!=='string'||typeof draft.collation!=='string')throw invalid()
 const stages=splitPipeline(draft.pipeline)
 // A persistent view is not a metadata query. The server additionally validates
 // all stage-specific restrictions and dependency cycles.
 const unsupported=new Set(['$collStats','$indexStats','$documents','$search','$searchMeta','$vectorSearch'])
 function walk(value:unknown){
  if(!value||typeof value!=='object')return
  if(Array.isArray(value)){value.forEach(walk);return}
  for(const [key,child] of Object.entries(value)){if(unsupported.has(key))throw invalid();walk(child)}
 }
 walk(JSON.parse(draft.pipeline))
 const collation=draft.collation.trim()||'{"locale":"simple"}'
 const entries=new Map(indexObjectEntries(collation))
 if(!entries.has('locale')||typeof JSON.parse(entries.get('locale')!)!=='string'||!JSON.parse(entries.get('locale')!))throw invalid()
 const normalized=buildPipeline(stages)
 return {source,pipeline:normalized,collation}
}
export function mongoViewCommand(entity:string,definition:MongoViewDraft,editing:boolean){
 const draft=normalizeMongoView(entity,definition)
 // Keep original numeric tokens and canonical BSON wrappers in the review.
 return '{'+JSON.stringify(editing?'collMod':'create')+':'+JSON.stringify(entity)+',"viewOn":'+JSON.stringify(draft.source)+',"pipeline":'+draft.pipeline+(editing?'':',"collation":'+draft.collation)+'}'
}
export function mongoViewChanged(baseline:MongoViewSnapshot,draft:MongoViewDraft){
 const old=normalizeMongoView(baseline.entity,baseline.definition),next=normalizeMongoView(baseline.entity,draft)
 if(JSON.stringify(JSON.parse(old.collation))!==JSON.stringify(JSON.parse(next.collation)))throw Error('MONGO_VIEW: 已有视图的排序规则不可修改')
 const canonical=(pipeline:string)=>{const {operation}=compileMongoScript('db.fixture.aggregate('+pipeline+')','fixture');if(operation.action!=='mongo.aggregate')throw invalid();return operation.pipeline}
 return old.source!==next.source||canonical(old.pipeline)!==canonical(next.pipeline)
}
