import {validateManagedCollection} from './database-admin'
export type GridFsTransferRequest={direction:'upload'|'download';database:string;entity:string;baseline?:string}
const invalid=()=>Error('GRIDFS: 文件或存储桶参数无效')
/** Catalog nodes retain the .files entity for workspace compatibility. */
export function gridFsBucket(entity:unknown){
 if(typeof entity!=='string'||!entity.endsWith('.files'))throw invalid()
 const name=entity.slice(0,-6)
 validateManagedCollection(name)
 if(name.length>190)throw invalid()
 return name
}
export function normalizeGridFsTransfer(input:unknown):GridFsTransferRequest{
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const value=input as GridFsTransferRequest
 if(Object.keys(value).some(k=>!['direction','database','entity','baseline'].includes(k))||!['upload','download'].includes(value.direction)||typeof value.database!=='string'||!value.database||value.database.length>200||value.database.includes('\0'))throw invalid()
 gridFsBucket(value.entity)
 if(value.direction==='download'&&(typeof value.baseline!=='string'||!value.baseline||value.baseline.length>512*1024)||value.direction==='upload'&&value.baseline!==undefined)throw invalid()
 return {direction:value.direction,database:value.database,entity:value.entity,...(value.baseline===undefined?{}:{baseline:value.baseline})}
}
export function gridFsSearch(value:unknown){
 if(value===undefined)return ''
 if(typeof value!=='string'||value.length>200||value.includes('\0'))throw invalid()
 return value
}
/** Keep local paths entirely in the main process. Never use a stored remote
 * filename as a directory or as an executable command. */
export function gridFsSuggestedName(value:unknown){
 if(typeof value!=='string')return 'gridfs-file'
 const name=value.split(/[\\/]/).at(-1)?.replace(/[<>:"|?*\u0000-\u001f\u007f]/g,'_').replace(/[. ]+$/,'').slice(0,180)
 return !name||name==='.'||name==='..'||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)?'gridfs-file':name
}
export function gridFsLength(value:unknown):number|undefined{
 if(typeof value==='number')return Number.isSafeInteger(value)&&value>=0?value:undefined
 if(value&&typeof value==='object'&&!Array.isArray(value)){
  const e=Object.entries(value)
  if(e.length===1&&['$numberInt','$numberLong','$numberDouble'].includes(e[0]![0])&&typeof e[0]![1]==='string'&&/^\d+(?:\.0+)?$/.test(e[0]![1]))return gridFsLength(Number(e[0]![1]))
 }
}
export function gridFsMetadata(text:string){
 let value:Record<string,unknown>
 try{value=JSON.parse(text)}catch{throw invalid()}
 if(!value||typeof value!=='object'||Array.isArray(value)||!Object.hasOwn(value,'_id')||typeof value.filename!=='string')throw invalid()
 return {name:value.filename,length:gridFsLength(value.length),id:JSON.stringify(value._id)}
}
