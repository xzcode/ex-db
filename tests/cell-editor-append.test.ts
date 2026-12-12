import test from 'node:test'
import assert from 'node:assert/strict'
import {sqlChoiceSpec,validateSqlChoice,sqlEditorType} from '../src/shared/sql-choice'
import {binaryFromHex,binaryFromBytes,binaryImageUrl,checkedBinary,binaryHex} from '../src/shared/cell-binary'
import {parseTreeValue,editBsonArray,editBsonTree} from '../src/shared/bson-tree-edit'
import {parseClipboardTable,defaultClipboardMapping,prepareClipboardBatch} from '../src/shared/clipboard-append'
import {newSqlInsertFields,prepareSqlInsert} from '../src/shared/sql-insert-draft'
import {newMongoInsertField} from '../src/shared/mongo-grid-draft'
test('ENUM and SET parse quoted values case-sensitively and normalize SET order',()=>{
 const declaration="enum('Active','suspended','O''Brien','')"
 assert.deepEqual(sqlChoiceSpec(declaration),{kind:'enum',options:['Active','suspended',"O'Brien",'']})
 assert.equal(sqlEditorType(declaration),declaration)
 assert.equal(validateSqlChoice(declaration,'Active'),'Active')
 assert.throws(()=>validateSqlChoice(declaration,'ACTIVE'))
 assert.equal(validateSqlChoice("set('Red','Blue','Green')",'Green,Red'),'Red,Green')
 assert.throws(()=>validateSqlChoice("set('Red','Blue')",'Red,Red'))
 assert.equal(validateSqlChoice("set('Red','Blue')",''),'')
 assert.equal(sqlChoiceSpec("set('a,b')"),undefined)
 assert.deepEqual(sqlChoiceSpec("enum('a\\\\b','a\\'b')")?.options,['a\\b',"a'b"])
})
test('nested arrays support exact BSON values, reordering and validation',()=>{
 const initial='[{"$numberLong":"9223372036854775807"},{"_id":"inner","x":true}]'
 const appended=editBsonArray(initial,{action:'add',value:'Long("9007199254740993")'})
 const moved=editBsonArray(appended,{action:'move',index:2,delta:-1})
 const changed=editBsonArray(moved,{action:'set',index:2,value:'{"x":"updated"}'})
 assert.deepEqual(JSON.parse(changed),[{$numberLong:'9223372036854775807'},{$numberLong:'9007199254740993'},{x:'updated'}])
 assert.throws(()=>editBsonArray(changed,{action:'move',index:0,delta:-1}))
 assert.throws(()=>editBsonArray(changed,{action:'set',index:0,value:'9007199254740993'}))
 assert.throws(()=>parseTreeValue('{"__proto__":1}'))
 const wrapped=editBsonTree('{"value":{"nested":[]}}',{action:'add',path:['value','nested'],name:'',value:'Int32("7")'})
 assert.deepEqual(JSON.parse(wrapped),{value:{nested:[{$numberInt:'7'}]}})
})
test('binary hex conversion is exact, subtype constrained and image recognition is raster-only',()=>{
 const bytes=new Uint8Array([0,255,128,10])
 const b=binaryFromBytes(bytes,'00')
 assert.equal(b.base64,'AP+ACg==')
 assert.equal(binaryHex(b),'00 ff 80 0a')
 assert.deepEqual(binaryFromHex('00 FF 80 0A','00'),b)
 assert.throws(()=>binaryFromHex('f','00'))
 assert.throws(()=>checkedBinary('AA==','04'))
 assert.throws(()=>checkedBinary('AB==','00'))
 assert.equal(binaryImageUrl(binaryFromBytes(new TextEncoder().encode('<svg/onload=alert(1)>'),'00')),'')
 assert.match(binaryImageUrl(binaryFromBytes(new Uint8Array([137,80,78,71,13,10,26,10]),'00')),/^data:image\/png;base64,/)
})
const fields=newSqlInsertFields({columns:[],rows:[{name:'id',type:'BIGINT',nullable:'false',extra:'auto_increment',hasDefault:'false'},{name:'name',type:'VARCHAR(50)',nullable:'false',extra:'',hasDefault:'false'},{name:'status',type:"enum('Active','Disabled')",nullable:'false',extra:'',hasDefault:'true',default:'Active'},{name:'num',type:'DECIMAL(30,8)',nullable:'true',extra:'',hasDefault:'false'},{name:'computed',type:'INT',nullable:'true',extra:'VIRTUAL GENERATED'}]},['id','name','status','num','computed'])
test('clipboard append maps visible columns, validates entire SQL batch and distinguishes omitted NULL and empty',()=>{
 const table=parseClipboardTable('name\tstatus\tnum\r\nAlice\tActive\t9007199254740993.125\r\nBob\t\\D\t\\N\r\n',true)
 const mapping=defaultClipboardMapping(table,fields,false)
 assert.deepEqual(prepareClipboardBatch(table,mapping,fields,false,true).sqlRows.map(x=>({...x})),[{name:'Alice',status:'Active',num:'9007199254740993.125'},{name:'Bob',num:null}])
 const positional=parseClipboardTable('9007199254740993.125\tBob',false)
 assert.deepEqual(defaultClipboardMapping(positional,fields,false,['num','name']),[{target:'num'},{target:'name'}])
 assert.throws(()=>prepareClipboardBatch(table,[{target:'name'},{target:'name'},{target:'num'}],fields,false,true))
 assert.throws(()=>prepareClipboardBatch(table,[{target:'name'},{target:'computed'},{target:'num'}],fields,false,true))
 assert.throws(()=>prepareClipboardBatch(table,[{target:''},{target:'status'},{target:'num'}],fields,false,true))
 assert.throws(()=>parseClipboardTable('a\tb\nc',false))
 assert.throws(()=>parseClipboardTable(Array.from({length:501},()=> 'x').join('\n'),false))
 assert.equal(prepareSqlInsert(fields.map(f=>f.name==='name'?{...f,mode:'value',text:''}:f)).name,'')
})
test('Mongo clipboard append uses explicit BSON types and arbitrary valid field names',()=>{
 const table=parseClipboardTable('name\tscore\tnote\r\nAda\t9223372036854775807\t\\D\r\nGrace\t9007199254740993\t\\N',true)
 const fields=[newMongoInsertField('_id','Object ID'),newMongoInsertField('name','String'),newMongoInsertField('score','Int64')]
 const mapping=defaultClipboardMapping(table,fields,true)
 const docs=prepareClipboardBatch(table,mapping,fields,true,true).mongoDocuments.map(d=>JSON.parse(d))
 assert.deepEqual(docs,[{name:'Ada',score:{$numberLong:'9223372036854775807'}},{name:'Grace',score:{$numberLong:'9007199254740993'},note:null}])
 assert.throws(()=>prepareClipboardBatch(table,[{target:'__proto__',type:'String'},...mapping.slice(1)],fields,true,true))
})
