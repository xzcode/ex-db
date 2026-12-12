import type {OperationResult} from './types'
export interface SqlTraceEntry{sql:string;parameterCount:number;status:'success'|'failed';durationMs:number}
export interface GridHistoryEntry{id:number;time:number;action:string;target:string;status:'success'|'failed'|'partial';durationMs:number;affectedRows?:number;error?:string;statements:SqlTraceEntry[];truncated?:boolean}
export const gridHistoryActions=new Set(['mysql.structure','mysql.browse','mysql.profile','mysql.binaryInsert','mysql.binaryUpdate','mysql.mixedUpdateBatch','mysql.maskedAppend','mysql.generateTables','mysql.insert','mysql.insertBatch','mysql.update','mysql.updateBatch','mysql.delete','mysql.deleteBatch','mysql.import','mysql.begin','mysql.commit','mysql.rollback','mongo.find','mongo.count','mongo.profile','mongo.maskedAppend','mongo.insert','mongo.replace','mongo.replaceBatch','mongo.delete','mongo.deleteBatch','mongo.indexes'])
export const sqlTraceActions=new Set([...gridHistoryActions].filter(a=>a.startsWith('mysql.')))
export function appendGridHistory(previous:GridHistoryEntry[],action:string,target:string,started:number,next?:OperationResult,error?:string):GridHistoryEntry[]{
 if(!gridHistoryActions.has(action))return previous
 const entry:GridHistoryEntry={id:(previous[0]?.id||0)+1,time:started,action,target,status:next?.gridBatch?.failed||error?.startsWith('PARTIAL_WRITE:')?'partial':next?'success':'failed',durationMs:next?.durationMs??Math.max(0,Date.now()-started),affectedRows:next?.affectedRows,error:error||next?.gridBatch?.error,statements:next?.sqlTrace||[],truncated:next?.sqlTraceTruncated}
 const all=[entry,...previous].slice(0,200)
 // Keep only a bounded transient history in each open editor.
 let size=0
 return all.filter(e=>{size+=JSON.stringify(e).length;return size<=512*1024})
}
