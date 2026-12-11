import {parse} from 'acorn'

export const mongoIndexTypes=['1','-1','text','hashed','2d','2dsphere'] as const
export type MongoIndexType=typeof mongoIndexTypes[number]
export type IndexFlag=''|'true'|'false'
export interface MongoIndexDraft{fields:{name:string;direction:MongoIndexType}[];name:string;unique:IndexFlag;sparse:IndexFlag;hidden:IndexFlag;ttl:string;partial:string;collation:string}
export interface MongoIndexChanges{hidden?:boolean;expireAfterSeconds?:number}
const invalid=()=>Error('INVALID_INDEX: 索引定义或选项无效')
type Ast={type:string;start:number;end:number;value?:unknown;key?:Ast;argument?:Ast;properties?:Ast[];elements?:Ast[]}
const unsafe=new Set(['__proto__','constructor','prototype','$where','$function','$accumulator','$code','$out','$merge'])
/** Keep source order and exact EJSON values. Reject duplicate keys and unsafe
 * raw integers rather than silently changing the index or filter. */
export function indexObjectEntries(text:string):[string,string][]{
 if(typeof text!=='string'||text.length>200000)throw invalid()
 try{
  const object:unknown=JSON.parse(text)
  if(!object||typeof object!=='object'||Array.isArray(object))throw invalid()
  const ast=parse('('+text+')',{ecmaVersion:2022}) as unknown as {body:{expression?:Ast}[]}
  const root=ast.body[0]?.expression
  if(root?.type!=='ObjectExpression')throw invalid()
  let nodes=0
  function visit(node:Ast,depth=0){
   if(++nodes>20000||depth>64)throw invalid()
   if(node.type==='ObjectExpression'){
    const seen=new Set<string>()
    for(const property of node.properties||[]){
     const name=property.key?.value
     if(typeof name!=='string'||seen.has(name)||unsafe.has(name)||name.includes('\0'))throw invalid()
     seen.add(name)
     visit(property.value as Ast,depth+1)
    }
   }else if(node.type==='ArrayExpression'){for(const child of node.elements||[])visit(child,depth+1)}
   else if(node.type==='Literal'||node.type==='UnaryExpression'){
    const value=node.type==='UnaryExpression'?-(node.argument?.value as number):node.value
    if(typeof value==='number'&&(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)))throw invalid()
   }else throw invalid()
  }
  visit(root)
  return (root.properties||[]).map(p=>{const v=p.value as Ast;return [p.key!.value as string,text.slice(v.start-1,v.end-1)]})
 }catch{throw invalid()}
}
export function indexNumber(value:unknown):number|undefined{
 if(typeof value==='number')return Number.isSafeInteger(value)?value:undefined
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  const entries=Object.entries(value)
  if(entries.length===1&&['$numberInt','$numberLong','$numberDouble'].includes(entries[0]![0])&&typeof entries[0]![1]==='string'&&/^-?\d+(?:\.0+)?$/.test(entries[0]![1])){const n=Number(entries[0]![1]);return Number.isSafeInteger(n)?n:undefined}
 }
}
const nameOk=(name:string)=>typeof name==='string'&&name.length>0&&name.length<=200&&!name.includes('\0')&&!unsafe.has(name)
const ttlValue=(value:unknown)=>{const n=indexNumber(value);if(n===undefined||n<0||n>2147483647)throw Error('INVALID_INDEX: TTL 秒数无效');return n}
const flags=['unique','sparse','hidden'] as const
export function parseIndexDraft(keys:string,options:string):MongoIndexDraft{
 const fields=indexObjectEntries(keys).map(([name,text])=>{
  const v=JSON.parse(text),direction=(typeof v==='string'?v:String(indexNumber(v))) as MongoIndexType
  if(!nameOk(name)||!mongoIndexTypes.includes(direction))throw invalid()
  return {name,direction}
 })
 if(!fields.length||fields.length>32)throw invalid()
 const draft:MongoIndexDraft={fields,name:'',unique:'',sparse:'',hidden:'',ttl:'',partial:'',collation:''}
 for(const [key,text] of indexObjectEntries(options.trim()||'{}')){
  const v=JSON.parse(text)
  if(key==='name'){if(!nameOk(v))throw invalid();draft.name=v}
  else if(flags.includes(key as typeof flags[number])){if(typeof v!=='boolean')throw invalid();draft[key as typeof flags[number]]=String(v) as IndexFlag}
  else if(key==='expireAfterSeconds')draft.ttl=String(ttlValue(v))
  else if(key==='partialFilterExpression'||key==='collation'){indexObjectEntries(text);draft[key==='collation'?'collation':'partial']=text}
  else throw invalid()
 }
 checkIndexDraft(draft)
 return draft
}
export function checkIndexDraft(draft:MongoIndexDraft){
 const fields=draft.fields
 if(!fields.length||fields.length>32||new Set(fields.map(f=>f.name)).size!==fields.length||fields.some(f=>!nameOk(f.name)||!mongoIndexTypes.includes(f.direction)))throw invalid()
 if(draft.name&&!nameOk(draft.name)||flags.some(k=>!['','true','false'].includes(draft[k])))throw invalid()
 if(draft.partial.trim()&&draft.sparse==='true')throw Error('INVALID_INDEX: 稀疏索引不能与部分索引同时启用')
 if(draft.unique==='true'&&fields.some(f=>f.direction==='hashed'))throw Error('INVALID_INDEX: 哈希索引不支持唯一约束')
 if(draft.ttl!==''){
  if(!/^\d+$/.test(draft.ttl))throw Error('INVALID_INDEX: TTL 秒数无效')
  ttlValue(Number(draft.ttl))
  if(fields.length!==1||!['1','-1'].includes(fields[0]!.direction)||fields[0]!.name==='_id')throw Error('INVALID_INDEX: TTL 需要单个普通非 _id 索引字段')
 }
 if(draft.partial.trim())indexObjectEntries(draft.partial)
 if(draft.collation.trim())indexObjectEntries(draft.collation)
}
export function buildIndexDraft(draft:MongoIndexDraft):{keys:string;options:string}{
 checkIndexDraft(draft)
 const keys='{'+draft.fields.map(f=>JSON.stringify(f.name)+':'+(['1','-1'].includes(f.direction)?f.direction:JSON.stringify(f.direction))).join(',')+'}'
 const opts:string[]=[]
 if(draft.name)opts.push('"name":'+JSON.stringify(draft.name))
 for(const k of flags)if(draft[k])opts.push(JSON.stringify(k)+':'+draft[k])
 if(draft.ttl!=='')opts.push('"expireAfterSeconds":'+Number(draft.ttl))
 if(draft.partial.trim())opts.push('"partialFilterExpression":'+draft.partial.trim())
 if(draft.collation.trim())opts.push('"collation":'+draft.collation.trim())
 return {keys,options:'{'+opts.join(',')+'}'}
}
/** Patch one collation attribute without round-tripping other raw values. */
export function patchIndexObject(text:string,key:string,value:string|undefined){
 const entries=indexObjectEntries(text.trim()||'{}')
 const next=entries.filter(([name])=>name!==key)
 if(value!==undefined)next.push([key,value])
 const result='{'+next.map(([name,raw])=>JSON.stringify(name)+':'+raw).join(',')+'}'
 indexObjectEntries(result)
 return result
}
export function readIndexBaseline(text:string){
 const entries=new Map(indexObjectEntries(text)),data=JSON.parse(text)
 if(!nameOk(data.name)||data.name==='*'||data.name==='_id_'||!entries.has('key'))throw invalid()
 const keys=indexObjectEntries(entries.get('key')!)
 if(!keys.length||keys.length===1&&keys[0]![0]==='_id')throw invalid()
 if(data.hidden!==undefined&&typeof data.hidden!=='boolean')throw invalid()
 const ttl=data.expireAfterSeconds===undefined?undefined:indexNumber(data.expireAfterSeconds)
 return {name:data.name as string,hidden:data.hidden===true,ttl:ttl!==undefined&&ttl>=0&&ttl<=2147483647?ttl:undefined}
}
export function indexAlterChanges(baseline:string,changes:MongoIndexChanges):MongoIndexChanges{
 const old=readIndexBaseline(baseline)
 if(!changes||typeof changes!=='object'||Array.isArray(changes)||Object.keys(changes).some(k=>!['hidden','expireAfterSeconds'].includes(k)))throw invalid()
 const out:MongoIndexChanges={}
 if(changes.hidden!==undefined){if(typeof changes.hidden!=='boolean')throw invalid();if(changes.hidden!==old.hidden)out.hidden=changes.hidden}
 if(changes.expireAfterSeconds!==undefined){
  if(typeof changes.expireAfterSeconds!=='number'||old.ttl===undefined)throw invalid()
  const n=ttlValue(changes.expireAfterSeconds)
  if(n!==old.ttl)out.expireAfterSeconds=n
 }
 if(!Object.keys(out).length)throw Error('INVALID_INDEX: 索引属性没有变化')
 return out
}
