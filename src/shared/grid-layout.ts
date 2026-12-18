export interface GridLayout {order:string[];hidden:string[];pinned:string[];widths:Record<string,number>;showTypes?:boolean;showComments?:boolean;rowHeight?:number;showImages?:boolean}
export function normalizeGridLayout(value:unknown,fields:readonly string[]):GridLayout{
 const v=value&&typeof value==='object'&&!Array.isArray(value)?value as Partial<GridLayout>:{}
 const valid=new Set(fields),list=(raw:unknown)=>Array.isArray(raw)?[...new Set(raw.filter((x):x is string=>typeof x==='string'&&valid.has(x)))]:[]
 const order=[...new Set([...list(v.order),...fields])],hidden=list(v.hidden),pinned=list(v.pinned)
 if(fields.length&&fields.every(f=>hidden.includes(f)))hidden.splice(hidden.indexOf(order[0]!),1)
 const widths:Record<string,number>=Object.create(null)
 for(const [k,w] of Object.entries(v.widths||{}))if(valid.has(k)&&typeof w==='number'&&Number.isFinite(w))widths[k]=Math.max(52,Math.min(1600,Math.round(w)))
 return {order,hidden,pinned,widths,...(typeof v.showTypes==='boolean'?{showTypes:v.showTypes}:{}),...(typeof v.showComments==='boolean'?{showComments:v.showComments}:{}),...(typeof v.showImages==='boolean'?{showImages:v.showImages}:{}),...(typeof v.rowHeight==='number'&&Number.isFinite(v.rowHeight)?{rowHeight:Math.max(24,Math.min(96,Math.round(v.rowHeight)))}:{})}
}
export function visibleGridColumns(layout:GridLayout){return [...layout.order.filter(c=>layout.pinned.includes(c)),...layout.order.filter(c=>!layout.pinned.includes(c))].filter(c=>!layout.hidden.includes(c))}
export interface GridPoint {row:number;column:number}
export function gridRange(a:GridPoint,b:GridPoint){return {top:Math.min(a.row,b.row),bottom:Math.max(a.row,b.row),left:Math.min(a.column,b.column),right:Math.max(a.column,b.column)}}
export function tsvCell(text:string){return /[\t\r\n"]/.test(text)?'"'+text.replaceAll('"','""')+'"':text}

/** Move within the same frozen/unfrozen partition; pinning remains explicit. */
export function moveGridColumn(layout:GridLayout,source:string,target:string,after=false):GridLayout{
 if(source===target||!layout.order.includes(source)||!layout.order.includes(target)||layout.pinned.includes(source)!==layout.pinned.includes(target))return layout
 const order=layout.order.filter(f=>f!==source),index=order.indexOf(target)+(after?1:0)
 order.splice(index,0,source)
 return {...layout,order}
}
