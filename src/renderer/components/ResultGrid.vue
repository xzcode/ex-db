<script setup lang="ts">
import { t } from '../i18n'
import Papa from 'papaparse'
import {gridPasteDrafts,markedGridText} from '../../shared/grid-paste'
import GridColumnSettings from './GridColumnSettings.vue'
import UiToolButton from './UiToolButton.vue'
import UiToolMenu from './UiToolMenu.vue'
import type { UiToolMenuItem } from './toolbar-types'
import {normalizeGridLayout,visibleGridColumns,gridRange,tsvCell,moveGridColumn,type GridLayout,type GridPoint} from '../../shared/grid-layout'
import type {GridMenuAction,GridMenuCan,GridMenuRequest} from '../../shared/cell-menu'
import {sqlBinarySpec} from '../../shared/sql-binary'
import {checkedBinary,binaryImageUrl} from '../../shared/cell-binary'
import {sqlChoiceSpec} from '../../shared/sql-choice'
import {isExtendedSql} from '../../shared/extended-sql'
import {nativeSqlScalarType} from '../../shared/extended-sql-values'
import {sqlTemporalKind} from '../../shared/sql-temporal'
import {mongoGridTypes,type MongoGridType} from '../../shared/mongo-grid-draft'
import type {InsertField,InsertMode} from '../../shared/sql-insert-draft'
import {cellDraftKey,type CellDraft} from '../../shared/grid-edit'
import type { ColumnAction } from '../../shared/column-actions'
import type { SortRule } from '../../shared/browse-filter'
import { preferences } from '../preferences'
import { gridRowHeight } from '../../shared/preferences'
import { bsonLabel, gridBsonType, type BsonTypeBranch, type BsonType } from '../../shared/bson-types'
import { canSafelyEditMongoDocument, mongoFieldFilter } from '../../shared/bson-editor'
import { formatBsonValue, parseBsonDocument } from '../../shared/bson-display'
import { activeTypeColor } from '../../shared/bson-palette'
import { bsonPalette } from '../bson-preferences'
import { databasePalettes } from '../database-color-preferences'
import { databaseTypeColor } from '../../shared/database-palette'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  columns: string[]
  rows: Record<string, unknown>[]
  selected?: number
  selectable?: boolean
  checked?: number[]
  checkable?:(row:number)=>boolean
  checkLimit?:number
  offset?: number
  bsonTypes?: BsonTypeBranch[]
  columnTypes?: string[]
  relationalKind?: Exclude<import('../../shared/types').DatabaseKind,'mongodb'|'redis'|'sqlite'>
  sqliteTypes?: string[][]
  nullCells?: number[][]
  redisRowTypes?: string[]
  documents?: string[]
  documentMenu?: boolean
  canEditDocument?: boolean
  canAddDocument?: boolean
  canFilterDocument?: boolean
  active?:boolean
  showColors?:boolean
  resizeAll?:boolean
  workspaceTools?:boolean
  layoutScope?:string
  layoutValue?:GridLayout
  columnDetails?:Record<string,{type?:string;comment?:string}>
  exportSelection?:boolean
  exactCell?:(row:number,field:string)=>string|undefined
  editableCellText?:(row:number,field:string)=>string|undefined
  markedCellText?:(row:number,field:string)=>string|null|undefined
  canUndoDraft?:boolean
  canRedoDraft?:boolean
  actionColumns?: string[]
  columnSort?: SortRule[]
  inlineCell?:CellDraft
  inlineDrafts?:Record<string,string>
  canInlineEdit?:(row:number,field:string)=>boolean
  specialCell?:(row:number,field:string)=>boolean
  foreignFields?:string[]
  binaryCells?:Record<string,string>[]
  binaryDrafts?:Record<string,string|null>
  canEditColumn?:(field:string)=>boolean
  insertFields?:InsertField[]
  insertBusy?:boolean
  mongoInsert?:boolean
  cellMenu?:boolean
  cellMenuCan?:GridMenuCan
}>(), { selected: -1, selectable: false, checked: () => [], offset: 0, showColors:true })
const emit = defineEmits<{ specialCellView:[row:number,field:string];insertEditor:[field:string];cellMenuAction:[request:GridMenuRequest];insertValue:[field:string,text:string];insertMode:[field:string,mode:InsertMode];insertType:[field:string,type:MongoGridType];insertSave:[];insertCancel:[];cellView:[row:number,field:string];stageCells:[drafts:CellDraft[]];undoDraft:[];redoDraft:[];exportRows:[indices:number[]];layoutChange:[layout:GridLayout];inlineBegin:[row:number,field:string];inlineInput:[text:string];inlineFinish:[cancel:boolean];columnSelected:[field:string];columnEdit:[field:string]; columnAction:[action:ColumnAction,field:string]; select: [index: number]; open: [index: number]; check: [index: number]; checkAll: []; documentEdit: [index: number]; documentView: [index: number]; documentAction: [action: 'add' | 'copy-value' | 'copy-document' | 'duplicate' | 'delete' | 'null' | 'empty' | 'filter', index: number, field?: string] }>()
const checkedSet=computed(()=>new Set(props.checked))
const checkPageIndices=computed(()=>{
 const limit=Math.max(0,Math.min(props.rows.length,props.checkLimit??props.rows.length)),indices:number[]=[]
 for(let i=0;i<props.rows.length&&indices.length<limit;i++)if(!props.checkable||props.checkable(i))indices.push(i)
 return indices
})
const checkPageAll=computed(()=>checkPageIndices.value.length>0&&checkPageIndices.value.every(i=>checkedSet.value.has(i)))
const mongo = computed(() => props.bsonTypes !== undefined)
const rowHeight = computed(() => Math.max(layout.value.rowHeight??gridRowHeight(preferences.value,mongo.value),preferences.value.records.fontSize+10,layout.value.showImages?76:0))
const headerHeight = computed(() => Math.max(mongo.value?28:34,preferences.value.records.fontSize+12)+(layout.value.showTypes?16:0)+(layout.value.showComments?16:0))
const gridStyle=computed(()=>({'--record-height':rowHeight.value+'px','--record-header-height':headerHeight.value+'px','--record-font-size':preferences.value.records.fontSize+'px','--record-font':preferences.value.records.fontFamily==='default'?(mongo.value?'inherit':'"SFMono-Regular", Consolas, monospace'):'"'+preferences.value.records.fontFamily+'", sans-serif',...((mongo.value||props.resizeAll||props.workspaceTools)?{width:tableWidth.value+'px'}:{})}))
const OVERSCAN = 6
const scrollHost = ref<HTMLElement>()
const scrollTop = ref(0)
const viewportHeight = ref(400)
const virtual = computed(() => props.rows.length > 100)
let observer: ResizeObserver | undefined
let frame = 0
let stopResize: (() => void) | undefined
const rowMenu = ref<{ index: number; x: number; y: number; field?: string }>()
const menuHost = ref<HTMLElement>()
const subMenuHost=ref<HTMLElement>()
const rowSubmenu=ref<{name:'type'|'uuid'|'copy'|'filter'|'sort';x:number;y:number}>()
const canMenu=(action:GridMenuAction)=>!!rowMenu.value&&!!props.cellMenuCan?.(action,rowMenu.value.index,rowMenu.value.field)
async function openSubmenu(name:'type'|'uuid'|'copy'|'filter'|'sort',event:MouseEvent){
 const rect=(event.currentTarget as HTMLElement).getBoundingClientRect(),width=212
 rowSubmenu.value={name,x:rect.right+width+4<=window.innerWidth?rect.right:Math.max(4,rect.left-width),y:rect.top}
 await nextTick();if(rowSubmenu.value&&subMenuHost.value)rowSubmenu.value.y=Math.max(4,Math.min(rect.top,window.innerHeight-subMenuHost.value.getBoundingClientRect().height-4))
}
async function cellAction(action:GridMenuAction,type?:MongoGridType){
 const menu=rowMenu.value;if(!menu||!canMenu(action))return
 const r=range.value,selection=menu.index>=0&&r?{rows:Array.from({length:r.bottom-r.top+1},(_,i)=>r.top+i),fields:displayedColumns.value.slice(r.left,r.right+1)}:undefined
 closeRowMenu()
 if(action==='paste'&&menu.index>=0){
  const snapshot=props.rows
  try{
   const text=await window.dbex.readClipboardText()
   if(snapshot!==props.rows||props.active===false||!props.cellMenuCan?.(action,menu.index,menu.field))return
   if(/[\t\r\n]/.test(text)){
    pasteText(text,{row:r?.top??menu.index,column:r?.left??displayedColumns.value.indexOf(menu.field||'')});return
   }
   emit('cellMenuAction',{action,row:menu.index,field:menu.field,type,selection,text})
  }catch{emit('stageCells',[])}
  return
 }
 emit('cellMenuAction',{action,row:menu.index,field:menu.field,type,selection})
}
const columnMenu=ref<{field:string;x:number;y:number}>()
const columnMenuHost=ref<HTMLElement>()
const selectedColumn=ref('')
const dragColumn=ref(''),dragTarget=ref('')
const layoutDialog=ref<{kind:'width'|'height';field?:string;value:number}>()
function beginHeaderDrag(event:DragEvent,field:string){
 if(!props.workspaceTools||props.insertFields||event.target instanceof HTMLButtonElement){event.preventDefault();return}
 dragColumn.value=field;event.dataTransfer?.setData('text/plain',field);if(event.dataTransfer)event.dataTransfer.effectAllowed='move'
}
function allowHeaderDrop(event:DragEvent,field:string){
 if(!dragColumn.value||layout.value.pinned.includes(dragColumn.value)!==layout.value.pinned.includes(field))return
 event.preventDefault();dragTarget.value=field;if(event.dataTransfer)event.dataTransfer.dropEffect='move'
}
function endHeaderDrag(){dragColumn.value='';dragTarget.value=''}
function dropHeader(event:DragEvent,field:string){
 if(!dragColumn.value)return
 event.preventDefault();const rect=(event.currentTarget as HTMLElement).getBoundingClientRect()
 saveLayout(moveGridColumn(layout.value,dragColumn.value,field,event.clientX>rect.left+rect.width/2));endHeaderDrag()
}
function headerType(field:string){
 if(props.columnDetails?.[field]?.type)return props.columnDetails[field]!.type
 if(!mongo.value)return props.columnTypes?.[props.columns.indexOf(field)]||''
 const types=[...new Set((props.bsonTypes||[]).map((meta,i)=>gridBsonType(props.rows[i]||{},meta,field)).filter(t=>t!=='Missing'&&t!=='Unknown'))]
 return types.length===1?types[0]:types.length?t('混合类型'):''
}
function layoutAction(action:'pin'|'unpin-all'|'hide'|'show-all'|'width'|'auto-width'|'types'|'comments'|'height'|'select'){
 const field=columnMenu.value?.field
 if(!field)return
 closeColumnMenu()
 if(action==='width'){layoutDialog.value={kind:'width',field,value:columnWidth(field)};return}
 if(action==='height'){layoutDialog.value={kind:'height',value:rowHeight.value};return}
 if(action==='select'){const c=displayedColumns.value.indexOf(field);if(props.rows.length&&c>=0){focusCell(0,c);focusCell(props.rows.length-1,c,true,true)}return}
 const next=normalizeGridLayout(layout.value,props.columns)
 if(action==='pin')next.pinned=next.pinned.includes(field)?next.pinned.filter(f=>f!==field):[...next.pinned,field]
 else if(action==='unpin-all')next.pinned=[]
 else if(action==='hide'){if(displayedColumns.value.length<=1)return;next.hidden=[...next.hidden,field]}
 else if(action==='show-all')next.hidden=[]
 else if(action==='auto-width')delete next.widths[field]
 else if(action==='types')next.showTypes=!next.showTypes
 else if(action==='comments')next.showComments=!next.showComments
 saveLayout(next)
}
function copyHeader(action:'copy-tsv-names'|'copy-tsv-data'|'copy-tsv-both'|'copy-insert'|'copy-update'){
 const field=columnMenu.value?.field;if(!field)return
 const selection={rows:Array.from({length:props.rows.length},(_,i)=>i),fields:[field]}
 if(action==='copy-tsv-names'){void window.dbex.copyText(tsvCell(field)).catch(()=>{});closeColumnMenu();return}
 if(!props.rows.length||!props.cellMenuCan?.(action,0,field))return
 closeColumnMenu();emit('cellMenuAction',{action,row:0,field,selection})
}
function applyLayoutDialog(){
 const d=layoutDialog.value;if(!d||!Number.isFinite(d.value))return
 const next=normalizeGridLayout(layout.value,props.columns)
 if(d.kind==='width'&&d.field)next.widths[d.field]=Math.max(52,Math.min(1000,Math.round(d.value)))
 else if(d.kind==='height')next.rowHeight=Math.max(24,Math.min(96,Math.round(d.value)))
 saveLayout(next);layoutDialog.value=undefined
}
const canUseColumn=(field:string)=>props.actionColumns?.includes(field)===true
function selectColumn(field:string){
 if(canUseColumn(field)||props.canEditColumn?.(field)){selectedColumn.value=field;emit('columnSelected',field)}
}
function beginInline(event:MouseEvent,row:number,field:string){
 if(props.specialCell?.(row,field)){event.preventDefault();event.stopPropagation();emit('specialCellView',row,field);return}
 if(!props.canInlineEdit?.(row,field))return
 event.preventDefault();event.stopPropagation();emit('inlineBegin',row,field)
}
watch(()=>props.inlineCell?cellDraftKey(props.inlineCell.row,props.inlineCell.field):undefined,async key=>{
 if(!key)return
 await nextTick()
 const element=scrollHost.value?.querySelector<HTMLInputElement>('.inline-grid-input')
 if(element){element.focus();element.select()}
})
function draftText(row:number,field:string){const key=cellDraftKey(row,field);return props.inlineDrafts&&Object.hasOwn(props.inlineDrafts,key)?props.inlineDrafts[key]:undefined}
function isInline(row:number,field:string){return props.inlineCell?.row===row&&props.inlineCell.field===field}

function directionFor(field:string){return props.columnSort?.find(rule=>rule.field===field)?.direction}
function closeColumnMenu(){columnMenu.value=undefined}
async function openColumnMenu(event:MouseEvent|KeyboardEvent,field:string){
  if(!canUseColumn(field)&&!props.workspaceTools)return
  event.preventDefault();event.stopPropagation();closeRowMenu();selectColumn(field)
  const rect=(event.currentTarget as HTMLElement).getBoundingClientRect()
  columnMenu.value={field,x:Math.max(4,Math.min(rect.right-195,window.innerWidth-212)),y:Math.max(4,rect.bottom+3)}
  await nextTick()
  if(columnMenu.value&&columnMenuHost.value){
    columnMenu.value.y=Math.max(4,Math.min(columnMenu.value.y,window.innerHeight-columnMenuHost.value.getBoundingClientRect().height-4))
    columnMenuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
  }
}
function columnAction(action:ColumnAction){
  const field=columnMenu.value?.field
  if(!field||!canUseColumn(field))return
  closeColumnMenu();emit('columnAction',action,field)
}
watch(()=>props.columns.join('\u0000'),()=>{if(!props.columns.includes(selectedColumn.value))selectedColumn.value='';closeColumnMenu()})
watch(()=>props.actionColumns,()=>{if(columnMenu.value&&!canUseColumn(columnMenu.value.field)&&!props.workspaceTools)closeColumnMenu()})
watch(()=>props.active,value=>{if(value===false){closeColumnMenu();closeRowMenu();layoutDialog.value=undefined;fillDialog.value=undefined;endHeaderDrag()}})
const menuDocument = computed(() => rowMenu.value ? props.documents?.[rowMenu.value.index] : undefined)
const menuMetadata = computed(() => rowMenu.value ? props.bsonTypes?.[rowMenu.value.index] : undefined)
const menuRaw = computed(() => menuDocument.value ? parseBsonDocument(menuDocument.value) : undefined)
const menuHasField = computed(() => !!menuRaw.value && rowMenu.value?.field !== undefined && Object.hasOwn(menuRaw.value, rowMenu.value.field))
const menuCanEdit = computed(() => !!props.canEditDocument && !!menuDocument.value && !!menuRaw.value && Object.hasOwn(menuRaw.value, '_id') && canSafelyEditMongoDocument(menuDocument.value, menuMetadata.value))
const menuCanSetField = computed(() => menuCanEdit.value && menuHasField.value && rowMenu.value?.field !== '_id')
const menuCanFilter = computed(() => !!props.canFilterDocument && !!menuDocument.value && menuHasField.value && !!mongoFieldFilter(menuDocument.value, menuMetadata.value, rowMenu.value!.field!))
function closeRowMenu() { rowMenu.value = undefined;rowSubmenu.value=undefined }
async function openRowMenu(event: MouseEvent | KeyboardEvent, index: number) {
  if (!props.cellMenu&&(!props.documentMenu || !props.documents?.[index])) return
  event.preventDefault(); event.stopPropagation()
  closeColumnMenu();rowSubmenu.value=undefined
  if(index>=0)emit('select', index)
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const mouse = 'clientX' in event
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>('td[data-grid-field]') : null
  const rowHeader=event.target instanceof Element&&!!event.target.closest('td.number-cell')
  if(props.cellMenu&&props.workspaceTools&&rowHeader&&index>=0&&displayedColumns.value.length&&!props.insertFields){
    focusCell(index,0);focusCell(index,displayedColumns.value.length-1,true)
  }
  const field=target?.dataset.gridField||(rowHeader&&index>=0?displayedColumns.value[0]:undefined)||(index>=0&&focus.value?.row===index?displayedColumns.value[focus.value.column]:undefined)
  if(props.cellMenu&&index>=0&&field&&!inRange(index,displayedColumns.value.indexOf(field)))focusCell(index,displayedColumns.value.indexOf(field))
  rowMenu.value = { index, field, x: Math.max(4, Math.min(mouse ? event.clientX : rect.left + 20, window.innerWidth - 268)), y: Math.max(4, Math.min(mouse ? event.clientY : rect.bottom, window.innerHeight - 100)) }
  await nextTick()
  if (!rowMenu.value || !menuHost.value) return
  rowMenu.value.y = Math.max(4, Math.min(rowMenu.value.y, window.innerHeight - menuHost.value.getBoundingClientRect().height - 4))
  menuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}
function menuAction(action: 'view' | 'edit' | 'add' | 'copy-value' | 'copy-document' | 'duplicate' | 'delete' | 'null' | 'empty' | 'filter') {
  const menu = rowMenu.value
  if (!menu || !props.documents?.[menu.index]) { closeRowMenu(); return }
  if (['edit','duplicate','delete'].includes(action) && !menuCanEdit.value) return
  if (action === 'add' && !props.canAddDocument) return
  if (['null','empty'].includes(action) && !menuCanSetField.value) return
  if (action === 'copy-value' && !menuHasField.value) return
  if (action === 'filter' && !menuCanFilter.value) return
  closeRowMenu()
  if (action === 'edit') emit('documentEdit', menu.index)
  else if (action === 'view') emit('documentView', menu.index)
  else emit('documentAction', action, menu.index, menu.field)
}
function outside(event: PointerEvent) { if (rowMenu.value && !menuHost.value?.contains(event.target as Node)&&!subMenuHost.value?.contains(event.target as Node)) closeRowMenu();if(columnMenu.value&&!columnMenuHost.value?.contains(event.target as Node))closeColumnMenu() }
function escapeMenu(event: KeyboardEvent) { if (event.key === 'Escape'){closeRowMenu();closeColumnMenu()} }
watch(() => props.rows,()=>{closeRowMenu();closeColumnMenu();anchor.value=undefined;focus.value=undefined})
watch(() => props.documentMenu, closeRowMenu)
watch(()=>props.cellMenu,closeRowMenu)
// Store at most a small number of parsed documents; string identity also
// handles replacement or in-place changes to the document array.
const parsedDocuments=new Map<number,{source:string;value:Record<string,unknown>|undefined}>()
const parsedLimit=160
function parsedDocument(index:number){
 const source=props.documents?.[index]
 if(source===undefined){parsedDocuments.delete(index);return undefined}
 const cached=parsedDocuments.get(index)
 if(cached?.source===source){parsedDocuments.delete(index);parsedDocuments.set(index,cached);return cached.value}
 const value=parseBsonDocument(source)
 parsedDocuments.delete(index);parsedDocuments.set(index,{source,value})
 if(parsedDocuments.size>parsedLimit)parsedDocuments.delete(parsedDocuments.keys().next().value!)
 return value
}
watch(()=>props.documents,()=>parsedDocuments.clear(),{flush:'sync'})
onBeforeUnmount(()=>parsedDocuments.clear())
function cellImage(row:number,field:string):string{
 if(!layout.value.showImages)return ''
 try{
  const key=cellDraftKey(row,field)
  if(props.binaryDrafts&&Object.hasOwn(props.binaryDrafts,key)){const value=props.binaryDrafts[key];return value==null?'':binaryImageUrl(checkedBinary(value,'00'))}
  const binary=props.binaryCells?.[row]?.[field]
  if(typeof binary==='string')return binaryImageUrl(checkedBinary(binary,'00'))
  if(mongo.value&&gridBsonType(props.rows[row]||{},props.bsonTypes?.[row],field)==='Binary'){
   const value=(parsedDocument(row) as any)?.[field]?.$binary
   if(value)return binaryImageUrl(checkedBinary(value.base64,value.subType))
  }
 }catch{}
 return ''
}
const layoutKey=computed(()=>props.layoutScope?'dbex.grid-layout.v1:'+props.layoutScope:'')
function readLayout(){try{return normalizeGridLayout(layoutKey.value?JSON.parse(localStorage.getItem(layoutKey.value)||'null'):null,props.columns)}catch{return normalizeGridLayout(null,props.columns)}}
const layout=ref<GridLayout>(readLayout()),settingsOpen=ref(false)
const widths=computed(()=>layout.value.widths)
const insertFieldMap=computed(()=>new Map(props.insertFields?.map(f=>[f.name,f])))
function insertField(name:string){return insertFieldMap.value.get(name)}
function supportsInsertValue(name:string){const f=insertField(name);return !!f&&(!isExtendedSql(f.databaseKind)||nativeSqlScalarType(f.databaseKind,f.type))}
function hasInsertEditor(name:string){const f=insertField(name);if(f&&isExtendedSql(f.databaseKind))return !f.generated&&nativeSqlScalarType(f.databaseKind,f.type);return !!f&&!f.generated&&(!!sqlBinarySpec(f.type)||props.foreignFields?.includes(name)||!!sqlChoiceSpec(f.type)||!!sqlTemporalKind(f.type)||/^JSON\b/i.test(f.type)||['Array','Document','Binary','EJSON'].includes(f.bsonType||''))}
function insertKey(event:KeyboardEvent,field:string){
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();emit('insertCancel');return}
 if(event.key==='Enter'){event.preventDefault();event.stopPropagation();emit('insertSave');return}
 if(event.key==='Tab'){
  const inputs=[...scrollHost.value?.querySelectorAll<HTMLInputElement>('.sql-insert-input:not(:disabled)')||[]]
  const i=inputs.findIndex(input=>input.dataset.insertField===field),next=inputs[i+(event.shiftKey?-1:1)]
  if(next){event.preventDefault();next.focus();next.select()}
 }
}
watch(()=>!!props.insertFields,async open=>{
 if(!open)return
 anchor.value=undefined;focus.value=undefined
 await nextTick()
 const row=scrollHost.value?.querySelector<HTMLElement>('.sql-insert-row')
 row?.scrollIntoView({block:'nearest',inline:'nearest'})
 const input=row?.querySelector<HTMLInputElement>('.sql-insert-input[data-required="true"]:not(:disabled)')||row?.querySelector<HTMLInputElement>('.sql-insert-input:not([data-auto="true"]):not(:disabled)')||row?.querySelector<HTMLInputElement>('.sql-insert-input:not(:disabled)')
 input?.scrollIntoView({block:'nearest',inline:'nearest'});input?.focus({preventScroll:true})
})

const displayedColumns=computed(()=>props.insertFields?props.columns:props.workspaceTools?visibleGridColumns(layout.value):props.columns)
function saveLayout(value:GridLayout){
 const next=normalizeGridLayout(value,props.columns)
 if(JSON.stringify(visibleGridColumns(layout.value))!==JSON.stringify(visibleGridColumns(next))){anchor.value=undefined;focus.value=undefined}
 layout.value=next
 if(layoutKey.value)try{localStorage.setItem(layoutKey.value,JSON.stringify(layout.value))}catch{}
 emit('layoutChange',JSON.parse(JSON.stringify(layout.value)))
}
watch([layoutKey,()=>props.columns.join('\0')],()=>{layout.value=readLayout();anchor.value=undefined;focus.value=undefined})
watch(()=>props.layoutValue,v=>{if(v)saveLayout(v)},{deep:true})
const anchor=ref<GridPoint>(),focus=ref<GridPoint>()
const range=computed(()=>anchor.value&&focus.value?gridRange(anchor.value,focus.value):undefined)
const selectionRows=computed(()=>range.value?Array.from({length:range.value.bottom-range.value.top+1},(_,i)=>range.value!.top+i):[])
const rangeCount=computed(()=>range.value?(range.value.bottom-range.value.top+1)*(range.value.right-range.value.left+1):0)
function inRange(row:number,column:number){const r=range.value;return !!r&&row>=r.top&&row<=r.bottom&&column>=r.left&&column<=r.right}
function focusCell(row:number,column:number,extend=false,move=false){
 if(!props.workspaceTools||!props.rows.length||!displayedColumns.value.length)return
 const point={row:Math.max(0,Math.min(props.rows.length-1,row)),column:Math.max(0,Math.min(displayedColumns.value.length-1,column))}
 if(!extend||!anchor.value)anchor.value=point
 focus.value=point;selectedColumn.value='';emit('select',point.row)
 if(move&&scrollHost.value){
  const host=scrollHost.value,top=headerHeight.value+point.row*rowHeight.value
  if(top<host.scrollTop+headerHeight.value)host.scrollTop=Math.max(0,top-headerHeight.value)
  else if(top+rowHeight.value>host.scrollTop+host.clientHeight)host.scrollTop=top+rowHeight.value-host.clientHeight
  scrollTop.value=host.scrollTop
  void nextTick(()=>{const cell=host.querySelector<HTMLElement>('tr[data-row-index="'+point.row+'"] td[data-visible-column="'+point.column+'"]');cell?.scrollIntoView({block:'nearest',inline:'nearest'})})
 }
}
function selectCell(e:MouseEvent,row:number,column:number){if(!props.workspaceTools)return;e.stopPropagation();focusCell(row,column,e.shiftKey);if(!(e.target instanceof HTMLInputElement))scrollHost.value?.focus({preventScroll:true})}
function fullText(row:number,field:string){return (props.binaryDrafts&&Object.hasOwn(props.binaryDrafts,cellDraftKey(row,field))?props.exactCell?.(row,field):draftText(row,field))??props.exactCell?.(row,field)??cellText(props.rows[row]!,row,field,false)}
function clipboardText(){
 const r=range.value;if(!r)return ''
 const lines:string[]=[]
 for(let row=r.top;row<=r.bottom;row++)lines.push(displayedColumns.value.slice(r.left,r.right+1).map(field=>tsvCell(fullText(row,field))).join('\t'))
 return lines.join('\n')
}
function copyRange(e?:ClipboardEvent){
 if(e?.target instanceof HTMLInputElement||e?.target instanceof HTMLTextAreaElement||e?.target instanceof HTMLSelectElement)return
 if(!range.value)return
 const text=clipboardText()
 if(e?.clipboardData){e.preventDefault();e.clipboardData.setData('text/plain',text)}else void window.dbex.copyText(text).catch(()=>{})
}
function pasteRange(e:ClipboardEvent){
 if(props.insertFields||!props.workspaceTools||!focus.value||e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)return
 const text=e.clipboardData?.getData('text/plain');if(text===undefined)return
 e.preventDefault()
 pasteText(text,range.value?{row:range.value.top,column:range.value.left}:focus.value)
}
const pasteDialog=ref<{start:GridPoint;text:string;markers:boolean;error:string}>()
const markedCopyError=ref('')
const pastePreview=computed(()=>{const draft=pasteDialog.value;if(!draft)return undefined;try{return gridPasteDrafts(draft.text,draft.start,displayedColumns.value,props.rows.length,draft.markers)}catch{return undefined}})
function pasteText(text:string,start:GridPoint){
 if(props.insertFields||!props.workspaceTools||!props.editableCellText)return
 try{emit('stageCells',gridPasteDrafts(text,start,displayedColumns.value,props.rows.length))}catch{emit('stageCells',[])}
}
async function openPasteDialog(){
 if(!focus.value||!props.editableCellText||props.insertFields)return
 const start=range.value?{row:range.value.top,column:range.value.left}:{...focus.value},original=props.rows
 let text=''
 try{text=await window.dbex.readClipboardText()}catch{}
 if(original!==props.rows||!props.editableCellText)return
 pasteDialog.value={start,text,markers:false,error:''}
}
function applyPaste(){if(!pastePreview.value)return;emit('stageCells',pastePreview.value);pasteDialog.value=undefined}
async function copyMarkedRange(){
 if(!range.value||!props.markedCellText)return
 const r=range.value,lines:string[]=[]
 markedCopyError.value=''
 try{
  for(let row=r.top;row<=r.bottom;row++){
   const values=displayedColumns.value.slice(r.left,r.right+1).map(field=>{const value=props.markedCellText!(row,field);if(value===undefined)throw Error('INVALID_INPUT');return tsvCell(markedGridText(value))})
   lines.push(values.join('\t'))
  }
  await window.dbex.copyText(lines.join('\n'))
 }catch{markedCopyError.value='当前选区无法安全复制'}
}
function keyGrid(e:KeyboardEvent){
 if(!props.workspaceTools||e.target!==scrollHost.value)return
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'&&props.editableCellText){e.preventDefault();if(e.shiftKey){if(props.canRedoDraft)emit('redoDraft')}else if(props.canUndoDraft)emit('undoDraft');return}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'&&props.editableCellText){e.preventDefault();if(props.canRedoDraft)emit('redoDraft');return}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();openFind();return}
 if(e.key==='F3'){e.preventDefault();if(showFind.value)nextMatch(e.shiftKey?-1:1);else openFind();return}
 if(e.key==='Escape'&&showFind.value){showFind.value=false;return}
 if(props.cellMenu&&!props.insertFields){
  const current=focus.value?.row??props.selected??-1
  const field=focus.value?displayedColumns.value[focus.value.column]:undefined
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='n'){e.preventDefault();if(props.cellMenuCan?.('add',current,field))emit('cellMenuAction',{action:'add',row:current,field});return}
  if((e.ctrlKey||e.metaKey)&&e.key==='Delete'){e.preventDefault();if(current>=0&&props.cellMenuCan?.('delete',current,field))emit('cellMenuAction',{action:'delete',row:current,field});return}
  if(e.key==='F5'){e.preventDefault();if(props.cellMenuCan?.('refresh',current,field))emit('cellMenuAction',{action:'refresh',row:current,field});return}
 }
 if(props.insertFields||!props.rows.length||!displayedColumns.value.length)return
 if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key.length===1&&rangeCount.value>1&&props.editableCellText){e.preventDefault();openFill(e.key);return}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){e.preventDefault();if(props.rows.length&&displayedColumns.value.length){anchor.value={row:0,column:0};focus.value={row:props.rows.length-1,column:displayedColumns.value.length-1}}return}
 if(!focus.value){if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Enter','Tab'].includes(e.key))focusCell(0,0);else return}
 const f=focus.value!
 if(e.shiftKey&&e.key==='F10'&&props.cellMenu){e.preventDefault();void openRowMenu(e,f.row);return}
 if(e.key==='F2'||e.key==='Enter'){e.preventDefault();const field=displayedColumns.value[f.column]!;if(props.specialCell?.(f.row,field)||props.specialCell&&(e.ctrlKey||e.metaKey)&&e.key==='Enter'){emit('specialCellView',f.row,field);return}if(props.canInlineEdit?.(f.row,field))emit('inlineBegin',f.row,field);else emit('cellView',f.row,field);return}
 const delta:Record<string,[number,number]>={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0],Tab:[0,e.shiftKey?-1:1]}
 const d=delta[e.key];if(!d)return
 e.preventDefault();let row=f.row+d[0],column=f.column+d[1]
 if(e.key==='Tab'&&column>=displayedColumns.value.length){column=0;row++}else if(e.key==='Tab'&&column<0){column=displayedColumns.value.length-1;row--}
 focusCell(row,column,e.key!=='Tab'&&e.shiftKey,true)
}
async function finishAndAdvance(e:KeyboardEvent,row:number,field:string){
 e.preventDefault();e.stopPropagation();emit('inlineFinish',false);await nextTick()
 if(props.inlineCell)return
 let column=displayedColumns.value.indexOf(field)+(e.shiftKey?-1:1)
 if(column<0){column=displayedColumns.value.length-1;row--}else if(column>=displayedColumns.value.length){column=0;row++}
 focusCell(row,column,false,true)
 const next=focus.value;if(next){const nextField=displayedColumns.value[next.column]!;if(props.canInlineEdit?.(next.row,nextField))emit('inlineBegin',next.row,nextField);else scrollHost.value?.focus()}
}
const search=ref(''),replace=ref(''),searchIndex=ref(-1),showFind=ref(false)
const findInput=ref<HTMLInputElement>(),findMode=ref<'data'|'fields'>('data'),matchCase=ref(false),highlightAll=ref(true),incrementalFind=ref(false)
function matching(text:string){return !!search.value&&(matchCase.value?text.includes(search.value):text.toLowerCase().includes(search.value.toLowerCase()))}
const matches=computed(()=>{if(!search.value)return [];const out:GridPoint[]=[];if(findMode.value==='fields'){for(const [column,field] of displayedColumns.value.entries())if(matching(field))out.push({row:0,column});return out}for(let row=0;row<props.rows.length;row++)for(const [column,field] of displayedColumns.value.entries())if(matching(fullText(row,field)))out.push({row,column});return out})
function openFind(){showFind.value=true;void nextTick(()=>findInput.value?.focus())}
watch([search,findMode,matchCase],()=>{searchIndex.value=-1;if(incrementalFind.value&&showFind.value&&matches.value.length)nextMatch()})
watch(()=>props.rows,()=>{searchIndex.value=-1})
watch(()=>props.editableCellText,value=>{if(!value)fillDialog.value=undefined})
function nextMatch(direction=1){
 if(!matches.value.length)return
 searchIndex.value=searchIndex.value<0?(direction>0?0:matches.value.length-1):(searchIndex.value+direction+matches.value.length)%matches.value.length
 const p=matches.value[searchIndex.value]!
 if(findMode.value==='fields'){const field=displayedColumns.value[p.column]!;selectColumn(field);void nextTick(()=>scrollHost.value?.querySelector<HTMLElement>('th[data-header-index="'+p.column+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'}))}
 else focusCell(p.row,p.column,false,true)
}
function highlighted(row:number,field:string){return showFind.value&&findMode.value==='data'&&(highlightAll.value?matching(fullText(row,field)):matches.value[searchIndex.value]?.row===row&&displayedColumns.value[matches.value[searchIndex.value]!.column]===field)}
function replaceMatches(single=false){
 if(!search.value||findMode.value!=='data'||!props.editableCellText||props.insertFields)return
 const points=single?[matches.value[searchIndex.value]||matches.value[0]].filter((p):p is GridPoint=>!!p):matches.value
 const drafts:CellDraft[]=[]
 const literal=new RegExp(search.value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),matchCase.value?(single?'':'g'):(single?'i':'gi'))
 for(const m of points){const field=displayedColumns.value[m.column]!,text=props.editableCellText(m.row,field);if(text===undefined){emit('stageCells',[]);return}const current=draftText(m.row,field)??text;drafts.push({row:m.row,field,text:current.replace(literal,()=>replace.value)})}
 if(drafts.length)emit('stageCells',drafts)
 searchIndex.value=-1
}
const fillDialog=ref<{range:ReturnType<typeof gridRange>;text:string;mode:'value'|'null'|'empty'}>()
function openFill(initial=''){
 if(!range.value||rangeCount.value<2||!props.editableCellText||props.insertFields)return
 fillDialog.value={range:{...range.value},text:initial,mode:'value'}
}
function applyFill(){
 const d=fillDialog.value;if(!d||!props.editableCellText)return
 const drafts:CellDraft[]=[]
 for(let row=d.range.top;row<=d.range.bottom;row++)for(let col=d.range.left;col<=d.range.right;col++){
  const field=displayedColumns.value[col];if(!field||d.mode==='value'&&props.editableCellText(row,field)===undefined){emit('stageCells',[]);return}
  drafts.push({row,field,text:d.mode==='null'?'null':d.mode==='empty'?'':d.text,...(d.mode==='value'?{}:{format:d.mode})})
 }
 emit('stageCells',drafts);fillDialog.value=undefined
}
const goPosition=ref<number|string>('')
watch(()=>props.selected,value=>{if(value!==undefined&&value>=0)goPosition.value=value+1})
watch(()=>props.rows,()=>{goPosition.value='';fillDialog.value=undefined;pasteDialog.value=undefined})
function goRecord(index:number){
 if(!props.rows.length||!displayedColumns.value.length||props.insertFields)return
 if(!Number.isInteger(index)||index<0||index>=props.rows.length)return
 focusCell(index,focus.value?.column??0,false,true);goPosition.value=index+1
}
const gridSelectionActions=computed<UiToolMenuItem[]>(()=>[
 ...(props.exportSelection?[{id:'export-selection',label:t('导出所选记录'),icon:'export',disabled:!selectionRows.value.length}]:[]),
 ...(props.markedCellText?[{id:'copy-marked',label:t('复制含 NULL 标记'),icon:'copy',disabled:!rangeCount.value}]:[]),
 ...(props.editableCellText?[{id:'fill',label:t('填充选区'),icon:'edit',disabled:rangeCount.value<2||!!props.insertFields}]:[]),
])
function gridSelectionAction(id:string){
 const action=gridSelectionActions.value.find(item=>item.id===id)
 if(!action||action.disabled||props.active===false)return
 if(id==='export-selection')emit('exportRows',selectionRows.value)
 else if(id==='copy-marked')void copyMarkedRange()
 else if(id==='fill')openFill()
}
function selectGridRecord(event:MouseEvent,row:number){
 if(!props.workspaceTools||props.insertFields||!displayedColumns.value.length)return
 event.stopPropagation()
 const anchorRow=event.shiftKey&&anchor.value?anchor.value.row:row
 focusCell(anchorRow,0);focusCell(row,displayedColumns.value.length-1,true)
}

const pinnedStyles=computed(()=>{
 const styles=new Map<string,{position:'sticky';insetInlineStart:string;zIndex:number}>()
 if(!props.workspaceTools||!layout.value.pinned.length)return styles
 const pinned=new Set(layout.value.pinned);let left=props.selectable?76:38
 for(const field of displayedColumns.value){if(pinned.has(field))styles.set(field,{position:'sticky',insetInlineStart:left+'px',zIndex:2});left+=columnWidth(field)}
 return styles
})
function pinStyle(field:string){return pinnedStyles.value.get(field)||{}}
const columnIndices=computed(()=>new Map(props.columns.map((field,index)=>[field,index])))
function columnIndex(field:string){return columnIndices.value.get(field)??-1}
interface BsonCell{type:BsonType;text:string}
function formatCell(row:Record<string,unknown>,index:number,key:string):BsonCell{
 const type=gridBsonType(row,props.bsonTypes?.[index],key),doc=parsedDocument(index)
 const value=doc&&Object.hasOwn(doc,key)?doc[key]:row[key]
 return {type,text:formatBsonValue(type,value,t).replace(/\r\n|\r|\n/g,'↵').replace(/\t/g,'⇥')}
}
function formatRow(row:Record<string,unknown>,index:number,fields:readonly string[]){
 const cells:Record<string,BsonCell>=Object.create(null)
 for(const field of fields)cells[field]=formatCell(row,index,field)
 return cells
}
const sampleCells=computed(()=>mongo.value?props.rows.slice(0,60).map((row,index)=>formatRow(row,index,props.columns)):[])
const viewportCells=computed(()=>mongo.value?new Map(visibleRows.value.filter(item=>item.index>=sampleCells.value.length).map(item=>[item.index,formatRow(item.row,item.index,displayedColumns.value)])):new Map<number,Record<string,BsonCell>>())
function cellText(row:Record<string,unknown>,index:number,key:string,render=true):string{
 if(mongo.value){
  // Search/copy must not subscribe to viewportCells: scrolling must not
  // invalidate a full-page search, and off-screen cells retain exact values.
  return (render?(sampleCells.value[index]?.[key]??viewportCells.value.get(index)?.[key]):undefined)?.text??formatCell(row,index,key).text
 }
 return display(Object.hasOwn(row,key)?row[key]:undefined)
}
const headerFont=ref('600 12px sans-serif')
const headerMeasure=document.createElement('canvas').getContext('2d')
function measureHeaderFont(){
 const header=scrollHost.value?.querySelector<HTMLElement>('th[data-header-index]')
 if(header)headerFont.value=getComputedStyle(header).font
}
watch([scrollHost,()=>props.columns,()=>preferences.value.layout.fontFamily,()=>preferences.value.records.fontSize],measureHeaderFont,{flush:'post'})
const autoWidths = computed(() => {
  const out: Record<string, number> = Object.create(null)
  if(headerMeasure)headerMeasure.font=headerFont.value
  for (const column of props.columns) {
    // Every visible header control takes space, including workspace-only menus
    // in query results. Persisted/manual widths still take priority below.
    const label=headerMeasure?.measureText(column.slice(0,200)).width??[...column.slice(0,200)].length*preferences.value.records.fontSize
    const menu=canUseColumn(column)||props.workspaceTools
    const sort=directionFor(column)?18+((props.columnSort?.length||0)>1?String((props.columnSort?.findIndex(rule=>rule.field===column)??0)+1).length*7:0):0
    let width = Math.min(310,Math.ceil(label)+2)+(menu?52:22)+sort
    for (const row of sampleCells.value) {
      const cell = row[column]
      if (!cell) continue
      const valueWidth = Math.min(310, [...cell.text.slice(0, 90)].reduce((sum, char) => sum + (char.charCodeAt(0) > 255 ? 13 : 7.4), 0) + 20)
      width = Math.max(width, valueWidth + (bsonPalette.value.showLabels ? 74 : 0))
    }
    if(!mongo.value)for(const row of props.rows.slice(0,60))width=Math.max(width,Math.min(310,display(row[column]).length*7.5+20))
    out[column] = Math.max(66, Math.min(400, Math.ceil(width)))
  }
  return out
})
function columnWidth(key: string): number { const width=widths.value[key] || autoWidths.value[key] || 100;return props.mongoInsert?Math.max(235,width):props.insertFields&&hasInsertEditor(key)?Math.max(130,width):width }
const tableWidth = computed(() => (props.selectable?76:38) + displayedColumns.value.reduce((sum, column) => sum + columnWidth(column), 0))
function resizeColumn(event: PointerEvent, key: string) {
  event.preventDefault()
  stopResize?.()
  const x = event.clientX, start = columnWidth(key)
  function move(next: PointerEvent) { widths.value[key] = Math.max(52, Math.min(1000, start + next.clientX - x)) }
  function stop() {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop)
    document.body.classList.remove('resizing'); stopResize = undefined;saveLayout(layout.value)
  }
  stopResize = stop; document.body.classList.add('resizing')
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop)
}
function resizeColumnKey(event: KeyboardEvent, key: string) {
  if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'Home') delete widths.value[key]
  else widths.value[key] = Math.max(52, Math.min(1000, columnWidth(key) + (event.key === 'ArrowRight' ? 12 : -12)))
  saveLayout(layout.value)
}

const windowRange = computed(() => {
  if (!virtual.value) return { start: 0, end: props.rows.length }
  const first = Math.max(0, Math.floor((scrollTop.value - headerHeight.value) / rowHeight.value))
  const start = Math.min(Math.max(0, first - OVERSCAN), Math.max(0, props.rows.length - 1))
  const count = Math.ceil(Math.max(rowHeight.value, viewportHeight.value - headerHeight.value) / rowHeight.value)
  return { start, end: Math.min(props.rows.length, first + count + OVERSCAN) }
})
const visibleRows = computed(() => props.rows.slice(windowRange.value.start, windowRange.value.end).map((row, index) => ({ row, index: windowRange.value.start + index })))
const topSpace = computed(() => windowRange.value.start * rowHeight.value)
const bottomSpace = computed(() => (props.rows.length - windowRange.value.end) * rowHeight.value)
const columnCount = computed(() => displayedColumns.value.length + (props.selectable ? 2 : 1))

function onScroll() {
  closeRowMenu();closeColumnMenu()
  if (frame) return
  frame = requestAnimationFrame(() => { frame = 0; scrollTop.value = scrollHost.value?.scrollTop || 0 })
}
onMounted(() => {
  window.addEventListener('pointerdown', outside); window.addEventListener('keydown', escapeMenu); window.addEventListener('resize', closeRowMenu);window.addEventListener('resize',closeColumnMenu)
  if (!scrollHost.value) return
  observer = new ResizeObserver(() => { viewportHeight.value = scrollHost.value?.clientHeight || 0 })
  observer.observe(scrollHost.value)
  viewportHeight.value = scrollHost.value.clientHeight
})
watch(() => props.rows, () => {
  scrollTop.value = 0;anchor.value=undefined;focus.value=undefined
  if (scrollHost.value) scrollHost.value.scrollTop = 0
})
onBeforeUnmount(() => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escapeMenu); window.removeEventListener('resize', closeRowMenu);window.removeEventListener('resize',closeColumnMenu); observer?.disconnect(); stopResize?.(); if (frame) cancelAnimationFrame(frame) })

function cellType(row: Record<string, unknown>, index: number, key: string): BsonType | undefined {
  return props.bsonTypes ? gridBsonType(row, props.bsonTypes[index], key) : undefined
}
function genericType(index: number, column: number): string | undefined {
  if(props.sqliteTypes)return props.sqliteTypes[index]?.[column]||'NULL'
  if (props.columnTypes) return props.nullCells?.[index]?.includes(column) ? 'NULL' : props.columnTypes[column] || 'UNKNOWN'
  if (props.redisRowTypes) return props.redisRowTypes[index] || 'unknown'
  return undefined
}
function gridType(row: Record<string, unknown>, index: number, key: string, column: number): string | undefined { return cellType(row, index, key) || genericType(index, column) }
function gridColor(row: Record<string, unknown>, index: number, key: string, column: number): string | undefined {
  if(props.showColors===false)return undefined
  const bson = cellType(row, index, key)
  if (bson) return activeTypeColor(bsonPalette.value, bson)
  const kind = props.sqliteTypes?'sqlite':props.columnTypes ? (props.relationalKind||'mysql') : props.redisRowTypes ? 'redis' : undefined
  const type = genericType(index, column)
  return kind && type && databasePalettes.value[kind].enabled ? databaseTypeColor(kind, databasePalettes.value[kind], type) : undefined
}
function gridLabel(row: Record<string, unknown>, index: number, key: string, column: number): string {
  const bson = cellType(row, index, key)
  return bson ? t(bsonLabel(bson)) : genericType(index, column) || ''
}
const showTypeLabels = computed(() => mongo.value ? bsonPalette.value.showLabels : props.sqliteTypes?databasePalettes.value.sqlite.showLabels:props.columnTypes ? databasePalettes.value[props.relationalKind||'mysql'].showLabels : props.redisRowTypes ? databasePalettes.value.redis.showLabels : false)
function display(value: unknown): string {
  if (value === null) return 'NULL'
  if (value === undefined) return '—'
  if (typeof value === 'object') {
    try { return JSON.stringify(value).slice(0, 4096) } catch { return '[Object]' }
  }
  return String(value).slice(0, 4096)
}
</script>

<template>
  <div v-if="workspaceTools" class="grid-tools" role="toolbar" :aria-label="t('结果表格工具栏')">
    <div class="grid-command-row">
      <div class="grid-command-main">
        <div class="ui-tool-group grid-inspect-tools">
          <UiToolButton class="grid-field-editor-tool" icon="edit" :label="t('字段编辑器')" :disabled="!focus" @click="focus&&emit('cellView',focus.row,displayedColumns[focus.column]!)" />
          <UiToolButton icon="columns" :label="t('列管理')" compact :active="settingsOpen" @click="settingsOpen=true" />
          <UiToolButton icon="find" :label="t('查找替换')" :title="t('查找替换')+' · ⌘/Ctrl F'" compact :active="showFind" @click="showFind?showFind=false:openFind()" />
        </div>
        <span class="ui-tool-separator" aria-hidden="true"></span>
        <div class="ui-tool-group grid-clipboard-tools">
          <UiToolButton icon="copy" :label="t('复制选区')" :title="t('复制选区')+' · ⌘/Ctrl C'" compact :disabled="!rangeCount" @click="copyRange()" />
          <UiToolButton v-if="editableCellText" icon="paste" :label="t('粘贴选区')" :title="t('粘贴选区')+' · ⌘/Ctrl V'" compact :disabled="!focus||!!insertFields" @click="openPasteDialog" />
        </div>
        <template v-if="editableCellText">
          <span class="ui-tool-separator" aria-hidden="true"></span>
          <div class="ui-tool-group grid-draft-tools">
            <UiToolButton icon="undo" :label="t('撤销修改')" :title="t('撤销修改')+' · ⌘/Ctrl Z'" compact :disabled="!canUndoDraft" @click="emit('undoDraft')" />
            <UiToolButton icon="redo" :label="t('重做修改')" :title="t('重做修改')+' · ⌘/Ctrl ⇧ Z'" compact :disabled="!canRedoDraft" @click="emit('redoDraft')" />
          </div>
        </template>
        <UiToolMenu v-if="gridSelectionActions.length" class="grid-selection-menu" :label="t('选区操作')" icon="more" :items="gridSelectionActions" compact :disabled="active===false" @select="gridSelectionAction" />
      </div>
      <div class="grid-command-status">
        <span class="muted-text grid-selection-count" :class="{empty:!rangeCount}" :title="rangeCount?rangeCount+' '+t('个单元格'):undefined">{{rangeCount?rangeCount+' '+t('个单元格'):'\u00a0'}}</span>
        <UiToolButton v-if="binaryCells||mongo" class="grid-image-tool" icon="image" :label="t('图片缩略图')" compact :active="layout.showImages" @click="saveLayout({...layout,showImages:!layout.showImages})" />
        <div class="grid-record-nav" v-if="rows.length&&!insertFields" role="group" :aria-label="t('当前页记录导航')">
          <UiToolButton icon="first" :label="t('首条记录')" compact :disabled="selected===0" @click="goRecord(0)" />
          <UiToolButton icon="chevron-left" :label="t('上一条记录')" compact :disabled="selected<=0" @click="goRecord(selected-1)" />
          <input type="number" min="1" :max="rows.length" v-model.number="goPosition" :aria-label="t('跳转到当前页记录')" :placeholder="t('记录')" @keydown.enter.prevent="goRecord(Number(goPosition)-1)" />
          <span class="muted-text grid-record-total">/ {{rows.length}}</span>
          <UiToolButton icon="chevron-right" :label="t('下一条记录')" compact :disabled="selected>=rows.length-1" @click="goRecord(Math.max(0,selected+1))" />
          <UiToolButton icon="last" :label="t('末条记录')" compact :disabled="selected===rows.length-1" @click="goRecord(rows.length-1)" />
        </div>
      </div>
    </div>
    <div v-if="markedCopyError" class="grid-toolbar-error" role="alert">{{t(markedCopyError)}}</div>
    <div v-if="showFind" class="grid-find-tools">
      <select v-model="findMode" :aria-label="t('查找范围')"><option value="data">{{t('查找数据')}}</option><option value="fields">{{t('查找字段')}}</option></select>
      <input ref="findInput" v-model="search" :aria-label="t('查找')" :placeholder="t('查找')" @keydown.enter.prevent="nextMatch($event.shiftKey?-1:1)" @keydown.esc.prevent="showFind=false" />
      <div class="ui-tool-group grid-find-navigation">
        <UiToolButton icon="chevron-left" :label="t('查找上一处')" compact :disabled="!matches.length" @click="nextMatch(-1)" />
        <span class="muted-text grid-match-count">{{matches.length}}</span>
        <UiToolButton icon="chevron-right" :label="t('查找下一处')+' · '+matches.length" compact :disabled="!matches.length" @click="nextMatch()" />
      </div>
      <label class="inline-field"><input type="checkbox" v-model="matchCase" />{{t('区分大小写')}}</label><label class="inline-field"><input type="checkbox" v-model="highlightAll" />{{t('高亮全部匹配')}}</label><label class="inline-field"><input type="checkbox" v-model="incrementalFind" />{{t('增量查找')}}</label>
      <template v-if="editableCellText&&findMode==='data'"><input v-model="replace" :aria-label="t('替换为')" :placeholder="t('替换为')" /><UiToolButton icon="edit" :label="t('替换当前匹配')" :disabled="!matches.length" @click="replaceMatches(true)" /><UiToolButton icon="save" :label="t('暂存当前页替换')" :disabled="!matches.length" @click="replaceMatches()" /></template>
      <UiToolButton class="grid-find-close" icon="close" :label="t('关闭查找')" compact @click="showFind=false" />
    </div>
    <GridColumnSettings v-if="settingsOpen" :fields="columns" :model-value="layout" :details="columnDetails" @update:model-value="saveLayout" @close="settingsOpen=false"/>
  </div>
  <div ref="scrollHost" class="grid-scroll" tabindex="0" :aria-label="t('结果表格')" @scroll.passive="onScroll" @keydown="keyGrid" @copy="copyRange" @paste="pasteRange">
    <table :class="['data-table', 'configured-grid', { 'virtual-grid': virtual, 'mongo-grid': mongo||resizeAll||workspaceTools, 'typed-grid': !!columnTypes || !!redisRowTypes || !!sqliteTypes }]" :style="gridStyle" :aria-rowcount="rows.length + 1 + (insertFields?1:0)" :dir="mongo ? 'ltr' : undefined">
      <colgroup v-if="mongo||resizeAll||workspaceTools"><col v-if="selectable" style="width:38px"/><col style="width: 38px" /><col v-for="column in displayedColumns" :key="column" :style="{ width: columnWidth(column) + 'px' }" /></colgroup>
      <thead><tr>
        <th v-if="selectable" class="number-cell"><input type="checkbox" :aria-label="t('选择当前页')" :checked="checkPageAll" :disabled="!checkPageIndices.length" @change="emit('checkAll')" /></th>
        <th class="number-cell">#</th><th v-for="column in displayedColumns" :style="pinStyle(column)" :key="column" :title="column" :data-header-index="displayedColumns.indexOf(column)" :class="{'column-active':selectedColumn===column,'column-actionable':canUseColumn(column)||workspaceTools,'header-drag-target':dragTarget===column}" @dragover="allowHeaderDrop($event,column)" @drop="dropHeader($event,column)" :aria-sort="columnSort?.[0]?.field===column?(directionFor(column)===1?'ascending':'descending'):undefined" @click="selectColumn(column)" @dblclick="canEditColumn?.(column)&&emit('columnEdit',column)" @contextmenu="openColumnMenu($event,column)">
          <div class="grid-heading-content"><span class="grid-column-title" :draggable="workspaceTools&&!insertFields" @dragstart="beginHeaderDrag($event,column)" @dragend="endHeaderDrag">{{ column }}</span><span v-if="directionFor(column)" class="column-sort-indicator" aria-hidden="true">{{ directionFor(column)===1?'↑':'↓' }}<small v-if="(columnSort?.length||0)>1">{{ (columnSort?.findIndex(rule=>rule.field===column)??0)+1 }}</small></span><button v-if="canUseColumn(column)||workspaceTools" type="button" class="column-menu-trigger" :title="t('列操作')+': '+column" :aria-label="t('列操作')+': '+column" aria-haspopup="menu" :aria-expanded="columnMenu?.field===column" @click.stop="openColumnMenu($event,column)" @keydown.shift.f10.stop="openColumnMenu($event,column)">···</button></div><div v-if="layout.showTypes" class="grid-header-meta" :title="headerType(column)">{{headerType(column)||"—"}}</div><div v-if="layout.showComments" class="grid-header-meta" :title="columnDetails?.[column]?.comment">{{columnDetails?.[column]?.comment||"—"}}</div><span v-if="mongo||resizeAll||workspaceTools" class="grid-column-resize" role="separator" aria-orientation="vertical" :aria-label="t('调整列宽') + ': ' + column" :aria-valuemin="52" :aria-valuemax="1000" :aria-valuenow="columnWidth(column)" tabindex="0" @pointerdown.stop="resizeColumn($event, column)" @keydown.stop="resizeColumnKey($event, column)" @dblclick.stop="delete widths[column];saveLayout(layout)"></span></th>
      </tr></thead>
      <tbody>
        <tr v-if="topSpace" class="virtual-spacer" aria-hidden="true"><td :colspan="columnCount" :style="{ height: topSpace + 'px' }"></td></tr>
        <tr v-for="item in visibleRows" :key="item.index" :data-row-index="item.index" :aria-rowindex="item.index + 2" :class="{ selected: selected === item.index, 'record-stripe': preferences.records.stripes > 0 && (offset + item.index + 1) % preferences.records.stripes === 0 }" @click="selectedColumn='';emit('select', item.index)" @dblclick="emit('open', item.index)" :tabindex="documentMenu||cellMenu ? 0 : undefined" @contextmenu="openRowMenu($event, item.index)" @keydown.shift.f10="openRowMenu($event, item.index)">
          <td v-if="selectable" class="number-cell" @dblclick.stop><input type="checkbox" :aria-label="t('选择第 {0} 行', [item.index + 1])" :checked="checkedSet.has(item.index)" :disabled="checkable&&!checkable(item.index)" @click.stop @change="emit('check', item.index)" /></td>
          <td class="number-cell grid-row-number" @click="selectGridRecord($event,item.index)" @dblclick.stop="emit('open',item.index)">{{ offset + item.index + 1 }}</td>
          <td v-for="(column, visibleIndex) in displayedColumns" :data-visible-column="visibleIndex" @click="selectCell($event,item.index,visibleIndex)" :key="column"
            :class="{ 'grid-range-cell':inRange(item.index,visibleIndex),'grid-focus-cell':focus?.row===item.index&&focus?.column===visibleIndex,'grid-search-match':highlighted(item.index,column),'grid-pinned-cell':workspaceTools&&layout.pinned.includes(column),'column-active':selectedColumn===column&&canUseColumn(column), 'inline-draft-cell':draftText(item.index,column)!==undefined, 'inline-editable-cell':!!canInlineEdit?.(item.index,column), 'null-cell': item.row[column] === null || !Object.hasOwn(item.row, column) || cellType(item.row, item.index, column) === 'Null' || cellType(item.row, item.index, column) === 'Undefined' || genericType(item.index, columnIndex(column)) === 'NULL', 'has-bson-color': !!gridColor(item.row, item.index, column, columnIndex(column)) }"
            :data-mongo-field="documentMenu ? column : undefined"
            :data-grid-field="column" @dblclick="beginInline($event,item.index,column)"
            :data-bson-type="cellType(item.row, item.index, column)"
            :data-value-type="gridType(item.row, item.index, column, columnIndex(column))"
            :data-type-color="gridColor(item.row, item.index, column, columnIndex(column))"
            :data-bson-color="mongo ? gridColor(item.row, item.index, column, columnIndex(column)) : undefined"
            :style="{...pinStyle(column),...(gridColor(item.row, item.index, column, columnIndex(column)) ? { '--bson-color': gridColor(item.row, item.index, column, columnIndex(column)) } : {})}"
            :title="(gridLabel(item.row, item.index, column, columnIndex(column)) ? gridLabel(item.row, item.index, column, columnIndex(column)) + ': ' : '') + cellText(item.row, item.index, column)">
            <input v-if="isInline(item.index,column)" class="inline-grid-input" :value="inlineCell?.text" :aria-label="t('编辑')+' '+column" spellcheck="false" @input="emit('inlineInput',($event.target as HTMLInputElement).value)" @click.stop @dblclick.stop @keydown.tab="finishAndAdvance($event,item.index,column)" @keydown.enter.prevent.stop="emit('inlineFinish',false)" @keydown.esc.prevent.stop="emit('inlineFinish',true)" @blur="emit('inlineFinish',false)" />
            <template v-else><span v-if="showTypeLabels && gridType(item.row, item.index, column, columnIndex(column))" class="bson-type-label">{{ gridLabel(item.row, item.index, column, columnIndex(column)) }}</span><img v-if="cellImage(item.index,column)" :src="cellImage(item.index,column)" class="grid-image-thumb" :alt="t('图片预览')" loading="lazy"/><span v-else class="grid-value">{{ draftText(item.index,column) ?? cellText(item.row, item.index, column) }}</span></template>
          </td>
        </tr>
        <tr v-if="bottomSpace" class="virtual-spacer" aria-hidden="true"><td :colspan="columnCount" :style="{ height: bottomSpace + 'px' }"></td></tr>
        <tr v-if="insertFields" @contextmenu="openRowMenu($event,-1)" :class="['sql-insert-row',{'mongo-insert-row':mongoInsert}]" :aria-label="t('新增记录')" :aria-rowindex="rows.length+2">
          <td v-if="selectable" class="number-cell"></td><td class="number-cell" :title="t('待保存修改')">*</td>
          <td v-for="column in displayedColumns" :key="column" :data-grid-field="column" :style="pinStyle(column)">
            <div v-if="insertField(column)" class="sql-insert-cell">
              <input class="sql-insert-input" :data-insert-field="column" :data-required="insertField(column)!.required" :data-auto="insertField(column)!.automatic" :aria-label="t('新增')+' '+column" :title="supportsInsertValue(column)?column+' · '+insertField(column)!.type:t('此字段类型请使用 SQL 编辑器')" :disabled="insertBusy||insertField(column)!.generated||!supportsInsertValue(column)" :readonly="!isExtendedSql(insertField(column)!.databaseKind)&&!!sqlBinarySpec(insertField(column)!.type)" :value="insertField(column)!.mode==='value'?(!isExtendedSql(insertField(column)!.databaseKind)&&sqlBinarySpec(insertField(column)!.type)?t('二进制数据'):insertField(column)!.text):''" :placeholder="insertField(column)!.generated?'GENERATED':insertField(column)!.mode==='null'?'NULL':insertField(column)!.automatic?'AUTO':insertField(column)!.required?'':insertField(column)!.defaultValue??(mongoInsert?'MISSING':'DEFAULT')" :class="{'insert-required':insertField(column)!.required&&insertField(column)!.mode==='default'}" spellcheck="false" @input="emit('insertValue',column,($event.target as HTMLInputElement).value)" @keydown="insertKey($event,column)"/>
              <button v-if="hasInsertEditor(column)" class="insert-special-button" type="button" :aria-label="t('编辑')+' '+column" :title="t('字段编辑器')" :disabled="insertBusy" @click="emit('insertEditor',column)">…</button><select v-if="mongoInsert" class="mongo-insert-type" :aria-label="column+' · '+t('值类型')" :title="t('值类型')" :disabled="insertBusy" :value="insertField(column)!.bsonType" @change="emit('insertType',column,($event.target as HTMLSelectElement).value as MongoGridType)"><option v-for="type in mongoGridTypes" :key="type" :value="type">{{type}}</option></select><select v-if="!insertField(column)!.generated" class="sql-insert-mode" :aria-label="column+' · '+t('默认值')" :title="t('默认值')+' / NULL / '+t('字段值')" :disabled="insertBusy" :value="insertField(column)!.mode" @change="emit('insertMode',column,($event.target as HTMLSelectElement).value as InsertMode)" @keydown.esc.stop.prevent="emit('insertCancel')"><option value="default">{{mongoInsert?'MISSING':'DEFAULT'}}</option><option value="value" :disabled="!supportsInsertValue(column)">{{t('字段值')}}</option><option value="null" :disabled="!insertField(column)!.nullable">NULL</option></select>
            </div>
          </td>
        </tr>
        <tr v-if="!rows.length&&!insertFields"><td :colspan="columnCount" class="empty-grid">{{ t('暂无记录') }}</td></tr>
      </tbody>
    </table>
    <Teleport to="body">
      <div v-if="columnMenu" ref="columnMenuHost" class="connection-context-menu grid-column-menu" role="menu" :style="{left:columnMenu.x+'px',top:columnMenu.y+'px'}" @contextmenu.prevent @pointerdown.stop>
        <button class="context-action" type="button" role="menuitem" :disabled="!canUseColumn(columnMenu.field)" @click="columnAction('asc')"><span class="column-menu-symbol" aria-hidden="true">↑</span>{{ t('升序排序') }}</button>
        <button class="context-action" type="button" role="menuitem" :disabled="!canUseColumn(columnMenu.field)" @click="columnAction('desc')"><span class="column-menu-symbol" aria-hidden="true">↓</span>{{ t('降序排序') }}</button>
        <button class="context-action" type="button" role="menuitem" :disabled="!canUseColumn(columnMenu.field)||!directionFor(columnMenu.field)" @click="columnAction('remove')">{{t('移除此列排序')}}</button>
        <button class="context-action" type="button" role="menuitem" :disabled="!columnSort?.length||!canUseColumn(columnMenu.field)" @click="columnAction('clear')"><span class="column-menu-symbol clear-sort" aria-hidden="true">⊖</span>{{ t('移除所有排序') }}</button>
        <div class="context-menu-divider"></div>
        <button class="context-action" type="button" role="menuitem" :disabled="!canUseColumn(columnMenu.field)" @click="columnAction('filter')"><span class="column-menu-symbol"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 4h18l-7 8v6l-4 2v-8z"/></svg></span>{{ t('添加筛选') }}</button>
        <template v-if="workspaceTools&&!insertFields"><div class="context-menu-divider"/>
          <button class="context-action" role="menuitem" :disabled="!rows.length" @click="layoutAction('select')">{{t('选择整列')}}</button>
          <template v-if="cellMenu">
            <button class="context-action" role="menuitem" @click="copyHeader('copy-tsv-names')">{{t('复制字段名称')}}</button>
            <button class="context-action" role="menuitem" :disabled="!rows.length||!cellMenuCan?.('copy-tsv-data',0,columnMenu.field)" @click="copyHeader('copy-tsv-data')">{{t('复制整列数据')}}</button>
            <button class="context-action" role="menuitem" :disabled="!rows.length||!cellMenuCan?.('copy-tsv-both',0,columnMenu.field)" @click="copyHeader('copy-tsv-both')">{{t('TSV（字段名称和数据）')}}</button>
          </template>
          <button class="context-action" role="menuitem" @click="layoutAction('pin')">{{t(layout.pinned.includes(columnMenu.field)?'取消固定列':'固定列')}}</button>
          <button class="context-action" role="menuitem" :disabled="!layout.pinned.length" @click="layoutAction('unpin-all')">{{t('取消固定全部列')}}</button>
          <button class="context-action" role="menuitem" :disabled="displayedColumns.length<=1" @click="layoutAction('hide')">{{t('隐藏此列')}}</button>
          <button class="context-action" role="menuitem" :disabled="!layout.hidden.length" @click="layoutAction('show-all')">{{t('显示全部列')}}</button>
          <button class="context-action" role="menuitem" @click="layoutAction('width')">{{t('设置列宽')}}…</button>
          <button class="context-action" role="menuitem" @click="layoutAction('auto-width')">{{t('自动列宽')}}</button>
          <button class="context-action" role="menuitem" @click="layoutAction('height')">{{t('设置行高')}}…</button>
          <div class="context-menu-divider"/>
          <button class="context-action" role="menuitemcheckbox" :aria-checked="!!layout.showTypes" @click="layoutAction('types')">{{layout.showTypes?'✓ ':''}}{{t('显示字段类型')}}</button>
          <button v-if="!mongo" class="context-action" role="menuitemcheckbox" :aria-checked="!!layout.showComments" @click="layoutAction('comments')">{{layout.showComments?'✓ ':''}}{{t('显示字段注释')}}</button>
        </template>
      </div>
      <div v-if="layoutDialog" class="modal-backdrop"><section class="dialog" role="dialog" :aria-label="t(layoutDialog.kind==='width'?'设置列宽':'设置行高')"><header class="dialog-header"><h2>{{t(layoutDialog.kind==='width'?'设置列宽':'设置行高')}}</h2></header><form @submit.prevent="applyLayoutDialog"><label class="field" style="padding:12px">{{t(layoutDialog.kind==='width'?'列宽':'行高')}}<input type="number" v-model.number="layoutDialog.value" :min="layoutDialog.kind==='width'?52:24" :max="layoutDialog.kind==='width'?1000:96" required/></label><footer class="dialog-footer"><button type="button" class="btn secondary" @click="layoutDialog=undefined">{{t('取消')}}</button><button type="submit" class="btn primary">{{t('确认')}}</button></footer></form></section></div>
      <div v-if="pasteDialog" class="modal-backdrop"><section class="dialog" role="dialog" :aria-label="t('粘贴选区')" style="width:min(760px,94vw)"><header class="dialog-header"><h2>{{t('粘贴选区')}}</h2><span class="muted-text">{{pasteDialog.start.row+1}} · {{displayedColumns[pasteDialog.start.column]}}</span></header><div class="dialog-body"><textarea v-model="pasteDialog.text" :aria-label="t('剪贴板数据')" rows="9" spellcheck="false" style="width:100%;font:12px monospace"/><label class="inline-field"><input v-model="pasteDialog.markers" type="checkbox"/>{{t('识别 NULL 标记')}} (\N)</label><p class="compact-help">{{t('开启标记时，\\N 表示 NULL，双反斜杠表示字面反斜杠；空单元格仍是空字符串。')}}</p><p v-if="pastePreview" class="compact-help">{{pastePreview.length}} {{t('个单元格')}} · {{t('仅暂存，不立即写入数据库')}}</p><p v-else class="inline-message error">{{t('剪贴板每行的列数必须一致，且不能超出当前页。')}}</p></div><footer class="dialog-footer"><button class="btn secondary" @click="pasteDialog=undefined">{{t('取消')}}</button><button class="btn primary" :disabled="!pastePreview" @click="applyPaste">{{t('暂存修改')}}</button></footer></section></div>
      <div v-if="fillDialog" class="modal-backdrop"><section class="dialog" role="dialog" :aria-label="t('填充选区')"><header class="dialog-header"><h2>{{t('填充选区')}}</h2><span class="muted-text">{{(fillDialog.range.bottom-fillDialog.range.top+1)*(fillDialog.range.right-fillDialog.range.left+1)}} {{t('个单元格')}}</span></header><form @submit.prevent="applyFill"><div style="padding:12px"><label class="field">{{t('值模式')}}<select v-model="fillDialog.mode"><option value="value">{{t('值')}}</option><option value="null">NULL</option><option value="empty">{{t('空字符串')}}</option></select></label><label v-if="fillDialog.mode==='value'" class="field">{{t('字段值')}}<input v-model="fillDialog.text" autofocus spellcheck="false"/></label></div><footer class="dialog-footer"><button type="button" class="btn secondary" @click="fillDialog=undefined">{{t('取消')}}</button><button type="submit" class="btn primary">{{t('暂存修改')}}</button></footer></form></section></div>
      <div v-if="rowMenu&&cellMenu" ref="menuHost" :class="['connection-context-menu','grid-cell-menu',mongo?'mongo-row-menu':'sql-row-menu']" :style="{left:rowMenu.x+'px',top:rowMenu.y+'px'}" @contextmenu.prevent @pointerdown.stop>
        <button class="context-action" :disabled="!canMenu('empty')" @pointerenter="rowSubmenu=undefined" @click="cellAction('empty')">{{t('设为空字符串')}}</button>
        <button class="context-action" :disabled="!canMenu('null')" @pointerenter="rowSubmenu=undefined" @click="cellAction('null')">{{t('设为 NULL')}}</button>
        <button v-if="mongo" class="context-action submenu-trigger" :disabled="!canMenu('type')" @mouseenter="canMenu('type')&&openSubmenu('type',$event)" @click="openSubmenu('type',$event)">{{t('值类型')}}<span>›</span></button>
        <button v-if="mongo" class="context-action" :disabled="!canMenu('unset')" @pointerenter="rowSubmenu=undefined" @click="cellAction('unset')">{{t('删除值')}}</button>
        <button v-else class="context-action submenu-trigger" :disabled="!canMenu('uuid')" @mouseenter="canMenu('uuid')&&openSubmenu('uuid',$event)" @click="openSubmenu('uuid',$event)">{{t('生成 UUID')}}<span>›</span></button>
        <button v-if="!mongo&&canMenu('foreign-key')" class="context-action" @pointerenter="rowSubmenu=undefined" @click="cellAction('foreign-key')">{{t('选择外键关联值')}}…</button>
        <button v-if="rowMenu.index>=0||canMenu('field-editor')" class="context-action" :disabled="!canMenu('field-editor')" @pointerenter="rowSubmenu=undefined" @click="cellAction('field-editor')">{{t('在单元格编辑器中编辑')}}</button>
        <template v-if="rowMenu.index>=0"><div class="context-menu-divider"/>
          <button v-if="mongo" class="context-action" :disabled="!canMenu('add')" @pointerenter="rowSubmenu=undefined" @click="cellAction('add')">{{t('新增文档')}}…</button>
          <button v-if="mongo" class="context-action" :disabled="!canMenu('view')" @pointerenter="rowSubmenu=undefined" @click="cellAction('view')">{{t('查看文档')}}</button>
          <button v-if="mongo" class="context-action" :disabled="!canMenu('edit')" @pointerenter="rowSubmenu=undefined" @click="cellAction('edit')">{{t('编辑文档')}}…</button>
          <button class="context-action" :disabled="!canMenu('duplicate')" @pointerenter="rowSubmenu=undefined" @click="cellAction('duplicate')">{{t(mongo?'复制为新文档':'复制为新记录')}}…</button>
          <button class="context-action danger" :disabled="!canMenu('delete')" @pointerenter="rowSubmenu=undefined" @click="cellAction('delete')">{{t(mongo?'删除文档':'删除记录')}}…</button>
        </template>
        <div class="context-menu-divider"/>
        <button class="context-action" :disabled="!canMenu('copy-value')" @pointerenter="rowSubmenu=undefined" @click="cellAction('copy-value')">{{t('复制字段值')}}</button>
        <button class="context-action" :disabled="!canMenu('copy-name')" @pointerenter="rowSubmenu=undefined" @click="cellAction('copy-name')">{{t('复制字段名称')}}</button>
        <button v-if="mongo&&rowMenu.index>=0" class="context-action" :disabled="!canMenu('copy-document')" @pointerenter="rowSubmenu=undefined" @click="cellAction('copy-document')">{{t('复制完整文档')}}</button>
        <button v-if="rowMenu.index>=0" class="context-action submenu-trigger" :disabled="!canMenu('copy-tsv-data')" @mouseenter="canMenu('copy-tsv-data')&&openSubmenu('copy',$event)" @click="openSubmenu('copy',$event)">{{t('复制为')}}<span>›</span></button>
        <button class="context-action" :disabled="!canMenu('paste')" @pointerenter="rowSubmenu=undefined" @click="cellAction('paste')">{{t('粘贴')}}</button>
        <template v-if="rowMenu.index>=0"><button class="context-action" :disabled="!canMenu('profile')" @pointerenter="rowSubmenu=undefined" @click="cellAction('profile')">{{t('分析此字段')}}…</button><button class="context-action" :disabled="!canMenu('save-data')||rangeCount>1" @pointerenter="rowSubmenu=undefined" @click="cellAction('save-data')">{{t('保存数据为')}}…</button>
          <div class="context-menu-divider"/><button class="context-action" @pointerenter="rowSubmenu=undefined" @click="cellAction('toggle-filter')">{{t('显示/隐藏筛选与排序')}}</button>
          <button class="context-action submenu-trigger" :disabled="!canMenu('filter-custom')" @mouseenter="canMenu('filter-custom')&&openSubmenu('filter',$event)" @click="openSubmenu('filter',$event)">{{t('筛选')}}<span>›</span></button>
          <button class="context-action" :disabled="!canMenu('filter')" @pointerenter="rowSubmenu=undefined" @click="cellAction('filter')">{{t('按此值筛选')}}</button>
          <button class="context-action submenu-trigger" :disabled="!canMenu('sort-asc')" @mouseenter="canMenu('sort-asc')&&openSubmenu('sort',$event)" @click="openSubmenu('sort',$event)">{{t('排序')}}<span>›</span></button>
          <button class="context-action" :disabled="!canMenu('clear-filter')" @pointerenter="rowSubmenu=undefined" @click="cellAction('clear-filter')">{{t('移除所有筛选与排序')}}</button><div class="context-menu-divider"/><button class="context-action" :disabled="!canMenu('refresh')" @pointerenter="rowSubmenu=undefined" @click="cellAction('refresh')">{{t('刷新')}}</button>
        </template>
      </div>
      <div v-if="rowMenu&&rowSubmenu&&cellMenu" ref="subMenuHost" class="connection-context-menu grid-cell-submenu" :style="{left:rowSubmenu.x+'px',top:rowSubmenu.y+'px'}" @contextmenu.prevent @pointerdown.stop>
        <template v-if="rowSubmenu.name==='type'"><button v-for="type in mongoGridTypes" :key="type" class="context-action" @click="cellAction('type',type)">{{type}}</button></template>
        <template v-else-if="rowSubmenu.name==='uuid'"><button class="context-action" @click="cellAction('uuid')">UUID (36)</button><button class="context-action" @click="cellAction('uuid-compact')">UUID (32)</button></template>
        <template v-else-if="rowSubmenu.name==='copy'">
          <button class="context-action" @click="cellAction('copy-tsv-names')">{{t('TSV（仅字段名称）')}}</button>
          <button class="context-action" @click="cellAction('copy-tsv-data')">{{t('TSV（仅数据）')}}</button>
          <button class="context-action" @click="cellAction('copy-tsv-both')">{{t('TSV（字段名称和数据）')}}</button>
          <div class="context-menu-divider"/>
          <button v-if="!mongo" class="context-action" :disabled="!canMenu('copy-insert')" @click="cellAction('copy-insert')">INSERT</button>
          <button v-if="!mongo" class="context-action" :disabled="!canMenu('copy-update')" @click="cellAction('copy-update')">UPDATE</button>
          <button class="context-action" :disabled="!canMenu('copy-json')" @click="cellAction('copy-json')">JSON / EJSON</button><button class="context-action" @click="cellAction('copy-csv')">CSV</button>
        </template>
        <template v-else-if="rowSubmenu.name==='filter'"><button class="context-action" :disabled="!canMenu('filter')" @click="cellAction('filter')">{{t('等于此值')}}</button><button class="context-action" :disabled="!canMenu('filter-ne')" @click="cellAction('filter-ne')">{{t('不等于此值')}}</button><button class="context-action" :disabled="!canMenu('filter-lt')" @click="cellAction('filter-lt')">{{t('小于此值')}}</button><button class="context-action" :disabled="!canMenu('filter-lte')" @click="cellAction('filter-lte')">{{t('小于或等于此值')}}</button><button class="context-action" :disabled="!canMenu('filter-gt')" @click="cellAction('filter-gt')">{{t('大于此值')}}</button><button class="context-action" :disabled="!canMenu('filter-gte')" @click="cellAction('filter-gte')">{{t('大于或等于此值')}}</button><div class="context-menu-divider"/><button class="context-action" :disabled="!canMenu('filter-null')" @click="cellAction('filter-null')">{{t('为 NULL')}}</button><button class="context-action" :disabled="!canMenu('filter-not-null')" @click="cellAction('filter-not-null')">{{t('不为 NULL')}}</button><button v-if="mongo" class="context-action" :disabled="!canMenu('filter-exists')" @click="cellAction('filter-exists')">{{t('字段存在')}}</button><button v-if="mongo" class="context-action" :disabled="!canMenu('filter-missing')" @click="cellAction('filter-missing')">{{t('字段缺失')}}</button><div class="context-menu-divider"/><button class="context-action" @click="cellAction('filter-custom')">{{t('添加筛选')}}</button></template>
        <template v-else><button class="context-action" @click="cellAction('sort-asc')">{{t('升序排序')}}</button><button class="context-action" @click="cellAction('sort-desc')">{{t('降序排序')}}</button><button class="context-action" :disabled="!canMenu('remove-sort')" @click="cellAction('remove-sort')">{{t('移除此列排序')}}</button><button class="context-action" :disabled="!canMenu('clear-sort')" @click="cellAction('clear-sort')">{{t('移除所有排序')}}</button></template>
      </div>
      <div v-else-if="rowMenu&&!cellMenu" ref="menuHost" class="connection-context-menu mongo-row-menu" :style="{ left: rowMenu.x + 'px', top: rowMenu.y + 'px' }" @contextmenu.prevent @pointerdown.stop>
        <button class="context-action" type="button" @click="menuAction('view')">{{ t('查看文档') }}</button>
        <button class="context-action" type="button" :disabled="!menuCanEdit" @click="menuAction('edit')">{{ t('编辑文档') }}…</button>
        <button class="context-action" type="button" :disabled="!canAddDocument" @click="menuAction('add')">{{ t('新增文档') }}…</button>
        <button class="context-action" type="button" :disabled="!menuCanEdit" @click="menuAction('duplicate')">{{ t('复制为新文档') }}…</button>
        <button class="context-action danger" type="button" :disabled="!menuCanEdit" @click="menuAction('delete')">{{ t('删除文档') }}</button>
        <div class="context-menu-divider"></div>
        <button class="context-action" type="button" :disabled="!menuHasField" @click="menuAction('copy-value')">{{ t('复制字段值') }}</button>
        <button class="context-action" type="button" @click="menuAction('copy-document')">{{ t('复制完整文档') }}</button>
        <div class="context-menu-divider"></div>
        <button class="context-action" type="button" :disabled="!menuCanSetField" @click="menuAction('null')">{{ t('设为 NULL') }}</button>
        <button class="context-action" type="button" :disabled="!menuCanSetField" @click="menuAction('empty')">{{ t('设为空字符串') }}</button>
        <button class="context-action" type="button" :disabled="!menuCanFilter" @click="menuAction('filter')">{{ t('按此值筛选') }}</button>
        <p v-if="!menuCanEdit" class="context-edit-help">{{ t('编辑需要完整文档和写入权限。') }}</p>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>

/* Keep the grid's command and record controls on one desktop row. A narrow
   content pane gets a deliberate status row instead of wrapping each button. */
.grid-tools{container-name:gridTools;container-type:inline-size;flex:none;min-width:0;padding:4px 8px;background:var(--toolbar-bg);border-bottom:1px solid var(--border-soft)}
.grid-command-row{display:flex;align-items:center;gap:8px;min-width:0;min-height:28px}
.grid-command-main{display:flex;align-items:center;gap:7px;flex:none;min-width:0}
.grid-tools .ui-tool-group{display:flex;align-items:center;gap:2px;flex:none}
.grid-tools .ui-tool-separator{flex:none}
.grid-command-status{display:flex;align-items:center;justify-content:flex-end;gap:7px;margin-inline-start:auto;min-width:0}
.grid-selection-count{flex:0 1 auto;min-width:0;max-width:112px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;font-variant-numeric:tabular-nums}
.grid-selection-count.empty{width:0}
.grid-record-nav{display:flex;align-items:center;gap:2px;flex:none;padding-inline-start:5px;border-inline-start:1px solid var(--border-soft)}
.grid-record-nav :deep(.ui-tool-button){width:24px;min-width:24px;min-height:24px;height:24px;padding:0}
.grid-record-nav :deep(.ui-icon){width:14px;height:14px}
.grid-record-nav input{width:42px;min-width:36px;max-width:54px;height:25px;padding:2px 4px;text-align:center;border:1px solid var(--border-soft);border-radius:3px;background:var(--input);font:inherit;font-size:11px;font-variant-numeric:tabular-nums;appearance:textfield}
.grid-record-nav input:focus{border-color:var(--accent);outline:1px solid color-mix(in srgb,var(--accent) 28%,transparent)}
.grid-record-nav input::-webkit-inner-spin-button,.grid-record-nav input::-webkit-outer-spin-button{margin:0;-webkit-appearance:none}
.grid-record-total{font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap;padding-inline:2px}
.grid-toolbar-error{padding:5px 3px 1px;color:var(--danger);font-size:11px;overflow-wrap:anywhere}
.grid-find-tools{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;border-top:1px solid var(--border-soft);margin-top:5px;padding-top:5px}
.grid-find-tools>input{min-width:90px;max-width:180px;flex:1 1 130px}
.grid-find-tools>select{min-width:90px;max-width:150px}
.grid-find-tools>input,.grid-find-tools>select{height:27px;padding:3px 6px;font-size:12px}
.grid-find-tools .inline-field{font-size:11px;white-space:nowrap;gap:4px}
.grid-find-tools .inline-field input{min-width:0;max-width:none;flex:none;margin:0}
.grid-match-count{font-size:11px;min-width:18px;text-align:center;font-variant-numeric:tabular-nums}
.grid-find-close{margin-inline-start:auto}
@container gridTools (max-width:760px){
 .grid-field-editor-tool :deep(.ui-tool-label){display:none}
 .grid-field-editor-tool{width:28px;min-width:28px;padding-inline:0;justify-content:center}
 .grid-command-main{gap:5px}
 .grid-command-status{gap:5px}
}
@container gridTools (max-width:620px){
 .grid-command-row{flex-wrap:wrap;gap:3px}
 .grid-command-status{flex:1 0 100%;padding-top:3px;border-top:1px solid var(--border-soft)}
 .grid-selection-count{margin-inline-end:auto;max-width:140px}
}
@container gridTools (max-width:390px){
 .grid-command-main{flex-wrap:wrap;flex:1 1 100%;gap:3px}
 .grid-command-status{gap:3px}
 .grid-record-nav{gap:1px;padding-inline-start:3px}
 .grid-record-nav input{width:36px;min-width:30px}
}

.data-table td.grid-range-cell{box-shadow:inset 0 0 0 1px var(--accent);background:color-mix(in srgb,var(--selected) 68%,var(--panel))}.data-table td.grid-focus-cell{outline:2px solid var(--accent);outline-offset:-2px}.data-table td.grid-search-match .grid-value{text-decoration:underline;text-decoration-color:var(--warning);text-decoration-thickness:2px}.data-table td.grid-pinned-cell{background-color:var(--panel-raised)}.grid-tools+.grid-scroll .data-table .number-cell:first-child{position:sticky;inset-inline-start:0;z-index:3;background:var(--header-bg)}.grid-tools+.grid-scroll .data-table th[style*=sticky]{z-index:4!important}
.grid-scroll { overflow-anchor: none; }
.virtual-grid thead tr, .virtual-grid tbody tr:not(.virtual-spacer), .virtual-grid tbody tr:not(.virtual-spacer) td { height: 34px; }
.virtual-grid tbody tr:not(.virtual-spacer) td { line-height: 17px; padding-top: 8px; padding-bottom: 8px; }
.virtual-grid .virtual-spacer, .virtual-grid .virtual-spacer td { padding: 0; border: 0; line-height: 0; pointer-events: none; }

.mongo-grid { table-layout: fixed; min-width: 0; }
.mongo-grid th, .mongo-grid td { box-sizing: border-box; min-width: 0; max-width: none; height: 26px; padding: 3px 7px; line-height: 19px; font-family: inherit; font-size: 12px; }
.mongo-grid th { height: 28px; font-weight: 600; color: var(--text); padding-inline-end: 12px; }
.mongo-grid .number-cell { width: 38px; min-width: 0; padding: 2px 4px; }
.mongo-grid .grid-value { white-space: pre; }
.mongo-grid .grid-column-title { display: block; overflow: hidden; text-overflow: ellipsis; }
.grid-column-resize { position: absolute; top: 0; bottom: 0; right: 0; width: 7px; cursor: col-resize; }
.grid-column-resize:hover, .grid-column-resize:focus-visible { background: var(--accent); }
.mongo-grid.virtual-grid thead tr { height: 28px; }
.mongo-grid.virtual-grid tbody tr:not(.virtual-spacer), .mongo-grid.virtual-grid tbody tr:not(.virtual-spacer) td { height: 26px; }
.mongo-grid.virtual-grid tbody tr:not(.virtual-spacer) td { line-height: 19px; padding: 3px 7px; }

.configured-grid.data-table th { height:var(--record-header-height);font-size:var(--record-font-size); }
.configured-grid.data-table tbody tr:not(.virtual-spacer),.configured-grid.data-table tbody tr:not(.virtual-spacer) td { height:var(--record-height);box-sizing:border-box; }
.configured-grid.data-table tbody tr:not(.virtual-spacer) td { font-size:var(--record-font-size);font-family:var(--record-font);padding-top:3px;padding-bottom:3px;line-height:calc(var(--record-font-size) + 4px); }
.configured-grid.data-table tbody tr.record-stripe:not(.selected):not(:hover) td:not(.has-bson-color) { background:color-mix(in srgb,var(--panel-raised) 70%,var(--panel)); }


.grid-cell-menu{width:264px;z-index:85}.grid-cell-submenu{width:212px;z-index:86}.grid-cell-menu .submenu-trigger{display:flex;align-items:center;justify-content:space-between}.grid-cell-submenu .context-action{padding:5px 9px}.grid-cell-menu .context-action:disabled{opacity:.45}.sql-insert-row td{background:var(--selected)!important;padding:0 2px;overflow:visible}
.sql-insert-row .number-cell{font-weight:700;color:var(--accent)}
.sql-insert-cell{display:flex;align-items:center;min-width:0;gap:2px;height:var(--record-height)}
.grid-image-thumb{display:block;max-width:100%;height:64px;object-fit:contain;margin:auto;pointer-events:none}.insert-special-button{width:24px;min-width:24px;padding:0;height:calc(var(--record-height) - 5px)}.sql-insert-input{width:0;flex:1;min-width:0;height:calc(var(--record-height) - 5px);padding:2px 4px;border:1px solid transparent;background:var(--panel);color:var(--text);font:inherit}
.sql-insert-input:focus{outline:1px solid var(--accent);border-color:var(--accent)}
.sql-insert-input.insert-required{border-bottom-color:var(--accent)}
.mongo-insert-type{flex:0 0 80px;width:80px;min-width:0;height:calc(var(--record-height) - 5px);font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--border-soft)}
.sql-insert-mode{flex:0 0 20px;width:20px;min-width:0;padding:0;height:calc(var(--record-height) - 5px);font:inherit;color:var(--text);background:var(--panel);border:1px solid var(--border-soft)}
</style>

<style>
.grid-header-meta{font-size:11px;line-height:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-weight:400}.header-drag-target{box-shadow:inset 3px 0 var(--accent)}.grid-heading-content{user-select:none;-webkit-user-select:none;display:flex;align-items:center;gap:5px;min-width:0;white-space:nowrap}.grid-heading-content .grid-column-title{min-width:0;overflow:hidden;text-overflow:ellipsis;flex:1}.column-menu-trigger{width:23px;height:22px;flex:none;padding:0;border:0;border-radius:3px;background:transparent;color:var(--accent);font-size:17px;line-height:18px;font-weight:700;opacity:0;cursor:pointer}.column-actionable:hover .column-menu-trigger,.column-active .column-menu-trigger,.column-menu-trigger:focus-visible,.column-menu-trigger[aria-expanded=true]{opacity:1}.column-sort-indicator{flex:none;color:var(--accent);font-size:12px;font-weight:700}.column-sort-indicator small{font-size:9px}.data-table th.column-active{color:var(--text);box-shadow:inset 0 -2px var(--accent)}.data-table tbody td.column-active{background:color-mix(in srgb,var(--accent) 18%,var(--panel));}.data-table tbody tr.selected td.column-active{background:color-mix(in srgb,var(--accent) 28%,var(--panel));}.grid-column-menu{width:208px;z-index:85}.grid-column-menu .context-action{display:flex;align-items:center;gap:9px;padding:8px 10px}.column-menu-symbol{display:inline-flex;width:18px;justify-content:center;align-items:center;font-size:16px;color:var(--muted)}.column-menu-symbol.clear-sort{color:var(--danger)}

</style>

<style scoped>
.inline-grid-input{width:100%;min-width:0;height:100%;padding:1px 4px;background:var(--input);color:var(--text);border:1px solid var(--accent);border-radius:0;font:inherit;outline:none}.inline-draft-cell{box-shadow:inset 0 -2px var(--warning)!important;background:color-mix(in srgb,var(--warning) 13%,var(--panel))!important}.inline-editable-cell{cursor:text}

</style>
