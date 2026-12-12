import {designIdentifier,designLiteral,integerType,type TableColumnDraft,type TableKind} from './table-designer'
import type {DesignIndex,DesignForeignKey,ExistingColumn} from './object-design'
export type NativeIndexType='BTREE'|'HASH'|'FULLTEXT'|'SPATIAL'
export type IndexOptimizer='enabled'|'disabled'
export interface MysqlPartitionDraft{method:'HASH'|'KEY';columns:string[];count:number}
export interface MysqlTableOptions{rowFormat?:'DEFAULT'|'DYNAMIC'|'COMPACT'|'REDUNDANT'|'COMPRESSED';autoIncrementStart?:string}
export interface NativeDesignContext{engine?:string;version?:string;fields:Map<string,{type:string;nullable:boolean;parameters?:string;generatedMode?:string}>}
const invalid=(message='MySQL 原生设计属性无效')=>Error('OBJECT_DESIGN: '+message)
export function mysqlVersionNumber(value?:string){
 const m=String(value||'').replace(/^5\.5\.5-/,'').match(/^(\d+)\.(\d+)(?:\.(\d+))?/)
 return m?Number(m[1])*1000000+Number(m[2])*1000+Number(m[3]||0):0
}
export function indexCapabilities(kind:TableKind,version?:string){
 const n=mysqlVersionNumber(version)
 return {rename:kind==='mysql'?n>=5007000:kind==='mariadb'&&n>=10005002,optimizer:kind==='mysql'?n>=8000000:kind==='mariadb'&&n>=10006000,descending:kind==='mysql'?n>=8000000:kind==='mariadb'&&n>=10008000}
}
export function mysqlDesignFields(columns:(TableColumnDraft|ExistingColumn)[]):NativeDesignContext['fields']{
 return new Map(columns.map(c=>[c.name,{type:c.type,nullable:c.nullable,parameters:'parameters' in c?c.parameters:'draft' in c?c.draft?.parameters:undefined,generatedMode:'generatedMode' in c?c.generatedMode:'draft' in c?c.draft?.generatedMode:undefined}]))
}
const base=(type:string)=>/^[A-Z]+/i.exec(type)?.[0]?.toUpperCase()||''
const textType=(type:string)=>/^(?:CHAR|VARCHAR|TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT)$/.test(base(type))
const prefixType=(type:string)=>textType(type)||/^(?:BINARY|VARBINARY|TINYBLOB|BLOB|MEDIUMBLOB|LONGBLOB)$/.test(base(type))
const spatialType=(type:string)=>/^(?:GEOMETRY|POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION|GEOMCOLLECTION)$/.test(base(type))
export function nativeIndexOptions(index:DesignIndex){return !!index&&(index.nativeType!==undefined||index.comment!==undefined||index.optimizer!==undefined||index.columns?.some(c=>c.prefix!==undefined))}
export function nativeIndexClause(kind:'mysql'|'mariadb',index:DesignIndex,ctx:NativeDesignContext):string{
 const type=index.nativeType||'BTREE',engine=ctx.engine?.toUpperCase(),cap=indexCapabilities(kind,ctx.version)
 if(!['BTREE','HASH','FULLTEXT','SPATIAL'].includes(type)||index.method||index.granularity!==undefined||typeof index.unique!=='boolean')throw invalid()
 if(index.optimizer!==undefined&&(!['enabled','disabled'].includes(index.optimizer)||ctx.version&&!cap.optimizer))throw invalid('服务器版本不支持索引可见性')
 if(type==='HASH'&&engine!=='MEMORY'||['FULLTEXT','SPATIAL'].includes(type)&&(!engine||!['INNODB','MYISAM'].includes(engine))||['FULLTEXT','SPATIAL'].includes(type)&&index.unique)throw invalid('所选存储引擎或索引类型不兼容')
 if(type==='SPATIAL'&&index.columns.length!==1)throw invalid('空间索引仅支持单个非空空间字段')
 const cols=index.columns.map(c=>{
  const f=ctx.fields.get(c.name)
  if(!f)throw invalid()
  if(!['ASC','DESC'].includes(c.direction))throw invalid()
  if(type!=='BTREE'&&(c.direction==='DESC'||c.prefix!==undefined))throw invalid('此索引类型不支持前缀或降序')
  if(c.direction==='DESC'&&ctx.version&&!cap.descending)throw invalid('服务器版本不支持降序索引')
  if(type==='FULLTEXT'&&!textType(f.type))throw invalid('全文索引仅支持字符及文本字段')
  if(type==='SPATIAL'&&(!spatialType(f.type)||f.nullable))throw invalid('空间索引仅支持单个非空空间字段')
  if(type==='BTREE'&&spatialType(f.type))throw invalid('空间索引仅支持单个非空空间字段')
  if(type==='BTREE'&&/^(?:TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT|TINYBLOB|BLOB|MEDIUMBLOB|LONGBLOB)$/.test(base(f.type))&&c.prefix===undefined)throw invalid('TEXT/BLOB 普通索引必须指定前缀长度')
  if(c.prefix!==undefined){
   const limit=/^(?:CHAR|VARCHAR|BINARY|VARBINARY)$/.test(base(f.type))?Number(f.parameters||/\((\d+)\)/.exec(f.type)?.[1]||0):undefined
   if(!prefixType(f.type)||!Number.isInteger(c.prefix)||c.prefix<1||c.prefix>3072||limit!==undefined&&limit>0&&c.prefix>limit)throw invalid('索引前缀长度或字段类型无效')
  }
  return designIdentifier(kind,c.name)+(c.prefix===undefined?'':'('+c.prefix+')')+(type==='BTREE'?' '+c.direction:'')
 })
 const head=type==='FULLTEXT'?'FULLTEXT KEY ':type==='SPATIAL'?'SPATIAL KEY ':(index.unique?'UNIQUE KEY ':'KEY ')
 return head+designIdentifier(kind,index.name)+' ('+cols.join(', ')+')'+(type==='HASH'?' USING HASH':index.nativeType==='BTREE'?' USING BTREE':'')+(index.comment===undefined||index.comment===''?'':' COMMENT '+designLiteral(index.comment,1024))+(index.optimizer===undefined?'':kind==='mysql'?(index.optimizer==='disabled'?' INVISIBLE':' VISIBLE'):(index.optimizer==='disabled'?' IGNORED':' NOT IGNORED'))
}
export function validateForeignProperties(kind:TableKind,foreign:DesignForeignKey,ctx:NativeDesignContext){
 if((kind==='mysql'||kind==='mariadb')&&ctx.engine&&ctx.engine.toUpperCase()!=='INNODB')throw invalid('外键仅支持 InnoDB 表')
 if(!foreign||!Array.isArray(foreign.columns))throw invalid()
 if((foreign.onDelete==='SET NULL'||foreign.onUpdate==='SET NULL')&&foreign.columns.some(c=>!ctx.fields.get(c)?.nullable))throw invalid('SET NULL 要求全部外键字段允许 NULL')
}
export function mysqlPartitionClause(kind:'mysql'|'mariadb',partition:MysqlPartitionDraft,columns:TableColumnDraft[],indexes:DesignIndex[],foreign:DesignForeignKey[],engine?:string){
 if(!partition||!['HASH','KEY'].includes(partition.method)||!Array.isArray(partition.columns)||!partition.columns.length||partition.columns.length>32||new Set(partition.columns).size!==partition.columns.length||!Number.isInteger(partition.count)||partition.count<1||partition.count>128||engine?.toUpperCase()!=='INNODB')throw invalid('HASH/KEY 分区要求 InnoDB、有效分区字段和 1 至 128 个分区')
 if(foreign.length||indexes.some(i=>i.nativeType==='FULLTEXT'||i.nativeType==='SPATIAL')||columns.some(c=>spatialType(c.type)))throw invalid('分区表不支持当前外键、全文或空间索引')
 const fields=partition.columns.map(n=>columns.find(c=>c.name===n))
 if(fields.some(c=>!c||c.generatedMode&&c.generatedMode!=='none')||partition.method==='HASH'&&(fields.length!==1||!integerType(kind,fields[0]!.type))||partition.method==='KEY'&&fields.some(c=>!['BIGINT','INT','SMALLINT','MEDIUMINT','TINYINT','CHAR','VARCHAR','BINARY','VARBINARY','DATE','DATETIME'].includes(c!.type)))throw invalid('分区字段类型无效')
 const primary=columns.filter(c=>c.key).map(c=>c.name),unique=indexes.filter(i=>i.unique).map(i=>i.columns.filter(c=>c.prefix===undefined).map(c=>c.name))
 if([...(primary.length?[primary]:[]),...unique].some(key=>partition.columns.some(n=>!key.includes(n))))throw invalid('每个主键和唯一索引必须包含全部分区字段')
 if(partition.method==='KEY'&&indexes.some(i=>i.columns.some(c=>c.prefix!==undefined&&partition.columns.includes(c.name))))throw invalid('KEY 分区字段不能使用前缀索引')
 return ' PARTITION BY '+partition.method+' ('+partition.columns.map(n=>designIdentifier(kind,n)).join(', ')+') PARTITIONS '+partition.count
}
export function mysqlTableOptionClauses(options:MysqlTableOptions,engine:string|undefined,auto:boolean):string[]{
 const result:string[]=[]
 if(options.rowFormat!==undefined){
  if(!['DEFAULT','DYNAMIC','COMPACT','REDUNDANT','COMPRESSED'].includes(options.rowFormat)||engine?.toUpperCase()!=='INNODB')throw invalid('所选行格式仅支持 InnoDB 表')
  result.push('ROW_FORMAT='+options.rowFormat)
 }
 if(options.autoIncrementStart!==undefined){
  const n=options.autoIncrementStart
  if(!auto||typeof n!=='string'||!(/^[1-9]\d{0,19}$/).test(n)||BigInt(n)>18446744073709551615n)throw invalid('自增起始值无效或表没有自增字段')
  result.push('AUTO_INCREMENT='+n)
 }
 return result
}
/** Reset incompatible attributes only when the user changes a field type. */
export function resetColumnType(kind:TableKind,c:TableColumnDraft,parameters:string){
 c.parameters=parameters;c.defaultMode='none';c.defaultValue=''
 if(!integerType(kind,c.type))c.autoIncrement=false
 if(!integerType(kind,c.type)&&!['DECIMAL','NUMERIC','FLOAT','DOUBLE'].includes(c.type))c.unsigned=false
 if(!['ENUM','SET'].includes(c.type))delete c.enumValues
 if(!textType(c.type)&&!['ENUM','SET'].includes(c.type)){delete c.charset;delete c.collation}
 if(!['DATETIME','TIMESTAMP'].includes(c.type))delete c.onUpdate
}
export function setColumnNullable(c:TableColumnDraft){
 if(!c.nullable&&c.defaultMode==='null'){c.defaultMode='none';c.defaultValue=''}
}
