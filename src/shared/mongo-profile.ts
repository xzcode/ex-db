import {safeMongoGridField} from './mongo-grid-draft'
import type {ServerColumnProfile} from './server-profile'
const numeric=['int','long','double','decimal']
const scalar=['int','long','double','decimal','bool','date','objectId','timestamp','minKey','maxKey']
const eq=(a:unknown,b:unknown)=>({$eq:[a,b]})
const sum=(predicate:unknown)=>({$sum:{$cond:[predicate,1,0]}})
const groupValue=()=>({$group:{_id:{type:'$kind',value:'$value'},count:{$sum:1}}})
export function mongoProfilePipeline(field:string,filter:Record<string,unknown>):Record<string,unknown>[]{
 if(typeof field!=='string'||!safeMongoGridField(field))throw Error('INVALID_INPUT: 当前字段不支持全表分析')
 const expr='$'+field
 return [
  {$match:filter},
  {$project:{_id:0,kind:{$type:expr},value:{$ifNull:[expr,null]}}},
  {$project:{kind:1,value:1,eligible:{$cond:[eq('$kind','string'),{$lte:[{$strLenBytes:'$value'},4096]},{$in:['$kind',scalar]}]}}},
  {$facet:{
   quality:[{$group:{_id:null,total:{$sum:1},nulls:sum(eq('$kind','null')),missing:sum(eq('$kind','missing')),empty:sum({$and:[eq('$kind','string'),eq('$value','')]}),eligible:sum('$eligible')}}],
   types:[{$group:{_id:'$kind',count:{$sum:1}}},{$sort:{count:-1,_id:1}}],
   distinct:[{$match:{eligible:true}},groupValue(),{$group:{_id:null,distinct:{$sum:1},unique:sum(eq('$count',1))}}],
   frequencies:[{$match:{eligible:true}},groupValue(),{$sort:{count:-1,'_id.type':1,'_id.value':1}},{$limit:30}],
   numeric:[{$match:{kind:{$in:numeric}}},{$group:{_id:null,count:{$sum:1},min:{$min:'$value'},max:{$max:'$value'},average:{$avg:'$value'},stddev:{$stdDevPop:'$value'}}}]
  }}
 ]
}
const invalid=()=>Error('INVALID_INPUT: 数据分析结果不完整')
function count(value:unknown):bigint{
 const s=typeof value==='number'&&Number.isSafeInteger(value)?String(value):typeof value==='string'?value:value&&typeof value==='object'?String((value as any).$numberLong??(value as any).$numberInt??''):''
 if(!/^\d+$/.test(s))throw invalid()
 return BigInt(s)
}
function label(value:unknown):string{
 if(typeof value==='string')return value.slice(0,240)
 if(value&&typeof value==='object'){
  const v=value as Record<string,unknown>
  for(const key of ['$numberInt','$numberLong','$numberDouble','$numberDecimal','$oid'])if(typeof v[key]==='string')return String(v[key]).slice(0,240)
 }
 return String(JSON.stringify(value)??'').slice(0,240)
}
export function readMongoServerProfile(field:string,text:string):ServerColumnProfile{
 const doc=JSON.parse(text),array=(name:string)=>{if(!Array.isArray(doc?.[name]))throw invalid();return doc[name] as any[]}
 const q=array('quality')[0],d=array('distinct')[0],n=array('numeric')[0]
 const total=q?count(q.total):0n,nulls=q?count(q.nulls):0n,missing=q?count(q.missing):0n,empty=q?count(q.empty):0n,eligible=q?count(q.eligible):0n
 const nonNull=total-nulls-missing,distinct=d?count(d.distinct):0n,unique=d?count(d.unique):0n
 const types=array('types').map(v=>({type:String(v._id),count:count(v.count).toString()}))
 const frequencies=array('frequencies').map(v=>({label:label(v._id?.value),type:String(v._id?.type),count:count(v.count).toString()}))
 const sumCounts=(a:{count:string}[])=>a.reduce((sum,v)=>sum+BigInt(v.count),0n)
 if(n&&count(n.count)>nonNull||nonNull<0n||eligible>nonNull||empty>nonNull||distinct>eligible||unique>distinct||sumCounts(frequencies)>eligible||sumCounts(types)!==total||frequencies.length>30)throw invalid()
 return {field,type:'BSON',rows:String(total),nonNull:String(nonNull),nulls:String(nulls),missing:String(missing),empty:String(empty),distinct:String(distinct),unique:String(unique),excluded:String(nonNull-eligible),typeCounts:types,frequencies,other:String(eligible-sumCounts(frequencies)),...(n?{numericCount:String(count(n.count)),...(n.min!=null?{min:label(n.min)}:{}),...(n.max!=null?{max:label(n.max)}:{}),...(n.average!=null?{average:label(n.average)}:{}),...(n.stddev!=null?{stddev:label(n.stddev)}:{})}:{})}
}
