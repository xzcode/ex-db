import type {OperationResult,RedisValueType} from './types'
import {redisTranscode,type RedisByteEncoding} from './redis-binary'
import {redisMemberDefinition,type RedisDesignRow,type RedisMemberEdit} from './redis-design'
export type RedisMemberKind=Exclude<RedisValueType,'string'>
const invalid=()=>Error('REDIS_MEMBER_EDITOR: 成员原值不可用，请刷新后重试')
export const emptyRedisMember=():RedisDesignRow=>({field:'',value:'',score:'0'})
export function editableRedisMember(data:OperationResult|undefined,index:number){
 return !!data&&Number.isInteger(index)&&index>=0&&!!data.redisBinary?.rows[index]&&!data.redisBinary.rowTruncated.includes(index)
}
export function redisMemberRow(data:OperationResult,index:number,encoding:RedisByteEncoding):RedisDesignRow{
 if(!editableRedisMember(data,index)||data.redisType==='stream'||data.redisType==='string')throw invalid()
 const original=data.redisBinary!.rows[index]!
 const decode=(v:string)=>redisTranscode(v,'base64',encoding)
 return {field:original.field===undefined?'':decode(original.field),value:decode(original.value??original.member??''),score:original.score??'0'}
}
/** Build from exact native bytes, never from lossy display cells. */
export function redisNativeMemberEdit(key:string,data:OperationResult,kind:RedisMemberKind,mode:RedisMemberEdit['mode'],row:RedisDesignRow,encoding:RedisByteEncoding,index:number,position:RedisMemberEdit['position']='append',rows?:RedisDesignRow[]):RedisMemberEdit{
 if(data.redisType!==kind)throw invalid()
 const needsOriginal=mode!=='add'||kind==='list'&&(position==='before'||position==='after')
 if(needsOriginal&&!editableRedisMember(data,index)||needsOriginal&&kind==='list'&&(!Number.isSafeInteger(data.length)||data.length!<0))throw invalid()
 const original=needsOriginal?data.redisBinary!.rows[index]:undefined
 const edit:RedisMemberEdit={key,type:kind,mode,row:{...row},encoding,originalEncoding:'base64',rename:kind==='hash'||kind==='zset',position,...(kind==='list'&&data.length!==undefined?{expectedLength:data.length}:{}),...(kind==='stream'&&mode==='add'&&rows?{rows:rows.map(r=>({...r}))}:{}),...(original?{original:{...original}}:{})}
 redisMemberDefinition(edit)
 return edit
}
export function redisStreamFields(data:OperationResult,index:number,encoding:RedisByteEncoding):{field:string;value:string}[]{
 if(data.redisType!=='stream'||!editableRedisMember(data,index))throw invalid()
 let parts:unknown
 try{parts=JSON.parse(data.redisBinary!.rows[index]!.fields)}catch{throw invalid()}
 if(!Array.isArray(parts)||!parts.length||parts.length%2||parts.some(x=>typeof x!=='string'))throw invalid()
 const rows:{field:string;value:string}[]=[]
 for(let i=0;i<parts.length;i+=2)rows.push({field:redisTranscode(parts[i],'base64',encoding),value:redisTranscode(parts[i+1],'base64',encoding)})
 return rows
}
