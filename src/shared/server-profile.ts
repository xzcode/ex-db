import {compileMysqlFilter,quoteBrowseIdentifier,type BrowseFilter} from './browse-filter'
import type {SqlValue} from './types'
export interface ServerColumnProfile {
 field:string;type:string;rows:string;nonNull:string;nulls:string;empty?:string;distinct:string;unique:string;min?:string;max?:string;average?:string;stddev?:string;frequencies:{label:string;count:string;type?:string}[];other:string;missing?:string;excluded?:string;numericCount?:string;typeCounts?:{type:string;count:string}[]
}
const bad=()=>Error('INVALID_INPUT: 当前字段不支持全表分析')
const numeric=/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED|FLOAT|DOUBLE|REAL)\b/i
const text=/^(?:CHAR|VARCHAR|TINYTEXT|TEXT|MEDIUMTEXT|LONGTEXT|ENUM|SET)\b/i
const temporal=/^(?:DATE|DATETIME|TIME|TIMESTAMP)\b/i
export function serverProfileSupported(type:string){return numeric.test(type)||text.test(type)||temporal.test(type)}
export function serverProfileSql(database:string,entity:string,field:string,type:string,filter:BrowseFilter):{stats:string;frequencies:string;numeric?:string;parameters:SqlValue[]}{
 if(!serverProfileSupported(type))throw bad()
 // Select the exact validated column from the already-checked browse predicate.
 // No arbitrary expression or identifiers from the renderer are interpolated.
 const compiled=compileMysqlFilter(database,entity,{...filter,sort:[]})
 const prefix='SELECT *'
 if(!compiled.sql.startsWith(prefix+' FROM '))throw bad()
 const quoted=quoteBrowseIdentifier(field)
 const source='('+ 'SELECT '+quoted+' AS dbex_value'+compiled.sql.slice(prefix.length)+') AS dbex_profile'
 const v='dbex_value'
 // Aggregate on the server using server collation; report values as strings.
 // Group in the database rather than transferring all source rows.
 const grouped='SELECT '+v+',COUNT(*) AS dbex_count'+(text.test(type)?',SUM(CASE WHEN OCTET_LENGTH(dbex_value)=0 THEN 1 ELSE 0 END) AS dbex_empty':'')+' FROM '+source+' GROUP BY '+v
 const stats='SELECT COALESCE(SUM(dbex_count),0) AS total,COALESCE(SUM(CASE WHEN dbex_value IS NOT NULL THEN dbex_count ELSE 0 END),0) AS non_null,COUNT(dbex_value) AS distinct_count,COALESCE(SUM(CASE WHEN dbex_value IS NOT NULL AND dbex_count=1 THEN 1 ELSE 0 END),0) AS unique_count'+(text.test(type)?',COALESCE(SUM(dbex_empty),0) AS empty_count':'')+(numeric.test(type)||temporal.test(type)?',MIN(dbex_value) AS min_value,MAX(dbex_value) AS max_value':'')+' FROM ('+grouped+') AS dbex_groups'
 const frequencies='SELECT LEFT(CAST(dbex_value AS CHAR),240) AS label,dbex_count AS frequency FROM ('+grouped+') AS dbex_groups WHERE dbex_value IS NOT NULL ORDER BY dbex_count DESC, dbex_value ASC LIMIT 30'
 return {stats,frequencies,...(numeric.test(type)?{numeric:'SELECT AVG(dbex_value) AS avg_value,STDDEV_POP(dbex_value) AS stddev_value FROM '+source}:{}),parameters:compiled.parameters}
}
function count(value:unknown):string{const s=String(value??'');if(!/^\d+$/.test(s))throw Error('INVALID_INPUT: 数据分析结果不完整');return s}
export function readServerProfile(field:string,type:string,stats:Record<string,unknown>|undefined,rows:Record<string,unknown>[],numeric?:Record<string,unknown>):ServerColumnProfile{
 if(!stats)throw Error('INVALID_INPUT: 数据分析结果不完整')
 const total=count(stats.total),nonNull=count(stats.non_null),distinct=count(stats.distinct_count),unique=count(stats.unique_count)
 const frequencies=rows.map(r=>({label:String(r.label??''),count:count(r.frequency)}))
 const sum=frequencies.reduce((n,f)=>n+BigInt(f.count),0n)
 if(BigInt(nonNull)>BigInt(total)||sum>BigInt(nonNull)||BigInt(unique)>BigInt(distinct)||BigInt(distinct)>BigInt(nonNull))throw Error('INVALID_INPUT: 数据分析结果不完整')
 return {field,type,rows:total,nonNull,nulls:String(BigInt(total)-BigInt(nonNull)),distinct,unique,frequencies,other:String(BigInt(nonNull)-sum),...(stats.empty_count!==undefined?{empty:count(stats.empty_count)}:{}),...(stats.min_value!=null?{min:String(stats.min_value)}:{}),...(stats.max_value!=null?{max:String(stats.max_value)}:{}),...(numeric?.avg_value!=null?{average:String(numeric.avg_value)}:{}),...(numeric?.stddev_value!=null?{stddev:String(numeric.stddev_value)}:{})}
}
