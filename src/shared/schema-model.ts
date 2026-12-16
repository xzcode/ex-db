import {compileDesignChanges,createDesignStatements,foreignClause,type DesignForeignKey,type ExistingColumn,type ExtendedTableDraft,type TableChange,type TableDesignSnapshot} from './object-design'
import {designIdentifier,type TableColumnDraft} from './table-designer'
import {needsSqliteRebuild} from './sqlite-rebuild'
import {protectedDatabase} from './database-admin'
import {mysqlVersionNumber} from './mysql-designer-options'

export type SchemaModelKind='mysql'|'mariadb'|'sqlite'
export type SchemaModelForeignRule='RESTRICT'|'CASCADE'|'SET NULL'|'NO ACTION'|'SET DEFAULT'
/** These are metadata, not executable SQL. SQLite can have SET DEFAULT or an
 * implicit reference to the parent's primary key which the editor cannot rewrite. */
export interface SchemaModelForeignKey {
 name:string;columns:string[];parent:string;parentDatabase?:string;parentColumns:string[]
 onDelete:SchemaModelForeignRule;onUpdate:SchemaModelForeignRule;editable?:boolean;implicitParent?:boolean
}
export interface SchemaModelTable {
 id:string;x:number;y:number;source?:TableDesignSnapshot;definition?:ExtendedTableDraft
 changes:TableChange[];foreignKeys?:SchemaModelForeignKey[];removed?:boolean
}
export interface SchemaModelDocument {
 format:'ex-db-schema-model';version:1;id:string;name:string;kind:SchemaModelKind;database:string
 createdAt:string;updatedAt:string;view:{x:number;y:number;zoom:number};tables:SchemaModelTable[]
}
export interface SchemaModelSummary {id:string;name:string;kind:SchemaModelKind;database:string;updatedAt:string;tableCount:number}
export interface SchemaModelTableView {
 id:string;database:string;name:string;x:number;y:number;width:number;height:number
 columns:ExistingColumn[];primaryKeys:string[];foreignKeys:SchemaModelForeignKey[]
 removed:boolean;existing:boolean;writable:boolean;changed:boolean
}
export interface SchemaModelRelation extends SchemaModelForeignKey {
 id:string;sourceTableId:string;targetTableId?:string;sourceDatabase:string;sourceTable:string
 parentDatabase:string;removed:boolean;missingColumns:boolean
}
export interface SchemaModelGraph {tables:SchemaModelTableView[];relations:SchemaModelRelation[]}
export interface SchemaModelPlanStep {
 tableId:string;database:string;table:string;kind:'create'|'alter'|'drop'|'foreign';statements:string[]
 destructive:boolean;blockedForEditor:boolean;sourceRevision?:string
}
export interface SchemaModelPlan {
 steps:SchemaModelPlanStep[];sql:string;warnings:string[];errors:string[];destructive:boolean;editorSafe:boolean
}
export const SCHEMA_MODEL_FORMAT='ex-db-schema-model'
export const SCHEMA_MODEL_VERSION=1
export const SCHEMA_MODEL_MAX_TABLES=200
export const SCHEMA_MODEL_MAX_BYTES=8*1024*1024
export const SCHEMA_MODEL_MAX_COLUMNS=10000
export const SCHEMA_MODEL_TABLE_WIDTH=280
export const SCHEMA_MODEL_HEADER_HEIGHT=48
export const SCHEMA_MODEL_ROW_HEIGHT=24
export const SCHEMA_MODEL_VISIBLE_COLUMNS=12
export const schemaModelKinds=['mysql','mariadb','sqlite'] as const
export const schemaModelError=(message='模型文件无效')=>Error('SCHEMA_MODEL: '+message)
export function modelTableName(table:SchemaModelTable){return table.source?.entity||table.definition?.name||''}
export function schemaTableHeight(tableOrColumns:number|{columns:unknown[]}){
 const count=typeof tableOrColumns==='number'?tableOrColumns:tableOrColumns.columns.length
 return SCHEMA_MODEL_HEADER_HEIGHT+Math.min(SCHEMA_MODEL_VISIBLE_COLUMNS,count)*SCHEMA_MODEL_ROW_HEIGHT+(count>SCHEMA_MODEL_VISIBLE_COLUMNS?SCHEMA_MODEL_ROW_HEIGHT:0)
}

const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value))
const own=(value:Record<string,unknown>,key:string)=>Object.hasOwn(value,key)&&value[key]!==undefined
const bad=():never=>{throw schemaModelError()}
const lexical=(a:string,b:string)=>a<b?-1:a>b?1:0
const foldAscii=(value:string)=>value.replace(/[A-Z]/g,c=>c.toLowerCase())
function text(value:unknown,max=200,empty=false):asserts value is string {
 if(typeof value!=='string'||(!empty&&!value.length)||value.length>max||value.includes('\0'))bad()
}
function bool(value:unknown):asserts value is boolean {if(typeof value!=='boolean')bad()}
function number(value:unknown,min:number,max:number):asserts value is number {if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)bad()}
function list(value:unknown,max:number,min=0):asserts value is unknown[] {if(!Array.isArray(value)||value.length>max||value.length<min)bad()}
function obj(value:unknown,keys:readonly string[],required:readonly string[]=[]):Record<string,unknown> {
 if(!value||typeof value!=='object'||Array.isArray(value))bad()
 const v=value as Record<string,unknown>
 if(Object.keys(v).some(k=>!keys.includes(k))||required.some(k=>!own(v,k)))bad()
 return v
}
function optionalText(v:Record<string,unknown>,keys:string[],max=200){for(const key of keys)if(own(v,key))text(v[key],max,true)}
function optionalBool(v:Record<string,unknown>,keys:string[]){for(const key of keys)if(own(v,key))bool(v[key])}
function names(value:unknown,max=500,min=0){list(value,max,min);for(const v of value)text(v);if(new Set(value).size!==value.length)bad()}
function choice(value:unknown,values:readonly unknown[]){if(!values.includes(value))bad()}
function encoding(value:unknown){const v=obj(value,['charset','collation']);optionalText(v,['charset','collation'],128)}
function columnDraft(value:unknown){
 const keys=['name','type','parameters','nullable','key','autoIncrement','unsigned','defaultMode','defaultValue','comment','enumValues','charset','collation','onUpdate','generatedMode','generatedExpression','codec']
 const v=obj(value,keys,keys.slice(0,10))
 text(v.name,200,true);text(v.type,200,true);text(v.parameters,512,true);text(v.defaultValue,65536,true);text(v.comment,65536,true)
 for(const k of ['nullable','key','autoIncrement','unsigned'])bool(v[k])
 choice(v.defaultMode,['none','null','literal','current-timestamp','expression'])
 if(own(v,'enumValues')){list(v.enumValues,4096);for(const x of v.enumValues)text(x,4096,true)}
 optionalText(v,['charset','collation'],128);optionalText(v,['generatedExpression'],65536);optionalText(v,['codec'],1024)
 if(own(v,'onUpdate'))choice(v.onUpdate,['none','current-timestamp'])
 if(own(v,'generatedMode'))choice(v.generatedMode,['none','virtual','stored','materialized','alias'])
}
function foreign(value:unknown,metadata=false){
 const v=obj(value,['name','columns','parent','parentDatabase','parentColumns','onDelete','onUpdate',...(metadata?['editable','implicitParent']:[])],['name','columns','parent','parentColumns','onDelete','onUpdate'])
 text(v.name,200,true);text(v.parent,200,true);optionalText(v,['parentDatabase']);names(v.columns,metadata?500:32,metadata?1:0);names(v.parentColumns,metadata?500:32)
 const rules=['RESTRICT','CASCADE','SET NULL','NO ACTION',...(metadata?['SET DEFAULT']:[])]
 choice(v.onDelete,rules);choice(v.onUpdate,rules);optionalBool(v,['editable','implicitParent'])
 if(metadata&&v.columns instanceof Array&&v.parentColumns instanceof Array&&v.columns.length!==v.parentColumns.length&&!(v.implicitParent===true&&!v.parentColumns.length))bad()
}
function indexDraft(value:unknown){
 const v=obj(value,['name','columns','unique','nativeType','comment','optimizer','method','granularity'],['name','columns','unique'])
 text(v.name,200,true);bool(v.unique);list(v.columns,32)
 for(const c of v.columns){const x=obj(c,['name','direction','prefix'],['name','direction']);text(x.name,200,true);choice(x.direction,['ASC','DESC']);if(own(x,'prefix'))number(x.prefix,1,3072)}
 if(own(v,'nativeType'))choice(v.nativeType,['BTREE','HASH','FULLTEXT','SPATIAL'])
 if(own(v,'optimizer'))choice(v.optimizer,['enabled','disabled'])
 if(own(v,'method'))choice(v.method,['minmax','set','bloom_filter'])
 if(own(v,'granularity'))number(v.granularity,1,8192)
 optionalText(v,['comment'],65536)
}
function checkDraft(value:unknown){
 const v=obj(value,['name','column','operator','valueType','value','expression'],['name','column','operator','valueType','value'])
 text(v.name,200,true);text(v.column,200,true);text(v.value,65536,true);optionalText(v,['expression'],65536)
 choice(v.operator,['=','!=','<','<=','>','>=','IS NULL','IS NOT NULL']);choice(v.valueType,['text','number'])
}
function tableDraft(value:unknown){
 const v=obj(value,['name','columns','engine','encoding','comment','indexes','foreignKeys','checks','mysqlPartition','mysqlOptions'],['name','columns'])
 text(v.name,200,true);list(v.columns,500);for(const c of v.columns)columnDraft(c)
 optionalText(v,['engine'],200);optionalText(v,['comment'],65536);if(own(v,'encoding'))encoding(v.encoding)
 if(own(v,'indexes')){list(v.indexes,500);for(const i of v.indexes)indexDraft(i)}
 if(own(v,'foreignKeys')){list(v.foreignKeys,200);for(const f of v.foreignKeys)foreign(f)}
 if(own(v,'checks')){list(v.checks,200);for(const c of v.checks)checkDraft(c)}
 if(own(v,'mysqlPartition')){const p=obj(v.mysqlPartition,['method','columns','count'],['method','columns','count']);choice(p.method,['HASH','KEY']);names(p.columns,32);number(p.count,1,128)}
 if(own(v,'mysqlOptions')){const p=obj(v.mysqlOptions,['rowFormat','autoIncrementStart']);if(own(p,'rowFormat'))choice(p.rowFormat,['DEFAULT','DYNAMIC','COMPACT','REDUNDANT','COMPRESSED']);optionalText(p,['autoIncrementStart'],20)}
}
function change(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))bad()
 const c=value as Record<string,unknown>
 switch(c.kind){
  case 'add-column':obj(c,['kind','column'],['column']);columnDraft(c.column);break
  case 'modify-column':obj(c,['kind','name','column'],['name','column']);text(c.name);columnDraft(c.column);break
  case 'rename-column':case 'rename-index':obj(c,['kind','name','next'],['name','next']);text(c.name);text(c.next,200,true);break
  case 'drop-column':case 'drop-index':case 'drop-foreign':case 'drop-check':obj(c,['kind','name'],['name']);text(c.name);break
  case 'add-index':obj(c,['kind','index'],['index']);indexDraft(c.index);break
  case 'add-foreign':obj(c,['kind','foreign'],['foreign']);foreign(c.foreign);break
  case 'add-check':obj(c,['kind','check'],['check']);checkDraft(c.check);break
  case 'set-primary':obj(c,['kind','columns'],['columns']);names(c.columns,32);break
  case 'index-optimizer':obj(c,['kind','name','optimizer'],['name','optimizer']);text(c.name);choice(c.optimizer,['enabled','disabled']);break
  case 'move-column':obj(c,['kind','name','after'],['name','after']);text(c.name);if(c.after!==null)text(c.after);break
  case 'sqlite-options':obj(c,['kind','strict'],['strict']);bool(c.strict);break
  case 'options':obj(c,['kind','encoding','engine','comment','rowFormat','autoIncrementStart']);if(own(c,'encoding'))encoding(c.encoding);optionalText(c,['engine']);optionalText(c,['comment'],65536);optionalText(c,['autoIncrementStart'],20);if(own(c,'rowFormat'))choice(c.rowFormat,['DEFAULT','DYNAMIC','COMPACT','REDUNDANT','COMPRESSED']);break
  default:bad()
 }
}
function rebuild(value:unknown){
 const v=obj(value,['tableSql','columns','constraints','primary','indexes','triggers','withoutRowid','strict','rowid','rowidAlias','autoIncrement','available','reason'],['tableSql','columns','constraints','primary','indexes','triggers','withoutRowid','strict','available'])
 text(v.tableSql,1024*1024);names(v.primary);list(v.columns,500);list(v.constraints,1000)
 for(const raw of v.columns){const c=obj(raw,['name','sql','draft','inlinePrimary'],['name','sql','inlinePrimary']);text(c.name);text(c.sql,65536);bool(c.inlinePrimary);if(own(c,'draft'))columnDraft(c.draft)}
 for(const raw of v.constraints){const c=obj(raw,['name','sql','kind'],['name','sql','kind']);text(c.name);text(c.sql,65536);choice(c.kind,['primary','foreign','check','unique'])}
 for(const key of ['indexes','triggers']){list(v[key],500);for(const raw of v[key] as unknown[]){const c=obj(raw,['name','sql'],['name','sql']);text(c.name);text(c.sql,1024*1024)}}
 for(const key of ['withoutRowid','strict','available'])bool(v[key])
 optionalText(v,['rowid','rowidAlias','autoIncrement']);optionalText(v,['reason'],4096)
}
function snapshot(value:unknown,kind:SchemaModelKind,database:string){
 const v=obj(value,['kind','database','entity','engine','definition','columns','indexes','constraints','options','revision','writable','primaryKeys','sqliteRebuild'],['kind','database','entity','engine','definition','columns','indexes','constraints','options','revision','writable'])
 if(v.kind!==kind||v.database!==database)throw schemaModelError('模型与源表的数据库类型或数据库不一致')
 text(v.entity);text(v.engine,200,true);text(v.definition,1024*1024);text(v.revision,64);if(!/^[a-f0-9]{64}$/.test(v.revision))bad();bool(v.writable)
 list(v.columns,500,1);list(v.indexes,500);list(v.constraints,1000)
 for(const raw of v.columns){
  const c=obj(raw,['name','type','nullable','key','defaultExpression','extra','comment','draft','collation','protected','nativeDefinition'],['name','type','nullable','key'])
  text(c.name);text(c.type,2048,true);bool(c.nullable);bool(c.key);optionalText(c,['defaultExpression','comment','nativeDefinition'],65536);optionalText(c,['extra'],4096);optionalText(c,['collation'],128);optionalBool(c,['protected']);if(own(c,'draft'))columnDraft(c.draft)
 }
 const cols=(v.columns as ExistingColumn[]).map(c=>c.name);if(new Set(cols).size!==cols.length)bad()
 for(const raw of v.indexes){const i=obj(raw,['name','definition','primary','columns','droppable','nativeType','optimizer','comment','unique','partial','expression','prefix','foreignCompatible'],['name','definition','droppable']);text(i.name);text(i.definition,65536,true);bool(i.droppable);optionalBool(i,['primary','unique','partial','expression','prefix','foreignCompatible']);optionalText(i,['nativeType']);optionalText(i,['comment'],65536);if(own(i,'columns'))names(i.columns);if(own(i,'optimizer'))choice(i.optimizer,['enabled','disabled'])}
 for(const raw of v.constraints){const c=obj(raw,['name','definition','kind','droppable','foreign'],['name','definition','kind']);text(c.name);text(c.definition,1024*1024,true);choice(c.kind,['foreign','check','trigger','other']);optionalBool(c,['droppable']);if(own(c,'foreign'))foreign(c.foreign)}
 const options=v.options;if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).length>80)bad();for(const [k,x] of Object.entries(options as Record<string,unknown>)){text(k,128);text(x,65536,true)}
 if(own(v,'primaryKeys'))names(v.primaryKeys)
 if(own(v,'sqliteRebuild')){if(kind!=='sqlite')bad();rebuild(v.sqliteRebuild)}
}
/** Reject cyclic/accessor/prototyped payloads before JSON serialization. Model
 * imports never accept connection configurations or arbitrary extensions. */
function jsonClone(input:unknown):unknown {
 const seen=new Set<object>();let nodes=0,bytes=0
 const visit=(value:unknown,depth:number)=>{
  if(++nodes>250000||depth>24)throw schemaModelError('模型内容超过限制')
  if(value===null||value===undefined||typeof value==='boolean')return
  if(typeof value==='string'){if(value.length>SCHEMA_MODEL_MAX_BYTES)throw schemaModelError('模型文件超过 8 MiB');bytes+=new TextEncoder().encode(value).length;if(bytes>SCHEMA_MODEL_MAX_BYTES)throw schemaModelError('模型文件超过 8 MiB');return}
  if(typeof value==='number'){if(!Number.isFinite(value))bad();return}
  if(typeof value!=='object')bad()
  const o=value as object,p=Object.getPrototypeOf(o)
  if(seen.has(o)||!Array.isArray(o)&&p!==Object.prototype&&p!==null)bad()
  seen.add(o)
  if(Object.getOwnPropertySymbols(o).length)bad()
  for(const [k,d] of Object.entries(Object.getOwnPropertyDescriptors(o))){
   if(Array.isArray(o)&&k==='length')continue
   if(['__proto__','prototype','constructor'].includes(k)||d.get||d.set)bad()
   bytes+=k.length+4;if(bytes>SCHEMA_MODEL_MAX_BYTES)throw schemaModelError('模型文件超过 8 MiB')
   if(Array.isArray(o)&&d.value===undefined)bad()
   visit(d.value,depth+1)
  }
  seen.delete(o)
 }
 visit(input,0)
 const json=JSON.stringify(input)
 if(!json||new TextEncoder().encode(json).length>SCHEMA_MODEL_MAX_BYTES)throw schemaModelError('模型文件超过 8 MiB')
 return JSON.parse(json)
}
/** Structural validation deliberately permits an unfinished design. SQL
 * compilation separately reports invalid types, missing references or names. */
export function validateSchemaModel(input:unknown):SchemaModelDocument {
 const value=jsonClone(input),v=obj(value,['format','version','id','name','kind','database','createdAt','updatedAt','view','tables'],['format','version','id','name','kind','database','createdAt','updatedAt','view','tables'])
 if(v.format!==SCHEMA_MODEL_FORMAT||v.version!==SCHEMA_MODEL_VERSION)throw schemaModelError('不支持的模型文件格式或版本')
 text(v.id,100);if(!/^[A-Za-z0-9_-]{1,100}$/.test(v.id))bad();text(v.name,200);text(v.database);choice(v.kind,schemaModelKinds)
 if(v.kind==='sqlite'&&v.database!=='main')throw schemaModelError('SQLite 模型只支持 main 数据库')
 for(const key of ['createdAt','updatedAt']){text(v[key],30);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v[key] as string)||!Number.isFinite(Date.parse(v[key] as string)))bad()}
 const view=obj(v.view,['x','y','zoom'],['x','y','zoom']);number(view.x,-1000000,1000000);number(view.y,-1000000,1000000);number(view.zoom,0.1,3)
 list(v.tables,SCHEMA_MODEL_MAX_TABLES);const ids=new Set<string>(),sources=new Set<string>();let columns=0
 for(const raw of v.tables){
  const table=obj(raw,['id','x','y','source','definition','changes','foreignKeys','removed'],['id','x','y','changes'])
  text(table.id,100);if(!/^[A-Za-z0-9_-]{1,100}$/.test(table.id)||ids.has(table.id))bad();ids.add(table.id)
  number(table.x,-1000000,1000000);number(table.y,-1000000,1000000);optionalBool(table,['removed'])
  if(own(table,'source')===own(table,'definition'))bad()
  if(own(table,'source')){snapshot(table.source,v.kind as SchemaModelKind,v.database as string);const s=table.source as TableDesignSnapshot;if(sources.has(s.entity))bad();sources.add(s.entity);columns+=s.columns.length}
  if(own(table,'definition')){tableDraft(table.definition);columns+=(table.definition as ExtendedTableDraft).columns.length}
  list(table.changes,200);if(!table.source&&table.changes.length)bad();for(const c of table.changes){change(c);if((c as TableChange).kind==='add-column')columns++}
  if(own(table,'foreignKeys')){if(!table.source)bad();list(table.foreignKeys,500);for(const f of table.foreignKeys)foreign(f,true)}
 }
 if(columns>SCHEMA_MODEL_MAX_COLUMNS)throw schemaModelError('模型字段总数超过 10000')
 return value as SchemaModelDocument
}
export function parseSchemaModel(json:string):SchemaModelDocument {
 if(typeof json!=='string'||json.length>SCHEMA_MODEL_MAX_BYTES||new TextEncoder().encode(json).length>SCHEMA_MODEL_MAX_BYTES)throw schemaModelError('模型文件超过 8 MiB')
 let value:unknown;try{value=JSON.parse(json)}catch{throw schemaModelError('模型不是有效的 JSON 文件')}
 return validateSchemaModel(value)
}
export function serializeSchemaModel(model:SchemaModelDocument){const value=validateSchemaModel(model),pretty=JSON.stringify(value,null,2)+'\n';return new TextEncoder().encode(pretty).length<=SCHEMA_MODEL_MAX_BYTES?pretty:JSON.stringify(value)}
export function modelSummary(model:SchemaModelDocument):SchemaModelSummary {return {id:model.id,name:model.name,kind:model.kind,database:model.database,updatedAt:model.updatedAt,tableCount:model.tables.filter(t=>!t.removed).length}}
export function newSchemaModel(kind:SchemaModelKind,database:string,name=database):SchemaModelDocument {
 const now=new Date().toISOString()
 return validateSchemaModel({format:SCHEMA_MODEL_FORMAT,version:SCHEMA_MODEL_VERSION,id:crypto.randomUUID(),name,kind,database,createdAt:now,updatedAt:now,view:{x:0,y:0,zoom:1},tables:[]})
}
export function modelFromSnapshots(kind:SchemaModelKind,database:string,snapshots:TableDesignSnapshot[],name=database,foreignKeysByEntity?:Record<string,SchemaModelForeignKey[]>):SchemaModelDocument {
 const model=newSchemaModel(kind,database,name)
 model.tables=snapshots.map((source,i)=>({id:'table-'+i,x:48,y:48,source:copy(source),changes:[],...(foreignKeysByEntity&&Object.hasOwn(foreignKeysByEntity,source.entity)?{foreignKeys:copy(foreignKeysByEntity[source.entity]!)}:{})}))
 return layoutSchemaModel(validateSchemaModel(model))
}

function displayedColumn(c:TableColumnDraft):ExistingColumn {
 const defaults=c.defaultMode==='none'?undefined:c.defaultMode==='null'?'NULL':c.defaultMode==='current-timestamp'?'CURRENT_TIMESTAMP':c.defaultValue
 return {name:c.name,type:c.type+(c.parameters?'('+c.parameters+')':'')+(c.unsigned?' UNSIGNED':''),nullable:c.nullable,key:c.key,draft:copy(c),comment:c.comment,defaultExpression:defaults,extra:c.autoIncrement?'AUTO INCREMENT':c.generatedMode&&c.generatedMode!=='none'?'GENERATED':''}
}
function projectedTable(model:SchemaModelDocument,table:SchemaModelTable):SchemaModelTableView {
 const source=table.source,definition=table.definition
 let columns=source?copy(source.columns):(definition?.columns||[]).map(displayedColumn)
 let primaryKeys=source?[...(source.primaryKeys||source.indexes.find(i=>i.primary)?.columns||source.columns.filter(c=>c.key).map(c=>c.name))]:columns.filter(c=>c.key).map(c=>c.name)
 let foreignKeys:SchemaModelForeignKey[]=source?copy(table.foreignKeys||source.constraints.flatMap(c=>c.foreign?[{...c.foreign,editable:c.droppable===true}]:[])):copy(definition?.foreignKeys||[])
 for(const c of table.changes){
  if(c.kind==='add-column')columns.push(displayedColumn(c.column))
  if(c.kind==='modify-column'){const i=columns.findIndex(v=>v.name===c.name);if(i>=0)columns[i]={...columns[i]!,...displayedColumn(c.column)}}
  if(c.kind==='rename-column'){
   columns=columns.map(v=>v.name===c.name?{...v,name:c.next,draft:v.draft?{...v.draft,name:c.next}:undefined}:v)
   primaryKeys=primaryKeys.map(n=>n===c.name?c.next:n)
   foreignKeys=foreignKeys.map(f=>({...f,columns:f.columns.map(n=>(model.kind==='sqlite'?foldAscii(n)===foldAscii(c.name):n===c.name)?c.next:n)}))
  }
  if(c.kind==='drop-column')columns=columns.filter(v=>v.name!==c.name)
  if(c.kind==='set-primary'){primaryKeys=[...c.columns];columns=columns.map(v=>({...v,key:c.columns.includes(v.name),draft:v.draft?{...v.draft,key:c.columns.includes(v.name)}:undefined}))}
  if(c.kind==='move-column'){const i=columns.findIndex(v=>v.name===c.name);if(i>=0){const [v]=columns.splice(i,1);columns.splice(c.after===null?0:columns.findIndex(v=>v.name===c.after)+1,0,v!)}}
  if(c.kind==='drop-foreign')foreignKeys=foreignKeys.filter(f=>f.name!==c.name)
  if(c.kind==='add-foreign')foreignKeys.push(copy(c.foreign))
 }
 return {id:table.id,database:model.database,name:modelTableName(table),x:table.x,y:table.y,width:SCHEMA_MODEL_TABLE_WIDTH,height:schemaTableHeight(columns.length),columns,primaryKeys,foreignKeys,removed:!!table.removed,existing:!!source,writable:source?.writable??true,changed:!source||!!table.removed||table.changes.length>0}
}
export function projectSchemaModel(model:SchemaModelDocument):SchemaModelGraph {
 const tables=model.tables.map(t=>projectedTable(model,t)),relations:SchemaModelRelation[]=[]
 const findTarget=(database:string,name:string)=>{
  // MySQL/MariaDB table-name case rules depend on the server. Never collapse
  // two distinct native tables or silently attach an external reference.
  const exact=tables.find(t=>t.database===database&&t.name===name)
  if(exact||model.kind!=='sqlite')return exact
  return tables.find(t=>t.database===database&&foldAscii(t.name)===foldAscii(name))
 }
 for(const table of tables){
  const node=model.tables.find(v=>v.id===table.id)!
  for(const [i,f] of table.foreignKeys.entries()){
   const parentDatabase=f.parentDatabase||model.database,target=findTarget(parentDatabase,f.parent)
   let parentColumns=[...f.parentColumns]
   // Native RENAME COLUMN also updates references. Only project that native
   // change onto pre-existing metadata, not a freshly typed FK proposal.
   const staged=node.changes.some(c=>c.kind==='add-foreign'&&c.foreign.name===f.name)||!node.source
   if(target&&!staged)for(const c of model.tables.find(v=>v.id===target.id)!.changes)if(c.kind==='rename-column')parentColumns=parentColumns.map(n=>(model.kind==='sqlite'?foldAscii(n)===foldAscii(c.name):n===c.name)?c.next:n)
   const match=(columns:ExistingColumn[],name:string)=>columns.some(c=>model.kind==='sqlite'?foldAscii(c.name)===foldAscii(name):c.name===name)
   relations.push({...copy(f),id:table.id+'-fk-'+i,sourceTableId:table.id,targetTableId:target?.id,sourceDatabase:table.database,sourceTable:table.name,parentDatabase,parentColumns,removed:table.removed||!!target?.removed,missingColumns:f.columns.length!==parentColumns.length||f.columns.some(c=>!match(table.columns,c))||!!target&&parentColumns.some(c=>!match(target.columns,c))})
  }
 }
 return {tables,relations}
}
export interface SchemaModelExternalTable {id:string;database:string;name:string;x:number;y:number;width:number;height:number;columns:string[]}
export function schemaModelExternalTables(graph:SchemaModelGraph):SchemaModelExternalTable[] {
 const entries=new Map<string,{database:string;name:string;columns:string[]}>()
 for(const relation of graph.relations.filter(r=>!r.targetTableId)){
  const key=JSON.stringify([relation.parentDatabase,relation.parent]),existing=entries.get(key)
  if(existing)existing.columns=[...new Set([...existing.columns,...relation.parentColumns])]
  else entries.set(key,{database:relation.parentDatabase,name:relation.parent,columns:[...relation.parentColumns]})
 }
 const x=Math.max(48,...graph.tables.map(t=>t.x+t.width))+120,y=Math.min(48,...graph.tables.map(t=>t.y))
 return [...entries.values()].sort((a,b)=>lexical(a.database,b.database)||lexical(a.name,b.name)).map((t,i)=>({...t,id:'external-'+i,x,y:y+i*120,width:SCHEMA_MODEL_TABLE_WIDTH,height:80}))
}
export interface SchemaModelBounds {x:number;y:number;width:number;height:number}
export function schemaModelBounds(graph:SchemaModelGraph):SchemaModelBounds {
 const nodes=[...graph.tables,...schemaModelExternalTables(graph)]
 const x=Math.min(0,...nodes.map(n=>n.x-48)),y=Math.min(0,...nodes.map(n=>n.y-48)),right=Math.max(480,...nodes.map(n=>n.x+n.width+100)),bottom=Math.max(240,...nodes.map(n=>n.y+n.height+72))
 return {x,y,width:right-x,height:bottom-y}
}
/** Deterministic SCC-aware layering. Cycles remain in a single layer, while
 * disconnected components get separate vertical bands and never overlap. */
export function layoutSchemaModel(input:SchemaModelDocument):SchemaModelDocument {
 const model=copy(input),graph=projectSchemaModel(model),nodes=new Map(graph.tables.map(t=>[t.id,t]))
 const sorted=[...nodes.keys()].sort((a,b)=>lexical(nodes.get(a)!.name,nodes.get(b)!.name)||lexical(a,b))
 const parents=new Map(sorted.map(id=>[id,new Set<string>()])),adjacent=new Map(sorted.map(id=>[id,new Set<string>()]))
 for(const r of graph.relations)if(r.targetTableId&&r.targetTableId!==r.sourceTableId){parents.get(r.sourceTableId)!.add(r.targetTableId);adjacent.get(r.sourceTableId)!.add(r.targetTableId);adjacent.get(r.targetTableId)!.add(r.sourceTableId)}
 const components:string[][]=[],visited=new Set<string>()
 for(const first of sorted)if(!visited.has(first)){const component:string[]=[],queue=[first];visited.add(first);for(let i=0;i<queue.length;i++){const id=queue[i]!;component.push(id);for(const other of adjacent.get(id)!)if(!visited.has(other)){visited.add(other);queue.push(other)}}components.push(component.sort((a,b)=>sorted.indexOf(a)-sorted.indexOf(b)))}
 let band=48
 for(const component of components){
  let serial=0;const indexes=new Map<string,number>(),low=new Map<string,number>(),stack:string[]=[],onStack=new Set<string>(),groups:string[][]=[]
  const visit=(id:string)=>{indexes.set(id,serial);low.set(id,serial++);stack.push(id);onStack.add(id)
   for(const parent of parents.get(id)!){if(!indexes.has(parent)){visit(parent);low.set(id,Math.min(low.get(id)!,low.get(parent)!))}else if(onStack.has(parent))low.set(id,Math.min(low.get(id)!,indexes.get(parent)!))}
   if(low.get(id)===indexes.get(id)){const group:string[]=[];let member:string;do{member=stack.pop()!;onStack.delete(member);group.push(member)}while(member!==id);groups.push(group)}
  }
  for(const id of component)if(!indexes.has(id))visit(id)
  const groupOf=new Map(groups.flatMap((g,i)=>g.map(id=>[id,i] as const))),levels=new Map<number,number>()
  const level=(index:number):number=>{if(levels.has(index))return levels.get(index)!;let value=0;for(const id of groups[index]!)for(const parent of parents.get(id)!){const other=groupOf.get(parent)!;if(other!==index)value=Math.max(value,level(other)+1)}levels.set(index,value);return value}
  const columns=new Map<number,string[]>()
  for(const id of component){const l=level(groupOf.get(id)!),col=columns.get(l)||[];col.push(id);columns.set(l,col)}
  let bottom=band
  for(const [l,ids] of columns){let y=band;for(const id of ids){const table=model.tables.find(t=>t.id===id)!;table.x=48+l*(SCHEMA_MODEL_TABLE_WIDTH+140);table.y=y;y+=nodes.get(id)!.height+72}bottom=Math.max(bottom,y)}
  band=bottom+72
 }
 return model
}

function errorMessage(error:unknown){return error instanceof Error?error.message:String(error)}
function uniqueKeys(table:SchemaModelTable,view:SchemaModelTableView):string[][] {
 let indexes=table.source?table.source.indexes.filter(i=>{
  if(i.primary||i.unique===false||!(i.unique===true||/^UNIQUE\b/i.test(i.definition))||i.partial||i.expression||i.foreignCompatible===false)return false
  // Prefer native PRAGMA/SHOW INDEX flags. Older imported metadata has only
  // a display definition; nested expressions/prefixes cannot prove a key.
  if(table.source!.kind!=='sqlite'&&(i.prefix===true||i.prefix===undefined&&/\(\d+\)/.test(i.definition)||i.expression===undefined&&/\([^)]*\(/.test(i.definition)))return false
  return true
 }).map(i=>({name:i.name,columns:[...(i.columns||[])]})):table.definition?.indexes?.filter(i=>i.unique&&i.columns.every(c=>c.prefix===undefined)).map(i=>({name:i.name,columns:i.columns.map(c=>c.name)}))||[]
 for(const c of table.changes){
  if(c.kind==='drop-index')indexes=indexes.filter(i=>i.name!==c.name)
  if(c.kind==='rename-index')indexes=indexes.map(i=>i.name===c.name?{...i,name:c.next}:i)
  if(c.kind==='add-index'&&c.index.unique&&c.index.columns.every(c=>c.prefix===undefined))indexes.push({name:c.index.name,columns:c.index.columns.map(v=>v.name)})
  if(c.kind==='rename-column')indexes=indexes.map(i=>({...i,columns:i.columns.map(n=>n===c.name?c.next:n)}))
 }
 const primary=table.source&&!table.changes.some(c=>c.kind==='set-primary')&&table.source.indexes.some(i=>i.primary&&i.foreignCompatible===false)?[]:view.primaryKeys
 return [primary,...indexes.map(i=>i.columns)].filter(k=>k.length>0)
}
function dropOrder(tables:SchemaModelTable[],graph:SchemaModelGraph):{ordered:SchemaModelTable[];cyclic:Set<string>} {
 const remaining=new Set(tables.map(t=>t.id)),ordered:SchemaModelTable[]=[]
 while(remaining.size){
  const candidates=tables.filter(t=>remaining.has(t.id)&&!graph.relations.some(r=>r.targetTableId===t.id&&r.sourceTableId!==t.id&&remaining.has(r.sourceTableId)))
  if(!candidates.length)break
  for(const t of candidates){ordered.push(t);remaining.delete(t.id)}
 }
 return {ordered:[...ordered,...tables.filter(t=>remaining.has(t.id))],cyclic:remaining}
}
const destructiveChange=(c:TableChange)=>c.kind.startsWith('drop-')||c.kind==='modify-column'||c.kind==='set-primary'||c.kind==='sqlite-options'||c.kind==='options'&&(c.engine!==undefined||c.encoding!==undefined)
/** Produce review-only steps. The main process never executes a saved model's
 * source SQL. Native rebuild fragments are labelled inspection-only, since the
 * real table designer must re-read metadata, preserve sequences and assert its
 * row/foreign-key checks in a transaction before applying them. */
export function compileSchemaModelPlan(input:SchemaModelDocument):SchemaModelPlan {
 const result:SchemaModelPlan={steps:[],sql:'',warnings:[],errors:[],destructive:false,editorSafe:false}
 let model:SchemaModelDocument
 try{model=validateSchemaModel(input)}catch(e){result.errors.push(errorMessage(e));return result}
 const graph=projectSchemaModel(model),tableById=new Map(model.tables.map(t=>[t.id,t])),viewById=new Map(graph.tables.map(t=>[t.id,t]))
 const warn=(message:string)=>{if(!result.warnings.includes(message))result.warnings.push(message)}
 const error=(message:string)=>{if(!result.errors.includes(message))result.errors.push(message)}
 const active=model.tables.filter(t=>!t.removed)
 const namesSeen=new Map<string,SchemaModelTable>()
 for(const table of active){
  const name=modelTableName(table),key=model.kind==='sqlite'?foldAscii(name):name
  if(namesSeen.has(key))error('表名称重复：'+name)
  else namesSeen.set(key,table)
  if(!table.source&&active.some(other=>other!==table&&modelTableName(other).toLowerCase()===name.toLowerCase()))error('新表名称与现有模型表冲突：'+name)
  if(!table.source&&model.tables.some(other=>other.source&&other.removed&&modelTableName(other).toLowerCase()===name.toLowerCase()))error('同名表的删除和重新创建需要分开生成计划：'+name)
 }
 if(model.kind==='sqlite'){
  // SQLite names indexes in the schema namespace, not inside each table.
  // Removed tables and explicitly dropped indexes are freed before CREATE.
  const objects=new Map<string,{proposed:boolean;description:string}>()
  const remember=(name:string,proposed:boolean,description:string)=>{const key=foldAscii(name),prior=objects.get(key);if(prior&&(proposed||prior.proposed))error('SQLite 对象名称冲突：'+name+' ('+prior.description+' / '+description+')');else if(!prior)objects.set(key,{proposed,description})}
  for(const table of active)remember(modelTableName(table),!table.source,'table')
  for(const table of active){
   let indexes=table.source?table.source.indexes.filter(i=>!i.primary).map(i=>({name:i.name,proposed:false})):(table.definition?.indexes||[]).map(i=>({name:i.name,proposed:true}))
   for(const c of table.changes){if(c.kind==='drop-index')indexes=indexes.filter(i=>i.name!==c.name);if(c.kind==='add-index')indexes.push({name:c.index.name,proposed:true})}
   for(const index of indexes)remember(index.name,index.proposed,modelTableName(table)+'.index')
  }
 }else{
  const sources=model.tables.flatMap(t=>t.source?[t.source]:[])
  // MariaDB 12.1 relaxed FK naming to per-table. An offline new model uses
  // portable names unless every native source advertises that capability.
  const tableScoped=model.kind==='mariadb'&&sources.length>0&&sources.every(s=>mysqlVersionNumber(s.options.serverVersion)>=12001000)
  if(!tableScoped){const named=new Map<string,{table:string;proposed:boolean}>()
   for(const relation of graph.relations){const table=tableById.get(relation.sourceTableId)!;if(table.removed)continue
    const proposed=!table.source||table.changes.some(c=>c.kind==='add-foreign'&&c.foreign.name===relation.name),key=relation.name.toLowerCase(),prior=named.get(key)
    if(prior&&(proposed||prior.proposed))error('外键名称在数据库内重复：'+relation.name+' ('+prior.table+' / '+relation.sourceTable+')')
    else if(!prior)named.set(key,{table:relation.sourceTable,proposed})
   }
  }
 }
 for(const relation of graph.relations){
  const child=tableById.get(relation.sourceTableId)!,parent=relation.targetTableId?tableById.get(relation.targetTableId):undefined
  if(child.removed)continue
  const isNew=!child.source||child.changes.some(c=>c.kind==='add-foreign'&&c.foreign.name===relation.name)
  if(parent?.removed){error('删除表前请先移除引用它的外键：'+relation.sourceTable+'.'+relation.name+' → '+relation.parent);continue}
  if(relation.missingColumns){
   if(isNew||child.changes.length||parent?.changes.length)error('外键字段缺失或数量不匹配：'+relation.sourceTable+'.'+relation.name)
   else warn('外键元数据不完整，保留关联以供检查：'+relation.sourceTable+'.'+relation.name)
  }
  if(!parent){warn('模型未包含外键目标，请在目标数据库核对：'+relation.parentDatabase+'.'+relation.parent);continue}
  if(isNew&&!relation.missingColumns){
   const parentView=viewById.get(parent.id)!,keys=uniqueKeys(parent,parentView),equal=(a:string,b:string)=>model.kind==='sqlite'?foldAscii(a)===foldAscii(b):a===b
   if(!keys.some(k=>k.length===relation.parentColumns.length&&k.every((n,i)=>equal(n,relation.parentColumns[i]!)))){
    const unprovenCollation=model.kind==='sqlite'&&parent.source?.indexes.some(i=>i.foreignCompatible===false&&!i.partial&&!i.expression&&i.columns?.length===relation.parentColumns.length&&i.columns.every((n,i)=>equal(n,relation.parentColumns[i]!)))
    error((unprovenCollation?'SQLite 外键目标的排序规则无法安全确认，请通过原生表设计器核对：':'新增外键必须引用完整主键或唯一索引：')+relation.sourceTable+'.'+relation.name)
   }
   if(model.kind!=='sqlite'&&parent.source&&parent.source.engine.toUpperCase()!=='INNODB'||model.kind!=='sqlite'&&parent.definition?.engine&&parent.definition.engine.toUpperCase()!=='INNODB')error('外键目标必须是 InnoDB 表：'+relation.parent)
  }
 }
 const foreignDrops:SchemaModelPlanStep[]=[],creates:SchemaModelPlanStep[]=[],alters:SchemaModelPlanStep[]=[],foreignAdds:SchemaModelPlanStep[]=[],drops:SchemaModelPlanStep[]=[]
 const step=(table:SchemaModelTable,kind:SchemaModelPlanStep['kind'],statements:string[],destructive=false,blockedForEditor=false):SchemaModelPlanStep=>({tableId:table.id,database:model.database,table:modelTableName(table),kind,statements,destructive,blockedForEditor,...(table.source?{sourceRevision:table.source.revision}:{})})
 for(const table of model.tables){
  if(table.removed)continue
  try{
   if(table.definition){
    const definition=table.definition
    // Validate the complete draft first; only then split native MySQL FKs
    // after all CREATE statements so self references and cycles work.
    const complete=createDesignStatements(model.kind,model.database,definition)
    if(model.kind==='sqlite')creates.push(step(table,'create',complete))
    else{
     creates.push(step(table,'create',createDesignStatements(model.kind,model.database,{...definition,foreignKeys:[]})))
     if(definition.foreignKeys?.length){const fields=new Set(definition.columns.map(c=>c.name));foreignAdds.push(step(table,'foreign',['ALTER TABLE '+designIdentifier(model.kind,model.database)+'.'+designIdentifier(model.kind,definition.name)+'\n  '+definition.foreignKeys.map(f=>'ADD '+foreignClause(model.kind,f,fields,model.database)).join(',\n  ')]))}
    }
   }else if(table.source&&table.changes.length){
    const source=table.source,changes=table.changes
    const complete=compileDesignChanges(source,changes)
    const nativeFragments=model.kind==='sqlite'&&needsSqliteRebuild(changes)||changes.some(c=>c.kind==='move-column')
    if(nativeFragments){
     alters.push(step(table,'alter',complete,changes.some(destructiveChange),true))
     warn('此修改包含原生结构重建或原始字段定义，只能预览；请通过表设计器重新读取并执行：'+source.entity)
    }else if(model.kind==='sqlite')alters.push(step(table,'alter',complete,changes.some(destructiveChange)))
    else{
     const remove=changes.filter((c):c is Extract<TableChange,{kind:'drop-foreign'}>=>c.kind==='drop-foreign'),add=changes.filter((c):c is Extract<TableChange,{kind:'add-foreign'}>=>c.kind==='add-foreign'),ordinary=changes.filter(c=>c.kind!=='drop-foreign'&&c.kind!=='add-foreign')
     if(remove.some(c=>!source.constraints.some(f=>f.kind==='foreign'&&f.name===c.name)))throw schemaModelError('请先从修改计划移除相互抵消的新增和删除外键：'+source.entity)
     if(remove.length)foreignDrops.push(step(table,'foreign',compileDesignChanges(source,remove),true))
     const stripped={...source,constraints:source.constraints.filter(c=>!remove.some(f=>f.name===c.name))}
     if(ordinary.length)alters.push(step(table,'alter',compileDesignChanges(stripped,ordinary),ordinary.some(destructiveChange)))
     if(add.length){
      const effective=projectedTable(model,{...table,changes:[...remove,...ordinary]}),engine=ordinary.reduce((engine,c)=>c.kind==='options'&&c.engine?c.engine:engine,source.engine)
      foreignAdds.push(step(table,'foreign',compileDesignChanges({...stripped,engine,columns:effective.columns,primaryKeys:effective.primaryKeys},add)))
     }
    }
    warn('已有表的修改依据保存的结构快照生成，执行前请重新核对数据库结构。')
   }
  }catch(e){error(modelTableName(table)+': '+errorMessage(e))}
 }
 const removed=model.tables.filter(t=>t.removed&&t.source)
 // A removed table is dropped from its original native state. Its retained
 // edit queue exists only to support undoing removal, and is not executed.
 const dropGraph=projectSchemaModel({...model,tables:model.tables.map(t=>t.removed?{...t,changes:[]}:t)}),order=dropOrder(removed,dropGraph)
 if(removed.length)warn('删除表会永久删除数据；模型之外的外键或其他依赖仍可能阻止执行。')
 if(order.cyclic.size&&model.kind!=='sqlite'){
  // Native constraints in a cycle must be dropped explicitly before either
  // table. Never disable foreign-key checks for the whole connection.
  for(const table of removed.filter(t=>order.cyclic.has(t.id))){
   const references=dropGraph.relations.filter(r=>r.sourceTableId===table.id&&r.targetTableId!==table.id&&r.targetTableId&&order.cyclic.has(r.targetTableId))
   const changes:TableChange[]=references.map(r=>({kind:'drop-foreign',name:r.name}))
   if(changes.length)try{foreignDrops.push(step(table,'foreign',compileDesignChanges(table.source!,changes),true))}catch(e){error(modelTableName(table)+': '+errorMessage(e))}
  }
 }
 for(const table of order.ordered){
  try{
   if(!table.source!.writable||protectedDatabase(model.kind,model.database))throw schemaModelError('只读源表不能生成删除计划')
   const blocked=model.kind==='sqlite'&&order.cyclic.has(table.id)
   drops.push(step(table,'drop',['DROP TABLE '+designIdentifier(model.kind,model.database)+'.'+designIdentifier(model.kind,modelTableName(table))],true,blocked))
   if(blocked)warn('SQLite 循环外键表的删除需要专用迁移，不能作为普通 SQL 批次执行。')
  }catch(e){error(modelTableName(table)+': '+errorMessage(e))}
 }
 // Drop explicitly removed dependents before altering surviving parents.
 // This also frees native object names before creating the replacement
 // schema objects. Ordinary ALTERs contain no FK additions; those follow
 // every CREATE/ALTER so mutual new references can be installed safely.
 result.steps=[...foreignDrops,...drops,...alters,...creates,...foreignAdds]
 result.destructive=result.steps.some(s=>s.destructive)
 result.editorSafe=!result.errors.length&&result.steps.length>0&&!result.steps.some(s=>s.blockedForEditor)
 const label=(s:string)=>s.replace(/[\r\n\u2028\u2029]/g,' ').slice(0,500)
 if(result.steps.length)result.sql='-- EX DB schema model: '+label(model.name)+'\n-- Review this plan against the current database before execution.\n'+(result.errors.length?'-- INCOMPLETE PLAN: resolve the errors shown in the model editor first.\n':'')+(result.steps.some(s=>s.blockedForEditor)?'-- INSPECTION ONLY: this plan contains native rebuild fragments requiring the table designer.\n':'')+'\n'+result.steps.map(s=>'-- '+s.kind.toUpperCase()+' '+label(s.database+'.'+s.table)+(s.destructive?' [DESTRUCTIVE]':'')+(s.blockedForEditor?' [INSPECTION ONLY]':'')+'\n'+s.statements.map(sql=>sql.trim().replace(/;$/,'')+';').join('\n\n')).join('\n\n')+'\n'
 if(new TextEncoder().encode(result.sql).length>4*1024*1024){error('SQL 预览超过 4 MiB，请缩小模型范围。');result.sql='';result.editorSafe=false}
 return result
}

/** Rename a new model table and its explicit in-model proposals together.
 * Existing native tables retain their identity until a separately reviewed
 * database rename; a graph rename never silently invents a database mutation. */
export function renameSchemaModelTable(input:SchemaModelDocument,id:string,name:string):SchemaModelDocument {
 const model=copy(input),table=model.tables.find(t=>t.id===id)
 if(!table?.definition)throw schemaModelError('这里只能重命名新建的模型表')
 designIdentifier(model.kind,name)
 const equal=(a:string,b:string)=>model.kind==='sqlite'?foldAscii(a)===foldAscii(b):a===b
 if(model.tables.some(t=>t.id!==id&&(model.kind==='sqlite'?equal(modelTableName(t),name):modelTableName(t).toLowerCase()===name.toLowerCase())))throw schemaModelError('表名称重复')
 const old=table.definition.name;table.definition.name=name
 for(const node of model.tables){
  for(const f of node.definition?.foreignKeys||[])if((!f.parentDatabase||f.parentDatabase===model.database)&&equal(f.parent,old))f.parent=name
  for(const c of node.changes)if(c.kind==='add-foreign'&&(!c.foreign.parentDatabase||c.foreign.parentDatabase===model.database)&&equal(c.foreign.parent,old))c.foreign.parent=name
 }
 return model
}
function xml(value:string){return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'�').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;')}
const short=(value:string,max:number)=>[...value].length>max?[...value].slice(0,max-1).join('')+'…':value
/** Self-contained, escaped SVG. No embedded HTML, network URLs or model text
 * interpreted as attributes/CSS. The card explicitly counts fields beyond its
 * compact preview; the JSON model retains all definitions and constraints. */
export function schemaModelSvg(input:SchemaModelDocument):string {
 const model=validateSchemaModel(input),graph=projectSchemaModel(model),external=schemaModelExternalTables(graph),bounds=schemaModelBounds(graph)
 const width=Math.ceil(bounds.width),height=Math.ceil(bounds.height+76),top=bounds.y-76
 const output:string[]=[`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${bounds.x} ${top} ${width} ${height}" role="img" aria-labelledby="model-title">`,
 `<title id="model-title">${xml(model.name)} — ${xml(model.kind)} / ${xml(model.database)}</title>`,
 '<defs><marker id="reference-arrow" markerWidth="9" markerHeight="8" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L8 4 L0 8 Z" fill="#55749b"/></marker></defs>',
 `<rect x="${bounds.x}" y="${top}" width="${width}" height="${height}" fill="#f8fafc"/>`,
 `<g font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="12" fill="#1e293b">`,
 `<text x="${bounds.x+32}" y="${top+30}" font-size="20" font-weight="600">${xml(short(model.name,90))}</text>`,
 `<text x="${bounds.x+32}" y="${top+53}" fill="#475569">${xml(model.kind+' · '+model.database+' · '+graph.tables.length+' tables · '+graph.relations.length+' references')}</text>`]
 const nodes=new Map(graph.tables.map(t=>[t.id,t]))
 for(const relation of graph.relations){
  const source=nodes.get(relation.sourceTableId)!,target=relation.targetTableId?nodes.get(relation.targetTableId):external.find(t=>t.database===relation.parentDatabase&&t.name===relation.parent)
  if(!target)continue
  const targetRight=target.x>=source.x,sourceX=targetRight?source.x+source.width:source.x,targetX=targetRight?target.x:target.x+target.width
  const field=(columns:ExistingColumn[],name:string|undefined)=>Math.max(0,Math.min(SCHEMA_MODEL_VISIBLE_COLUMNS,columns.findIndex(c=>c.name===name)))
  const sy=source.y+SCHEMA_MODEL_HEADER_HEIGHT+field(source.columns,relation.columns[0])*SCHEMA_MODEL_ROW_HEIGHT+12
  const ty=target.y+(relation.targetTableId?SCHEMA_MODEL_HEADER_HEIGHT+field((target as SchemaModelTableView).columns,relation.parentColumns[0])*SCHEMA_MODEL_ROW_HEIGHT+12:58)
  const self=relation.sourceTableId===relation.targetTableId,dx=Math.max(48,Math.abs(targetX-sourceX)/2),sign=targetRight?1:-1
  const d=self?`M ${source.x+source.width} ${sy} C ${source.x+source.width+76} ${sy} ${source.x+source.width+76} ${Math.min(source.y+source.height-12,sy+48)} ${source.x+source.width} ${Math.min(source.y+source.height-12,sy+48)}`:`M ${sourceX} ${sy} C ${sourceX+sign*dx} ${sy} ${targetX-sign*dx} ${ty} ${targetX} ${ty}`
  const description=relation.sourceDatabase+'.'+relation.sourceTable+' ('+relation.columns.join(', ')+') → '+relation.parentDatabase+'.'+relation.parent+' ('+relation.parentColumns.join(', ')+') · '+relation.name+' · ON DELETE '+relation.onDelete+' · ON UPDATE '+relation.onUpdate
  output.push(`<g opacity="${relation.removed?'0.45':'1'}"><title>${xml(description)}</title><path d="${d}" fill="none" stroke="${relation.missingColumns?'#c2410c':'#55749b'}" stroke-width="1.5"${relation.targetTableId?'':' stroke-dasharray="5 4"'} marker-end="url(#reference-arrow)"/></g>`)
 }
 for(const [i,table] of graph.tables.entries()){
  const border=table.removed?'#bd4650':table.existing?'#7b91ab':'#3b9366',header=table.removed?'#fce7e9':table.existing?'#e6eef8':'#e6f4ec'
  output.push(`<g><title>${xml(table.database+'.'+table.name+(table.removed?' — marked for deletion':table.existing?' — source snapshot':' — new model table'))}</title>`,
   `<rect x="${table.x}" y="${table.y}" width="${table.width}" height="${table.height}" fill="#fff" stroke="${border}"/>`,
   `<rect x="${table.x+1}" y="${table.y+1}" width="${table.width-2}" height="${SCHEMA_MODEL_HEADER_HEIGHT-1}" fill="${header}"/>`,
   `<clipPath id="table-${i}"><rect x="${table.x+6}" y="${table.y+4}" width="${table.width-12}" height="${table.height-8}"/></clipPath>`,
   `<g clip-path="url(#table-${i})">`,
   `<text x="${table.x+12}" y="${table.y+20}" font-weight="600"${table.removed?' text-decoration="line-through"':''}>${xml(short(table.name,36))}</text>`,
   `<text x="${table.x+12}" y="${table.y+37}" font-size="10" fill="#64748b">${xml(short(table.database,35))}${table.changed?' · modified':''}</text>`)
  for(const [ci,column] of table.columns.slice(0,SCHEMA_MODEL_VISIBLE_COLUMNS).entries()){
   const y=table.y+SCHEMA_MODEL_HEADER_HEIGHT+ci*SCHEMA_MODEL_ROW_HEIGHT
   const foreign=table.foreignKeys.some(f=>f.columns.includes(column.name)),label=(column.key?'PK ':foreign?'FK ':'')+column.name
   output.push(`<g><title>${xml(column.name+' · '+column.type+(column.nullable?' · NULL':' · NOT NULL')+(column.defaultExpression!==undefined?' · DEFAULT '+column.defaultExpression:''))}</title>`,
    `<line x1="${table.x+1}" y1="${y}" x2="${table.x+table.width-1}" y2="${y}" stroke="#e9edf3"/>`,
    `<text x="${table.x+12}" y="${y+16}"${column.key?' font-weight="600"':''}>${xml(short(label,23))}</text>`,
    `<text x="${table.x+table.width-12}" y="${y+16}" text-anchor="end" font-size="10" fill="#64748b">${xml(short(column.type,17))}</text></g>`)
  }
  if(table.columns.length>SCHEMA_MODEL_VISIBLE_COLUMNS)output.push(`<text x="${table.x+12}" y="${table.y+table.height-8}" font-size="10" fill="#64748b">+ ${table.columns.length-SCHEMA_MODEL_VISIBLE_COLUMNS} more columns (complete in model file)</text>`)
  output.push('</g></g>')
 }
 for(const table of external)output.push(`<g><title>${xml(table.database+'.'+table.name+' · external/unselected reference · '+table.columns.join(', '))}</title><rect x="${table.x}" y="${table.y}" width="${table.width}" height="${table.height}" fill="#f1f5f9" stroke="#94a3b8" stroke-dasharray="5 4"/><text x="${table.x+12}" y="${table.y+22}" font-weight="600">${xml(short(table.name,36))}</text><text x="${table.x+12}" y="${table.y+40}" font-size="10" fill="#64748b">${xml(short(table.database,33))} · external</text><text x="${table.x+12}" y="${table.y+62}" font-size="11">${xml(short(table.columns.join(', ')||'Unresolved primary key',36))}</text></g>`)
 output.push('</g></svg>')
 return output.join('\n')
}
