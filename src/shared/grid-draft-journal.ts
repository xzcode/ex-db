import type {CellDraft} from './grid-edit'
export interface GridDraftJournal{undo:CellDraft[][];redo:CellDraft[][]}
const clone=(drafts:CellDraft[])=>drafts.map(d=>({...d}))
const same=(a:CellDraft[],b:CellDraft[])=>JSON.stringify(a)===JSON.stringify(b)
function bounded(items:CellDraft[][]){
 let size=0
 return items.slice(0,40).filter(item=>{size+=new TextEncoder().encode(JSON.stringify(item)).length;return size<=4*1024*1024})
}
export function recordGridDraft(journal:GridDraftJournal,before:CellDraft[],after:CellDraft[]):GridDraftJournal{
 if(same(before,after))return journal
 return {undo:bounded([clone(before),...journal.undo]),redo:[]}
}
export function stepGridDraft(journal:GridDraftJournal,current:CellDraft[],direction:'undo'|'redo'){
 const next=journal[direction][0]
 if(!next)return
 const opposite=direction==='undo'?'redo':'undo'
 return {drafts:clone(next),journal:{...journal,[direction]:journal[direction].slice(1),[opposite]:bounded([clone(current),...journal[opposite]])}}
}
