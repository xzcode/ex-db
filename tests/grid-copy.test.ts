import {test} from 'node:test'
import assert from 'node:assert/strict'
import {copyGridTsv,copySqlStatements,copyGridJson} from '../src/shared/grid-copy'
import type {OperationResult} from '../src/shared/types'
const result:OperationResult={columns:['id','name','note'],rows:[{id:'9007199254740993',name:"O'Connor",note:'a\tb'},{id:'2',name:'Other',note:'NULL'}],rawRows:[{id:'9007199254740993',name:"O'Connor",note:'a\tb'},{id:'2',name:'Other',note:null}]}
const structure:OperationResult={columns:['name'],rows:[{name:'id',type:'BIGINT UNSIGNED'},{name:'name',type:'VARCHAR(50)'},{name:'note',type:'TEXT'}]}
test('TSV supports field names, data and combined selection with escaped tabs',()=>{
 const selection={rows:[0,1],fields:['name','note']},value=(row:number,field:string)=>String(result.rows[row]?.[field])
 assert.equal(copyGridTsv(result,selection,'names',value),'name\tnote')
 assert.equal(copyGridTsv(result,selection,'data',value),"O'Connor\t\"a\tb\"\nOther\tNULL")
 assert.equal(copyGridTsv(result,selection,'both',value),"name\tnote\nO'Connor\t\"a\tb\"\nOther\tNULL")
})
test('Copy SQL statements preserve exact integers, null, safe identifiers and primary key constraints',()=>{
 assert.equal(copySqlStatements(result,structure,{rows:[0],fields:['id','name']},'db','ta\`ble',['id'],'insert'),"INSERT INTO \`db\`.\`ta\`\`ble\` (\`id\`, \`name\`) VALUES (9007199254740993, 'O''Connor');")
 assert.equal(copySqlStatements(result,structure,{rows:[1],fields:['note']},'db','t',['id'],'update'),"UPDATE \`db\`.\`t\` SET \`note\` = NULL WHERE \`id\` = 2;")
 assert.match(copySqlStatements(result,structure,{rows:[0],fields:['note']},'db','t',['id'],'update'),/CONVERT\(X'610962' USING utf8mb4\)/)
 assert.throws(()=>copySqlStatements(result,structure,{rows:[0],fields:['name']},'db','t',[],'update'))
 assert.equal(copyGridJson(result,{rows:[0],fields:['id']},false),'"9007199254740993"')
})
