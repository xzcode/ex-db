import type { ExtendedSqlKind } from '../../shared/extended-sql'
import type { BrowseFilter, FilterRule } from '../../shared/browse-filter'
import type { SqlValue } from '../../shared/types'
import { listValues } from '../../shared/browse-filter'
import { integer, resourceName } from './common'
import { nativePlaceholder, quoteExtendedIdentifier as quote } from './extended-sql-policy'

export interface NativeMetadataColumn { name:string;type:string;nullable:boolean;defaultValue?:string;generated:boolean;identity:boolean;comment:string }
export interface NativeMetadataIndex { name:string;definition:string;columns:string[];primary:boolean;unique:boolean }
export interface NativeMetadata { schema:string;entity:string;tableType:'table'|'view';columns:NativeMetadataColumn[];primaryKeys:string[];indexes:NativeMetadataIndex[];writableMetadata?:boolean }
export interface SqlPlan { sql:string;parameters:SqlValue[] }
export const postgresFamily=(kind:ExtendedSqlKind)=>kind==='postgresql'||kind==='gaussdb'
export const oracleFamily=(kind:ExtendedSqlKind)=>kind==='oracle'||kind==='dm'||kind==='yashandb'
export function qualified(kind:ExtendedSqlKind,schema:string,entity:string){return quote(kind,schema)+'.'+quote(kind,entity)}

export function paginateSql(kind:ExtendedSqlKind,sql:string,offset:number,limit:number,ordered=false){
  integer(offset,0,0,Number.MAX_SAFE_INTEGER,'偏移量');integer(limit,100,1,10001,'每页数量')
  if(postgresFamily(kind))return sql+' LIMIT '+limit+' OFFSET '+offset
  if(kind==='sqlserver')return sql+(ordered?'':' ORDER BY (SELECT NULL)')+' OFFSET '+offset+' ROWS FETCH NEXT '+limit+' ROWS ONLY'
  return sql+' OFFSET '+offset+' ROWS FETCH NEXT '+limit+' ROWS ONLY'
}
export function schemaCatalogSql(kind:ExtendedSqlKind):string {
  if(postgresFamily(kind))return "SELECT schema_name FROM information_schema.schemata WHERE schema_name <> 'information_schema' AND schema_name NOT LIKE 'pg!_%' ESCAPE '!' ORDER BY schema_name"
  if(kind==='sqlserver')return "SELECT name FROM sys.schemas WHERE name NOT IN ('sys','INFORMATION_SCHEMA') AND schema_id < 16384 ORDER BY name"
  return 'SELECT owner FROM (SELECT owner FROM all_tables UNION SELECT owner FROM all_views UNION SELECT USER AS owner FROM DUAL) dbex_owners ORDER BY owner'
}
export function tableCatalogSql(kind:ExtendedSqlKind,schema:string):SqlPlan {
  const p=nativePlaceholder(kind,1)
  if(postgresFamily(kind))return {sql:'SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = '+p+" AND table_type IN ('BASE TABLE','VIEW') ORDER BY table_name",parameters:[schema]}
  if(kind==='sqlserver')return {sql:"SELECT o.name, CASE WHEN o.type = 'V' THEN 'VIEW' ELSE 'BASE TABLE' END FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE s.name = "+p+" AND o.type IN ('U','V') AND o.is_ms_shipped=0 ORDER BY o.name",parameters:[schema]}
  const p2=nativePlaceholder(kind,2)
  return {sql:"SELECT table_name, 'BASE TABLE' AS table_type FROM all_tables WHERE owner = "+p+" UNION ALL SELECT view_name, 'VIEW' AS table_type FROM all_views WHERE owner = "+p2+' ORDER BY 1',parameters:[schema,schema]}
}
export function columnCatalogSql(kind:ExtendedSqlKind,schema:string,entity:string):SqlPlan {
  const p1=nativePlaceholder(kind,1),p2=nativePlaceholder(kind,2)
  if(postgresFamily(kind))return {sql:'SELECT column_name, data_type, is_nullable, column_default, udt_name, character_maximum_length, numeric_precision, numeric_scale, '+(kind==='postgresql'?'is_identity, is_generated':"'NO' AS is_identity, 'NEVER' AS is_generated")+', datetime_precision FROM information_schema.columns WHERE table_schema = '+p1+' AND table_name = '+p2+' ORDER BY ordinal_position',parameters:[schema,entity]}
  if(kind==='sqlserver')return {sql:'SELECT c.name, t.name, c.is_nullable, d.definition, c.max_length, c.precision, c.scale, c.is_identity, c.is_computed, t.is_user_defined FROM sys.columns c JOIN sys.objects o ON c.object_id=o.object_id JOIN sys.schemas s ON o.schema_id=s.schema_id JOIN sys.types t ON c.user_type_id=t.user_type_id LEFT JOIN sys.default_constraints d ON c.default_object_id=d.object_id WHERE s.name = '+p1+' AND o.name = '+p2+" AND o.type IN ('U','V') ORDER BY c.column_id",parameters:[schema,entity]}
  return {sql:'SELECT column_name, data_type, nullable, data_default, data_length, data_precision, data_scale, data_type_owner FROM all_tab_columns WHERE owner = '+p1+' AND table_name = '+p2+' ORDER BY column_id',parameters:[schema,entity]}
}
export function primaryKeySql(kind:ExtendedSqlKind,schema:string,entity:string):SqlPlan {
  const p1=nativePlaceholder(kind,1),p2=nativePlaceholder(kind,2)
  if(postgresFamily(kind))return {sql:"SELECT k.column_name FROM information_schema.table_constraints t JOIN information_schema.key_column_usage k ON t.constraint_catalog=k.constraint_catalog AND t.constraint_schema=k.constraint_schema AND t.constraint_name=k.constraint_name AND t.table_schema=k.table_schema AND t.table_name=k.table_name WHERE t.constraint_type='PRIMARY KEY' AND t.table_schema = "+p1+' AND t.table_name = '+p2+' ORDER BY k.ordinal_position',parameters:[schema,entity]}
  if(kind==='sqlserver')return {sql:'SELECT c.name FROM sys.indexes i JOIN sys.objects o ON o.object_id=i.object_id JOIN sys.schemas s ON s.schema_id=o.schema_id JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id WHERE i.is_primary_key=1 AND s.name = '+p1+' AND o.name = '+p2+' ORDER BY ic.key_ordinal',parameters:[schema,entity]}
  return {sql:"SELECT c.column_name FROM all_constraints a JOIN all_cons_columns c ON a.owner=c.owner AND a.constraint_name=c.constraint_name AND a.table_name=c.table_name WHERE a.constraint_type='P' AND a.owner = "+p1+' AND a.table_name = '+p2+' ORDER BY c.position',parameters:[schema,entity]}
}
export function indexCatalogSql(kind:ExtendedSqlKind,schema:string,entity:string):SqlPlan {
  const p1=nativePlaceholder(kind,1),p2=nativePlaceholder(kind,2)
  if(postgresFamily(kind))return {sql:'SELECT indexname, indexdef FROM pg_catalog.pg_indexes WHERE schemaname = '+p1+' AND tablename = '+p2+' ORDER BY indexname',parameters:[schema,entity]}
  if(kind==='sqlserver')return {sql:'SELECT i.name, c.name, i.is_unique, i.is_primary_key, ic.key_ordinal, ic.is_descending_key FROM sys.indexes i JOIN sys.objects o ON i.object_id=o.object_id JOIN sys.schemas s ON o.schema_id=s.schema_id JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id WHERE s.name = '+p1+' AND o.name = '+p2+' AND i.name IS NOT NULL ORDER BY i.name, ic.key_ordinal, ic.index_column_id',parameters:[schema,entity]}
  return {sql:'SELECT i.index_name, c.column_name, i.uniqueness, c.column_position, c.descend FROM all_indexes i JOIN all_ind_columns c ON i.owner=c.index_owner AND i.index_name=c.index_name AND i.table_owner=c.table_owner AND i.table_name=c.table_name WHERE i.table_owner = '+p1+' AND i.table_name = '+p2+' ORDER BY i.index_name,c.column_position',parameters:[schema,entity]}
}

const filterError=():never=>{throw Error('INVALID_FILTER: 筛选或排序条件无效')}
function filterValue(rule:FilterRule,text:string):SqlValue {
  if(typeof text!=='string'||text.length>4096)filterError()
  if(rule.type==='String')return text
  if(rule.type==='Boolean'){if(text!=='true'&&text!=='false')filterError();return text==='true'}
  if(rule.type==='Int32'||rule.type==='Long'){
    if(!/^-?\d{1,20}$/.test(text))filterError()
    const n=BigInt(text),min=rule.type==='Int32'?-2147483648n:-9223372036854775808n,max=rule.type==='Int32'?2147483647n:9223372036854775807n
    if(n<min||n>max)filterError();return text
  }
  if(rule.type==='Double'||rule.type==='Decimal128'){
    if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)||text.length>128||rule.type==='Double'&&!Number.isFinite(Number(text)))filterError()
    return text
  }
  return filterError()
}
function joinSql(items:string[],links:('and'|'or')[]):string {
  const groups:string[][]=[[]]
  items.forEach((item,i)=>{if(i&&links[i-1]==='or')groups.push([]);groups.at(-1)!.push(item)})
  return groups.map(g=>'('+g.join(' AND ')+')').join(' OR ')
}
/** A dedicated compiler keeps native identifiers, binds and LIKE escaping; it
 * never executes or rewrites the text emitted by a different engine compiler. */
export function compileExtendedFilter(kind:ExtendedSqlKind,schema:string,entity:string,input:unknown,columns?:Set<string>):SqlPlan&{countSql:string;ordered:boolean}{
  if(!input||typeof input!=='object'||Array.isArray(input))filterError()
  const f=input as BrowseFilter,parameters:SqlValue[]=[],allowedJoin=(v:unknown):v is 'and'|'or'=>v==='and'||v==='or'
  if(!allowedJoin(f.join)||!Array.isArray(f.groups)||f.groups.length>12||!Array.isArray(f.sort)||f.sort.length>32||f.raw!==undefined)filterError()
  const field=(name:unknown)=>{const n=resourceName(name);if(columns&&!columns.has(n))filterError();return quote(kind,n)}
  const bind=(value:SqlValue)=>{parameters.push(value);return nativePlaceholder(kind,parameters.length)}
  const groups:string[]=[],groupLinks:('and'|'or')[]=[];let ruleCount=0
  for(const group of f.groups){
    if(!group||!allowedJoin(group.join)||group.joinNext!==undefined&&!allowedJoin(group.joinNext)||!Array.isArray(group.rules)||(ruleCount+=group.rules.length)>50||group.enabled!==undefined&&typeof group.enabled!=='boolean')filterError()
    if(group.enabled===false)continue
    const rules:string[]=[],links:('and'|'or')[]=[]
    for(const r of group.rules){
      if(!r||r.join!==undefined&&!allowedJoin(r.join)||r.enabled!==undefined&&typeof r.enabled!=='boolean')filterError()
      if(r.enabled===false)continue
      const lhs=field(r.field),op=r.operator;let sql=''
      if(op==='null'||op==='notNull')sql=lhs+(op==='null'?' IS NULL':' IS NOT NULL')
      else if(op==='empty'||op==='notEmpty'){
        if(kind==='oracle'||kind==='dm'||kind==='yashandb')sql=lhs+(op==='empty'?' IS NULL':' IS NOT NULL')
        else sql='('+lhs+' IS NOT NULL AND '+(kind==='sqlserver'?'DATALENGTH':'OCTET_LENGTH')+'('+lhs+') '+(op==='empty'?'=':'>')+' 0)'
      }else if(['contains','notContains','starts','notStarts','ends','notEnds'].includes(op)){
        if(r.type!=='String'||typeof r.value!=='string'||r.value.length>4096)filterError()
        let value=r.value.replace(/[!%_]/g,c=>'!'+c)
        if(kind==='sqlserver')value=value.replace(/\[/g,'![')
        value=(op==='starts'||op==='notStarts'?'':'%')+value+(op==='ends'||op==='notEnds'?'':'%')
        sql=lhs+(op.startsWith('not')?' NOT LIKE ':' LIKE ')+bind(value)+" ESCAPE '!'"
      }else if(op==='in'||op==='notIn')sql=lhs+(op==='in'?' IN (':' NOT IN (')+listValues(r.value).map(v=>bind(filterValue(r,v))).join(', ')+')'
      else if(op==='between'||op==='notBetween'){
        const values=listValues(r.value);if(values.length!==2)filterError()
        sql=lhs+(op==='between'?' BETWEEN ':' NOT BETWEEN ')+bind(filterValue(r,values[0]!))+' AND '+bind(filterValue(r,values[1]!))
      }else{
        const operators:Record<string,string>={eq:'=',ne:'<>',lt:'<',lte:'<=',gt:'>',gte:'>='}
        if(!Object.hasOwn(operators,op))filterError()
        sql=lhs+' '+operators[op]+' '+bind(filterValue(r,r.value))
      }
      rules.push(sql);links.push(r.join||group.join)
    }
    if(rules.length){groups.push('('+joinSql(rules,links)+')');groupLinks.push(group.joinNext||f.join)}
  }
  const order:string[]=[],seen=new Set<string>()
  for(const r of f.sort){if(!r||(r.direction!==1&&r.direction!==-1)||seen.has(r.field))filterError();seen.add(r.field);order.push(field(r.field)+(r.direction===1?' ASC':' DESC'))}
  const from=' FROM '+qualified(kind,schema,entity)+(groups.length?' WHERE '+joinSql(groups,groupLinks):'')
  const limited=paginateSql(kind,'SELECT 1 AS dbex_one'+from,0,10001)
  return {sql:'SELECT *'+from+(order.length?' ORDER BY '+order.join(', '):''),parameters,countSql:'SELECT COUNT(*) AS total FROM ('+limited+') dbex_count',ordered:order.length>0}
}
export function scalarEditableType(type:string,kind?:ExtendedSqlKind):boolean {
  if(/^varbit\b|^bit(?:\b|\()/i.test(type)&&kind!=='sqlserver')return false
  return /^(?:smallint|integer|int|int2|int4|int8|bigint|tinyint|mediumint|serial|bigserial|number|numeric|decimal|real|float|float4|float8|double precision|binary_float|binary_double|money|smallmoney|boolean|bool|bit|char|character|varchar|character varying|nvarchar|varchar2|nvarchar2|nchar|text|date|time|time without time zone|time with time zone|timestamp|timestamp without time zone|timestamp with time zone|datetime|datetime2|smalldatetime|datetimeoffset|uniqueidentifier|uuid)(?:\b|\()/i.test(type)&&!/\[\]|\b(?:array|user-defined|xml|json|blob|clob|bytea|binary|varbinary|rowversion|geometry|geography|interval)\b/i.test(type)
}
