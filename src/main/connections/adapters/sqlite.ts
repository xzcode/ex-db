import {mysqlAdvancedActions} from '../../../shared/mysql-advanced'
import {serverActivityActions} from '../../../shared/server-activity'
import {maintenanceWrites} from '../../../shared/database-maintenance'
import {mysqlAccountActions} from '../../../shared/mysql-account-admin'
import type { MysqlOperation } from '../../../shared/types'
import { inspectSqliteSql } from '../../operations/sqlite-policy'
import { SqliteClient } from '../../operations/sqlite-client'
import type { DatabaseAdapter } from './types'
import { mysqlActions } from './mysql'

export const sqliteAdapter:DatabaseAdapter={
  kind:'sqlite',
  // Compatibility: the existing relational IPC uses mysql.* action names,
  // but local files cannot create or drop server-level databases.
  actions:['sqlite.maintenance',...mysqlActions.filter(action=>!([...mysqlAccountActions,...mysqlAdvancedActions,...serverActivityActions] as readonly string[]).includes(action)&&action!=='mysql.databaseOptions'&&action!=='mysql.createDatabase'&&action!=='mysql.dropDatabase'&&action!=='mysql.binaryInsert'&&action!=='mysql.binaryUpdate'&&action!=='mysql.mixedUpdateBatch'&&action!=='mysql.profile'&&action!=='mysql.maskedAppend'&&action!=='mysql.generateTables'&&action!=='mysql.objectBatch'&&action!=='mysql.partitionInfo'&&action!=='mysql.maintenance')],
  rollback:{action:'mysql.rollback'},
  writes(input){return input.action==='sqlite.maintenance'?maintenanceWrites(input):input.action==='mysql.query'?inspectSqliteSql(input.sql).mode==='write':['program.save','program.drop','mysql.alterTable','mysql.createTable','mysql.insert','mysql.insertBatch','mysql.update','mysql.updateBatch','mysql.delete','mysql.deleteBatch','mysql.import','mysql.begin','mysql.commit'].includes(input.action)},
  async connect({config,sqliteProcessFactory,sqliteModulePath}){
    const operations=new SqliteClient(config.filePath!,sqliteProcessFactory,sqliteModulePath)
    try{await operations.connect()}catch(error){await operations.close().catch(()=>{});throw error}
    return {
      execute:(input,context)=>operations.execute(input as MysqlOperation,context),
      async roots(){return [{id:'db:main',label:'main',kind:'database',database:'main'}]},
      async children(database){if(database!=='main')throw new Error('INVALID_OPERATION: 不支持的操作');return operations.children()},
      close:()=>operations.close().catch(()=>{}),
      transactionActive:()=>operations.transactionActive,
      disconnected:()=>operations.disconnected,
      backupTo:path=>operations.backupTo(path)
    }
  },
  preview(database,entity,offset){return {action:'mysql.browse',database,entity,filter:{join:'and',groups:[],sort:[]},offset,limit:100}}
}
