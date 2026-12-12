import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import mysql from 'mysql2/promise'
import {SqliteOperations} from '../src/main/operations/sqlite'
import {MysqlOperations} from '../src/main/operations/mysql'
import {newSqlInsertFields,prepareSqlInsert} from '../src/shared/sql-insert-draft'
import {duplicateInsertDraft,duplicateNewDraft,prepareInsertBatch} from '../src/shared/grid-insert-batch'
import {validateSqlEditValue} from '../src/shared/sql-edit-validation'
import {gridPasteDrafts,markedGridText,validateGridDraftBatch} from '../src/shared/grid-paste'
import {recordGridDraft,stepGridDraft,type GridDraftJournal} from '../src/shared/grid-draft-journal'
import {newMongoInsertField} from '../src/shared/mongo-grid-draft'
import {prepareGridEdits,type CellDraft} from '../src/shared/grid-edit'
import {newBrowseFilter} from '../src/shared/browse-filter'
import type {OperationResult} from '../src/shared/types'
const read={writable:false,confirmed:false},write={writable:true,confirmed:true}
const structure:OperationResult={columns:['name','type'],rows:[
 {name:'id',type:'BIGINT UNSIGNED',key:'PRI',extra:'auto_increment',nullable:'false'},
 {name:'name',type:'VARCHAR(8)',nullable:'true'},
 {name:'price',type:'DECIMAL(20,5)',nullable:'false',hasDefault:'true',default:'1.0'},
 {name:'payload',type:'VARBINARY(8)',nullable:'true'},
 {name:'derived',type:'INT',nullable:'true',extra:'VIRTUAL GENERATED'}
],primaryKeys:['id'],objectCapabilities:{insert:true,update:true,delete:true,import:true,transactional:true}}
const data:OperationResult={columns:['id','name','price','payload','derived'],rows:[{id:'9007199254740993',name:'NULL',price:'123456789012345.12345',payload:'base64:AP8=',derived:'5'}],binaryRowOriginals:[{id:'9007199254740993',name:null,price:'123456789012345.12345',derived:5}],binaryCells:[{payload:'AP8='}]}
test('B7 SQL copy and batch drafts preserve NULL, decimal and exact binary, reset generated identities',()=>{
 const draft=duplicateInsertDraft(data,structure,'mysql',['id'],0)
 assert.equal(draft[0]?.mode,'default')
 assert.equal(draft[1]?.mode,'null')
 assert.equal(draft[4]?.mode,'default')
 const blank=newSqlInsertFields(structure,structure.rows.map(row=>row.name))
 const prepared=prepareInsertBatch([draft,blank],'mysql')
 assert.equal(prepared.kind,'sql')
 if(prepared.kind!=='sql')throw Error('unexpected')
 assert.deepEqual(JSON.parse(JSON.stringify(prepared.rows)),[{values:{name:null,price:'123456789012345.12345'},binaryValues:{payload:'AP8='}},{values:{},binaryValues:{}}])
 assert.equal(duplicateNewDraft(draft,'mysql',['id'])[0]?.mode,'default')
 assert.throws(()=>duplicateInsertDraft({...data,binaryCells:undefined},structure,'mysql',['id'],0),/GRID_INSERT/)
 const required=newSqlInsertFields({...structure,rows:[{name:'id',type:'INT',nullable:'false',key:'PRI'}]},['id'])
 assert.throws(()=>prepareInsertBatch([required],'mysql'),/必填/)
})
test('B7 native SQL numeric bounds reject overflow without rounding exact 64-bit or decimal text',()=>{
 assert.equal(validateSqlEditValue('BIGINT UNSIGNED','18446744073709551615'),'18446744073709551615')
 assert.equal(validateSqlEditValue('BIGINT','-9223372036854775808'),'-9223372036854775808')
 assert.equal(validateSqlEditValue('DECIMAL(20,5)','123456789012345.12345'),'123456789012345.12345')
 assert.equal(validateSqlEditValue('DECIMAL(3,2)','0.000'),'0.000')
 for(const [type,value]of [['BIGINT UNSIGNED','18446744073709551616'],['TINYINT','128'],['TINYINT UNSIGNED','-1'],['DECIMAL(5,2)','1234.1'],['DECIMAL(5,2)','0.001'],['VARCHAR(2)','abc']])assert.throws(()=>validateSqlEditValue(type!,value!),/范围/)
 assert.equal(validateSqlEditValue('VARCHAR(2)','汉😀'),'汉😀')
})
test('B7 marker-aware paste distinguishes literal strings, NULL and empty while preserving bounds',()=>{
 assert.equal(markedGridText(null),'\\N');assert.equal(markedGridText('\\N'),'\\\\N')
 const cells=gridPasteDrafts('\\N\t\\\\N\n\t"two\twords"',{row:0,column:0},['a','b'],2,true)
 assert.deepEqual(cells,[{row:0,field:'a',text:'null',format:'null'},{row:0,field:'b',text:'\\N'},{row:1,field:'a',text:''},{row:1,field:'b',text:'two\twords'}])
 assert.equal(gridPasteDrafts('\\N',{row:0,column:0},['a'],1)[0]?.text,'\\N')
 assert.throws(()=>gridPasteDrafts('a\tb\nc',{row:0,column:0},['a','b'],2))
 assert.throws(()=>gridPasteDrafts('a\tb',{row:0,column:1},['a','b'],1))
 assert.throws(()=>validateGridDraftBatch([cells[0]!,cells[0]!]),/INVALID_INPUT/)
})
test('B7 draft journal undoes and redoes entire staged batches, then invalidates redo on branch edit',()=>{
 const a:CellDraft={row:0,field:'name',text:'first'},b:CellDraft={row:1,field:'name',text:'null',format:'null'}
 let journal:GridDraftJournal={undo:[],redo:[]}
 journal=recordGridDraft(journal,[],[a,b])
 const undo=stepGridDraft(journal,[a,b],'undo')!
 assert.deepEqual(undo.drafts,[])
 const redo=stepGridDraft(undo.journal,[],'redo')!
 assert.deepEqual(redo.drafts,[a,b])
 assert.deepEqual(recordGridDraft(undo.journal,[],[a]).redo,[])
})
test('B7 Mongo batch drafts omit identity and preserve typed null, empty and BSON Int64',()=>{
 const first=[{...newMongoInsertField('score','Int64'),mode:'value' as const,text:'9007199254740993'},{...newMongoInsertField('note'),mode:'null' as const}]
 const second=[{...newMongoInsertField('name'),mode:'value' as const,text:''}]
 const batch=prepareInsertBatch([first,second],'mongodb')
 if(batch.kind!=='mongo')throw Error('unexpected')
 assert.deepEqual(batch.documents.map(text=>JSON.parse(text)),[{score:{$numberLong:'9007199254740993'},note:null},{name:''}])
})
test('B7 SQLite native insertBatch supports default-only rows and rolls back constraint failures',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dbex-b7-insert-')),file=join(dir,'fixture.sqlite')
 const seed=new DatabaseSync(file);seed.exec("CREATE TABLE t(id INTEGER PRIMARY KEY,name TEXT NOT NULL DEFAULT 'default', UNIQUE(name))");seed.close()
 const db=new SqliteOperations(file),target={database:'main',entity:'t'}
 try{
  const op={action:'mysql.insertBatch' as const,...target,rows:[{values:{},binaryValues:{}},{values:{name:'second'},binaryValues:{}}],confirmed:true}
  assert.throws(()=>db.execute(op,read),/READ_ONLY/)
  assert.deepEqual(db.execute(op,write).gridBatch,{total:2,completed:2,atomic:true})
  assert.throws(()=>db.execute({...op,rows:[{values:{name:'third'},binaryValues:{}},{values:{name:'second'},binaryValues:{}}]},write))
  const rows=db.execute({action:'mysql.browse',...target,filter:newBrowseFilter(),limit:10},read).rawRows!
  assert.deepEqual(rows.map(r=>r.name),['default','second'])
 }finally{db.close();rmSync(dir,{recursive:true,force:true})}
})
test('B7 MySQL real insertBatch preserves defaults, binary, exact unsigned integers and rollback',{skip:process.env.DB_EX_INTEGRATION!=='1',timeout:90000},async()=>{
 const uri=process.env.MYSQL_URL||'mysql://root:dbex-test@127.0.0.1:3306'
 assert(['127.0.0.1','localhost','[::1]'].includes(new URL(uri).hostname))
 const client=await mysql.createConnection({uri,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false,jsonStrings:true,multipleStatements:false})
 const database='dbex_b7_insert_'+randomUUID().replace(/-/g,''),target={database,entity:'t'},ops=new MysqlOperations(client)
 try{
  await client.query('CREATE DATABASE '+database)
  await client.query("CREATE TABLE "+database+".t(id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,name VARCHAR(20) UNIQUE DEFAULT 'default',payload VARBINARY(8) NULL) ENGINE=InnoDB")
  const op={action:'mysql.insertBatch' as const,...target,rows:[{values:{},binaryValues:{}},{values:{id:'9007199254740993',name:'second'},binaryValues:{payload:'AP8='}}],confirmed:true}
  await assert.rejects(ops.execute(op,read),/READ_ONLY/)
  assert.equal((await ops.execute(op,write)).gridBatch?.completed,2)
  await assert.rejects(ops.execute({...op,rows:[{values:{name:'third'},binaryValues:{}},{values:{name:'second'},binaryValues:{}}]},write))
  const [records]=await client.query('SELECT id,name,HEX(payload) AS bytes FROM '+database+'.t ORDER BY id') as any
  assert.equal(records.length,2);assert.equal(records[0].name,'default');assert.equal(String(records[1].id),'9007199254740993');assert.equal(records[1].bytes,'00FF')
 }finally{await client.query('DROP DATABASE IF EXISTS '+database).catch(()=>{});await client.end().catch(()=>{})}
})
