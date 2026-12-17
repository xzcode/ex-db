import { extendedSqlKinds, type ExtendedSqlKind } from '../../../shared/extended-sql'
import type { MysqlOperation } from '../../../shared/types'
import { ExtendedSqlOperations, extendedSqlActions, extendedWriteActions } from '../../operations/extended-sql'
import { inspectExtendedSql } from '../../operations/extended-sql-policy'
import { openExtendedSql } from '../extended-sql-client'
import type { DatabaseAdapter } from './types'

export function createExtendedSqlAdapter(kind:ExtendedSqlKind):DatabaseAdapter {
  return {kind,actions:extendedSqlActions,rollback:{action:'mysql.rollback'},
    writes(input){return input.action==='mysql.query'?inspectExtendedSql(kind,input.sql).mode==='write':extendedWriteActions.has(input.action)},
    async connect(context){
      const client=await openExtendedSql(context),operations=new ExtendedSqlOperations(client,context.config)
      return {serverVersion:client.serverVersion,execute:(input,opContext)=>operations.execute(input as MysqlOperation,opContext),roots:opContext=>operations.roots(opContext),children:(schema,_category,opContext)=>operations.catalog(schema,opContext),close:()=>operations.close(),transactionActive:()=>operations.transactionActive,disconnected:()=>operations.disconnected}
    },
    preview(database,entity,offset){return {action:'mysql.browse',database,entity,filter:{join:'and',groups:[],sort:[]},offset,limit:100}},
  }
}
export const extendedSqlAdapters=Object.fromEntries(extendedSqlKinds.map(kind=>[kind,createExtendedSqlAdapter(kind)])) as Record<ExtendedSqlKind,DatabaseAdapter>
