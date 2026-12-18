import {parseClipboardTable} from './clipboard-append'
import type {CellDraft} from './grid-edit'
import {cellDraftKey} from './grid-edit'
import type {GridPoint} from './grid-layout'
export const GRID_PASTE_MAX_CELLS=50000
export function gridPasteDrafts(text:string,start:GridPoint,columns:string[],rowCount:number,markers=false):CellDraft[]{
 if(!Number.isInteger(start.row)||!Number.isInteger(start.column)||start.row<0||start.column<0)throw Error('INVALID_INPUT: 选区无效')
 const table=text===''?{rows:[['']],width:1}:parseClipboardTable(text,false)
 if(table.rows.length*table.width>GRID_PASTE_MAX_CELLS||start.row+table.rows.length>rowCount||start.column+table.width>columns.length)throw Error('INVALID_INPUT: 选区含不可编辑字段或超出当前页，未暂存任何修改。')
 return table.rows.flatMap((values,r)=>values.map((value,c)=>{
  const base={row:start.row+r,field:columns[start.column+c]!,text:value}
  if(!markers)return base
  if(value==='\\N')return {...base,text:'null',format:'null' as const}
  if(value.startsWith('\\\\'))return {...base,text:value.slice(1)}
  return base
 }))
}
export function validateGridDraftBatch(drafts:CellDraft[]){
 if(!drafts.length||drafts.length>GRID_PASTE_MAX_CELLS||new Set(drafts.map(d=>cellDraftKey(d.row,d.field))).size!==drafts.length||new TextEncoder().encode(JSON.stringify(drafts)).length>2*1024*1024)throw Error('INVALID_INPUT: 表格修改超出安全预算或包含重复单元格')
}
export function markedGridText(text:string|null){return text===null?'\\N':text.startsWith('\\')?'\\'+text:text}
