import {protectedDatabase,validateManagedCollection} from './database-admin'
export const mysqlModes=['check','analyze','optimize','repair'] as const
export const sqliteModes=['quickCheck','integrityCheck','foreignKeyCheck','analyze','optimize','vacuum'] as const
export const mongoModes=['validate','validateFull','compact'] as const
export type MysqlMaintenance={action:'mysql.maintenance';database:string;tables:string[];mode:typeof mysqlModes[number];confirmed?:boolean}
export type SqliteMaintenance={action:'sqlite.maintenance';database:'main';mode:typeof sqliteModes[number];confirmed?:boolean}
export type MongoMaintenance={action:'mongo.maintenance';database:string;collections:string[];mode:typeof mongoModes[number];confirmed?:boolean}
export type Maintenance=MysqlMaintenance|SqliteMaintenance|MongoMaintenance
export type MaintenanceMode=Maintenance['mode']
export interface MaintenanceItem{target:string;state:'ok'|'warning'|'failed'|'uncertain';messages:string[]}
export interface MaintenanceReport{mode:MaintenanceMode;total:number;items:MaintenanceItem[];remaining:string[]}
export const maintenanceModes={mysql:mysqlModes,mariadb:mysqlModes,sqlite:sqliteModes,mongodb:mongoModes} as const
export const isMaintenance=(v:{action:string}):v is Maintenance=>['mysql.maintenance','sqlite.maintenance','mongo.maintenance'].includes(v.action)
const invalid=()=>Error('MAINTENANCE: 无效的维护范围或操作')
function text(v:unknown):string{if(typeof v!=='string'||!v||new TextEncoder().encode(v).length>256||/[\u0000-\u001f\u007f]/.test(v))throw invalid();return v}
function names(v:unknown){if(!Array.isArray(v)||!v.length||v.length>100)throw invalid();const a=v.map(text);if(new Set(a).size!==a.length)throw invalid();return a}
export function normalizeMaintenance(input:unknown):Maintenance{
 if(!input||typeof input!=='object'||Array.isArray(input))throw invalid()
 const x=input as Record<string,unknown>,database=text(x.database),confirmed=x.confirmed===true
 if(x.action==='mysql.maintenance'&&!protectedDatabase('mysql',database)&&mysqlModes.includes(x.mode as MysqlMaintenance['mode']))return {action:x.action,database,tables:names(x.tables),mode:x.mode as MysqlMaintenance['mode'],confirmed}
 if(x.action==='sqlite.maintenance'&&database==='main'&&sqliteModes.includes(x.mode as SqliteMaintenance['mode']))return {action:x.action,database,mode:x.mode as SqliteMaintenance['mode'],confirmed}
 if(x.action==='mongo.maintenance'&&!protectedDatabase('mongodb',database)&&mongoModes.includes(x.mode as MongoMaintenance['mode']))return {action:x.action,database,collections:names(x.collections).map(validateManagedCollection),mode:x.mode as MongoMaintenance['mode'],confirmed}
 throw invalid()
}
export function maintenanceWrites(input:Maintenance){const op=normalizeMaintenance(input);return op.action==='mysql.maintenance'?op.mode!=='check':op.action==='sqlite.maintenance'?['analyze','optimize','vacuum'].includes(op.mode):op.mode==='compact'}
export function maintenanceMatches(kind:string,op:Maintenance){return op.action==='mysql.maintenance'?kind==='mysql'||kind==='mariadb':op.action==='sqlite.maintenance'?kind==='sqlite':kind==='mongodb'}
const quote=(v:string)=>String.fromCharCode(96)+v.replaceAll(String.fromCharCode(96),String.fromCharCode(96).repeat(2))+String.fromCharCode(96)
export function mysqlMaintenanceSql(input:MysqlMaintenance,table:string){const op=normalizeMaintenance(input);if(op.action!=='mysql.maintenance'||!op.tables.includes(table))throw invalid();return op.mode.toUpperCase()+' TABLE '+quote(op.database)+'.'+quote(table)}
export function sqliteMaintenanceSql(input:SqliteMaintenance){const op=normalizeMaintenance(input);if(op.action!=='sqlite.maintenance')throw invalid();return {quickCheck:'PRAGMA main.quick_check(100)',integrityCheck:'PRAGMA main.integrity_check(100)',foreignKeyCheck:'PRAGMA main.foreign_key_check',analyze:'ANALYZE main',optimize:'PRAGMA main.optimize',vacuum:'VACUUM main'}[op.mode]}
export function mongoMaintenanceCommand(input:MongoMaintenance,collection:string){const op=normalizeMaintenance(input);if(op.action!=='mongo.maintenance'||!op.collections.includes(collection))throw invalid();return op.mode==='compact'?{compact:collection}:{validate:collection,full:op.mode==='validateFull'}}
export function maintenancePreview(input:unknown){const op=normalizeMaintenance(input);return op.action==='mysql.maintenance'?op.tables.map(t=>mysqlMaintenanceSql(op,t)).join(';\n'):op.action==='sqlite.maintenance'?sqliteMaintenanceSql(op):JSON.stringify({database:op.database,commands:op.collections.map(c=>mongoMaintenanceCommand(op,c))},null,2)}
export function supportsMysqlMaintenance(kind:'mysql'|'mariadb',mode:MysqlMaintenance['mode'],engine:string){const e=engine.toLowerCase(),legacy=e==='myisam'||kind==='mariadb'&&e==='aria';return mode==='repair'?legacy:legacy||e==='innodb'}
