import type {DatabaseKind} from '../shared/types'
import {isExtendedSql} from '../shared/extended-sql'
/** Presentation only. Main-process dialects independently validate all identifiers. */
export function quoteSqlUi(kind:DatabaseKind,name:string):string{
 if(kind==='sqlserver')return '['+name.replaceAll(']',']]')+']'
 if(isExtendedSql(kind)||kind==='sqlite')return '"'+name.replaceAll('"','""')+'"'
 return '`'+name.replaceAll('`','``')+'`'
}
export function sqlParameterHint(kind:DatabaseKind):string{
 return kind==='postgresql'||kind==='gaussdb'?'$1, $2, …':kind==='oracle'?':1, :2, …':kind==='sqlserver'?'@p1, @p2, …':'?, ?, …'
}
export function initialSql(kind:DatabaseKind):string{return 'SELECT 1 AS result'+(['oracle','dm','yashandb'].includes(kind)?' FROM dual':'')+';'}
