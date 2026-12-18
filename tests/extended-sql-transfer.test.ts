import test from 'node:test'
import assert from 'node:assert/strict'
import {extendedSqlKinds} from '../src/shared/extended-sql'
import {migrationSupported,migrationPolicies} from '../src/shared/migration'
import {fileTransferSupported,normalizeFileTransfer} from '../src/shared/file-transfer'
import {compareSupported} from '../src/shared/data-compare'
import {extendedTransferValue,planExtendedSqlMigration} from '../src/main/migration/extended-sql-endpoint'
import {mappingFields,mappedCell} from '../src/main/migration/mapping'
import type {NativeMetadataColumn,NativeMetadata} from '../src/main/operations/extended-sql-dialect'
import type {SchemaObject} from '../src/main/migration/mysql-schema'

const column=(type:string,extra:Partial<NativeMetadataColumn>={}):NativeMetadataColumn=>({name:'value',type,nullable:true,generated:false,identity:false,comment:'',...extra})
const metadata=(columns:NativeMetadataColumn[]):NativeMetadata=>({schema:'app',entity:'records',tableType:'table',columns,primaryKeys:['id'],indexes:[],writableMetadata:true})
const object=(columns:NativeMetadataColumn[]):SchemaObject=>({name:'records',type:'BASE TABLE',definition:'',triggerNames:[],details:{kind:'postgresql',safe:true,writable:true,metadata:metadata(columns)}})
test('B14 native transfer capabilities are append-only and refuse foreign SQL serializers',()=>{
 for(const kind of extendedSqlKinds){
  assert(migrationSupported(kind));assert(fileTransferSupported(kind));assert(compareSupported(kind));assert.deepEqual(migrationPolicies(kind),['append'])
  const request={direction:'export',database:'app',entity:'records',format:'jsonl',delimiter:','}
  assert.equal(normalizeFileTransfer(request,kind).format,'jsonl')
  assert.throws(()=>normalizeFileTransfer({...request,format:'sql'},kind),/FILE_TRANSFER/)
  assert.throws(()=>normalizeFileTransfer({...request,direction:'import',policy:'replace'},kind),/FILE_TRANSFER/)
 }
})
test('B14 native transfer preserves integer and decimal precision and rejects target rounding',()=>{
 assert.equal(extendedTransferValue('postgresql',column('bigint'),{$dbexInteger:'9223372036854775807'}),'9223372036854775807')
 assert.throws(()=>extendedTransferValue('postgresql',column('bigint'),'9223372036854775808'),/整数/)
 const exact='12345678901234567890.123456789'
 assert.equal(extendedTransferValue('oracle',column('NUMBER(38,9)'),exact),exact)
 assert.throws(()=>extendedTransferValue('oracle',column('NUMBER(20,2)'),exact),/精度/)
 assert.equal(extendedTransferValue('oracle',column('NUMBER(5,-2)'),'1234500'),'1234500')
 assert.throws(()=>extendedTransferValue('oracle',column('NUMBER(5,-2)'),'1234567'),/精度/)
 assert.equal(extendedTransferValue('sqlserver',column('BIT'),'1'),true)
 assert.throws(()=>extendedTransferValue('postgresql',column('BIT(8)'),'00000001'),/专用/)
 assert.throws(()=>extendedTransferValue('sqlserver',column('datetime2(3)'),'2026-12-17 12:34:56.1234567'),/精度/)
 assert.equal(extendedTransferValue('postgresql',column('timestamp(6) without time zone'),'2026-12-17 12:34:56.123456'),'2026-12-17 12:34:56.123456')
 assert.throws(()=>extendedTransferValue('postgresql',column('text',{identity:true}),'x'),/自动生成/)
})
test('B14 native plans require existing compatible targets and explicit generated-field mapping',()=>{
 const fields=[column('bigint',{name:'id',nullable:false}),column('numeric(38,9)')],a=object(fields),b=object(fields)
 assert.equal(planExtendedSqlMigration({objects:[a]},{objects:[b]},'data')[0]?.transfer,true)
 assert.equal(planExtendedSqlMigration({objects:[a]},{objects:[]},'data')[0]?.executable,false)
 const generated=object([column('bigint',{name:'id',nullable:false,identity:true}),column('numeric(38,9)')])
 assert.equal(planExtendedSqlMigration({objects:[generated]},{objects:[generated]},'data')[0]?.executable,false)
 const identity=mappingFields('postgresql',generated)[0]!
 assert.equal(identity.generated,true);assert.equal(identity.required,false)
 const changed=object([fields[0]!,column('numeric(10,2)')])
 assert.equal(planExtendedSqlMigration({objects:[a]},{objects:[changed]},'data')[0]?.executable,false)
})
test('B14 cross-engine mapping keeps exact SQL numeric and Boolean values',()=>{
 assert.equal(mappedCell({$dbexInteger:'9007199254740993'},'sqlite','INTEGER','postgresql',{name:'id',type:'bigint'},'auto'),'9007199254740993')
 assert.equal(mappedCell('12345678901234567890.123456789','postgresql','numeric(38,9)','sqlite',{name:'amount',type:'TEXT'},'text'),'12345678901234567890.123456789')
 assert.equal(mappedCell('0.123456789','oracle','NUMBER(38,9)','postgresql',{name:'amount',type:'numeric(38,9)'},'auto'),'0.123456789')
 assert.equal(mappedCell(true,'postgresql','boolean','sqlserver',{name:'flag',type:'BIT'},'auto'),true)
 assert.throws(()=>mappedCell('0.123456789','postgresql','numeric(38,9)','oracle',{name:'amount',type:'NUMBER(10,2)'},'auto'),/精度/)
})
