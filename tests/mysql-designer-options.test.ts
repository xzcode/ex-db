import test from 'node:test'
import assert from 'node:assert/strict'
import {newTableColumn,type TableColumnDraft} from '../src/shared/table-designer'
import {compileDesignChanges,createDesignStatements,type ExtendedTableDraft,type DesignIndex,type DesignForeignKey,type TableDesignSnapshot} from '../src/shared/object-design'
import {indexCapabilities,resetColumnType,setColumnNullable,mysqlVersionNumber} from '../src/shared/mysql-designer-options'
const col=(name:string,type:string,parameters='',nullable=true):TableColumnDraft=>({...newTableColumn('mysql',name),type,parameters,nullable})
const id=newTableColumn('mysql','id',true),text=col('title','VARCHAR','128'),body=col('body','TEXT'),point=col('location','POINT','',false)
const metadata={charsets:[],collations:[],defaultCharset:'utf8mb4',defaultCollation:'utf8mb4_general_ci',engines:['InnoDB','MEMORY'],defaultEngine:'InnoDB',serverVersion:'8.4.0'}
const base:ExtendedTableDraft={name:'items',columns:[id,text,body,point]}
const ix:DesignIndex={name:'ix_title',unique:false,nativeType:'BTREE',columns:[{name:'title',direction:'DESC',prefix:20}],comment:'Search title',optimizer:'disabled'}
const q=String.fromCharCode(96)
test('native index clauses retain prefix direction comments and optimizer state with engine/version checks',()=>{
 const sql=createDesignStatements('mysql','app',{...base,indexes:[ix]},metadata)[0]!
 assert(sql.includes('KEY '+q+'ix_title'+q+' ('+q+'title'+q+"(20) DESC) USING BTREE COMMENT 'Search title' INVISIBLE"))
 const maria=createDesignStatements('mariadb','app',{...base,indexes:[ix]},{...metadata,serverVersion:'11.4.5-MariaDB'})[0]!
 assert(maria.endsWith('IGNORED\n)'))
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[ix]},{...metadata,serverVersion:'5.7.44'}),/服务器版本/)
 assert.throws(()=>createDesignStatements('mariadb','app',{...base,indexes:[ix]},{...metadata,serverVersion:'10.6.20-MariaDB'}),/降序/)
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[{...ix,columns:[{name:'title',direction:'ASC',prefix:129}]}]},metadata),/前缀/)
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[{...ix,columns:[{name:'id',direction:'ASC',prefix:1}]}]},metadata),/前缀/)
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[{...ix,columns:[{name:'body',direction:'ASC'}]}]},metadata),/前缀/)
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[{...ix,columns:[{name:'title',direction:'ASC',prefix:1}],comment:'back\\slash'}]},metadata))
})
test('full-text spatial and hash index rules differ by type and storage engine',()=>{
 const full:DesignIndex={name:'search_body',unique:false,nativeType:'FULLTEXT',columns:[{name:'title',direction:'ASC'},{name:'body',direction:'ASC'}]}
 const spatial:DesignIndex={name:'spatial_location',unique:false,nativeType:'SPATIAL',columns:[{name:'location',direction:'ASC'}]}
 const sql=createDesignStatements('mysql','app',{...base,indexes:[full,spatial]},metadata)[0]!
 assert(sql.includes('FULLTEXT KEY '+q+'search_body'+q+' ('+q+'title'+q+', '+q+'body'+q+')'))
 assert(sql.includes('SPATIAL KEY '+q+'spatial_location'+q+' ('+q+'location'+q+')'))
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[{...full,columns:[{name:'id',direction:'ASC'}]}]},metadata),/全文/)
 assert.throws(()=>createDesignStatements('mysql','app',{...base,columns:[id,{...point,nullable:true}],indexes:[spatial]},metadata),/空间/)
 const hash:DesignIndex={name:'hash_title',unique:false,nativeType:'HASH',columns:[{name:'title',direction:'ASC'}]}
 assert.throws(()=>createDesignStatements('mysql','app',{...base,indexes:[hash]},metadata),/不兼容/)
 assert(createDesignStatements('mysql','app',{name:'items',columns:[id,text],engine:'MEMORY',indexes:[hash]},metadata)[0]!.includes('USING HASH'))
})
const snapshot:TableDesignSnapshot={kind:'mysql',database:'app',entity:'items',revision:'r',engine:'InnoDB',definition:'CREATE TABLE items',columns:[{name:'id',type:'bigint',key:true,nullable:false,draft:id},{name:'title',type:'varchar(128)',key:false,nullable:true,draft:text}],indexes:[{name:'PRIMARY',definition:'PRIMARY',primary:true,columns:['id'],droppable:false},{name:'ix',definition:'BTREE (title)',columns:['title'],droppable:true,optimizer:'enabled'}],constraints:[],options:{serverVersion:'8.4.0'},writable:true}
test('existing index rename/visibility compile in one checked ALTER, MariaDB uses ignored syntax',()=>{
 const [sql]=compileDesignChanges(snapshot,[{kind:'rename-index',name:'ix',next:'new_ix'},{kind:'index-optimizer',name:'new_ix',optimizer:'disabled'}])
 assert(sql!.includes('RENAME INDEX '+q+'ix'+q+' TO '+q+'new_ix'+q))
 assert(sql!.includes('ALTER INDEX '+q+'new_ix'+q+' INVISIBLE'))
 const maria={...snapshot,kind:'mariadb' as const,options:{serverVersion:'10.11.9-MariaDB'}}
 assert(compileDesignChanges(maria,[{kind:'index-optimizer',name:'ix',optimizer:'disabled'}])[0]!.includes(' IGNORED'))
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'rename-index',name:'PRIMARY',next:'bad'}]))
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'index-optimizer',name:'PRIMARY',optimizer:'disabled'}]))
 assert.throws(()=>compileDesignChanges({...snapshot,options:{serverVersion:'5.7.44'}},[{kind:'index-optimizer',name:'ix',optimizer:'disabled'}]))
 assert.equal(mysqlVersionNumber('5.5.5-10.11.9-MariaDB'),10011009)
 assert.deepEqual(indexCapabilities('mariadb','10.5.9'),{rename:true,optimizer:false,descending:false})
})
test('foreign keys can reference another schema and SET NULL requires nullable local fields',()=>{
 const foreign:DesignForeignKey={name:'fk',columns:['title'],parentDatabase:'ref_db',parent:'parent',parentColumns:['code'],onDelete:'SET NULL',onUpdate:'CASCADE'}
 const sql=compileDesignChanges(snapshot,[{kind:'add-foreign',foreign}])[0]!
 assert(sql.includes('REFERENCES '+q+'ref_db'+q+'.'+q+'parent'+q+' ('+q+'code'+q+') ON DELETE SET NULL ON UPDATE CASCADE'))
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'add-foreign',foreign:{...foreign,columns:['id']}}]),/允许 NULL/)
 assert.throws(()=>compileDesignChanges({...snapshot,engine:'MyISAM'},[{kind:'add-foreign',foreign}]),/InnoDB/)
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'add-foreign',foreign:{...foreign,parentDatabase:'mysql'}}]),/PROTECTED_DATABASE/)
})
test('partition creation and table options are bounded and preserve exact integer strings',()=>{
 const draft:ExtendedTableDraft={name:'items',columns:[id,text],mysqlOptions:{rowFormat:'DYNAMIC',autoIncrementStart:'9007199254740993'},mysqlPartition:{method:'HASH',columns:['id'],count:8}}
 const sql=createDesignStatements('mysql','app',draft,metadata)[0]!
 assert(sql.endsWith(' ROW_FORMAT=DYNAMIC AUTO_INCREMENT=9007199254740993 PARTITION BY HASH ('+q+'id'+q+') PARTITIONS 8'))
 assert.throws(()=>createDesignStatements('mysql','app',{...draft,mysqlPartition:{method:'KEY',columns:['title'],count:4}},metadata),/唯一索引/)
 assert.throws(()=>createDesignStatements('mysql','app',{...draft,indexes:[{name:'u',unique:true,columns:[{name:'title',direction:'ASC'}]}]},metadata),/唯一索引/)
 assert.throws(()=>createDesignStatements('mysql','app',{...draft,mysqlPartition:{method:'HASH',columns:['id'],count:129}},metadata))
 assert.throws(()=>createDesignStatements('mysql','app',{...draft,mysqlOptions:{autoIncrementStart:'18446744073709551616'}},metadata))
 assert(compileDesignChanges(snapshot,[{kind:'options',rowFormat:'COMPACT',autoIncrementStart:'9007199254740993'}])[0]!.includes('AUTO_INCREMENT=9007199254740993'))
})
test('column type transitions clear incompatible advanced state only on explicit user change',()=>{
 const c={...col('v','ENUM'),enumValues:['A','B'],charset:'utf8mb4',collation:'utf8mb4_bin',onUpdate:'current-timestamp' as const,defaultMode:'null' as const}
 c.type='INT';resetColumnType('mysql',c,'')
 assert(!('enumValues' in c));assert(!('charset' in c));assert(!('collation' in c));assert(!('onUpdate' in c));assert.equal(c.defaultMode,'none')
 const n={...text,nullable:false,defaultMode:'null' as const,defaultValue:'ignored'};setColumnNullable(n);assert.equal(n.defaultMode,'none');assert.equal(n.defaultValue,'')
})
