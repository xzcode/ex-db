import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {newTableColumn,type TableColumnDraft} from '../src/shared/table-designer'
import {createDesignStatements,type DesignForeignKey,type ExtendedTableDraft,type TableDesignSnapshot} from '../src/shared/object-design'
import {sqliteRebuildInfo} from '../src/shared/sqlite-rebuild'
import {
 SCHEMA_MODEL_MAX_BYTES,SCHEMA_MODEL_MAX_TABLES,newSchemaModel,modelFromSnapshots,validateSchemaModel,
 parseSchemaModel,serializeSchemaModel,modelSummary,projectSchemaModel,layoutSchemaModel,
 schemaModelExternalTables,schemaModelSvg,schemaTableHeight,compileSchemaModelPlan,renameSchemaModelTable,
 type SchemaModelDocument,type SchemaModelForeignKey,type SchemaModelKind,type SchemaModelTable,
} from '../src/shared/schema-model'

const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value))
function draft(kind:SchemaModelKind,name:string,extra:TableColumnDraft[]=[]):ExtendedTableDraft {
 return {name,columns:[newTableColumn(kind,'id',true),...extra],...(kind==='sqlite'?{}:{engine:'InnoDB'})}
}
function source(kind:SchemaModelKind,name:string,extra:TableColumnDraft[]=[]):TableDesignSnapshot {
 const d=draft(kind,name,extra)
 return {kind,database:kind==='sqlite'?'main':'app',entity:name,engine:kind==='sqlite'?'SQLite':'InnoDB',definition:createDesignStatements(kind,kind==='sqlite'?'main':'app',d).join(';\n'),
  columns:d.columns.map(c=>({name:c.name,type:c.type+(c.parameters?'('+c.parameters+')':''),nullable:c.nullable,key:c.key,draft:copy(c),nativeDefinition:'`'+c.name+'` '+c.type+(c.nullable?' NULL':' NOT NULL'),protected:false})),
  indexes:[{name:'PRIMARY',definition:'PRIMARY (id)',primary:true,columns:['id'],droppable:false}],constraints:[],options:kind==='sqlite'?{strict:'false',withoutRowid:'false',schemaVersion:'1'}:{serverVersion:kind==='mariadb'?'11.4.13-MariaDB':'8.4.13',checkConstraints:'true'},revision:'a'.repeat(64),writable:true,primaryKeys:['id']}
}
function fk(name:string,column:string,parent:string,parentColumn='id'):DesignForeignKey {return {name,columns:[column],parent,parentColumns:[parentColumn],onDelete:'RESTRICT',onUpdate:'CASCADE'}}
function withForeign(s:TableDesignSnapshot,foreign:DesignForeignKey):TableDesignSnapshot {s.constraints.push({name:foreign.name,kind:'foreign',definition:'native FK definition',droppable:true,foreign});return s}
function add(model:SchemaModelDocument,definition:ExtendedTableDraft,id='new-'+model.tables.length):SchemaModelTable {
 const table={id,x:48,y:48,definition,changes:[]};model.tables.push(table);return table
}

test('model roundtrip preserves exact native metadata, positions and version without creating SQL for untouched sources',()=>{
 const s=source('mysql','items',[{...newTableColumn('mysql','value'),type:'VARCHAR',parameters:'30',defaultMode:'literal',defaultValue:"O'Reilly"}])
 s.definition+='\n/* native attributes deliberately kept verbatim */';s.columns[1]!.defaultExpression="O'Reilly";s.columns[1]!.collation='utf8mb4_bin';s.options.comment='A < B & C'
 const model=modelFromSnapshots('mysql','app',[s],'Inventory')
 model.tables[0]!.x=-120;model.tables[0]!.y=73;model.view={x:42,y:-13,zoom:1.25}
 const json=serializeSchemaModel(model),roundtrip=parseSchemaModel(json)
 assert.deepEqual(roundtrip,model);assert.deepEqual(roundtrip.tables[0]!.source,s)
 assert.deepEqual(modelSummary(roundtrip),{id:model.id,name:'Inventory',kind:'mysql',database:'app',updatedAt:model.updatedAt,tableCount:1})
 assert.equal(compileSchemaModelPlan(roundtrip).sql,'');assert.equal(compileSchemaModelPlan(roundtrip).editorSafe,false)
})

test('structural model validation allows unfinished designs but SQL generation reports their errors',()=>{
 const model=newSchemaModel('sqlite','main','Draft')
 const table=add(model,{name:'draft',columns:[{...newTableColumn('sqlite','unfinished'),type:'not-a-native-type'}]})
 assert.deepEqual(parseSchemaModel(serializeSchemaModel(model)),model)
 const plan=compileSchemaModelPlan(model)
 assert(plan.errors.length);assert.equal(plan.editorSafe,false);assert.equal(plan.steps.length,0)
 table.definition!.columns[0]!.type='TEXT'
 assert.equal(compileSchemaModelPlan(model).errors.length,0)
})

test('untrusted files reject unknown properties, path ids, prototype keys, accessors, cycles and non-finite coordinates',()=>{
 const model=newSchemaModel('mysql','app')
 assert.throws(()=>validateSchemaModel({...model,connection:{password:'do-not-persist'}}),/SCHEMA_MODEL/)
 assert.throws(()=>validateSchemaModel({...model,id:'../escape'}),/SCHEMA_MODEL/)
 assert.throws(()=>parseSchemaModel(JSON.stringify(model).replace('"tables":[]','"tables":[],"__proto__":{"polluted":true}')),/SCHEMA_MODEL/)
 const accessor={...model};Object.defineProperty(accessor,'name',{get(){throw Error('must not evaluate getter')},enumerable:true})
 assert.throws(()=>validateSchemaModel(accessor),/SCHEMA_MODEL/)
 const cycle={...model,tables:[] as unknown[]};cycle.tables.push(cycle)
 assert.throws(()=>validateSchemaModel(cycle),/SCHEMA_MODEL/)
 assert.throws(()=>validateSchemaModel({...model,view:{x:Infinity,y:0,zoom:1}}),/SCHEMA_MODEL/)
 assert.throws(()=>validateSchemaModel({...model,view:{x:0,y:0,zoom:0}}),/SCHEMA_MODEL/)
 assert.throws(()=>validateSchemaModel({...model,version:2}),/格式或版本/)
 assert.throws(()=>validateSchemaModel(Object.assign(Object.create({secret:'not a plain document'}),model)),/SCHEMA_MODEL/)
})

test('model bounds are applied to bytes, table count, field totals and source identity',()=>{
 assert.throws(()=>parseSchemaModel(' '.repeat(SCHEMA_MODEL_MAX_BYTES+1)),/8 MiB/)
 const model=newSchemaModel('sqlite','main')
 for(let i=0;i<=SCHEMA_MODEL_MAX_TABLES;i++)add(model,draft('sqlite','t'+i),'n'+i)
 assert.throws(()=>validateSchemaModel(model),/SCHEMA_MODEL/)
 const wide=newSchemaModel('sqlite','main')
 for(let i=0;i<21;i++)add(wide,{name:'wide'+i,columns:Array.from({length:500},(_,j)=>newTableColumn('sqlite','f'+j))},'n'+i)
 assert.throws(()=>validateSchemaModel(wide),/10000/)
 const s=source('mysql','items');s.database='another'
 assert.throws(()=>modelFromSnapshots('mysql','app',[s]),/数据库/)
 assert.throws(()=>modelFromSnapshots('sqlite','main',[source('mysql','items')]),/数据库/)
})

test('native MySQL case-distinct tables and SQLite ASCII-only matching remain separate',()=>{
 const one=withForeign(source('mysql','CaseObject',[newTableColumn('mysql','lower_id')]),fk('to_lower','lower_id','caseobject'))
 const model=modelFromSnapshots('mysql','app',[one,source('mysql','caseobject')])
 const graph=projectSchemaModel(model)
 assert.equal(graph.tables.length,2);assert.equal(graph.relations[0]!.targetTableId,model.tables[1]!.id)
 const sqlite=modelFromSnapshots('sqlite','main',[source('sqlite','Ä'),source('sqlite','ä'),source('sqlite','child',[newTableColumn('sqlite','parent_id')])],'Unicode',{
  child:[{...fk('native','parent_id','ä'),parentDatabase:'main'}],
 })
 const relation=projectSchemaModel(sqlite).relations[0]!
 assert.equal(relation.targetTableId,sqlite.tables[1]!.id)
 const kelvin=modelFromSnapshots('sqlite','main',[source('sqlite','K'),source('sqlite','child',[newTableColumn('sqlite','parent_id')])],'ASCII comparison',{child:[fk('native','parent_id','k')]})
 assert.equal(projectSchemaModel(kelvin).relations[0]!.targetTableId,undefined)
})

test('composite, self and cross-database relations retain native actions and explicit external targets',()=>{
 const parent=source('mysql','parents',[{...newTableColumn('mysql','region'),type:'VARCHAR',parameters:'16',nullable:false,key:true}]);parent.primaryKeys=['id','region'];parent.indexes[0]!.columns=['id','region']
 const child=source('mysql','children',[newTableColumn('mysql','parent_id'),{...newTableColumn('mysql','parent_region'),type:'VARCHAR',parameters:'16'},newTableColumn('mysql','manager_id')])
 withForeign(child,{name:'fk_composite',columns:['parent_id','parent_region'],parent:'parents',parentColumns:['id','region'],onDelete:'CASCADE',onUpdate:'CASCADE'})
 withForeign(child,fk('fk_self','manager_id','children'))
 withForeign(child,{...fk('fk_external','parent_id','parents'),parentDatabase:'archive'})
 const model=modelFromSnapshots('mysql','app',[parent,child]),graph=projectSchemaModel(model)
 assert.equal(graph.relations.length,3)
 assert.deepEqual(graph.relations.find(r=>r.name==='fk_composite')!.columns,['parent_id','parent_region'])
 assert.equal(graph.relations.find(r=>r.name==='fk_self')!.targetTableId,model.tables[1]!.id)
 assert.equal(graph.relations.find(r=>r.name==='fk_external')!.targetTableId,undefined)
 const external=schemaModelExternalTables(graph);assert.equal(external.length,1);assert.equal(external[0]!.database,'archive');assert.equal(external[0]!.name,'parents')
 assert(compileSchemaModelPlan(model).warnings.some(w=>w.includes('archive.parents')))
})

test('native SQLite metadata can display SET DEFAULT and unresolved or wide implicit parent references without lossy rewriting',()=>{
 const child=source('sqlite','child',[newTableColumn('sqlite','parent_id')])
 const foreign:SchemaModelForeignKey={...fk('native','parent_id','missing'),parentColumns:[],onDelete:'SET DEFAULT',implicitParent:true,editable:false}
 const model=modelFromSnapshots('sqlite','main',[child],'Native SQLite',{child:[foreign]})
 const relation=projectSchemaModel(model).relations[0]!
 assert.equal(relation.onDelete,'SET DEFAULT');assert.equal(relation.missingColumns,true);assert.equal(relation.editable,false)
 assert.equal(compileSchemaModelPlan(model).errors.length,0);assert(compileSchemaModelPlan(model).warnings.length)
 const fields=Array.from({length:40},(_,i)=>newTableColumn('sqlite','c'+i))
 const wide=source('sqlite','wide',fields),wideForeign={...foreign,columns:fields.map(c=>c.name),parentColumns:fields.map(c=>c.name),implicitParent:false}
 assert.equal(projectSchemaModel(modelFromSnapshots('sqlite','main',[wide],'Wide',{wide:[wideForeign]})).relations[0]!.columns.length,40)
})

test('effective graph follows staged columns, primary key and native referenced-column renames',()=>{
 const parent=source('mysql','parent',[newTableColumn('mysql','business_key')]);parent.primaryKeys=['business_key'];parent.columns[0]!.key=false;parent.columns[1]!.key=true
 const child=withForeign(source('mysql','child',[newTableColumn('mysql','parent_key')]),fk('fk_parent','parent_key','parent','business_key'))
 const model=modelFromSnapshots('mysql','app',[parent,child])
 model.tables[0]!.changes=[{kind:'rename-column',name:'business_key',next:'external_key'}]
 model.tables[1]!.changes=[{kind:'add-column',column:newTableColumn('mysql','new_value')},{kind:'set-primary',columns:['id','new_value']}]
 const graph=projectSchemaModel(model)
 assert.deepEqual(graph.tables[0]!.primaryKeys,['external_key']);assert.deepEqual(graph.relations[0]!.parentColumns,['external_key'])
 assert(graph.tables[1]!.columns.some(c=>c.name==='new_value'&&c.key))
 assert.equal(graph.relations[0]!.missingColumns,false)
})

test('automatic layout handles cycles, self references and disconnected tables deterministically without overlaps',()=>{
 const a=withForeign(source('mysql','a',[newTableColumn('mysql','b_id')]),fk('a_b','b_id','b'))
 const b=withForeign(source('mysql','b',[newTableColumn('mysql','a_id')]),fk('b_a','a_id','a'))
 const c=withForeign(source('mysql','c',[newTableColumn('mysql','a_id')]),fk('c_a','a_id','a'))
 const tall=source('mysql','disconnected',Array.from({length:20},(_,i)=>newTableColumn('mysql','col'+i)))
 const model=modelFromSnapshots('mysql','app',[c,tall,b,a]),before=copy(model),first=layoutSchemaModel(model),again=layoutSchemaModel(model)
 assert.deepEqual(model,before);assert.deepEqual(first,again);assert.equal(first.updatedAt,model.updatedAt)
 const graph=projectSchemaModel(first)
 for(let i=0;i<graph.tables.length;i++)for(let j=i+1;j<graph.tables.length;j++){
  const x=graph.tables[i]!,y=graph.tables[j]!
  assert(x.x+x.width<=y.x||y.x+y.width<=x.x||x.y+x.height<=y.y||y.y+y.height<=x.y,`${x.name} overlaps ${y.name}`)
 }
 assert.equal(schemaTableHeight(21),48+12*24+24)
})

test('new MySQL and MariaDB cycles create every base table before adding foreign keys',()=>{
 for(const kind of ['mysql','mariadb'] as const){
  const model=newSchemaModel(kind,'app'),a=draft(kind,'a',[newTableColumn(kind,'b_id')]),b=draft(kind,'b',[newTableColumn(kind,'a_id')])
  a.foreignKeys=[fk('a_b','b_id','b')];b.foreignKeys=[fk('b_a','a_id','a')]
  add(model,a);add(model,b)
  const plan=compileSchemaModelPlan(model)
  assert.deepEqual(plan.errors,[]);assert(plan.editorSafe)
  assert.deepEqual(plan.steps.map(s=>s.kind),['create','create','foreign','foreign'])
  assert(!plan.steps[0]!.statements[0]!.includes('FOREIGN KEY'))
  assert(plan.steps[2]!.statements[0]!.includes('FOREIGN KEY'))
  assert(!plan.sql.includes('FOREIGN_KEY_CHECKS'))
 }
})

test('new SQLite cyclic model SQL executes with native foreign keys enabled',()=>{
 const model=newSchemaModel('sqlite','main'),a=draft('sqlite','a',[newTableColumn('sqlite','b_id')]),b=draft('sqlite','b',[newTableColumn('sqlite','a_id')])
 a.foreignKeys=[fk('a_b','b_id','b')];b.foreignKeys=[fk('b_a','a_id','a')];add(model,a);add(model,b)
 const plan=compileSchemaModelPlan(model),db=new DatabaseSync(':memory:')
 try{
  assert.deepEqual(plan.errors,[]);assert(plan.editorSafe);assert.deepEqual(plan.steps.map(s=>s.kind),['create','create'])
  db.exec('PRAGMA foreign_keys=ON');db.exec(plan.sql)
  db.exec('INSERT INTO a (id,b_id) VALUES (1,NULL); INSERT INTO b (id,a_id) VALUES (2,1); UPDATE a SET b_id=2 WHERE id=1;')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  assert.throws(()=>db.exec('INSERT INTO b (id,a_id) VALUES (3,999)'),/FOREIGN KEY/)
 }finally{db.close()}
})

test('existing table FK changes run after all typed fields and unique indexes in a multi-table plan',()=>{
 const model=modelFromSnapshots('mysql','app',[source('mysql','a'),source('mysql','b')])
 for(const [i,table] of model.tables.entries()){
  const column={...newTableColumn('mysql','code'),type:'VARCHAR',parameters:'32'}
  table.changes=[{kind:'add-column',column},{kind:'add-index',index:{name:'unique_code',columns:[{name:'code',direction:'ASC'}],unique:true}},{kind:'add-foreign',foreign:fk('code_reference_'+i,'code',i?'a':'b','code')}]
 }
 const plan=compileSchemaModelPlan(model)
 assert.deepEqual(plan.errors,[]);assert(plan.editorSafe);assert.deepEqual(plan.steps.map(s=>s.kind),['alter','alter','foreign','foreign'])
 assert.match(plan.steps[0]!.statements.join('\n'),/ADD COLUMN.*code/s)
 assert(!plan.steps[0]!.statements.join('\n').includes('FOREIGN KEY'))
})

test('new foreign keys require complete candidate keys and cannot target removed or missing in-model fields',()=>{
 const model=newSchemaModel('mysql','app'),parent=draft('mysql','parent',[newTableColumn('mysql','not_unique')]),child=draft('mysql','child',[newTableColumn('mysql','parent_id')])
 child.foreignKeys=[fk('fk_parent','parent_id','parent','not_unique')];add(model,parent);add(model,child)
 assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('唯一索引')))
 child.foreignKeys[0]!.parentColumns=['id'];assert.equal(compileSchemaModelPlan(model).errors.length,0)
 model.tables[0]!.removed=true;assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('删除表前')))
 model.tables[0]!.removed=false;child.foreignKeys[0]!.parentColumns=['missing'];assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('字段缺失')))
})

test('an explicit external new FK is retained with a verification warning',()=>{
 const model=newSchemaModel('mysql','app'),child=draft('mysql','child',[newTableColumn('mysql','external_id')])
 child.foreignKeys=[{...fk('to_archive','external_id','parents'),parentDatabase:'archive'}];add(model,child)
 const plan=compileSchemaModelPlan(model)
 assert.deepEqual(plan.errors,[]);assert(plan.editorSafe);assert(plan.warnings.some(w=>w.includes('archive.parents')))
 assert(plan.sql.includes('REFERENCES `archive`.`parents` (`id`)'))
})

test('native unique-index metadata accepts ordinary SQLite indexes and rejects partial, expression and MySQL prefix keys',()=>{
 const parent=source('sqlite','parent',[newTableColumn('sqlite','code')]);parent.indexes.push({name:'uq_code',definition:'CREATE UNIQUE INDEX "uq_code" ON "parent"("code")',columns:['code'],droppable:true,unique:true,partial:false,expression:false,foreignCompatible:true})
 const model=modelFromSnapshots('sqlite','main',[parent]),child=draft('sqlite','child',[newTableColumn('sqlite','parent_code')]);child.foreignKeys=[fk('fk_parent','parent_code','parent','code')];add(model,child)
 assert.equal(compileSchemaModelPlan(model).errors.length,0)
 const index=model.tables[0]!.source!.indexes[1]!
 index.partial=true;assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('唯一索引')))
 index.partial=false;index.expression=true;assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('唯一索引')))
 index.expression=false;index.definition='CREATE UNIQUE INDEX "where" ON "parent"("code")';assert.equal(compileSchemaModelPlan(model).errors.length,0)
 index.foreignCompatible=false;assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('排序规则')))
 index.foreignCompatible=true;model.tables[0]!.source!.indexes[0]!.foreignCompatible=false;model.tables[1]!.definition!.foreignKeys![0]!.parentColumns=['id']
 assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('排序规则')))
 const mysqlParent=source('mysql','parent',[{...newTableColumn('mysql','字段'),type:'VARCHAR',parameters:'50'}]);mysqlParent.indexes.push({name:'uq_prefix',definition:'UNIQUE (字段(10))',columns:['字段'],droppable:true,unique:true,prefix:true})
 const mysql=modelFromSnapshots('mysql','app',[mysqlParent]),mysqlChild=draft('mysql','child',[{...newTableColumn('mysql','ref'),type:'VARCHAR',parameters:'50'}]);mysqlChild.foreignKeys=[fk('fk_parent','ref','parent','字段')];add(mysql,mysqlChild)
 assert(compileSchemaModelPlan(mysql).errors.some(e=>e.includes('唯一索引')))
 const nativeIndex=mysql.tables[0]!.source!.indexes[1]!;delete nativeIndex.prefix
 assert(compileSchemaModelPlan(mysql).errors.some(e=>e.includes('唯一索引')))
 nativeIndex.definition='UNIQUE (字段)';nativeIndex.prefix=false;assert.equal(compileSchemaModelPlan(mysql).errors.length,0)
 mysql.tables[0]!.changes=[{kind:'rename-index',name:'uq_prefix',next:'renamed_unique'},{kind:'drop-index',name:'renamed_unique'}]
 assert(compileSchemaModelPlan(mysql).errors.some(e=>e.includes('唯一索引')))
})

test('SQL preview enforces native schema-wide index and foreign-key namespaces',()=>{
 const sqlite=newSchemaModel('sqlite','main')
 for(const name of ['a','b']){const t=draft('sqlite',name);t.indexes=[{name:'shared_index',columns:[{name:'id',direction:'ASC'}],unique:false}];add(sqlite,t)}
 assert(compileSchemaModelPlan(sqlite).errors.some(e=>e.includes('对象名称冲突')))
 sqlite.tables[1]!.definition!.indexes![0]!.name='other_index';assert.equal(compileSchemaModelPlan(sqlite).errors.length,0)
 for(const kind of ['mysql','mariadb'] as const){
  const model=newSchemaModel(kind,'app');add(model,draft(kind,'parent'))
  for(const name of ['a','b']){const t=draft(kind,name,[newTableColumn(kind,'parent_id')]);t.foreignKeys=[fk('shared_foreign','parent_id','parent')];add(model,t)}
  assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('外键名称')))
  model.tables[2]!.definition!.foreignKeys![0]!.name='other_foreign';assert.equal(compileSchemaModelPlan(model).errors.length,0)
 }
})

test('native snapshots are never converted into unsafe executable reconstruction SQL',()=>{
 const s=source('mysql','items',[newTableColumn('mysql','value')]);s.columns[1]!.nativeDefinition='`value` BIGINT; DROP TABLE `unrelated`; --'
 const model=modelFromSnapshots('mysql','app',[s]);model.tables[0]!.changes=[{kind:'move-column',name:'value',after:null}]
 const plan=compileSchemaModelPlan(model)
 assert.deepEqual(plan.errors,[]);assert.equal(plan.editorSafe,false);assert(plan.steps.every(s=>s.blockedForEditor));assert.match(plan.sql,/INSPECTION ONLY/)
 const sqlite=source('sqlite','items',[{...newTableColumn('sqlite','value'),type:'TEXT'}]);sqlite.columns[0]!.draft!.autoIncrement=false
 const native='CREATE TABLE "items" ("id" INTEGER PRIMARY KEY, "value" TEXT)';sqlite.definition=native
 sqlite.sqliteRebuild=sqliteRebuildInfo({entity:'items',tableSql:native,fields:sqlite.columns.map(c=>({...c,hidden:false})),primary:['id'],indexes:[],triggers:[],withoutRowid:false,strict:false,rowidAlias:'id'})
 const sqliteModel=modelFromSnapshots('sqlite','main',[sqlite]);sqliteModel.tables[0]!.changes=[{kind:'modify-column',name:'value',column:{...sqlite.sqliteRebuild.columns[1]!.draft!,type:'INTEGER'}}]
 const sqlitePlan=compileSchemaModelPlan(sqliteModel)
 assert.deepEqual(sqlitePlan.errors,[]);assert.equal(sqlitePlan.editorSafe,false);assert(sqlitePlan.steps[0]!.blockedForEditor)
})

test('explicit source table deletion is destructive, ordered child-first and fails while an active child still refers to it',()=>{
 const parent=source('mysql','parent'),child=withForeign(source('mysql','child',[newTableColumn('mysql','parent_id')]),fk('fk_parent','parent_id','parent'))
 const model=modelFromSnapshots('mysql','app',[parent,child]);model.tables[0]!.removed=true
 assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('删除表前')))
 model.tables[1]!.removed=true
 const plan=compileSchemaModelPlan(model)
 assert.deepEqual(plan.errors,[]);assert(plan.destructive);assert(plan.editorSafe)
 assert.deepEqual(plan.steps.filter(s=>s.kind==='drop').map(s=>s.table),['child','parent'])
 assert(plan.warnings.some(w=>w.includes('模型之外')))
 // Edits on a removed table are retained for undo, not executed before DROP.
 model.tables[1]!.changes=[{kind:'drop-foreign',name:'fk_parent'}]
 assert.deepEqual(compileSchemaModelPlan(model).steps.filter(s=>s.kind==='drop').map(s=>s.table),['child','parent'])
})

test('MySQL table-deletion cycles explicitly drop internal native constraints without disabling checks',()=>{
 const a=withForeign(source('mysql','a',[newTableColumn('mysql','b_id')]),fk('a_b','b_id','b'))
 const b=withForeign(source('mysql','b',[newTableColumn('mysql','a_id')]),fk('b_a','a_id','a'))
 const model=modelFromSnapshots('mysql','app',[a,b]);for(const t of model.tables)t.removed=true
 const plan=compileSchemaModelPlan(model)
 assert.deepEqual(plan.errors,[]);assert(plan.editorSafe);assert.deepEqual(plan.steps.map(s=>s.kind),['foreign','foreign','drop','drop'])
 assert.match(plan.sql,/DROP FOREIGN KEY `a_b`/);assert(!plan.sql.includes('FOREIGN_KEY_CHECKS'))
})

test('removed SQLite child is dropped before altering its formerly referenced parent with real foreign keys enabled',()=>{
 const parent=source('sqlite','parent',[newTableColumn('sqlite','code')]);parent.indexes.push({name:'unique_code',definition:'UNIQUE (code)',columns:['code'],droppable:true})
 const child=withForeign(source('sqlite','child',[newTableColumn('sqlite','parent_code')]),fk('fk_parent','parent_code','parent','code'))
 const model=modelFromSnapshots('sqlite','main',[parent,child]);model.tables[1]!.removed=true
 model.tables[0]!.changes=[{kind:'drop-index',name:'unique_code'},{kind:'drop-column',name:'code'}]
 const plan=compileSchemaModelPlan(model),db=new DatabaseSync(':memory:')
 try{
  assert.deepEqual(plan.errors,[]);assert(plan.editorSafe);assert.deepEqual(plan.steps.map(s=>s.kind),['drop','alter'])
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE parent (id INTEGER PRIMARY KEY,code INTEGER); CREATE UNIQUE INDEX unique_code ON parent(code); CREATE TABLE child (id INTEGER PRIMARY KEY,parent_code INTEGER REFERENCES parent(code)); INSERT INTO parent VALUES (1,7); INSERT INTO child VALUES (1,7);')
  db.exec(plan.sql)
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='child'").get()!.n,0)
  assert.deepEqual(db.prepare('SELECT * FROM parent').all().map(r=>({...r})),[{id:1}])
 }finally{db.close()}
})

test('read-only sources cannot be deleted and same-name replacement cannot create ahead of its drop',()=>{
 const s=source('mysql','items');s.writable=false;const model=modelFromSnapshots('mysql','app',[s]);model.tables[0]!.removed=true
 assert(compileSchemaModelPlan(model).errors.some(e=>e.includes('只读')))
 s.writable=true;const replacement=modelFromSnapshots('mysql','app',[s]);replacement.tables[0]!.removed=true;add(replacement,draft('mysql','items'))
 assert(compileSchemaModelPlan(replacement).errors.some(e=>e.includes('分开')))
})

test('renaming a new table updates references while preserving snapshot and optimistic-save tokens',()=>{
 const model=newSchemaModel('mysql','app'),a=draft('mysql','a'),b=draft('mysql','b',[newTableColumn('mysql','a_id')]);b.foreignKeys=[fk('fk_a','a_id','a')]
 const aNode=add(model,a);add(model,b)
 const renamed=renameSchemaModelTable(model,aNode.id,'renamed')
 assert.equal(renamed.tables[0]!.definition!.name,'renamed');assert.equal(renamed.tables[1]!.definition!.foreignKeys![0]!.parent,'renamed');assert.equal(model.tables[0]!.definition!.name,'a');assert.equal(renamed.updatedAt,model.updatedAt)
 assert.equal(compileSchemaModelPlan(renamed).errors.length,0)
 assert.throws(()=>renameSchemaModelTable(renamed,aNode.id,'b'),/名称重复/)
 const sqlite=newSchemaModel('sqlite','main'),parent=add(sqlite,draft('sqlite','customers')),child=draft('sqlite','orders',[newTableColumn('sqlite','customer_id')]);child.foreignKeys=[fk('fk_customer','customer_id','CUSTOMERS')];add(sqlite,child)
 const renamedSqlite=renameSchemaModelTable(sqlite,parent.id,'clients')
 assert.equal(renamedSqlite.tables[1]!.definition!.foreignKeys![0]!.parent,'clients');assert.equal(projectSchemaModel(renamedSqlite).relations[0]!.targetTableId,parent.id)
})

test('SVG exports escape names and metadata, include external nodes and explicitly count hidden fields',()=>{
 const name='<script>alert("x")</script>',s=source('mysql','safe',Array.from({length:15},(_,i)=>newTableColumn('mysql','column_'+i)))
 // Native metadata is displayed exactly even when its name is outside the
 // conservative editing subset. It must never become executable SVG markup.
 s.entity=name;s.columns[1]!.name='<image href="https://evil.invalid">';s.columns[1]!.type='TEXT & <foreignObject>';s.columns[1]!.defaultExpression='" onload="alert(1)'
 const model=modelFromSnapshots('mysql','app',[s],'<img src=x onerror=alert(1)>',{[name]:[{...fk('external','id','other'),parentDatabase:'archive'}]})
 const svg=schemaModelSvg(model)
 assert(svg.startsWith('<svg xmlns='));assert(!svg.includes('<script>'));assert(!svg.includes('<image '));assert(!svg.includes('<foreignObject>'));assert(!svg.includes(' onload="'))
 assert(svg.includes('&lt;script&gt;'));assert(svg.includes('archive'));assert(svg.includes('external'));assert(svg.includes('+ 4 more columns'))
 assert(svg.includes('fill="#f8fafc"'));assert(!svg.includes('<style>'));assert(!svg.includes('xlink:href'))
})
