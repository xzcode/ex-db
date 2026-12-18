import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {mkdtemp,writeFile,readFile,stat,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {MongoClient,BSON,GridFSBucket} from 'mongodb'
import {gridFsBucket,gridFsMetadata,gridFsLength,gridFsSuggestedName,normalizeGridFsTransfer} from '../src/shared/mongo-gridfs'
import {gridFsFileFilter,transferGridFs,verifiedGridFs} from '../src/main/operations/mongo-gridfs'
import {MongoOperations} from '../src/main/operations/mongodb'
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
test('B5 GridFS validates paired bucket names, native file selection and literal search',()=>{
 assert.equal(gridFsBucket('archive.v1.files'),'archive.v1')
 for(const name of ['fs.chunks','files','.files','system.views.files','foo$bar.files'])assert.throws(()=>gridFsBucket(name))
 assert.throws(()=>normalizeGridFsTransfer({direction:'upload',database:'app',entity:'fs.files',path:'/tmp/example'}),/GRIDFS/)
 assert.throws(()=>normalizeGridFsTransfer({direction:'download',database:'app',entity:'fs.files'}),/GRIDFS/)
 assert.deepEqual(gridFsFileFilter('a.b[1]'),{filename:{$regex:'a\\.b\\[1\\]',$options:'i'}})
 assert.throws(()=>gridFsFileFilter({$ne:null}),/GRIDFS/)
 assert.equal(gridFsSuggestedName('../a\\b.txt'),'b.txt')
 assert.equal(gridFsSuggestedName('CON'),'gridfs-file')
 assert.equal(gridFsLength({$numberLong:'9007199254740993'}),undefined)
 assert.equal(gridFsMetadata('{"_id":{"$oid":"507f1f77bcf86cd799439011"},"filename":"empty","length":{"$numberLong":"0"}}').length,0)
})
test('B5 real GridFS native multi-chunk upload, search, same-name download/delete and empty file support',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MONGODB_URI||'mongodb://127.0.0.1:27017'
 const authority=uri.replace(/^mongodb:\/\//,'').split('/')[0]?.split('@').at(-1)||''
 assert(authority.split(',').every(host=>/^127\.0\.0\.1:\d+$/.test(host)))
 const client=await new MongoClient(uri,{serverSelectionTimeoutMS:10000}).connect()
 const database='dbex_b5gridfs_'+randomUUID().replace(/-/g,'')
 const db=client.db(database),ops=new MongoOperations(client),dir=await mkdtemp(join(tmpdir(),'dbex-gridfs-test-'))
 const target={database,entity:'archive.files'},read={writable:false,confirmed:false},write={writable:true,confirmed:true}
 const upload={...target,direction:'upload' as const}
 const local=join(dir,'file[1].bin'),output=join(dir,'download.bin')
 const data=randomBytes(1024*1024+17)
 const uploadFile=async(path:string)=>{
  let progress=0,started=false
  const result=await transferGridFs(client,upload,path,write,{expected:await stat(path),onBytes:n=>{assert(n>=progress);progress=n},beforeWrite:()=>{started=true}})
  assert(started);assert.equal(result.bytes,progress)
  return result
 }
 const list=async(search='')=>ops.execute({action:'mongo.gridfsList',...target,search,limit:100},read)
 try{
  await db.createCollection('archive.files');await db.createCollection('archive.chunks')
  await db.createCollection('lone.files')
  await assert.rejects(verifiedGridFs(client,database,'lone.files'),/GRIDFS/)
  await writeFile(local,data)
  await assert.rejects(transferGridFs(client,upload,local,read,{expected:await stat(local),onBytes:()=>{},beforeWrite:()=>{}}),/READ_ONLY/)
  const stamp=await stat(local)
  await assert.rejects(transferGridFs(client,upload,local,write,{expected:{...stamp,size:stamp.size+1},onBytes:()=>{},beforeWrite:()=>{}}),/GRIDFS: 本地文件已变更/)
  await uploadFile(local);await uploadFile(local)
  let files=await list('[1]')
  assert.equal(files.rows.length,2)
  assert.equal((await list('file1')).rows.length,0)
  const page=await ops.execute({action:'mongo.gridfsList',...target,limit:1},read)
  assert.equal(page.nextOffset,1)
  const baseline=files.documents![0]!
  const id=BSON.EJSON.parse(baseline,{relaxed:false})._id
  assert.equal(await db.collection('archive.chunks').countDocuments({files_id:id}),5)
  let downloaded=0
  const download={...target,direction:'download' as const,baseline}
  assert.equal((await transferGridFs(client,download,output,read,{onBytes:n=>downloaded=n,beforeWrite:()=>{throw Error('write attempted')}})).bytes,data.length)
  assert.equal(downloaded,data.length);assert.equal(hash(await readFile(output)),hash(data))
  await assert.rejects(transferGridFs(client,download,output,read,{onBytes:()=>{},beforeWrite:()=>{}}),/OUTPUT_EXISTS/)
  assert.equal(hash(await readFile(output)),hash(data))
  const forged=JSON.stringify({...JSON.parse(baseline),filename:'changed'})
  await assert.rejects(transferGridFs(client,{...download,baseline:forged},join(dir,'forged.bin'),read,{onBytes:()=>{},beforeWrite:()=>{}}),/EDIT_CONFLICT/)
  await assert.rejects(ops.execute({action:'mongo.gridfsDelete',...target,baseline},read),/READ_ONLY/)
  await assert.rejects(ops.execute({action:'mongo.gridfsDelete',...target,baseline:forged},write),/EDIT_CONFLICT/)
  await ops.execute({action:'mongo.gridfsDelete',...target,baseline},write)
  assert.equal(await db.collection('archive.chunks').countDocuments({files_id:id}),0)
  assert.equal((await list('[1]')).rows.length,1)
  const empty=join(dir,'empty.bin');await writeFile(empty,'')
  assert.equal((await uploadFile(empty)).bytes,0)
  files=await list('empty')
  const emptyOutput=join(dir,'empty-download.bin')
  await transferGridFs(client,{...target,direction:'download',baseline:files.documents![0]!},emptyOutput,read,{onBytes:()=>{},beforeWrite:()=>{}})
  assert.equal((await stat(emptyOutput)).size,0)
  const aborted=new AbortController();aborted.abort()
  await assert.rejects(transferGridFs(client,{...download,baseline:(await list('[1]')).documents![0]!},join(dir,'cancel.bin'),{...read,signal:aborted.signal},{onBytes:()=>{},beforeWrite:()=>{}}))
  assert(!(await readdir(dir)).some(n=>n.startsWith('.dbex-gridfs-')||n==='cancel.bin'||n==='forged.bin'))
 }finally{await db.dropDatabase();await client.close();await rm(dir,{recursive:true,force:true})}
})
