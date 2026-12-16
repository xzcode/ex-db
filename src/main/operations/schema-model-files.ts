import {schemaModelError} from '../../shared/schema-model'

export const SCHEMA_MODEL_PNG_MAX_BYTES=16*1024*1024
export const SCHEMA_MODEL_PNG_MAX_PIXELS=32*1024*1024
/** Bound dimensions before handing an image to the native decoder. The main
 * process decodes and re-encodes the PNG after this envelope check. */
export function schemaModelPng(value:unknown):Buffer{
 if(typeof value!=='string'||!value||value.length>Math.ceil(SCHEMA_MODEL_PNG_MAX_BYTES/3)*4||value.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(value))throw schemaModelError('PNG 文件无效或超过 16 MiB')
 const bytes=Buffer.from(value,'base64')
 if(bytes.length>SCHEMA_MODEL_PNG_MAX_BYTES||bytes.length<45||bytes.toString('base64')!==value||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR')throw schemaModelError('PNG 文件无效或超过 16 MiB')
 const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20)
 if(!width||!height||width>16000||height>16000||width*height>SCHEMA_MODEL_PNG_MAX_PIXELS)throw schemaModelError('PNG 图片尺寸过大，请缩小模型或导出 SVG')
 return bytes
}
export function schemaModelFilename(value:string){return value.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g,'_').replace(/[. ]+$/,'').slice(0,100)||'database-model'}
