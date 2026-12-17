import type {DatabaseKind} from '../shared/types'
import {isExtendedSql} from '../shared/extended-sql'
import {migrationPolicies,type MigrationMode,type MigrationObject,type MigrationPolicy,type MigrationRequest} from '../shared/migration'

export const nativeMigration=(...kinds:(DatabaseKind|undefined)[])=>kinds.some(isExtendedSql)
export const migrationStructureAvailable=(kind?:DatabaseKind)=>kind!=='redis'&&!isExtendedSql(kind)
export function migrationUiMode(mode:MigrationMode,source?:DatabaseKind,target?:DatabaseKind):MigrationMode{
 return nativeMigration(source,target)||source==='redis'&&mode!=='schema'?'data':mode
}
export function migrationUiPolicies(source?:DatabaseKind,target?:DatabaseKind):MigrationPolicy[]{
 return nativeMigration(source,target)?['append']:target||source?migrationPolicies((target||source)!):['append']
}
export function migrationObjectEligible(kind:DatabaseKind|undefined,object:MigrationObject,mode:MigrationMode='data'):boolean{
 if(mode==='schema')return migrationStructureAvailable(kind)
 if(kind==='redis')return true
 if(kind==='mongodb')return object.type==='collection'
 if(kind==='sqlite'||isExtendedSql(kind))return object.type==='BASE TABLE'
 if(kind==='clickhouse')return object.engine==='MergeTree'
 return object.type==='BASE TABLE'&&object.engine?.toLowerCase()==='innodb'
}
export function nativeMigrationRequestAllowed(request:MigrationRequest,source?:DatabaseKind,target?:DatabaseKind):boolean{
 return !nativeMigration(source,target)||request.mode==='data'&&(!request.policy||request.policy==='append')&&!request.includeDependencies
}
