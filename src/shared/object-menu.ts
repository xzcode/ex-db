import {isExtendedSql} from './extended-sql'
import type {DatabaseKind,ExplorerNode} from './types'
import {isQueryFolder,folderQueryMode} from './saved-query'
import {protectedDatabase,validateManagedCollection,canCreateObject,canDesignObject} from './database-admin'
import {catalogInspection} from './catalog-inspection'
import {migrationSupported} from './migration'
import {mysqlProgramKind} from './mysql-catalog'
import {isMysqlFamily} from './relational-capabilities'
import {programKinds} from './program-design'
import {canBatchObject,type ObjectBatchMode} from './object-batch'
import type {NativeToolTask} from './preferences'
export type ObjectMenuAction='schema-model'|'events'|'routines'|'data-search'|'programs'|'design-program'|'open'|'inspect'|'ddl'|'structure'|'query'|'refresh'|'copy-name'|'copy-qualified'|'schema'|'import'|'export'|'design-table'|'design-collection'|'create-table'|'create-collection'|'create-view'|'design-view'|'drop-view'|'rename-table'|'rename-collection'|'drop-collection'|'clear-collection'|'query-copy'|'query-delete'|'query-rename'|'query-import'|'query-export'|'query-export-sql'|'index-target'|'sync-structure'|'transfer-data'|'batch-drop'|'batch-clear'|'batch-truncate'|'batch-copy-structure'|'batch-copy-data'|'group-objects'|NativeToolTask
export const batchMenuModes:Record<string,ObjectBatchMode>={'batch-drop':'drop','batch-clear':'clear','batch-truncate':'truncate','batch-copy-structure':'copy-structure','batch-copy-data':'copy-data'}
export const batchMenuLabels:Record<ObjectBatchMode,string>={'drop':'删除选中对象','clear':'清空选中对象','truncate':'截断选中表','copy-structure':'复制表（仅结构）','copy-data':'复制表（结构和数据）'}
export const batchOpenSupported=(n:ExplorerNode)=>['table','collection','view','saved-query','mongo-indexes','mongo-function','gridfs-bucket','clickhouse-dictionary'].includes(n.kind)
export function batchObjectMenu(kind:DatabaseKind,nodes:ExplorerNode[],saved:boolean,transaction:boolean):ObjectMenuItem[]{
 if(!nodes.length||nodes.length>100||nodes.some(n=>!n.database||n.database!==nodes[0]?.database||!n.entity&&n.kind!=='saved-query'))return []
 const result:ObjectMenuItem[]=[...(nodes.every(batchOpenSupported)?[{action:'open' as const,label:'打开选中对象'}]:[]),{action:'copy-name',label:'复制名称',divider:true},{action:'copy-qualified',label:'复制完整名称'}]
 if(nodes.every(n=>n.kind==='table'||n.kind==='collection')&&saved&&migrationSupported(kind)&&nodes.every(n=>!n.readOnly&&!protectedDatabase(kind,n.database!))){if(!isExtendedSql(kind))result.push({action:'sync-structure',label:'结构同步…',divider:true});result.push({action:'transfer-data',label:'数据传输…',divider:isExtendedSql(kind)})}
 if(['mysql','mariadb','sqlite'].includes(kind)&&nodes.every(n=>n.kind==='table'))result.push({action:'schema-model',label:'数据库模型…',disabled:transaction})
 for(const [action,mode] of Object.entries(batchMenuModes))if(nodes.every(n=>canBatchObject(kind,n,mode)))result.push({action:action as ObjectMenuAction,label:batchMenuLabels[mode],disabled:transaction,danger:mode==='drop'||mode==='clear'||mode==='truncate'})
 return result
}
export interface ObjectMenuItem {action:ObjectMenuAction;label:string;disabled?:boolean;danger?:boolean;divider?:boolean}
export function ordinaryMongoCollection(name:string){try{validateManagedCollection(name);return true}catch{return false}}
export function objectMenu(kind:DatabaseKind,node:ExplorerNode,saved:boolean,transaction=false):ObjectMenuItem[]{
 const items:ObjectMenuItem[]=[]
 const add=(action:ObjectMenuAction,label:string,options:Omit<ObjectMenuItem,'action'|'label'>={})=>items.push({action,label,...options})
 const system=protectedDatabase(kind,node.database||'')||kind==='clickhouse'&&['system','information_schema','INFORMATION_SCHEMA'].includes(node.database||'')
 const mongo=kind==='mongodb',folder=node.kind==='mongo-category'||isQueryFolder(node),queryFolder=isQueryFolder(node),query=node.kind==='saved-query'
 if(queryFolder){
  add('open',folderQueryMode(node)==='mongo-aggregation'?'打开聚合管道列表':'打开查询列表');add('query',folderQueryMode(node)==='mongo-aggregation'?'新建聚合查询':'新建查询')
  add('query-import','导入查询',{disabled:!saved,divider:true});add('refresh','刷新',{divider:true});return items
 }
 if(query){
  add('open','打开查询')
  add('query-rename','重命名',{disabled:!saved||!node.queryId});add('query-copy','复制查询',{disabled:!saved||!node.queryId});add('query-delete','删除查询',{disabled:!saved||!node.queryId,danger:true})
  add('query-export','导出查询',{disabled:!saved||!node.queryId,divider:true})
  if(node.queryMode==='sql')add('query-export-sql','导出 SQL',{disabled:!saved||!node.queryId})
  add('copy-name','复制名称',{divider:true});add('refresh','刷新');return items
 }
 if(isMysqlFamily(kind)&&node.kind==='sql-category'){
  add('open','打开')
  if(node.sqlCategory==='tables')add('create-table','新建表',{disabled:system||transaction})
  if(node.sqlCategory==='tables')add('schema-model','数据库模型…',{disabled:transaction})
  if(node.sqlCategory==='events')add('events','事件管理…',{disabled:transaction})
  if(node.sqlCategory==='procedures')add('routines','运行存储过程…',{disabled:transaction})
  if(mysqlProgramKind(node.sqlCategory))add('programs','视图与程序对象…',{disabled:system||transaction})
  if(node.sqlCategory==='backups'){
   add(kind==='mysql'?'mysql-backup':'mariadb-backup','备份',{disabled:transaction})
   add(kind==='mysql'?'mysql-restore':'mariadb-restore','恢复',{disabled:system||transaction})
  }else add('refresh','刷新',{divider:true})
  return items
 }
 if(isMysqlFamily(kind)&&(node.kind==='sql-program'||node.kind==='sql-event')){
  add('open','打开',{disabled:node.kind==='sql-program'&&transaction})
  if(node.kind==='sql-event')add('events','事件管理…',{disabled:transaction})
  if(node.kind==='sql-program'&&node.sqlCategory==='procedures')add('routines','运行存储过程…',{disabled:transaction})
  if(node.kind==='sql-program')add('design-program','设计',{disabled:system||transaction})
  if(node.entity){add('copy-name','复制名称',{divider:true});add('copy-qualified','复制完整名称')}
  add('refresh','刷新');return items
 }
 if(folder&&mongo){
  const labels={collections:'打开集合列表',views:'打开视图列表',functions:'打开函数列表',indexes:'打开索引列表',gridfs:'打开存储桶列表',pipelines:'打开聚合管道列表',queries:'打开查询列表'}
  add('open',labels[node.category||'collections'])
  if(node.category==='collections'){
   add('create-collection','新建集合',{disabled:system||transaction});if(saved&&!system){add('sync-structure','结构同步…',{divider:true});add('transfer-data','数据传输…')}add('import','导入数据',{disabled:system||transaction,divider:true});add('export','导出数据');add('schema','导出结构脚本')
   add('mongo-backup','MongoDump…',{divider:true,disabled:transaction});add('mongo-restore','MongoRestore…',{disabled:system||transaction});add('mongo-import','MongoImport…',{disabled:system||transaction});add('mongo-export','MongoExport…',{disabled:transaction})
  }else if(node.category==='views'){add('create-view','新建视图',{disabled:system||transaction});add('schema','导出结构脚本',{divider:true});add('export','导出数据')}
  else if(node.category==='indexes'){add('index-target','选择集合并管理索引…',{divider:true})}
  // Server-side JavaScript and unsupported GridFS maintenance remain unavailable.
  add('refresh','刷新',{divider:true});return items
 }
 if(!catalogInspection(kind,node)){if(mongo&&['mongo-function','gridfs-bucket'].includes(node.kind)){add('open','打开');add('copy-name','复制名称');add('refresh','刷新',{divider:true})}return items}
 add('open',node.kind==='collection'?'打开集合':node.kind==='view'?'打开视图':node.kind==='table'?'打开表':'打开')
 if((!node.readOnly&&(node.kind==='table'||node.kind==='collection'||node.kind==='mongo-indexes'))||isExtendedSql(kind)&&['table','view'].includes(node.kind))add('structure',mongo?'查看索引':'结构与索引')
 add('inspect','对象信息');add('ddl','DDL')
 if(programKinds(kind).length){if(node.kind==='view')add('design-program','设计视图',{disabled:system||transaction});add('programs','视图与程序对象…',{disabled:system||transaction})}
 if(canDesignObject(kind,node))add(mongo?'design-collection':'design-table',mongo?'设计集合':'设计表',{disabled:transaction})
 if(['mysql','mariadb','sqlite'].includes(kind)&&node.kind==='table')add('schema-model','数据库模型…',{disabled:transaction})
 if(isMysqlFamily(kind)&&node.kind==='table'&&!node.objectType&&canDesignObject(kind,node)){
  add('rename-table','重命名表',{disabled:transaction})
  add('batch-copy-structure','复制表（仅结构）',{disabled:transaction})
  add('batch-copy-data','复制表（结构和数据）',{disabled:transaction})
  add('batch-clear','清空表',{disabled:transaction,danger:true,divider:true})
  add('batch-truncate','截断表',{disabled:transaction,danger:true})
  add('batch-drop','删除表',{disabled:transaction,danger:true})
 }
 if(!mongo&&!isExtendedSql(kind)&&['table','view'].includes(node.kind))add('create-table','新建表',{divider:true,disabled:!canCreateObject(kind,node)||transaction})
 if(mongo&&node.kind==='view'){
  const managed=!system&&ordinaryMongoCollection(node.entity||'')
  add('design-view','设计视图',{disabled:!managed||transaction})
  add('create-view','新建视图',{disabled:system||transaction})
  add('drop-view','删除视图',{disabled:!managed||transaction,danger:true})
 }
 if(mongo&&node.kind==='collection'){
  const managed=!system&&!node.readOnly&&!node.maintenanceRestricted&&!node.metrics?.some(m=>m.label==='已固定'&&m.value==='true')&&ordinaryMongoCollection(node.entity||'')
  add('create-collection','新建集合',{divider:true,disabled:system||transaction});add('create-view','新建视图',{disabled:!managed||transaction})
  add('rename-collection','重命名集合',{disabled:!managed||transaction});add('clear-collection','清空集合',{disabled:!managed||transaction,danger:true});add('drop-collection','删除集合',{disabled:!managed||transaction,danger:true})
 }
 if(['table','collection','view'].includes(node.kind)){
  if(saved&&!system&&migrationSupported(kind)&&['table','collection'].includes(node.kind)&&!node.readOnly){if(!isExtendedSql(kind))add('sync-structure','结构同步…',{divider:true});add('transfer-data','数据传输…',{divider:isExtendedSql(kind)})}
  if(!isExtendedSql(kind))add('data-search','搜索数据…',{disabled:transaction,divider:true})
  add('query','新建查询',{divider:true})
  if(!node.readOnly&&kind!=='clickhouse')add('import','导入数据',{disabled:system||transaction})
  if(kind!=='clickhouse'){add('export','导出数据');add('schema','导出结构脚本')}
  if(mongo&&node.kind==='collection'){
   add('mongo-backup','MongoDump…',{divider:true,disabled:transaction})
   add('mongo-restore','MongoRestore…',{disabled:system||!!node.readOnly||transaction})
   add('mongo-import','MongoImport…',{disabled:system||!!node.readOnly||transaction})
   add('mongo-export','MongoExport…',{disabled:transaction})
  }
 }
 add('copy-name','复制名称',{divider:true});add('copy-qualified','复制完整名称');add('refresh','刷新')
 return items
}
