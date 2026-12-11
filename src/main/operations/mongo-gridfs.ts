import {BSON,GridFSBucket,type Db,type Document,type MongoClient,type ObjectId} from 'mongodb'
import {open,lstat,mkdtemp,rm,type FileHandle} from 'node:fs/promises'
import {basename,dirname,join} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {Readable,Transform} from 'node:stream'
import {gridFsBucket,gridFsLength,gridFsMetadata,gridFsSearch,normalizeGridFsTransfer,type GridFsTransferRequest} from '../../shared/mongo-gridfs'
import {validateDatabaseName} from '../../shared/database-admin'
import {boundedText,checkAborted,MAX_VALUE_BYTES,resourceName,TIMEOUT_MS,type OperationContext,requireWrite} from './common'
import {publishNewFile} from './publish-file'
export interface GridFsFileStamp{dev:number;ino:number;size:number;mtimeMs:number}
export interface GridFsTransferOptions{expected?:GridFsFileStamp;onBytes:(bytes:number)=>void;beforeWrite:()=>void}
const invalid=()=>Error('GRIDFS: 文件或存储桶参数无效')
const sameFile=(a:GridFsFileStamp,b:GridFsFileStamp)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs
/** Existing bucket only. Both physical collections must actually exist. */
export async function verifiedGridFs(client:MongoClient,database:string,entity:string,signal?:AbortSignal){
 const bucketName=gridFsBucket(entity),db=client.db(resourceName(database,'数据库'))
 const rows=await db.listCollections({name:{$in:[bucketName+'.files',bucketName+'.chunks']}},{nameOnly:false,timeoutMS:TIMEOUT_MS,signal}).toArray()
 if(rows.length!==2||rows.some(row=>row.type!=='collection'||row.options?.timeseries||row.options?.capped||row.options?.encryptedFields||row.options?.clusteredIndex))throw Error('GRIDFS: 存储桶不存在或不受支持')
 return {db,bucketName,bucket:new GridFSBucket(db,{bucketName}),files:db.collection(bucketName+'.files')}
}
export function gridFsFileFilter(search:unknown):Document{
 const value=gridFsSearch(search)
 return value?{filename:{$regex:value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}}:{}
}
/** Support ordinary scalar GridFS IDs, not document-valued IDs that can be
 * interpreted as query operators by the driver's native bucket methods. */
function parseBaseline(text:unknown){
 const raw=boundedText(text,'GridFS 元数据',MAX_VALUE_BYTES)
 const metadata=gridFsMetadata(raw)
 const doc=BSON.EJSON.parse(raw,{relaxed:false}) as Document
 const id=doc._id
 if(!(id instanceof BSON.ObjectId)&&typeof id!=='string'&&!(id instanceof BSON.Long)&&!(id instanceof BSON.Int32)&&!(id instanceof BSON.Double))throw Error('GRIDFS: 不支持此文件 ID 类型')
 if(typeof id==='string'&&(!id.length||id.length>512||id.includes('\0'))||id instanceof BSON.Double&&!Number.isFinite(id.value))throw invalid()
 return {raw,id:id as ObjectId,metadata}
}
export async function reviewedGridFsFile(db:Db,bucketName:string,baseline:unknown,signal?:AbortSignal){
 const input=parseBaseline(baseline)
 const raw=await db.collection(bucketName+'.files').findOne({_id:{$eq:input.id}},{raw:true,timeoutMS:TIMEOUT_MS,signal})
 if(!(raw instanceof Uint8Array))throw Error('EDIT_CONFLICT: GridFS 文件已变更，请刷新后重试')
 if(raw.byteLength>MAX_VALUE_BYTES)throw invalid()
 const exact=BSON.EJSON.stringify(BSON.deserialize(raw,{promoteValues:false,promoteLongs:false,bsonRegExp:true}),{relaxed:false})
 if(exact!==input.raw)throw Error('EDIT_CONFLICT: GridFS 文件已变更，请刷新后重试')
 return input
}
export async function deleteGridFs(client:MongoClient,database:string,entity:string,baseline:string,context:OperationContext){
 requireWrite(context);validateDatabaseName('mongodb',database)
 const {db,bucketName,bucket}=await verifiedGridFs(client,database,entity,context.signal)
 const {id}=await reviewedGridFsFile(db,bucketName,baseline,context.signal)
 checkAborted(context.signal!)
 try{await bucket.delete(id)}catch{throw Error('GRIDFS: 删除结果不确定，请刷新后核对文件及数据块')}
}
export async function transferGridFs(client:MongoClient,input:GridFsTransferRequest,path:string,context:OperationContext,options:GridFsTransferOptions):Promise<{bytes:number}>{
 const request=normalizeGridFsTransfer(input),signal=context.signal
 if(request.direction==='upload'){requireWrite(context);validateDatabaseName('mongodb',request.database)}
 const {db,bucketName,bucket}=await verifiedGridFs(client,request.database,request.entity,signal)
 checkAborted(signal!)
 if(request.direction==='upload'){
  const file=await open(path,'r')
  let bytes=0,stream:ReturnType<typeof bucket.openUploadStream>|undefined
  try{
   const stamp=await file.stat()
   if(!stamp.isFile()||!Number.isSafeInteger(stamp.size)||!options.expected||!sameFile(stamp,options.expected))throw Error('GRIDFS: 本地文件已变更，请重新选择')
   const id=new BSON.ObjectId()
   options.beforeWrite()
   stream=bucket.openUploadStreamWithId(id,basename(path))
   // The generator validates the source again before the driver finalizes
   // its files document. Buffer usage is independent of file size.
   const source=async function*(){
    for await(const chunk of file.createReadStream({autoClose:false,highWaterMark:128*1024})){
     checkAborted(signal!);bytes+=chunk.length
     if(bytes>stamp.size)throw Error('GRIDFS: 本地文件已变更，请重新选择')
     yield chunk;options.onBytes(bytes)
    }
    if(bytes!==stamp.size||!sameFile(await file.stat(),stamp))throw Error('GRIDFS: 本地文件已变更，请重新选择')
   }
   try{await pipeline(Readable.from(source()),stream,{signal})}
   catch(e){
    // abort() is best-effort: in-flight writes/finalization may have
    // reached the server. Report uncertain rather than claiming rollback.
    await stream.abort().catch(()=>{})
    throw e
   }
   return {bytes}
  }finally{await file.close()}
 }
 const selected=await reviewedGridFsFile(db,bucketName,request.baseline,signal)
 const length=selected.metadata.length
 if(length===undefined)throw invalid()
 try{await lstat(path);throw Error('OUTPUT_EXISTS: 目标文件已存在，不会覆盖')}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
 const dir=await mkdtemp(join(dirname(path),'.dbex-gridfs-')),staged=join(dir,'data')
 let bytes=0,file:FileHandle|undefined
 try{
  file=await open(staged,'wx',0o600)
  const source=bucket.openDownloadStream(selected.id)
  const counter=new Transform({transform(chunk,_encoding,callback){bytes+=chunk.length;if(bytes>length){callback(invalid());return}options.onBytes(bytes);callback(null,chunk)}})
  try{await pipeline(source,counter,file.createWriteStream(),{signal})}catch(e){await source.abort().catch(()=>{});throw e}
  if(bytes!==length)throw Error('GRIDFS: 文件长度不一致')
  await reviewedGridFsFile(db,bucketName,request.baseline,signal)
  await publishNewFile(staged,path,signal,true)
  return {bytes}
 }finally{await file?.close().catch(()=>{});await rm(dir,{recursive:true,force:true})}
}
