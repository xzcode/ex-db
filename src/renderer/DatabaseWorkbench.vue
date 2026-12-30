<script setup lang="ts">
import {nativeSqlScalarType} from '../shared/extended-sql-values'
import {isExtendedSql} from '../shared/extended-sql'
import NativeStructureReviewDialog from './components/NativeStructureReviewDialog.vue'
import {quoteSqlUi,sqlParameterHint,initialSql} from './sql-engine-ui'
import {displayOperationError,confirmationCancelledCode} from "../shared/confirmation-cancel"
import {formatQuery} from '../shared/query-format'
import {newSqlInsertFields,prepareSqlInsert,restoreSqlInsert,type InsertField,type InsertMode} from '../shared/sql-insert-draft'
import {newMongoInsertFields,newMongoInsertField,prepareMongoInsert,restoreMongoInsert,restoreMongoGridDraft,mongoGridDefault,mongoGridValue,isMongoGridType,safeMongoGridField,type MongoGridType} from '../shared/mongo-grid-draft'
import {copyGridTsv,copySqlStatements,copyGridJson,checkedSelection} from '../shared/grid-copy'
import type {GridMenuAction,GridMenuRequest} from '../shared/cell-menu'
import {recordGridDraft,stepGridDraft,type GridDraftJournal} from '../shared/grid-draft-journal'
import {validateGridDraftBatch} from '../shared/grid-paste'
import {duplicateInsertDraft,cloneInsertFields,type PreparedInsertBatch} from '../shared/grid-insert-batch'
import GridInsertBatchDialog from './components/GridInsertBatchDialog.vue'
import {GRID_DELETE_LIMIT,gridDeleteRow,prepareGridDelete,gridDeleteOutcomes,type GridDeleteSelection} from '../shared/grid-delete'
import {gridCellSpec,fieldCellSpec,prepareGridEdits,cellDraftKey,sqlNullable,sqlTextField,type CellDraft} from '../shared/grid-edit'
import {changedGridDrafts} from '../shared/grid-draft-state'
import { canActOnColumn,changeColumnSort,mongoSortRules,mongoSortText,type ColumnAction } from '../shared/column-actions'
import { databaseCapabilities } from '../shared/database-capabilities'
import { t, localize, locale } from './i18n'
import { preferences } from './preferences'
import { validWorkbenchTab, type WorkbenchTab } from '../shared/workspace-recovery'
import { pageSizeFor } from '../shared/preferences'
import { useQueryRecovery } from './composables/useQueryRecovery'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { DatabaseOperation, ExplorerNode, OperationResult, QuerySnippet, RedisValueType, SessionInfo, SqlRow, SqlValue } from '../shared/types'
import RedisKeyDesignerDialog from './components/RedisKeyDesignerDialog.vue'
import RedisMemoryAnalysis from './components/RedisMemoryAnalysis.vue'
import RedisCommandConsole from './components/RedisCommandConsole.vue'
import RedisTopologyDialog from './components/RedisTopologyDialog.vue'
import {canDesignObject} from '../shared/database-admin'
import CodeEditor from './components/CodeEditor.vue'
import MariaObjectDialog from './components/MariaObjectDialog.vue'
import ResultGrid from './components/ResultGrid.vue'
import ObjectTreeIcon from './components/ObjectTreeIcon.vue'
import UiIcon from './components/UiIcon.vue'
import UiToolButton from './components/UiToolButton.vue'
import UiToolMenu from './components/UiToolMenu.vue'
import type { UiToolMenuItem } from './components/toolbar-types'
import {mongoIndexStatsTable} from '../shared/mongo-index-stats'
import MongoPipelineDesigner from './components/MongoPipelineDesigner.vue'
import MongoIndexForm from './components/MongoIndexForm.vue'
import {parseIndexDraft,readIndexBaseline,indexAlterChanges,type MongoIndexChanges} from '../shared/mongo-index-design'
import {splitPipeline} from '../shared/mongo-pipeline-designer'
import FieldValueDialog from './components/FieldValueDialog.vue'
import ForeignKeyPicker from './components/ForeignKeyPicker.vue'
import DataProfileDialog from './components/DataProfileDialog.vue'
import GridHistoryDialog from './components/GridHistoryDialog.vue'
import {foreignKeyTuple,type ForeignKeyReference} from '../shared/foreign-key'
import {appendGridHistory,gridHistoryActions,type GridHistoryEntry} from '../shared/grid-history'
import {sqlCellValue} from '../shared/grid-edit'
import ClipboardAppendDialog from './components/ClipboardAppendDialog.vue'
import DataGenerationDialog from './components/DataGenerationDialog.vue'
import DataMaskingDialog from './components/DataMaskingDialog.vue'
import MultiGenerationDialog from './components/MultiGenerationDialog.vue'
import type {GenerationTable} from '../shared/multi-generation'
import type {GeneratedBatch} from '../shared/data-generation'
import {validateMaskTarget,maskedSqlPayload,maskedMongoPayload} from '../shared/masked-append'
import type {prepareClipboardBatch} from '../shared/clipboard-append'
import {sqlBinarySpec,sqlBinaryOriginal,prepareSqlBinaryEdit,parseSqlBinaryDraft,sqlBinaryDraftText,prepareSqlBinaryInsert} from '../shared/sql-binary'
import {newBrowseFilter as emptyProfileFilter} from '../shared/browse-filter'
import type {ServerColumnProfile} from '../shared/server-profile'
import {sqlChoiceSpec,sqlEditorType} from '../shared/sql-choice'
import {sqlTemporalKind} from '../shared/sql-temporal'
import {leafType} from '../shared/bson-tree-edit'
import DataFileWizard from './components/DataFileWizard.vue'
import {fileTransferSupported} from '../shared/file-transfer'
import {redisKeyTypes,redisExpiryFilters,redisTtlPolicies,normalizeRedisTtlBatch,type RedisKeyTypeFilter,type RedisExpiryFilter,type RedisTtlPolicy,type RedisTtlBatchResult} from '../shared/redis-key-management'
import BrowseProfilesDialog from './components/BrowseProfilesDialog.vue'
import RecordLocator from './components/RecordLocator.vue'
import {appendBrowsePage,recordLocator} from '../shared/browse-navigation'
import type {BrowseProfile,BrowseProfileDraft} from '../shared/browse-profile'
import {parseBsonDocument} from '../shared/bson-display'
import {childType,typeName} from '../shared/bson-types'
import {normalizeGridLayout,visibleGridColumns,type GridLayout} from '../shared/grid-layout'
import ObjectInspector from './components/ObjectInspector.vue'
import {globalInspectorTab,openGlobalInspector,closeGlobalInspector} from './inspector-preferences'
import MongoSavedObjects from './components/MongoSavedObjects.vue'
import MongoIndexHelp from './components/MongoIndexHelp.vue'
import VisualQueryBuilder from './components/VisualQueryBuilder.vue'
import { filterSuggestions } from '../shared/filter-suggestions'
import BrowseRecordView from './components/BrowseRecordView.vue'
import { browseOffset, compileMongoFilter, compileMysqlFilter, appendAndFilterRule, MAX_BROWSE_OFFSET, newBrowseFilter, type BrowseFilter } from '../shared/browse-filter'
import type { ObjectInspection } from '../shared/object-inspection'
import BsonDocumentTree from './components/BsonDocumentTree.vue'
import BsonTreeEditor from './components/BsonTreeEditor.vue'
import { canSafelyEditMongoDocument, formatMongoDocument, mongoDocumentDraft, mongoFieldFilter, mongoFieldText, parseMongoDocumentEditor } from '../shared/bson-editor'
import type { BsonTypeBranch } from '../shared/bson-types'
import { csvFromRows, sqlRowsFromFile, validateSqlRow } from './data-format'

const props = defineProps<{ session: SessionInfo; node?: ExplorerNode; tableSuggestions?:string[]; initialTab?:WorkbenchTab; requestedTab?:WorkbenchTab; tabRequest?:number; active?:boolean }>()
const emit = defineEmits<{ updateSession: [session: SessionInfo]; disconnect: []; refreshTree: []; designObject:[]; tabChange:[tab:WorkbenchTab];busyChange:[busy:boolean];dirtyChange:[dirty:boolean] }>()
const mariaObjectOpen=ref(false)
const tab = ref<WorkbenchTab>(validWorkbenchTab(props.session.kind,props.initialTab,props.node?.readOnly))
let firstSelection=true
let editorScopeKey:string|undefined
// Keep edits in memory when changing objects, even when on-disk recovery is disabled.
const editorCache=new Map<string,{sql:string;parameters:string;pipeline:string;filter:string;projection:string;sort:string}>()
const busy = ref(false)
const libraryBusy=ref(false),redisDesignerBusy=ref(false),redisDesignerDirty=ref(false),redisMemoryBusy=ref(false),redisTopologyBusy=ref(false)
watch(()=>busy.value||libraryBusy.value||redisDesignerBusy.value||redisMemoryBusy.value||redisTopologyBusy.value,value=>emit('busyChange',value),{flush:'sync'})
const error = ref('')
const notice = ref('')
const result = ref<OperationResult | null>(null)
const selectedRow = ref(-1)
const checked = ref<number[]>([])
const offset = ref(0)
const limit = ref<number>(pageSizeFor(preferences.value,props.session.kind))
const sql = ref(initialSql(props.session.kind))
const parameters = ref('[]')
const sqlEditor = ref<InstanceType<typeof CodeEditor>>()
const filter = ref('{}')
const projection = ref('{}')
const sort = ref('{}')
const showMongoFilters = ref(false)
const filterMode = ref<'builder' | 'text'>('builder')
const visualFilter = ref<BrowseFilter>(newBrowseFilter())
const sqlWhere=ref(''),sqlWhereParameters=ref('[]')
function rawFilterDraft():BrowseFilter{
 const raw={text:sqlWhere.value,parameters:JSON.parse(sqlWhereParameters.value)}
 const value:BrowseFilter={...newBrowseFilter(),sort:[...visualFilter.value.sort],raw}
 if(isExtendedSql(props.session.kind))throw Error('当前引擎请使用可视化筛选，或在查询编辑器中输入完整 SQL。')
 compileMysqlFilter(entity.value.database,entity.value.entity,value,props.session.kind==='sqlite'?'sqlite':'mysql')
 return value
}
function setSqlFilterDraft(value:BrowseFilter){
 const {raw,...builder}=value
 visualFilter.value=builder
 if(raw){sqlWhere.value=raw.text;sqlWhereParameters.value=JSON.stringify(raw.parameters);filterMode.value='text'}
 else {sqlWhere.value='';sqlWhereParameters.value='[]';filterMode.value='builder'}
}
function openBrowseProfiles(){
 try{if(isMysql.value&&filterMode.value==='text')rawFilterDraft();profileDialog.value=true}
 catch(e){filterError.value=messageOf(e);showMongoFilters.value=true}
}
const appliedMysql = ref<BrowseFilter>(newBrowseFilter())
const appliedMongo = ref({ filter: '{}', projection: '{}', sort: '{}' })
const browsePageSize = ref<number>(pageSizeFor(preferences.value,props.session.kind))
const pageInput = ref(1)
const browseVisited=ref<Record<number,number>>({1:0})
const customSize=ref<number>(browsePageSize.value)
const profileDialog=ref(false)
const locatorOpen=ref(false)
const locatorKeys=computed(()=>isMongo.value?['_id']:primaryKeys.value)
const locatorReturn=ref<{mongo:typeof appliedMongo.value;mysql:BrowseFilter;offset:number;page:number;size:number}>()
const continuous=ref(false)
const appendError=ref('')
const continuousBase=ref(0)
async function locateRecord(value:ReturnType<typeof recordLocator>){
 if(!guardGridDraft()||busy.value)return
 const previous=locatorReturn.value||{mongo:{...appliedMongo.value},mysql:JSON.parse(JSON.stringify(appliedMysql.value)),offset:offset.value,page:pageInput.value,size:browsePageSize.value}
 const mongo=value.mongo||appliedMongo.value
 if(await loadData(0,mongo,value.filter,browsePageSize.value)){
  locatorReturn.value=previous;locatorOpen.value=false
  visualFilter.value=value.filter;filterMode.value='builder'
  if(value.mongo){filter.value=value.mongo.filter;projection.value=value.mongo.projection;sort.value=value.mongo.sort}
  showMongoFilters.value=true
  if(result.value?.rows.length)selectedRow.value=0
  else notice.value='未找到匹配记录'
 }
}
async function restoreLocator(){
 const saved=locatorReturn.value;if(!saved||!guardGridDraft())return
 if(await loadData(saved.offset,saved.mongo,saved.mysql,saved.size,saved.page)){
  locatorReturn.value=undefined;visualFilter.value=saved.mysql
  if(isMysql.value)setSqlFilterDraft(saved.mysql)
  if(isMongo.value){filterMode.value='text';filter.value=saved.mongo.filter;projection.value=saved.mongo.projection;sort.value=saved.mongo.sort}
 }
}
async function appendPage(){
 if(!continuous.value||busy.value||!guardGridDraft()||!result.value||result.value.nextOffset===undefined)return
 const first=result.value,at=first.nextOffset,version=generation
 if(at===undefined||at>MAX_BROWSE_OFFSET)return
 appendError.value=''
 const operation:DatabaseOperation=isMongo.value?{action:'mongo.find',...entity.value,...appliedMongo.value,offset:at,limit:browsePageSize.value}:{action:'mysql.browse',...entity.value,filter:appliedMysql.value,offset:at,limit:browsePageSize.value}
 const next=await execute(operation,false)
 if(!next||version!==generation||!continuous.value||result.value!==first)return
 try{result.value=appendBrowsePage(first,next,props.session.kind);editableRows.value=false}catch(e){appendError.value=messageOf(e)}
}
async function toggleContinuous(){
 if(!guardGridDraft()||busy.value||!result.value)return
 if(continuous.value){await loadData(continuousBase.value);return}
 continuous.value=true;continuousBase.value=offset.value;editableRows.value=false;appendError.value=''
}

const fileWizard=ref<'import'|'export'>()
const previousBrowseOffset=computed(()=>browseVisited.value[pageInput.value-1]??Math.max(0,offset.value-browsePageSize.value))
const totalRows = ref<string>()
const countLimited = ref(false)
const browseView = ref<'grid' | 'record' | 'text'>('grid')
const sqlQuerySummary = ref('')
const sqlQueryParameters = ref<SqlValue[]>([])
const filterError = ref('')
const mongoQuery = ref('')
const filtersActive = computed(() => (databaseCapabilities(props.session.kind).browser==='relational') ? !!appliedMysql.value.raw?.text.trim() || appliedMysql.value.groups.length > 0 || appliedMysql.value.sort.length > 0 : [appliedMongo.value.filter, appliedMongo.value.projection, appliedMongo.value.sort].some(value => { try { return Object.keys(JSON.parse(value || '{}')).length > 0 } catch { return true } }))
const pipeline = ref('[\n  { "$limit": 100 }\n]')
const pipelineDesigner=ref<{text:string;version:number;database:string;entity:string;sessionId:string}>()
const primaryKeys = ref<string[]>([])
const structure = ref<OperationResult | null>(null)
const nativeReviewOpen=ref(false)
watch(()=>props.active,active=>{if(active===false)nativeReviewOpen.value=false})
const snippets = ref<QuerySnippet[]>([])
const historyOpen = ref(false)
const historyOnlyFavorites = ref(false)
const snippetName = ref('')
const historyError = ref('')
const edit = ref<{ mode: 'insert' | 'update' | 'import'; text: string; original?: SqlRow; originalDocument?: string; count?: number; syntax?: 'typed' | 'ejson' } | null>(null)
const treeEdit=ref(false)
const editError = ref('')
const editNotice = ref('')
const validatingEdit = ref(false)
watch(() => edit.value?.text, () => { editNotice.value = ''; editError.value = '' })
const indexDialog = ref(false)
const indexEditorMode=ref<'visual'|'json'>('visual')
const indexForm=ref<InstanceType<typeof MongoIndexForm>>()
const indexAlter=ref<{baseline:string;name:string;hidden:boolean;ttl?:number;newHidden:boolean;newTtl:string;version:number}>()
const indexStats=ref<{source:string;data:OperationResult}>()
const indexStatsTable=computed(()=>indexStats.value?mongoIndexStatsTable(indexStats.value.data):undefined)
const indexHelpOpen=ref(false)
watch(indexDialog,open=>{if(!open)indexHelpOpen.value=false})
function applyIndexExample(example:{keys:string;options:string}){indexKeys.value=example.keys;indexOptions.value=example.options;indexEditorMode.value='json';indexHelpOpen.value=false}
const inspectorTab = globalInspectorTab
const inspection = ref<ObjectInspection>()
const inspectionError = ref('')
const inspectionLoading = ref(false)
let inspectionLoadedKey = ''
let inspectionTimer: ReturnType<typeof setTimeout> | undefined
const documentView = ref<{ document: string; metadata?: BsonTypeBranch }>()
const documentViewMode = ref<'tree' | 'raw'>('tree')
const indexKeys = ref('{ "field": 1 }')
const indexOptions = ref('{}')
const selectedIndexBaseline=computed(()=>{
 const doc=structure.value?.documents?.[selectedRow.value]
 if(!doc||structure.value?.truncated)return undefined
 try{return {document:doc,...readIndexBaseline(doc)}}catch{return undefined}
})
const redisDesigner=ref<{key?:string;tab?:'properties'|'values'}>()
const redisDesignerChanged=ref(false)
const redisMemoryScope=ref<{pattern:string;node:string;keyType:RedisKeyTypeFilter;expiry:RedisExpiryFilter}>()
const redisPattern = ref('*')
const redisKey = ref('')
const redisNode = ref('')
const redisTopologyOpen=ref(false)
const redisNodes = ref<string[]>([])
const redisKeyTypeFilter=ref<RedisKeyTypeFilter>('all')
const redisExpiryFilter=ref<RedisExpiryFilter>('all')
const redisScanPositions=ref<{cursor:string;offset?:number}[]>([{cursor:'0'}])
const redisScanIndex = ref(0)
const appliedRedisScan=ref<{pattern:string;node:string;keyType:RedisKeyTypeFilter;expiry:RedisExpiryFilter}>({pattern:'*',node:'',keyType:'all',expiry:'all'})
const redisFilteredExport=computed(()=>appliedRedisScan.value.keyType!=='all'||appliedRedisScan.value.expiry!=='all')
const redisBatchTtl=ref<{keys:string[];seconds:string;policy:RedisTtlPolicy;version:number;report?:RedisTtlBatchResult;attempted:boolean}>()
const redisExpiryLabels={all:'全部过期状态',persistent:'永久 Key',expiring:'有过期时间的 Key'}
const redisPolicyLabels={all:'全部选中 Key',persistent:'仅永久 Key',expiring:'仅有过期时间的 Key'}
const redisOutcomeLabels={changed:'TTL 已更新',unchanged:'未变化',missing:'Key 不存在',uncertain:'结果不确定','not-run':'未执行'}
const redisDetail = ref<OperationResult | null>(null)
const redisType = ref<RedisValueType>('string')
const redisText = ref('')
const redisTtl = ref(-1)
const redisLoadedKey=ref(''),redisOriginalTtl=ref(-1),redisQuickDirty=computed(()=>!!redisDetail.value&&redisLoadedKey.value===redisKey.value&&(redisDetail.value.redisType==='string'&&!redisDetail.value.truncated&&redisText.value!==(redisDetail.value.value||'')||redisTtl.value!==redisOriginalTtl.value))
function guardRedisDraft(){if(!redisQuickDirty.value)return true;error.value='请先保存或撤销 Redis 值与 TTL 修改。';return false}
function resetRedisQuick(){if(redisDetail.value){redisText.value=redisDetail.value.value||'';redisTtl.value=redisOriginalTtl.value}error.value=''}
const redisCommand = ref('PING')
const redisConsoleNeedsRefresh=ref(false)
const redisMutation = ref('HSET')
const redisArguments = ref('["field", "value"]')
let generation = 0
let disposed = false
let pendingSelection = false
const editableRows = ref(false)
let lastQuery: { sql: string; parameters: SqlValue[]; database?: string } | undefined
const entity = computed(() => ({ database: props.node?.database || '', entity: props.node?.entity || '' }))
const hasEntity = computed(() => !!entity.value.database && !!entity.value.entity)
const capabilities=computed(()=>databaseCapabilities(props.session.kind))
const isMysql=computed(()=>capabilities.value.browser==='relational')
const isMongo=computed(()=>capabilities.value.browser==='document')
const isRedis=computed(()=>capabilities.value.browser==='keyspace')
const libraryKind = computed(() => props.node?.category === 'queries' ? 'query' : props.node?.category === 'pipelines' ? 'aggregation' : undefined)
const canWrite = computed(() => !continuous.value && props.session.writable && !props.node?.readOnly && props.node?.kind !== 'mongo-category')
const inspectorName = computed(() => isRedis.value ? (tab.value === 'data' ? result.value?.rows[selectedRow.value]?.key || (redisDetail.value ? redisKey.value : '') : '') : entity.value.entity)
const inspectionKey = computed(() => JSON.stringify([props.session.id, props.session.kind, entity.value.database, inspectorName.value]))
const visibleSnippets = computed(() => snippets.value.filter(item => item.kind === props.session.kind && (!historyOnlyFavorites.value || item.favorite) && (!isMongo.value || !item.mongoKind || item.mongoKind === 'aggregation')))
const browseFields = computed(() => (databaseCapabilities(props.session.kind).browser==='relational') ? (structure.value?.rows || []).map(row => String(row.name || row.Field || '')).filter(Boolean) : result.value?.columns || [])
function supportsRecordMutation(operation:'insert'|'update'|'delete'|'import'){
  if(props.session.kind!=='mariadb'&&!isExtendedSql(props.session.kind))return true
  const support=structure.value?.objectCapabilities
  // Missing server metadata must not silently enable a mutation.
  return !!support?.[operation]&&(!props.session.transaction||support.transactional)
}
const canInsertRecord=computed(()=>canWrite.value&&supportsRecordMutation('insert')&&(!isMongo.value||!!result.value&&tab.value==='data')&&(!(isExtendedSql(props.session.kind)||['mysql','mariadb'].includes(props.session.kind))||!!structure.value&&!!result.value&&tab.value==='data'&&!structure.value.truncated&&structure.value.objectCapabilities?.insert!==false))
const canImportRecords=computed(()=>canWrite.value&&supportsRecordMutation('import'))
const gridDeleteReview=ref<{selection:GridDeleteSelection;version:number;snapshot:OperationResult;attempted:boolean;outcomes?:ReturnType<typeof gridDeleteOutcomes>;report?:OperationResult['gridBatch'];error?:string}>()
const gridDeleteLabels={deleted:'已删除',conflict:'原始记录已变化',unknown:'结果待核对','not-run':'未执行'}
const canEditRow = computed(() => !props.node?.readOnly && supportsRecordMutation('update') && editableRows.value && selectedRow.value >= 0 && (isMongo.value ? !!result.value?.documents?.[selectedRow.value] : !!result.value?.rawRows?.[selectedRow.value] && primaryKeys.value.length > 0))
// Drafts are scoped to the current loaded page and never sent during typing.
const gridDrafts=ref<CellDraft[]>([])
const draftJournal=ref<GridDraftJournal>({undo:[],redo:[]})
let journalMuted=false
function resetDraftJournal(){draftJournal.value={undo:[],redo:[]}}
function retireDrafts(next:CellDraft[]){journalMuted=true;try{gridDrafts.value=next;resetDraftJournal()}finally{journalMuted=false}}
watch(gridDrafts,(next,before)=>{if(!journalMuted&&result.value&&!gridUncertain.value)draftJournal.value=recordGridDraft(draftJournal.value,before,next)},{flush:'sync'})
watch(result,resetDraftJournal,{flush:'sync'})
function moveDraft(direction:'undo'|'redo'){
 if(!gridEditingEnabled.value||gridUncertain.value||inlineCell.value||columnDraft.value)return
 const step=stepGridDraft(draftJournal.value,gridDrafts.value,direction)
 if(!step)return
 journalMuted=true;try{gridDrafts.value=step.drafts;draftJournal.value=step.journal;error.value=''}finally{journalMuted=false}
}
const sqlInsertFields=ref<InsertField[]>()
const insertBatchDraft=ref<{initial:InsertField[][];template:InsertField[];version:number}>()
const clipboardAppend=ref<{initialText:string;fields:InsertField[];visibleFields:string[];uncertain:boolean;error:string}>()
const generator=ref<{fields:InsertField[];uncertain:boolean;error:string}>()
const masking=ref<OperationResult>()
const multiGeneration=ref(false)
const inlineSqlInsert=computed(()=>['mysql','mariadb'].includes(props.session.kind))
const nativeSqlInsert=computed(()=>isExtendedSql(props.session.kind))
const scalarInlineInsert=computed(()=>inlineSqlInsert.value||nativeSqlInsert.value)
const mongoInsertName=ref('')
const insertColumns=computed(()=>sqlInsertFields.value&&isMongo.value?[...new Set([...(result.value?.columns||[]),...sqlInsertFields.value.map(f=>f.name)])]:result.value?.columns||[])
function addMongoInsertField(){
 try{const name=mongoInsertName.value.trim();if(!isMongo.value||!sqlInsertFields.value||busy.value||!canWrite.value||gridUncertain.value||sqlInsertFields.value.length>=500||sqlInsertFields.value.some(f=>f.name===name))throw Error('INVALID_INPUT: 字段名称或 BSON 值无效');sqlInsertFields.value.push(newMongoInsertField(name));mongoInsertName.value='';error.value=''}catch(e){setError(e)}
}
function setMongoInsertType(name:string,type:MongoGridType){
 if(!isMongo.value||busy.value||!canWrite.value||gridUncertain.value||!isMongoGridType(type))return
 const f=sqlInsertFields.value?.find(f=>f.name===name);if(!f)return
 f.type=type;f.bsonType=type;f.mode=type==='Null'?'null':'value';f.text=mongoGridDefault(type);error.value=''
}
const bsonCellDialog=ref<{row:number;field:string;type:MongoGridType;text:string;error:string}>()
const fieldDialog=ref<{row:number;field:string;type:string;value:string;editable:boolean;exact:boolean;bsonType?:string;preferredMode?:'tree'|'array';sqlBinary?:boolean;nullable?:boolean;initialNull?:boolean}>()
const fieldDialogProps=computed(()=>{
 if(!fieldDialog.value)return undefined
 const {row:_row,...dialogProps}=fieldDialog.value
 return dialogProps
})
const binaryDrafts=computed(()=>Object.fromEntries(gridDrafts.value.filter(d=>d.format==='binary').map(d=>[cellDraftKey(d.row,d.field),parseSqlBinaryDraft(d.text,binaryFieldType(d.field))])))
function pendingBinary(row:number,field:string){return gridDrafts.value.find(d=>d.row===row&&d.field===field&&d.format==='binary')}
const fkPicker=ref<{row:number;field:string;references:ForeignKeyReference[];version:number}>()
const dataProfile=ref<{field?:string;offset:number;result:OperationResult}>()
const gridHistory=ref<GridHistoryEntry[]>([])
const gridHistoryOpen=ref(false)
const fkReferences=computed(()=>['mysql','mariadb'].includes(props.session.kind)?structure.value?.foreignKeys||[]:[])
const dataToolProfileScope=computed(()=>props.session.connectionId?{sessionId:props.session.id,...entity.value}:undefined)
const foreignFields=computed(()=>[...new Set(fkReferences.value.flatMap(r=>r.columns))])
function foreignRefs(field:string){return fkReferences.value.filter(r=>r.columns.includes(field))}
function canSelectForeign(row:number,reference:ForeignKeyReference){
 if(row===-1)return !!sqlInsertFields.value&&canInsertRecord.value&&!gridUncertain.value&&reference.columns.every(name=>sqlInsertFields.value!.some(f=>f.name===name&&!f.generated&&!/^(?:BLOB|BINARY|VARBINARY|GEOMETRY|BIT|JSON)/i.test(f.type)))
 return gridCanWrite.value&&!columnDraft.value&&reference.columns.every(field=>!!contextSpec(row,field))
}
function fkSelectable(reference:ForeignKeyReference){return !!fkPicker.value&&canSelectForeign(fkPicker.value.row,reference)}
function openForeignKey(row:number,field:string){
 if(busy.value||!result.value||!finishInline()||columnDraft.value||clipboardAppend.value||fkPicker.value)return
 const references=foreignRefs(field)
 if(!references.length)return
 // A composite key must be staged in its entirety. When some columns are
 // immutable, the same picker remains available for reference browsing.
 fkPicker.value={row,field,references,version:generation}
}
async function runForeignLookup(operation:DatabaseOperation){
 const picker=fkPicker.value
 if(!picker||picker.version!==generation||!['mysql.structure','mysql.browse'].includes(operation.action))return null
 // Allow only reference targets from the current trusted metadata.
 if(!('database' in operation)||!('entity' in operation)||!picker.references.some(r=>r.database===operation.database&&r.entity===operation.entity))return null
 return execute(operation,false)
}
function chooseForeignKey(reference:ForeignKeyReference,parent:SqlRow){
 const picker=fkPicker.value
 if(!picker||picker.version!==generation||!result.value||!picker.references.some(r=>JSON.stringify(r)===JSON.stringify(reference))||!canSelectForeign(picker.row,reference))return
 try{
  const tuple=foreignKeyTuple(reference,parent)
  if(picker.row===-1){
   const fields=sqlInsertFields.value!
   // Validate all values first, then modify the draft together.
   const next=Object.entries(tuple).map(([name,value])=>{const field=fields.find(f=>f.name===name)!;return {field,text:String(sqlCellValue(props.session.kind,field.type,String(value),''))}})
   for(const {field,text} of next){field.mode='value';field.text=text}
  }else{
   const drafts:CellDraft[]=Object.entries(tuple).map(([field,value])=>({row:picker.row,field,text:String(value),format:'extended'}))
   prepareGridEdits(result.value,structure.value,props.session.kind,primaryKeys.value,drafts)
   const incoming=new Set(drafts.map(d=>cellDraftKey(d.row,d.field)))
   gridDrafts.value=[...gridDrafts.value.filter(d=>!incoming.has(cellDraftKey(d.row,d.field))),...drafts]
   selectedRow.value=picker.row;gridScope.value={kind:'row',row:picker.row}
  }
  fkPicker.value=undefined;error.value=''
 }catch(e){setError(e)}
}
async function runServerProfile(field:string,filtered:boolean):Promise<ServerColumnProfile>{
 if(!dataProfile.value||!inlineSqlInsert.value&&!isMongo.value||!result.value||!guardGridDraft()||busy.value)throw Error('INVALID_INPUT: 当前字段不支持全表分析')
 const operation:DatabaseOperation=isMongo.value?{action:'mongo.profile',...entity.value,field,filter:filtered?appliedMongo.value.filter:'{}'}:{action:'mysql.profile',...entity.value,field,filter:filtered?appliedMysql.value:emptyProfileFilter()}
 const next=await execute(operation,false)
 if(!next?.serverProfile)throw Error(error.value||'INVALID_INPUT: 数据分析结果不完整')
 return next.serverProfile
}
function openDataProfile(field?:string){
 if(!result.value||busy.value||!guardGridDraft()||!result.value.columns.length)return
 dataProfile.value={field,result:result.value,offset:offset.value}
}
const columnDetails=computed(()=>Object.fromEntries((structure.value?.rows||[]).filter(r=>r.name||r.Field).map(r=>[r.name||r.Field,{type:r.type||r.Type,comment:r.comment||r.Comment}])))
const gridLayout=ref<GridLayout>()
let lastGridLayout:GridLayout|undefined
function rememberGridLayout(value:GridLayout){lastGridLayout=value}
const gridLayoutScope=computed(()=>JSON.stringify([props.session.connectionId||props.session.id,props.session.kind,entity.value.database,entity.value.entity,'browse']))
const gridCanWrite=computed(()=>tab.value==='data'&&!busy.value&&!edit.value&&!sqlInsertFields.value&&canWrite.value&&(editableRows.value||inlineSqlInsert.value&&!!result.value?.binaryRowOriginals&&!!structure.value?.objectCapabilities?.update)&&supportsRecordMutation('update')&&(isMysql.value||isMongo.value)&&!gridUncertain.value)
function exactCell(row:number,field:string){
 const draft=pendingBinary(row,field);if(draft){const value=parseSqlBinaryDraft(draft.text,binaryFieldType(field));return value===null?'NULL':'base64:'+value}
 const binary=result.value?.binaryCells?.[row]?.[field];if(typeof binary==='string')return 'base64:'+binary
 const doc=result.value?.documents?.[row]
 if(doc){const obj=parseBsonDocument(doc);if(obj&&Object.hasOwn(obj,field))return typeof obj[field]==='string'?String(obj[field]):JSON.stringify(obj[field])}
 const raw=result.value?.binaryRowOriginals?.[row]??result.value?.rawRows?.[row];if(raw&&Object.hasOwn(raw,field))return raw[field]===null?'NULL':String(raw[field])
 return undefined
}
function markedCellText(row:number,field:string):string|null|undefined{
 const snapshot=result.value;if(!snapshot||gridDirty.value)return
 if(isMongo.value){
  const original=snapshot.documents?.[row],doc=original?parseBsonDocument(original):undefined
  if(!doc||!Object.hasOwn(doc,field))return
  if(doc[field]===null)return null
  const type=typeName(childType(snapshot.bsonTypes?.[row],field))
  if(type==='String')return typeof doc[field]==='string'?doc[field]:undefined
  const cell=gridCellSpec(snapshot,structure.value,props.session.kind,primaryKeys.value,row,field)
  return cell?.text
 }
 const original=snapshot.rawRows?.[row]??snapshot.binaryRowOriginals?.[row]
 if(!original||!Object.hasOwn(original,field))return
 return original[field]===null?null:original[field]===undefined?undefined:String(original[field])
}
function specialCell(row:number,field:string){
 const snapshot=result.value;if(!snapshot||tab.value!=='data'||busy.value)return false
 if(isMongo.value){const type=typeName(childType(snapshot.bsonTypes?.[row],field));return ['Document','Array','Binary'].includes(type)&&field!=='_id'}
 const type=String(structure.value?.rows.find(r=>(r.name??r.Field)===field)?.type||'')
 return !!sqlBinarySpec(type)||foreignFields.value.includes(field)||!!sqlChoiceSpec(type)||!!sqlTemporalKind(type)||/^JSON\b/i.test(type)||typeof snapshot.binaryCells?.[row]?.[field]==='string'
}
function openSpecialCell(row:number,field:string){if(foreignFields.value.includes(field))openForeignKey(row,field);else openField(row,field,true)}
function binaryFieldType(field:string){return String(structure.value?.rows.find(r=>(r.name??r.Field)===field)?.type||'')}
function canWriteBinary(row:number,field:string){
 return inlineSqlInsert.value&&gridCanWrite.value&&!clipboardAppend.value&&!generator.value&&!columnDraft.value&&!committedGridRows.value.includes(row)&&!!result.value&&!!sqlBinaryOriginal(result.value,structure.value,primaryKeys.value,row,field)
}
function openField(row:number,field:string,special=false){
 if(!result.value||busy.value||!finishInline()||columnDraft.value||sqlInsertFields.value)return
 const candidate=contextSpec(row,field)
 const binary=result.value.binaryCells?.[row]?.[field],typeDefinition=binaryFieldType(field)
 const scalar=result.value.binaryRowOriginals?.[row]??result.value.rawRows?.[row]
 const isNull=scalar?.[field]===null||result.value.nullCells?.[row]?.includes(result.value.columns.indexOf(field))
 if(inlineSqlInsert.value&&sqlBinarySpec(typeDefinition)&&(typeof binary==='string'||isNull)){
  const pending=pendingBinary(row,field),existing=pending?parseSqlBinaryDraft(pending.text,typeDefinition):typeof binary==='string'?binary:null
  fieldDialog.value={row,field,type:typeDefinition,value:sqlBinaryDraftText(existing),editable:canWriteBinary(row,field),exact:true,sqlBinary:true,nullable:sqlNullable(structure.value,field)};return
 }
 if(typeof binary==='string'){fieldDialog.value={row,field,type:'BINARY',value:JSON.stringify({$dbexBinary:binary}),editable:false,exact:true};return}
 const raw=exactCell(row,field),draft=gridDrafts.value.find(d=>d.row===row&&d.field===field)
 const mongoDoc=result.value.documents?.[row],doc=mongoDoc?parseBsonDocument(mongoDoc):undefined
 const declared=structure.value?.rows.find(r=>(r.name??r.Field)===field)?.type
 const type=isMongo.value&&doc?'EJSON':candidate?.type||(declared?sqlEditorType(String(declared)):undefined)||result.value.columnTypes?.[result.value.columns.indexOf(field)]||'Text'
 const draftValue=draft?.format==='unset'?'null':draft&&isMongo.value&&draft.format!=='ejson'?(()=>{try{return JSON.stringify(JSON.parse(prepareGridEdits(result.value!,structure.value,props.session.kind,primaryKeys.value,[draft]).mongoEdits[0]!.document)[field],null,2)}catch{return draft.text}})():draft?.text
 const value=draftValue??candidate?.text??(doc&&Object.hasOwn(doc,field)?JSON.stringify(doc[field],null,2):raw??String(result.value.rows[row]?.[field]??''))
 const bsonType=isMongo.value?draft?(()=>{try{return leafType(JSON.parse(value))}catch{return undefined}})():typeName(childType(result.value.bsonTypes?.[row],field)):undefined
 const preferredMode=special&&bsonType==='Document'?'tree':special&&bsonType==='Array'?'array':undefined
 fieldDialog.value={row,field,type,value,editable:!!candidate&&gridCanWrite.value,exact:raw!==undefined||!!candidate,bsonType,preferredMode,nullable:!isMongo.value&&sqlNullable(structure.value,field),initialNull:!isMongo.value&&(draft?.format==='null'||!draft&&!!isNull)}
}
function openInsertField(name:string){
 if(foreignFields.value.includes(name)){openForeignKey(-1,name);return}
 const f=sqlInsertFields.value?.find(x=>x.name===name&&!x.generated)
 if(!f||!canWrite.value||busy.value||gridUncertain.value||isExtendedSql(props.session.kind)&&!nativeSqlScalarType(props.session.kind,f.type))return
 try{
  if(isMongo.value){
   if(!f.bsonType)return
   const value=f.mode==='value'?mongoGridValue(f.bsonType,f.text):f.bsonType==='Array'?[]:f.bsonType==='Document'?{}:f.bsonType==='Binary'?{$binary:{base64:'',subType:'00'}}:null
   const bsonType=leafType(value)
   fieldDialog.value={row:-1,field:name,type:'EJSON',value:JSON.stringify(value,null,2),editable:true,exact:true,bsonType,preferredMode:bsonType==='Array'?'array':bsonType==='Document'?'tree':undefined}
  }else if(inlineSqlInsert.value&&sqlBinarySpec(f.type))fieldDialog.value={row:-1,field:name,type:f.type,value:f.mode==='value'?f.text:f.mode==='null'?'null':sqlBinaryDraftText(''),editable:true,exact:true,sqlBinary:true,nullable:f.nullable}
  else fieldDialog.value={row:-1,field:name,type:f.type,value:f.mode==='value'?f.text:'',editable:true,exact:true,nullable:f.nullable,initialNull:f.mode==='null'}
 }catch(e){setError(e)}
}
function stageField(text:string,format:'ejson'|'extended'|'null'){
 const d=fieldDialog.value;if(!d||!d.editable||!result.value)return
 if(d.sqlBinary){
  try{
   const value=parseSqlBinaryDraft(text,d.type)
   if(d.row===-1){
    const f=sqlInsertFields.value?.find(x=>x.name===d.field&&!x.generated)
    if(!f||busy.value||!canWrite.value||gridUncertain.value||value===null&&!f.nullable)return
    f.mode=value===null?'null':'value';f.text=value===null?'':sqlBinaryDraftText(value)
   }else{
    if(!canWriteBinary(d.row,d.field))return
    const prepared=prepareSqlBinaryEdit(result.value,structure.value,primaryKeys.value,d.row,d.field,value)
    const previous=prepared.original.binary[d.field]??null
    const draft:CellDraft={row:d.row,field:d.field,format:'binary',text:sqlBinaryDraftText(value)}
    const next=gridDrafts.value.filter(x=>x.row!==d.row||x.field!==d.field)
    if(previous!==value)next.push(draft)
    if(next.length)prepareGridEdits(result.value,structure.value,props.session.kind,primaryKeys.value,next)
    gridDrafts.value=next
    selectedRow.value=d.row;gridScope.value={kind:'row',row:d.row}
   }
   fieldDialog.value=undefined;error.value=''
  }catch(e){setError(e)}
  return
 }
 if(d.row===-1){
  const f=sqlInsertFields.value?.find(x=>x.name===d.field&&!x.generated)
  if(!f||busy.value||!canWrite.value||gridUncertain.value)return
  if(isMongo.value){f.type='EJSON';f.bsonType='EJSON'}
  if(format==='null')setInsertMode(d.field,'null');else setInsertValue(d.field,text);fieldDialog.value=undefined;return
 }
 if(!gridCanWrite.value)return
 try{
  const draft:CellDraft={row:d.row,field:d.field,text,format}
  const changed=changedGridDrafts(result.value,structure.value,props.session.kind,primaryKeys.value,[draft])
  gridDrafts.value=[...gridDrafts.value.filter(item=>cellDraftKey(item.row,item.field)!==cellDraftKey(d.row,d.field)),...changed]
  selectedRow.value=d.row;gridScope.value={kind:'row',row:d.row};fieldDialog.value=undefined;error.value=''
 }catch(e){setError(e)}
}
function stageCells(cells:CellDraft[]){
 if(!gridEditingEnabled.value||!result.value||columnDraft.value||!finishInline())return
 if(!cells.length||cells.some(d=>committedGridRows.value.includes(d.row))){error.value='选区含不可编辑字段或超出当前页，未暂存任何修改。';return}
 try{
  validateGridDraftBatch(cells)
  // Relational NULL cells retain their declared type. Use the extended path
  // to accept a new value without guessing a BSON type for MongoDB.
  cells=cells.map(d=>!d.format&&!isMongo.value&&!spec(d.row,d.field)&&contextSpec(d.row,d.field)?{...d,format:'extended' as const}:d)
  const incoming=new Set(cells.map(d=>cellDraftKey(d.row,d.field)))
  const changed=changedGridDrafts(result.value,structure.value,props.session.kind,primaryKeys.value,cells)
  const proposed=[...gridDrafts.value.filter(d=>!incoming.has(cellDraftKey(d.row,d.field))),...changed]
  // Validate the whole combined draft, not only the newest clipboard rectangle.
  if(proposed.length){validateGridDraftBatch(proposed);prepareGridEdits(result.value,structure.value,props.session.kind,primaryKeys.value,proposed)}
  gridDrafts.value=proposed
  notice.value=changed.length?t('已暂存修改')+' · '+changed.length:'';error.value=''
 }catch(e){setError(e)}
}
const inlineCell=ref<CellDraft>()
const gridScope=ref<{kind:'row';row:number}|{kind:'column';field:string}>({kind:'row',row:-1})
const columnDraft=ref<{field:string;text:string;changed:boolean}>()
const gridUncertain=ref(false)
const gridNeedsRefresh=ref(false)
const committedGridRows=ref<number[]>([])
const gridDeleteEligible=computed(()=>tab.value==='data'&&!continuous.value&&!props.node?.readOnly&&editableRows.value&&(isMysql.value||isMongo.value)&&supportsRecordMutation('delete')&&!!result.value)
const gridDeleteRows=computed(()=>{const data=result.value;return gridDeleteEligible.value&&data?data.rows.map((_,row)=>gridDeleteRow(data,structure.value,props.session.kind,primaryKeys.value,row)):[]})
const gridDeleteChecked=computed(()=>checked.value.filter(row=>!!gridDeleteRows.value[row]))
const gridDeleteCanSelect=(row:number)=>!busy.value&&!gridDirty.value&&!gridUncertain.value&&!edit.value&&!!gridDeleteRows.value[row]
function toggleGridDeleteRow(row:number){
 if(!gridDeleteCanSelect(row))return
 if(checked.value.includes(row))checked.value=checked.value.filter(i=>i!==row)
 else if(checked.value.length<GRID_DELETE_LIMIT)checked.value=[...checked.value,row]
 else error.value='GRID_DELETE: 单批删除最多 100 条记录及 2 MiB 原始值'
}
function toggleGridDeletePage(){
 if(busy.value||gridDirty.value||gridUncertain.value||edit.value)return
 const eligible=gridDeleteRows.value.flatMap((row,i)=>row?[i]:[]).slice(0,GRID_DELETE_LIMIT)
 checked.value=eligible.length&&eligible.every(i=>checked.value.includes(i))?[]:eligible
}
function openGridDelete(){
 if(busy.value||!canWrite.value||!guardGridDraft()||edit.value||!result.value||!gridDeleteChecked.value.length)return
 try{
  const selection=prepareGridDelete(result.value,structure.value,props.session.kind,primaryKeys.value,gridDeleteChecked.value)
  gridDeleteReview.value={selection,version:generation,snapshot:result.value,attempted:false}
 }catch(e){setError(e)}
}
async function runGridDelete(){
 const draft=gridDeleteReview.value
 if(!draft||draft.attempted||busy.value||draft.version!==generation||draft.snapshot!==result.value||!canWrite.value||!guardGridDraft())return
 draft.attempted=true
 const selection=JSON.parse(JSON.stringify(draft.selection)) as GridDeleteSelection,base={...entity.value,confirmed:true as const}
 const data=await execute(selection.kind==='sql'?{action:'mysql.deleteBatch',...base,edits:selection.edits}:{action:'mongo.deleteBatch',...base,originals:selection.originals},false)
 if(disposed||draft.version!==generation||gridDeleteReview.value!==draft)return
 draft.report=data?.gridBatch
 draft.outcomes=gridDeleteOutcomes(selection.identities.length,data?.gridBatch)
 draft.error=error.value||data?.gridBatch?.error||(!data?'GRID_DELETE: 删除结果未确认，请刷新核对':undefined)
 // Retire the reviewed page after an attempt. Do not allow a failed refresh
 // to turn the old records into another deletion candidate.
 result.value=null;editableRows.value=false;checked.value=[];selectedRow.value=-1
}
async function closeGridDelete(){
 if(busy.value)return
 const attempted=gridDeleteReview.value?.attempted
 gridDeleteReview.value=undefined
 if(attempted)await loadData(0)
}
// Include the value currently being typed, replacing its staged predecessor.
// Merely opening an editor is not an unsaved change; reverting to the loaded
// value must also clear the dirty badge before the editor loses focus.
const pendingGridDrafts=computed(()=>{
 const pending=new Map(gridDrafts.value.map(draft=>[cellDraftKey(draft.row,draft.field),draft]))
 const overlay=(draft:CellDraft)=>{
  const key=cellDraftKey(draft.row,draft.field)
  pending.delete(key)
  if(draft.text!==spec(draft.row,draft.field)?.text)pending.set(key,draft)
 }
 if(inlineCell.value)overlay(inlineCell.value)
 const column=columnDraft.value
 if(column?.changed&&result.value)result.value.rows.forEach((_,row)=>overlay({row,field:column.field,text:column.text}))
 return [...pending.values()]
})
const pendingGridCount=computed(()=>pendingGridDrafts.value.length)
const gridDirty=computed(()=>!!insertBatchDraft.value||multiGeneration.value||!!generator.value||!!clipboardAppend.value||!!sqlInsertFields.value||pendingGridCount.value>0)
const inlineDraftMap=computed(()=>Object.fromEntries(gridDrafts.value.map(d=>[cellDraftKey(d.row,d.field),d.text])))
const gridEditingEnabled=computed(()=>gridCanWrite.value&&browseView.value==='grid')
function spec(row:number,field:string){return result.value&&!committedGridRows.value.includes(row)?gridCellSpec(result.value,structure.value,props.session.kind,primaryKeys.value,row,field):undefined}
function canInlineEdit(row:number,field:string){return gridEditingEnabled.value&&!!spec(row,field)&&!gridDrafts.value.some(d=>d.row===row&&d.field===field&&d.format)}
function canEditColumn(field:string){
 if(!gridEditingEnabled.value||!result.value?.rows.length)return false
 const specs=result.value.rows.map((_,row)=>spec(row,field))
 // Do not silently skip missing/readonly or mixed-type records in a column.
 return specs.every(item=>!!item&&item.type===specs[0]?.type)
}
function stageDraft(draft:CellDraft){
 const original=spec(draft.row,draft.field)
 if(!original)throw new Error('表格编辑值与原始字段类型不匹配。')
 const changed=draft.text===original.text?[]:changedGridDrafts(result.value!,structure.value,props.session.kind,primaryKeys.value,[draft])
 const key=cellDraftKey(draft.row,draft.field)
 const rest=gridDrafts.value.filter(item=>cellDraftKey(item.row,item.field)!==key)
 if(changed.length)rest.push({...draft})
 gridDrafts.value=rest
}
function finishInline(cancel=false):boolean{
 const draft=inlineCell.value
 if(!draft)return true
 if(cancel){inlineCell.value=undefined;error.value='';return true}
 try{stageDraft(draft);inlineCell.value=undefined;error.value='';return true}catch(reason){setError(reason);return false}
}
function contextSpec(row:number,field?:string){
 return result.value&&field&&!committedGridRows.value.includes(row)?fieldCellSpec(result.value,structure.value,props.session.kind,primaryKeys.value,row,field):undefined
}
function canGridMenu(action:GridMenuAction,row:number,field?:string):boolean{
 const snapshot=result.value,insert=row===-1&&!!sqlInsertFields.value
 if(tab.value!=='data'||!snapshot||busy.value||!hasEntity.value||edit.value||bsonCellDialog.value||fkPicker.value||dataProfile.value||clipboardAppend.value)return false
 const f=insert?sqlInsertFields.value?.find(x=>x.name===field):undefined
 if(insert){
  if(!f||f.generated||!canWrite.value||gridUncertain.value)return false
  if(action==='null')return f.nullable
  if(action==='empty')return isMongo.value||sqlTextField(f.type)
  if(action==='unset')return isMongo.value
  if(action==='type')return isMongo.value
  if(action==='foreign-key')return !!field&&foreignFields.value.includes(field)
  if(action==='field-editor')return isExtendedSql(props.session.kind)?nativeSqlScalarType(props.session.kind,f.type):!!sqlBinarySpec(f.type)||!!f.bsonType||!!sqlChoiceSpec(f.type)||!!sqlTemporalKind(f.type)||/^JSON\b/i.test(f.type)
  if(action==='uuid'||action==='uuid-compact')return !isMongo.value&&sqlTextField(f.type)
  return action==='paste'&&(isExtendedSql(props.session.kind)?nativeSqlScalarType(props.session.kind,f.type):!sqlBinarySpec(f.type))||action==='copy-name'||action==='copy-value'
 }
 const raw=snapshot.rawRows?.[row],docText=snapshot.documents?.[row],doc=docText?parseBsonDocument(docText):undefined
 const hasField=!!field&&(isMongo.value?!!doc&&Object.hasOwn(doc,field):!!raw&&Object.hasOwn(raw,field))
 const canChange=!columnDraft.value&&gridEditingEnabled.value&&!!contextSpec(row,field)&&(!isMongo.value||!!field&&safeMongoGridField(field))
 const canDocument=!!docText&&!!doc&&Object.hasOwn(doc,'_id')&&canSafelyEditMongoDocument(docText,snapshot.bsonTypes?.[row])
 const editable=!gridDirty.value&&!gridUncertain.value&&!edit.value&&canWrite.value&&editableRows.value&&supportsRecordMutation('update')
 const filterField=!!field&&columnActionFields.value.includes(field)
 switch(action){
  case 'add':return !gridDirty.value&&!gridUncertain.value&&!edit.value&&canInsertRecord.value
  case 'view':return isMongo.value&&!!docText
  case 'edit':return isMongo.value&&editable&&canDocument
  case 'duplicate':return canDuplicateRecord(row)
  case 'delete':return editable&&(isMongo.value?canDocument:!!raw&&primaryKeys.value.length>0)
  case 'null':return canChange&&(isMongo.value||sqlNullable(structure.value,field!))||!!field&&canWriteBinary(row,field)&&sqlNullable(structure.value,field)
  case 'empty':return canChange&&(isMongo.value||sqlTextField(contextSpec(row,field)!.type))
  case 'type':return canChange&&isMongo.value
  case 'unset':return canChange&&isMongo.value&&hasField
  case 'uuid':case 'uuid-compact':return canChange&&!isMongo.value&&sqlTextField(contextSpec(row,field)!.type)
  case 'field-editor':return !!field&&!!snapshot.rows[row]
  case 'foreign-key':return !!field&&foreignFields.value.includes(field)&&!!snapshot.rows[row]
  case 'profile':return !!field&&!gridDirty.value&&!gridUncertain.value&&snapshot.columns.includes(field)
  case 'paste':return canChange
  case 'copy-name':return !!field
  case 'copy-value':case 'save-data':return !!field&&exactCell(row,field)!==undefined&&(action!=='save-data'||!gridDirty.value)
  case 'copy-document':return isMongo.value&&!!docText
  case 'copy-json':return !gridDirty.value&&!!field&&!!snapshot.rows[row]
  case 'copy-csv':case 'copy-tsv-data':case 'copy-tsv-both':case 'copy-tsv-names':return !!field&&!!snapshot.rows[row]
  case 'copy-insert':return !nativeSqlInsert.value&&!isMongo.value&&!gridDirty.value&&!!raw&&!!structure.value
  case 'copy-update':return !nativeSqlInsert.value&&!isMongo.value&&!gridDirty.value&&!!raw&&!!structure.value&&primaryKeys.value.length>0
  case 'filter':case 'filter-ne':case 'filter-lt':case 'filter-lte':case 'filter-gt':case 'filter-gte':
   return !gridDirty.value&&filterField&&hasField&&(isMongo.value?!!mongoFieldFilter(docText!,snapshot.bsonTypes?.[row],field!)&&(['filter','filter-ne'].includes(action)||doc?.[field!]!==null):!snapshot.binaryCells?.[row]?.[field!]&&(['filter','filter-ne'].includes(action)||raw?.[field!]!==null))
  case 'filter-null':case 'filter-not-null':return !gridDirty.value&&filterField&&(!isMongo.value||safeMongoGridField(field!))
  case 'filter-exists':case 'filter-missing':return isMongo.value&&!gridDirty.value&&filterField&&safeMongoGridField(field!)
  case 'filter-custom':case 'sort-asc':case 'sort-desc':return !gridDirty.value&&filterField
  case 'remove-sort':return !gridDirty.value&&!gridUncertain.value&&activeSortRules.value.some(r=>r.field===field)&&filterField
  case 'clear-sort':return !gridDirty.value&&!gridUncertain.value&&activeSortRules.value.length>0&&filterField
  case 'clear-filter':case 'refresh':return !gridDirty.value&&!gridUncertain.value
  case 'toggle-filter':return true
 }
}
function stageMenuDraft(draft:CellDraft){
 if(!result.value||!gridEditingEnabled.value||!finishInline()||columnDraft.value)return
 const changed=changedGridDrafts(result.value,structure.value,props.session.kind,primaryKeys.value,[draft])
 gridDrafts.value=[...gridDrafts.value.filter(d=>cellDraftKey(d.row,d.field)!==cellDraftKey(draft.row,draft.field)),...changed]
 selectedRow.value=draft.row;gridScope.value={kind:'row',row:draft.row};error.value=''
}
function stageBsonCell(){
 const d=bsonCellDialog.value;if(!d)return
 try{if(!gridEditingEnabled.value||!contextSpec(d.row,d.field)||!safeMongoGridField(d.field))throw Error('INVALID_INPUT: 无法修改此字段。')
  stageMenuDraft({row:d.row,field:d.field,text:JSON.stringify(mongoGridValue(d.type,d.text)),format:'ejson'});bsonCellDialog.value=undefined
 }catch(e){d.error=messageOf(e)}
}
async function contextFilter(row:number,field:string,action:GridMenuAction){
 const snapshot=result.value;if(!snapshot||!guardGridDraft())return
 const operators:Record<string,'eq'|'ne'|'lt'|'lte'|'gt'|'gte'|'null'|'notNull'|'exists'|'missing'>={'filter':'eq','filter-ne':'ne','filter-lt':'lt','filter-lte':'lte','filter-gt':'gt','filter-gte':'gte','filter-null':'null','filter-not-null':'notNull','filter-exists':'exists','filter-missing':'missing'}
 const op=operators[action];if(!op)return
 if(isMongo.value){
  const document=snapshot.documents?.[row];if(!document)return
  let condition:Record<string,unknown>
  if(op==='exists'||op==='missing')condition={[field]:{$exists:op==='exists'}}
  else if(op==='null'||op==='notNull')condition={[field]:{[op==='null'?'$eq':'$ne']:null,$exists:true}}
  else {
   const equal=mongoFieldFilter(document,snapshot.bsonTypes?.[row],field);if(!equal)return
   const value=(equal[field] as Record<string,unknown>).$eq
   condition=op==='eq'?equal:{[field]:{['$'+op]:value,...(op==='ne'?{$exists:true}:{})}}
  }
  const priorText=appliedMongo.value.filter.trim()||'{}',previous=JSON.parse(priorText)
  const conditionText=JSON.stringify(condition)
  const proposed={...appliedMongo.value,filter:Object.keys(previous).length?'{"$and":['+priorText+','+conditionText+']}':conditionText}
  if(await loadData(0,proposed)){filter.value=proposed.filter;projection.value=proposed.projection;sort.value=proposed.sort;showMongoFilters.value=true;filterMode.value='text'}
 }else{
  if(op==='exists'||op==='missing')return
  const raw=snapshot.rawRows?.[row];if(!raw||!Object.hasOwn(raw,field))return
  const value=raw[field],type=structure.value?.rows.find(r=>(r.name??r.Field)===field)?.type||''
  const numeric=/^(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|YEAR|DECIMAL|NUMERIC|FIXED)\b/i.test(type)
  const filterType=numeric?'Decimal128':typeof value==='boolean'?'Boolean':'String'
  const operator=op==='null'||op==='notNull'?op:value===null?(op==='ne'?'notNull':'null'):op
  const rule={field,operator,type:filterType,value:value===null||operator==='null'||operator==='notNull'?'':String(value)} as const
  const previous=JSON.parse(JSON.stringify(appliedMysql.value)) as BrowseFilter
  let next:BrowseFilter
  if(previous.raw){
   const sqlOperator={eq:'=',ne:'<>',lt:'<',lte:'<=',gt:'>',gte:'>='}
   const nullCheck=operator==='null'||operator==='notNull'
   const exactNumeric=numeric&&typeof value==='string'&&/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)&&value.length<=128
   const expression=nullCheck?quote(field)+(operator==='null'?' IS NULL':' IS NOT NULL'):quote(field)+' '+sqlOperator[operator]+' '+(exactNumeric?value:'?')
   const prior=previous.raw
   next={...previous,raw:{text:(prior.text.trim()?'('+prior.text+') AND ':'')+expression,parameters:[...prior.parameters,...(nullCheck||exactNumeric?[]:[value as SqlValue])]}}
  }else next=appendAndFilterRule(previous,rule)
  if(await loadData(0,appliedMongo.value,next)){setSqlFilterDraft(next);showMongoFilters.value=true}
 }
}
async function gridContextAction(request:GridMenuRequest){
 const {action,row,field,type}=request
 if(!canGridMenu(action,row,field))return
 const snapshot=result.value!,version=generation
 try{
  if(row===-1&&field){
   if(action==='foreign-key'){openForeignKey(-1,field);return}
   if(action==='field-editor'){openInsertField(field);return}
   if(action==='null')setInsertMode(field,'null')
   else if(action==='empty'){if(isMongo.value)setMongoInsertType(field,'String');setInsertValue(field,'')}
   else if(action==='unset')setInsertMode(field,'default')
   else if(action==='type'&&type)setMongoInsertType(field,type)
   else if(action==='uuid'||action==='uuid-compact')setInsertValue(field,action==='uuid'?crypto.randomUUID():crypto.randomUUID().replace(/-/g,''))
   else if(action==='copy-name')await window.dbex.copyText(field)
   else if(action==='copy-value'){const f=sqlInsertFields.value?.find(f=>f.name===field);await window.dbex.copyText(f?.mode==='null'?'NULL':f?.mode==='value'?f.text:'')}
   else if(action==='paste'){const text=await window.dbex.readClipboardText();if(version===generation&&canGridMenu(action,row,field))setInsertValue(field,text)}
   return
  }
  const selection=request.selection??{rows:[row],fields:field?[field]:[]}
  if(field&&['copy-tsv-names','copy-tsv-data','copy-tsv-both','copy-json','copy-csv','copy-insert','copy-update','copy-value'].includes(action)){
   const checked=checkedSelection(snapshot,selection)
   const multi=checked.rows.length>1||checked.fields.length>1
   const textAt=(r:number,f:string)=>(pendingBinary(r,f)?exactCell(r,f):previewDraftMap.value[cellDraftKey(r,f)])??(isMongo.value&&snapshot.documents?.[r]?mongoFieldText(snapshot.documents[r]!,snapshot.bsonTypes?.[r],f):exactCell(r,f))??''
   let copy:string|undefined
   if(action==='copy-value'&&multi||action==='copy-tsv-data')copy=copyGridTsv(snapshot,checked,'data',textAt)
   else if(action==='copy-tsv-names')copy=copyGridTsv(snapshot,checked,'names',textAt)
   else if(action==='copy-tsv-both')copy=copyGridTsv(snapshot,checked,'both',textAt)
   else if(action==='copy-json')copy=copyGridJson(snapshot,checked,isMongo.value)
   else if(action==='copy-csv')copy=csvFromRows(checked.fields,checked.rows.map(r=>Object.fromEntries(checked.fields.map(f=>[f,textAt(r,f)]))))
   else if(action==='copy-insert'||action==='copy-update')copy=copySqlStatements(snapshot,structure.value,checked,entity.value.database,entity.value.entity,primaryKeys.value,action==='copy-insert'?'insert':'update')
   if(copy!==undefined){await window.dbex.copyText(copy);notice.value='已复制到剪贴板';return}
  }
  const docText=snapshot.documents?.[row],doc=docText?parseBsonDocument(docText):undefined
  const raw=snapshot.rawRows?.[row],value=field?(isMongo.value?doc?.[field]:raw?.[field]):undefined
  if(action==='copy-name'||action==='copy-value'||action==='copy-json'||action==='copy-csv'||action==='copy-document'||action==='save-data'){
   const exact=field?(isMongo.value&&docText?mongoFieldText(docText,snapshot.bsonTypes?.[row],field):exactCell(row,field)):undefined
   const text=action==='copy-name'?field!:action==='copy-document'?JSON.stringify(doc,null,2):action==='copy-json'?JSON.stringify(value,null,2):action==='copy-csv'?csvFromRows([field!],[{[field!]:exact??''}]):exact
   if(text===undefined)return
   if(action==='save-data'){
    const canonicalBinary=isMongo.value&&field&&typeName(childType(snapshot.bsonTypes?.[row],field))==='Binary'&&value&&typeof value==='object'?(value as {$binary?:{base64?:unknown}}).$binary?.base64:undefined
    const binary=field?snapshot.binaryCells?.[row]?.[field]??canonicalBinary:undefined
    if(typeof binary==='string')await window.dbex.exportBinaryFile('field-value.bin',binary)
    else await window.dbex.exportFile('field-value.txt',text,'text')
    return
   }
   await window.dbex.copyText(text);notice.value='已复制到剪贴板';return
  }
  if(action==='add'){openInsert();return}
  if(action==='view'){viewMongoDocument(row);return}
  if(action==='edit'){editMongoRow(row);return}
  if(action==='duplicate'){duplicateRecord(row);return}
  if(action==='delete'){selectedRow.value=row;await deleteRow();return}
  if(action==='toggle-filter'){showMongoFilters.value=!showMongoFilters.value;return}
  if(action==='clear-filter'){await resetBrowseFilter();return}
  if(action==='refresh'){await loadData(offset.value);return}
  if(!field)return
  if(action==='foreign-key'){openForeignKey(row,field);return}
  if(action==='profile'){openDataProfile(field);return}
  if(action==='field-editor'){openField(row,field);return}
  if(['filter','filter-ne','filter-lt','filter-lte','filter-gt','filter-gte','filter-null','filter-not-null','filter-exists','filter-missing'].includes(action)){await contextFilter(row,field,action);return}
  if(action==='filter-custom'){await handleColumnAction('filter',field);return}
  if(action==='sort-asc'||action==='sort-desc'||action==='clear-sort'||action==='remove-sort'){await handleColumnAction(action==='clear-sort'?'clear':action==='remove-sort'?'remove':action==='sort-asc'?'asc':'desc',field);return}
  if(action==='type'&&type&&isMongo.value){
   if(['Null','MinKey','MaxKey'].includes(type)){stageMenuDraft({row,field,text:JSON.stringify(mongoGridValue(type,'')),format:'ejson'});return}
   let text=mongoGridDefault(type)
   const existing=docText?mongoFieldText(docText,snapshot.bsonTypes?.[row],field):undefined
   if(existing!==undefined)try{mongoGridValue(type,existing);text=existing}catch{}
   bsonCellDialog.value={row,field,type,text,error:''};return
  }
  if(action==='paste'){
   const text=request.text??await window.dbex.readClipboardText()
   if(version!==generation||result.value!==snapshot||!canGridMenu(action,row,field))return
   if(isMongo.value){
    const simple=spec(row,field)
    if(simple)stageMenuDraft({row,field,text,format:undefined})
    else if(value===null||value===undefined)stageMenuDraft({row,field,text:JSON.stringify(text),format:'ejson'})
    else stageMenuDraft({row,field,text:JSON.stringify(JSON.parse(text)),format:'ejson'})
   }else stageMenuDraft({row,field,text,format:'extended'})
   return
  }
  if(action==='null'&&canWriteBinary(row,field)){
   prepareSqlBinaryEdit(snapshot,structure.value,primaryKeys.value,row,field,null);const next=gridDrafts.value.filter(d=>d.row!==row||d.field!==field);if(snapshot.binaryCells?.[row]?.[field]!==undefined)next.push({row,field,text:'null',format:'binary'});if(next.length)prepareGridEdits(snapshot,structure.value,props.session.kind,primaryKeys.value,next);gridDrafts.value=next;selectedRow.value=row;gridScope.value={kind:'row',row};error.value='';return
  }
  if(action==='null'||action==='empty'||action==='unset'){
   stageMenuDraft({row,field,text:action==='null'?'NULL':action==='unset'?'MISSING':'',format:action});return
  }
  if(action==='uuid'||action==='uuid-compact')stageMenuDraft({row,field,text:action==='uuid'?crypto.randomUUID():crypto.randomUUID().replace(/-/g,''),format:'extended'})
 }catch(e){setError(e)}
}
function selectGridRow(row:number){
 if(sqlInsertFields.value)return
 if(!finishInline()||columnDraft.value)return
 selectedRow.value=row;gridScope.value={kind:'row',row}
}
function selectGridColumn(field:string){
 if(sqlInsertFields.value)return
 if(!finishInline()||columnDraft.value)return
 gridScope.value={kind:'column',field}
}
function beginInline(row:number,field:string){
 if(!canInlineEdit(row,field)||columnDraft.value||!finishInline())return
 const initial=spec(row,field)!
 selectedRow.value=row;gridScope.value={kind:'row',row}
 inlineCell.value={row,field,text:inlineDraftMap.value[cellDraftKey(row,field)]??initial.text}
}
function beginColumn(field:string){
 if(!canEditColumn(field)||!finishInline()||columnDraft.value)return
 gridScope.value={kind:'column',field}
 const first=gridDrafts.value.find(d=>d.field===field)
 columnDraft.value={field,text:first?.text??spec(0,field)!.text,changed:false}
}
function stageColumn(){
 const draft=columnDraft.value
 if(!draft)return true
 if(!draft.changed){columnDraft.value=undefined;return true}
 try{
  if(!canEditColumn(draft.field))throw new Error('表格编辑值与原始字段类型不匹配。')
  const items=result.value!.rows.map((_,row)=>({row,field:draft.field,text:draft.text}))
  const changed=changedGridDrafts(result.value!,structure.value,props.session.kind,primaryKeys.value,items)
  gridDrafts.value=[...gridDrafts.value.filter(d=>d.field!==draft.field),...changed]
  columnDraft.value=undefined;error.value='';return true
 }catch(reason){setError(reason);return false}
}
function currentProfile():BrowseProfileDraft{
 let layout=lastGridLayout
 if(!layout)try{layout=normalizeGridLayout(JSON.parse(localStorage.getItem('dbex.grid-layout.v1:'+gridLayoutScope.value)||'null'),result.value?.columns||[])}catch{}
 return {name:'',filterMode:filterMode.value,visualFilter:JSON.parse(JSON.stringify(isMysql.value&&filterMode.value==='text'?rawFilterDraft():visualFilter.value)),mongo:{filter:filter.value,projection:projection.value,sort:sort.value},pageSize:browsePageSize.value,view:browseView.value,layout}
}
async function applyBrowseProfile(profile:BrowseProfile){
 if(!guardGridDraft()||busy.value)return
 try{
  const mongo=profile.filterMode==='builder'&&isMongo.value?{...compileMongoFilter(profile.visualFilter),projection:'{}'}:profile.mongo
  if(await loadData(0,mongo,profile.visualFilter,profile.pageSize)){
   visualFilter.value=profile.visualFilter;filterMode.value=profile.filterMode
   if(isMysql.value)setSqlFilterDraft(profile.visualFilter)
   filter.value=mongo.filter;projection.value=mongo.projection;sort.value=mongo.sort
   browseView.value=profile.view;gridLayout.value=profile.layout;lastGridLayout=profile.layout
   if(profile.layout)try{localStorage.setItem('dbex.grid-layout.v1:'+gridLayoutScope.value,JSON.stringify(profile.layout))}catch{}
   profileDialog.value=false
  }
 }catch(e){setError(e)}
}
const previewDraftMap=computed(()=>{
 const map={...inlineDraftMap.value},draft=columnDraft.value
 for(const d of gridDrafts.value)if(d.format==='null')map[cellDraftKey(d.row,d.field)]='NULL'
 for(const [key,value] of Object.entries(binaryDrafts.value))map[key]=value===null?'NULL':'base64:'+value.slice(0,80)+(value.length>80?'…':'')
 if(draft?.changed&&result.value)result.value.rows.forEach((_,row)=>{map[cellDraftKey(row,draft.field)]=draft.text})
 return map
})
function inGridScope(draft:CellDraft){const scope=gridScope.value;return scope.kind==='row'?draft.row===scope.row:draft.field===scope.field}
const scopeHasEdits=computed(()=>!!sqlInsertFields.value||pendingGridDrafts.value.some(inGridScope))
const scopeCanDiscard=computed(()=>scopeHasEdits.value||!!inlineCell.value||!!columnDraft.value)
function discardGridScope(){
 if(busy.value)return
 if(sqlInsertFields.value){void discardSqlInsert();return}
 inlineCell.value=undefined;columnDraft.value=undefined
 gridDrafts.value=gridDrafts.value.filter(d=>!inGridScope(d))
 error.value=''
 if(!gridDirty.value&&(gridUncertain.value||gridNeedsRefresh.value)){gridUncertain.value=false;gridNeedsRefresh.value=false;void loadData(offset.value)}
}
function discardAllGrid(){
 if(busy.value)return
 if(sqlInsertFields.value){void discardSqlInsert();return}
 inlineCell.value=undefined;columnDraft.value=undefined;retireDrafts([])
 error.value='';const uncertain=gridUncertain.value||gridNeedsRefresh.value;gridUncertain.value=false;gridNeedsRefresh.value=false
 if(uncertain)void loadData(offset.value)
}
function guardGridDraft():boolean{
 if(!gridDirty.value&&!gridUncertain.value){
  // Retire unchanged editors before a refresh or page switch can replace the
  // original page beneath them. Staging here never performs a database write.
  return finishInline()&&stageColumn()
 }
 error.value='请先保存或取消表格修改。';return false
}
async function saveGridScope(all=false){
 if(sqlInsertFields.value){await saveSqlInsert();return}
 if(!gridCanWrite.value||!finishInline()||!stageColumn()||!result.value)return
 let drafts=all?[...gridDrafts.value]:gridDrafts.value.filter(inGridScope)
 // Commit a complete row in mixed mode; server-generated values and triggers
 // make a partially rebased original unsafe. Column scope is promoted to row scope.
 if(!all&&inlineSqlInsert.value&&(result.value.binaryRowOriginals||drafts.some(d=>d.format==='binary'))){const rows=new Set(drafts.map(d=>d.row));drafts=gridDrafts.value.filter(d=>rows.has(d.row))}
 if(!drafts.length)return
 try{
  const snapshot=result.value,prepared=prepareGridEdits(snapshot,structure.value,props.session.kind,primaryKeys.value,drafts)
  const operation:DatabaseOperation=isMongo.value?{action:'mongo.replaceBatch',...entity.value,edits:prepared.mongoEdits,confirmed:true}:prepared.mixedEdits.length?{action:'mysql.mixedUpdateBatch',...entity.value,edits:prepared.mixedEdits,confirmed:true}:{action:'mysql.updateBatch',...entity.value,edits:prepared.sqlEdits,confirmed:true}
  const next=await execute(operation,false)
  if(!next){if(/^(?:BATCH_UNCERTAIN|TIMEOUT|SESSION_CLOSED|DATABASE_ERROR|CANCELLED):/.test(error.value)||error.value.includes('连接已断开')){gridUncertain.value=true;resetDraftJournal()}return}
  const batch=next.gridBatch
  if(!batch||batch.total!==prepared.rows.length||!Number.isInteger(batch.completed)||batch.completed<0||batch.completed>prepared.rows.length){gridUncertain.value=true;error.value='BATCH_UNCERTAIN: 写入结果待核对，请重新连接。';return}
  const committed=new Set(prepared.rows.slice(0,batch.completed))
  if(batch.completed)gridNeedsRefresh.value=true
  // Preserve remaining drafts; successful snapshots are expected values until
  // the page is refreshed. Further writes still compare all original fields.
  if((isMongo.value||prepared.mixedEdits.length)&&batch.completed)committedGridRows.value=[...new Set([...committedGridRows.value,...committed])]
  if(prepared.mixedEdits.length&&batch.completed){if(!snapshot.binaryRowOriginals)snapshot.binaryRowOriginals=snapshot.rows.map((_,i)=>snapshot.rawRows?.[i]??null);if(!snapshot.binaryCells)snapshot.binaryCells=snapshot.rows.map(()=>({}));snapshot.rawRows=undefined}
  for(let i=0;i<batch.completed;i++){
   const row=prepared.rows[i]!
   if(isMongo.value&&snapshot.documents)snapshot.documents[row]=prepared.mongoEdits[i]!.document
   else if(prepared.mixedEdits.length){
    const e=prepared.mixedEdits[i]!,scalar={...e.original.scalar,...e.changes},binary={...e.original.binary}
    for(const [field,value] of Object.entries(e.binaryChanges)){if(value===null){delete binary[field];scalar[field]=null}else{delete scalar[field];binary[field]=value}}
    if(snapshot.binaryRowOriginals)snapshot.binaryRowOriginals[row]=scalar
    if(snapshot.binaryCells)snapshot.binaryCells[row]=binary
   }else if(snapshot.rawRows)snapshot.rawRows[row]={...snapshot.rawRows[row]!,...prepared.sqlEdits[i]!.changes}
   for(const draft of drafts.filter(d=>d.row===row)){if(draft.format==='unset'){delete snapshot.rows[row]![draft.field];if(snapshot.bsonTypes?.[row])delete snapshot.bsonTypes[row]!.children[draft.field]}else if(draft.format==='binary'){const value=parseSqlBinaryDraft(draft.text,binaryFieldType(draft.field));snapshot.rows[row]![draft.field]=value===null?'NULL':'base64:'+value.slice(0,80)}else snapshot.rows[row]![draft.field]=draft.text}
  }
  const submittedKeys=new Set(drafts.filter(d=>committed.has(d.row)).map(d=>cellDraftKey(d.row,d.field)))
  retireDrafts(gridDrafts.value.filter(d=>!submittedKeys.has(cellDraftKey(d.row,d.field))))
  if(batch.failed){gridUncertain.value=!!batch.uncertain;error.value=(batch.error||'批量编辑未全部完成')+' · '+batch.completed+'/'+batch.total;return}
  if(!gridDirty.value){gridNeedsRefresh.value=false;await loadData(offset.value);notice.value=t('已保存 {0} 条记录',[batch.completed])}
  else notice.value=t('已保存 {0} 条记录；仍有未保存的修改。',[batch.completed])
 }catch(reason){setError(reason)}
}
watch(()=>!!edit.value||gridDirty.value||gridUncertain.value||redisQuickDirty.value||redisDesignerDirty.value,value=>emit('dirtyChange',value),{flush:'sync'})

const mutationCommands: Record<RedisValueType, string[]> = {
  string: ['APPEND', 'SETRANGE', 'INCRBY'], hash: ['HSET', 'HDEL', 'HINCRBY'],
  list: ['LPUSH', 'RPUSH', 'LSET', 'LREM', 'LTRIM', 'LPOP', 'RPOP'],
  set: ['SADD', 'SREM'], zset: ['ZADD', 'ZREM', 'ZINCRBY'], stream: ['XADD', 'XDEL', 'XTRIM'],
}

function messageOf(reason: unknown) { return displayOperationError(reason) }
function setError(reason: unknown) { error.value = messageOf(reason) }
function quote(name: string) { return quoteSqlUi(props.session.kind,name) }
function entityTitle() { return `${entity.value.database}.${entity.value.entity}` }
async function execute(operation: DatabaseOperation, showResult = true): Promise<OperationResult | null> {
  if (busy.value || disposed) return null
  const version = generation
  const id = props.session.id
  const started=Date.now(),trackHistory=tab.value==='data'&&gridHistoryActions.has(operation.action)
  const historyTarget='database' in operation?String(operation.database||'')+('entity' in operation?'.'+String(operation.entity):''):entityTitle()
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const next = await window.dbex.execute(id, operation)
    if (disposed || version !== generation) return null
    if(trackHistory)gridHistory.value=appendGridHistory(gridHistory.value,operation.action,historyTarget,started,next)
    if (showResult) { committedGridRows.value=[];result.value = next; selectedRow.value = -1; checked.value = [] }
    if (next.transaction !== undefined) emit('updateSession', { ...props.session, transaction: next.transaction })
    notice.value = next.message || (next.affectedRows !== undefined ? `已影响 ${next.affectedRows} 条记录` : '')
    if (next.disconnected) emit('disconnect')
    return next
  } catch (reason) { if (!disposed && version === generation){setError(reason);if(trackHistory&&error.value)gridHistory.value=appendGridHistory(gridHistory.value,operation.action,historyTarget,started,undefined,error.value)} return null }
  finally {
    if (!disposed) {
      busy.value = false
      if (pendingSelection) { pendingSelection = false; queueMicrotask(() => { void refreshSelection(generation) }) }
    }
  }
}
function openInspector(next: 'info' | 'ddl' | 'colors') { openGlobalInspector(next) }
async function refreshInspection() {
  if (busy.value || redisDesigner.value || redisMemoryScope.value || redisTopologyOpen.value || disposed || inspectionLoading.value || !inspectorName.value || (!isRedis.value && !hasEntity.value)) return
  const key = inspectionKey.value
  const version = generation
  inspectionLoadedKey = key
  inspectionLoading.value = true; inspectionError.value = ''; inspection.value = undefined
  const operation: DatabaseOperation = isRedis.value ? { action: 'redis.inspect', key: inspectorName.value } : isMysql.value ? { action: 'mysql.inspect', ...entity.value } : { action: 'mongo.inspect', ...entity.value }
  // Use the same session-busy/cancellation path as other operations; the
  // inspector does not replace the current result grid.
  const next = await execute(operation, false)
  if (!disposed && generation === version && inspectionKey.value === key) {
    inspection.value = next?.inspection
    if (!next?.inspection) inspectionError.value = error.value || '部分元数据不可用或无读取权限。'
  }
  inspectionLoading.value = false
}
watch(inspectionKey, () => { inspection.value = undefined; inspectionError.value = ''; inspectionLoadedKey = '' })
watch([inspectorTab, inspectionKey, busy, inspectionLoading,()=>props.active], () => {
  if (inspectionTimer) clearTimeout(inspectionTimer)
  if (props.active!==false&&inspectorTab.value && inspectorTab.value !== 'colors' && !busy.value && !inspectionLoading.value && inspectorName.value && inspectionLoadedKey !== inspectionKey.value) {
    inspectionTimer = setTimeout(() => { if (props.active!==false&&inspectorTab.value && inspectorTab.value !== 'colors') void refreshInspection() }, 0)
  }
}, { flush: 'post', immediate:true })
async function confirmWrite(_title: string, _details: string): Promise<boolean> {
  if (!canWrite.value) { error.value = '当前会话只读，请先点击右上角“启用写入”。'; return false }
  // A native main-process dialog confirms each database write immediately before execution.
  return true
}
async function toggleWrite() {
  if(!guardGridDraft())return
  if (busy.value) return
  busy.value=true
  try { emit('updateSession', await window.dbex.setWriteAccess(props.session.id, !props.session.writable)) }
  catch (reason) { setError(reason) }
  finally{busy.value=false}
}
async function cancel() {
  try { await window.dbex.cancel(props.session.id); emit('disconnect') }
  catch (reason) { setError(reason) }
}
async function remember(text: string,params?:string) {
  if(!preferences.value.records.recordHistory)return
  try {
    await window.dbex.saveSnippet({ name: text.trim().split('\n')[0].slice(0, 80), text, parameters:params, database: entity.value.database, kind: props.session.kind, ...(isMongo.value ? { mongoKind: 'aggregation' as const, entity: entity.value.entity, connectionId: props.session.connectionId } : {}), favorite: false })
  } catch { notice.value += ' · 查询已执行，但历史记录保存失败' }
}
async function loadData(nextOffset = 0, proposedMongo = appliedMongo.value, proposedMysql = appliedMysql.value, size = browsePageSize.value,requestedPage?:number): Promise<boolean> {
  if(!guardGridDraft())return false
  if (!hasEntity.value || busy.value || !Number.isInteger(size)||size<1||size>500||nextOffset < 0 || nextOffset > MAX_BROWSE_OFFSET) return false
  const version = generation
  const target = { ...entity.value }
  const mongo = { ...proposedMongo }
  const mysql = JSON.parse(JSON.stringify(proposedMysql)) as BrowseFilter
  const sameFilter=JSON.stringify(appliedMongo.value)===JSON.stringify(mongo)&&JSON.stringify(appliedMysql.value)===JSON.stringify(mysql)
  const nextPage=nextOffset===0?1:requestedPage??(sameFilter&&size===browsePageSize.value?(Number(Object.entries(browseVisited.value).find(([,at])=>at===nextOffset)?.[0])||(nextOffset===result.value?.nextOffset?pageInput.value+1:Math.floor(nextOffset/size)+1)):Math.floor(nextOffset/size)+1)
  if (isMysql.value) {
    if(nativeSqlInsert.value&&mysql.raw)throw Error('当前引擎请使用可视化筛选，或在查询编辑器中输入完整 SQL。')
    const compiled = nativeSqlInsert.value?undefined:compileMysqlFilter(target.database, target.entity, mysql,props.session.kind==='sqlite'?'sqlite':'mysql')
    const next = await execute({ action: 'mysql.browse', ...target, filter: mysql, offset: nextOffset, limit: size })
    if (!next || version !== generation) return false
    appliedMysql.value = mysql
    sqlQuerySummary.value = compiled?compiled.sql + ' LIMIT ' + size + ' OFFSET ' + nextOffset:next.sqlTrace?.filter(entry=>entry.status==='success').at(-1)?.sql||[quote(target.database)+'.'+quote(target.entity),t('浏览条件'),JSON.stringify(mysql)].join(' · ')
    sqlQueryParameters.value = compiled?.parameters||[]
    editableRows.value = !!next.rawRows
  } else if (isMongo.value) {
    const next = await execute({ action: 'mongo.find', ...target, ...mongo, offset: nextOffset, limit: size })
    if (!next || version !== generation) return false
    appliedMongo.value = mongo
    const find = 'db.getCollection(' + JSON.stringify(target.entity) + ').find(' + (mongo.filter.trim() || '{}') + ', ' + (mongo.projection.trim() || '{}') + ')'
    mongoQuery.value = (find + '.sort(' + (mongo.sort.trim() || '{}') + ').limit(' + size + ').skip(' + nextOffset + ')').slice(0, 3000)
    try { editableRows.value = !!next.documents && Object.keys(JSON.parse(mongo.projection || '{}')).length === 0 } catch { editableRows.value = false }
  } else return false
  continuous.value=false;appendError.value=''
  if(nextOffset===0||size!==browsePageSize.value||!sameFilter)browseVisited.value={1:0}
  browseVisited.value={...browseVisited.value,[nextPage]:nextOffset}
  offset.value = nextOffset
  browsePageSize.value = size;customSize.value=size
  if (browseView.value !== 'grid' && result.value?.rows.length) selectedRow.value = 0
  pageInput.value = nextPage
  totalRows.value = undefined
  countLimited.value = false
  return true
}
const activeSortRules=computed(()=>{
  if(!isMongo.value)return appliedMysql.value.sort
  try{return mongoSortRules(appliedMongo.value.sort)}catch{return []}
})
const columnActionFields=computed(()=>tab.value==='data'&&!busy.value&&hasEntity.value&&!isRedis.value?
  (result.value?.columns||[]).filter(field=>canActOnColumn(field,isMongo.value)&&(isMongo.value||browseFields.value.includes(field))):[])
async function handleColumnAction(action:ColumnAction,field:string){
  if(!columnActionFields.value.includes(field)||!guardGridDraft())return
  filterError.value=''
  try{
    if(action==='filter'){
      showMongoFilters.value=true
      if(isMongo.value&&filterMode.value==='text'){
        // Preserve arbitrary typed EJSON predicates and exact numeric literals.
        // The condition is a draft, never an automatic query with a blank value.
        const raw=filter.value.trim()||'{}'
        const previous=JSON.parse(raw)
        if(!previous||typeof previous!=='object'||Array.isArray(previous))throw new Error('INVALID_FILTER: 筛选或排序条件无效')
        const condition=JSON.stringify(Object.fromEntries([[field,{$eq:''}]]))
        filter.value=Object.keys(previous).length?'{"$and":['+raw+','+condition+']}':condition
      }else if(isMysql.value&&filterMode.value==='text'){
        const current=rawFilterDraft().raw!
        sqlWhere.value=(current.text.trim()?'('+current.text+') AND ':'')+quote(field)+' = ?'
        sqlWhereParameters.value=JSON.stringify([...current.parameters,''])
      }else{
        const draft=JSON.parse(JSON.stringify(visualFilter.value)) as BrowseFilter
        if(draft.groups.reduce((n,g)=>n+g.rules.length,0)>=50)throw new Error('INVALID_FILTER: 筛选或排序条件无效')
        const suggestions=filterSuggestions(result.value,field,isMongo.value)
        const type=suggestions.length&&suggestions.every(v=>v.type===suggestions[0]!.type)?suggestions[0]!.type:'String'
        const rule={field,operator:'eq' as const,type,value:'',enabled:true}
        if(draft.groups.length)draft.groups[0]!.rules.push(rule)
        else draft.groups.push({join:'and',rules:[rule]})
        visualFilter.value=draft
      }
      return
    }
    const rules=changeColumnSort(activeSortRules.value,field,action)
    if(isMongo.value){
      const proposed={...appliedMongo.value,sort:mongoSortText(rules)}
      if(await loadData(0,proposed)){sort.value=proposed.sort;visualFilter.value={...visualFilter.value,sort:rules}}
    }else{
      const proposed={...appliedMysql.value,sort:rules}
      if(await loadData(0,appliedMongo.value,proposed))visualFilter.value={...visualFilter.value,sort:rules}
    }
  }catch(reason){filterError.value=messageOf(reason);showMongoFilters.value=true}
}
async function applyVisualFilter() {
  filterError.value = ''
  try {
    if (isMongo.value) {
      const compiled = compileMongoFilter(visualFilter.value)
      const proposed = { ...compiled, projection: '{}' }
      if (await loadData(0, proposed)) { filter.value = proposed.filter; sort.value = proposed.sort; projection.value = proposed.projection }
    } else {
      if(!nativeSqlInsert.value)compileMysqlFilter(entity.value.database, entity.value.entity, visualFilter.value,props.session.kind==='sqlite'?'sqlite':'mysql')
      await loadData(0, appliedMongo.value, visualFilter.value)
    }
  } catch (reason) { filterError.value = messageOf(reason) }
}
async function applyTextFilter() {
  filterError.value = ''
  try {
    if(isMysql.value)await loadData(0,appliedMongo.value,rawFilterDraft())
    else await loadData(0, { filter: filter.value, projection: projection.value, sort: sort.value })
  }
  catch (reason) { filterError.value = messageOf(reason) }
}
async function resetBrowseFilter() {
  visualFilter.value = newBrowseFilter()
  sqlWhere.value='';sqlWhereParameters.value='[]'
  filter.value = '{}'; projection.value = '{}'; sort.value = '{}'; filterError.value = ''
  await loadData(0, { filter: '{}', projection: '{}', sort: '{}' }, newBrowseFilter())
}
async function jumpPage() {
  try {
    const next = browseVisited.value[Number(pageInput.value)]??browseOffset(Number(pageInput.value), browsePageSize.value)
    if (!await loadData(next,appliedMongo.value,appliedMysql.value,browsePageSize.value,Number(pageInput.value))) pageInput.value = Math.floor(offset.value / browsePageSize.value) + 1
  } catch (reason) { setError(reason); pageInput.value = Math.floor(offset.value / browsePageSize.value) + 1 }
}
async function changeBrowseSize(event: Event) {
  const value = Number((event.target as HTMLSelectElement).value)
  if (!Number.isSafeInteger(value)||value<1||value>500) return
  if (!await loadData(0, appliedMongo.value, appliedMysql.value, value)) (event.target as HTMLSelectElement).value = String(browsePageSize.value)
}
async function lastBrowsePage() {
  if(!guardGridDraft())return
  if (busy.value || !hasEntity.value) return
  const version = generation
  const response = await execute(isMongo.value ? { action: 'mongo.count', ...entity.value, filter: appliedMongo.value.filter } : { action: 'mysql.browse', ...entity.value, filter: appliedMysql.value, countOnly: true }, false)
  if (!response?.totalRows || generation !== version) return
  const total = Number(response.totalRows)
  if (response.countLimited || !Number.isSafeInteger(total) || total < 0) {
    totalRows.value = response.totalRows; countLimited.value = true; notice.value = '记录数超出末页跳转上限，请缩小筛选范围。'; return
  }
  const next = Math.max(0, Math.floor((total - 1) / browsePageSize.value) * browsePageSize.value)
  if (next > MAX_BROWSE_OFFSET) { notice.value = '记录数超出末页跳转上限，请缩小筛选范围。'; return }
  if (await loadData(next) && generation === version) totalRows.value = response.totalRows
}
function changeBrowseView(view: 'grid' | 'record' | 'text') {
  if(!guardGridDraft())return
  browseView.value = view
  if (selectedRow.value < 0 && result.value?.rows.length) selectedRow.value = 0
}
async function readNativeReview(){
 const kind=props.session.kind,target={...entity.value},session=props.session.id,version=generation
 if(!isExtendedSql(kind)||!hasEntity.value||busy.value||props.session.transaction)throw Error('INVALID_OPERATION: 不支持的操作')
 const result=await execute({action:'nativeSql.structureReview',...target},false)
 if(disposed||version!==generation||session!==props.session.id||result?.disconnected)throw Error('CANCELLED: 操作已取消')
 const review=result?.nativeStructureReview
 if(!review||review.engine!==kind||review.schema!==target.database||review.entity!==target.entity)throw Error(error.value||'METADATA_INCOMPLETE: 原生结构审阅结果不完整')
 return review
}
async function loadStructure() {
  if (!hasEntity.value) return
  const next = await execute(isMysql.value ? { action: 'mysql.structure', ...entity.value } : { action: 'mongo.indexes', ...entity.value }, false)
  if (next) { structure.value = next; primaryKeys.value = next.primaryKeys || [] }
}
async function beautifySql(){
 if(busy.value)return
 const before=sql.value
 try{const formatted=await formatQuery(before,props.session.kind,preferences.value.editor.tabSize);if(sql.value===before)sql.value=formatted}catch(reason){setError(reason)}
}
async function runQuery(nextOffset = 0) {
  if(!guardGridDraft())return
  if (busy.value) return
  try {
    const text = nextOffset && lastQuery ? lastQuery.sql : sqlEditor.value?.selection() || sql.value
    const parsed: unknown = nextOffset && lastQuery ? lastQuery.parameters : JSON.parse(parameters.value)
    if (!Array.isArray(parsed) || parsed.some(value => value !== null && !['string', 'number', 'boolean'].includes(typeof value))) throw new Error('SQL 参数需要 JSON 数组，仅支持字符串、数字、布尔或 null')
    const allowed = !props.session.writable || await confirmWrite('执行 SQL', text.slice(0, 2000))
    if (!allowed) return
    offset.value = nextOffset
    editableRows.value = false
    lastQuery = { sql: text, parameters: parsed as SqlValue[], database: nextOffset && lastQuery ? lastQuery.database : entity.value.database || undefined }
    const next = await execute({ action: 'mysql.query', sql: text, database: lastQuery.database, parameters: parsed as SqlValue[], limit: limit.value, offset: nextOffset, confirmed: props.session.writable })
    if (next) await remember(text,JSON.stringify(parsed))
  } catch (reason) { setError(reason) }
}
function openPipelineDesigner(){
 if(busy.value||!hasEntity.value||!guardGridDraft())return
 try{splitPipeline(pipeline.value);pipelineDesigner.value={text:pipeline.value,version:generation,...entity.value,sessionId:props.session.id}}catch(e){setError(e)}
}
async function previewPipeline(text:string):Promise<OperationResult>{
 const target=pipelineDesigner.value
 if(!target||busy.value||target.version!==generation||target.sessionId!==props.session.id)throw Error('INVALID_OPERATION: 不支持的操作')
 busy.value=true
 try{
  const next=await window.dbex.executeQuery(target.sessionId,{action:'mongo.aggregate',database:target.database,entity:target.entity,pipeline:text,limit:50})
  if(disposed||target.version!==generation||pipelineDesigner.value!==target)throw Error('CANCELLED: 查询已停止')
  return next
 }finally{
  if(!disposed){busy.value=false;if(pendingSelection){pendingSelection=false;queueMicrotask(()=>{void refreshSelection(generation)})}}
 }
}
function applyPipeline(text:string){
 const target=pipelineDesigner.value
 if(!target||busy.value)return
 if(target.version!==generation||target.sessionId!==props.session.id||target.text!==pipeline.value){setError('EDIT_CONFLICT: 管道编辑器内容已变更');pipelineDesigner.value=undefined;return}
 pipeline.value=text;pipelineDesigner.value=undefined
}
async function runAggregation() {
  if(!guardGridDraft())return
  if (!hasEntity.value) return
  offset.value = 0
  const next = await execute({ action: 'mongo.aggregate', ...entity.value, pipeline: pipeline.value, limit: limit.value })
  if (next) await remember(pipeline.value)
}
async function transaction(action: 'mysql.begin' | 'mysql.commit' | 'mysql.rollback') {
  const label = action === 'mysql.begin' ? '开始事务' : action === 'mysql.commit' ? '提交事务' : '回滚事务'
  if (action === 'mysql.rollback' || await confirmWrite(label, action === 'mysql.commit' ? '提交当前会话中尚未提交的所有修改。' : '进入显式事务。完成后请提交或回滚。')) await execute({ action, confirmed: true }, false)
}
function viewMongoDocument(index = selectedRow.value) {
  const document = result.value?.documents?.[index]
  if (!isMongo.value || document === undefined) return
  documentViewMode.value = 'tree'
  documentView.value = { document, metadata: result.value?.bsonTypes?.[index] }
}
function openResultRow(index: number) {
  if(sqlInsertFields.value)return
  selectedRow.value = index
  if (isMongo.value) viewMongoDocument(index)
  else if (tab.value === 'data' && !isRedis.value) openEdit()
}
function newInsertFields(){
 if(isMongo.value&&result.value)return newMongoInsertFields(result.value)
 if(!structure.value||!result.value)throw Error('INVALID_INPUT: 无法读取目标字段')
 return newSqlInsertFields(structure.value,result.value.columns,props.session.kind)
}
function openMultiGeneration(){
 if(busy.value||!guardGridDraft()||!inlineSqlInsert.value||!props.session.connectionId||!entity.value.database)return
 multiGeneration.value=true
}
async function readMultiStructure(name:string){
 if(!multiGeneration.value||!inlineSqlInsert.value||busy.value)throw Error('INVALID_INPUT: 多表生成配置无效')
 const next=await execute({action:'mysql.structure',database:entity.value.database,entity:name},false)
 if(!next)throw Error(error.value||'INVALID_INPUT: 多表生成配置无效')
 return next
}
async function readMultiForeign(reference:ForeignKeyReference){
 if(!multiGeneration.value||!inlineSqlInsert.value||busy.value)throw Error('INVALID_INPUT: 多表生成配置无效')
 const filter=newBrowseFilter();filter.sort=reference.parentColumns.map(field=>({field,direction:1}))
 const next=await execute({action:'mysql.browse',database:reference.database,entity:reference.entity,filter,offset:0,limit:500},false)
 if(!next)throw Error(error.value||'INVALID_INPUT: 多表生成配置无效')
 return next
}
async function submitMultiGeneration(tables:GenerationTable[]){
 if(!multiGeneration.value||!inlineSqlInsert.value||!canWrite.value||props.session.transaction||busy.value)throw Error('READ_ONLY: 请先启用当前会话的写入权限')
 const next=await execute({action:'mysql.generateTables',database:entity.value.database,tables,confirmed:true},false)
 if(!next)throw Error(error.value||'INVALID_INPUT: 多表生成配置无效')
 return next.affectedRows??0
}
function openGeneration(){
 if(busy.value||!guardGridDraft()||!hasEntity.value||!result.value||edit.value||!inlineSqlInsert.value&&!isMongo.value)return
 try{generator.value={fields:newInsertFields(),uncertain:false,error:''}}catch(e){setError(e)}
}
async function loadGenerationForeign(reference:string):Promise<OperationResult>{
 const draft=generator.value,ref=fkReferences.value.find(r=>r.name===reference)
 if(!draft||draft.uncertain||busy.value||!ref||!inlineSqlInsert.value)throw Error('INVALID_INPUT: 外键生成规则或关联记录无效')
 const version=generation
 const filter=newBrowseFilter();filter.sort=ref.parentColumns.map(field=>({field,direction:1}))
 const next=await execute({action:'mysql.browse',database:ref.database,entity:ref.entity,filter,offset:0,limit:500},false)
 if(disposed||version!==generation||generator.value!==draft||!next)throw Error(error.value||'INVALID_INPUT: 外键生成规则或关联记录无效')
 return next
}
async function closeGeneration(){
 const draft=generator.value;if(!draft||busy.value)return
 generator.value=undefined
 if(draft.uncertain)await loadData(offset.value)
}
async function saveGeneration(batch:GeneratedBatch){
 const draft=generator.value
 if(!draft||draft.uncertain||busy.value||!canInsertRecord.value||!canImportRecords.value||!isMongo.value&&!structure.value?.objectCapabilities?.import)return
 const version=generation
 draft.error=''
 try{
  const operation:DatabaseOperation=isMongo.value?{action:'mongo.insert',...entity.value,documents:batch.mongoDocuments,confirmed:true}:{action:'mysql.import',...entity.value,rows:batch.sqlRows,confirmed:true}
  const next=await execute(operation,false)
  if(disposed||version!==generation||generator.value!==draft)return
  if(next){generator.value=undefined;await loadData(offset.value);notice.value=next.message||t('操作已完成');return}
  draft.error=error.value
  if(error.value&&(/PARTIAL_WRITE|BATCH_UNCERTAIN|TIMEOUT|SESSION_CLOSED|CANCELLED|PROTOCOL_CONNECTION_LOST|ECONNRESET|EPIPE|ETIMEDOUT/i.test(error.value)||isMongo.value&&/DATABASE_ERROR/.test(error.value)))draft.uncertain=true
 }catch(e){draft.error=messageOf(e)}
}
async function transferMasked(rows:Record<string,unknown>[],database:string,entityName:string){
 const source=masking.value
 if(!source||!result.value||source!==result.value||busy.value||!canWrite.value||props.session.transaction||!inlineSqlInsert.value&&!isMongo.value)throw Error('READ_ONLY: 请先启用当前会话的写入权限')
 const kind=props.session.kind as 'mysql'|'mariadb'|'mongodb',sourceDatabase=entity.value.database
 const target=validateMaskTarget(kind,sourceDatabase,database,entityName)
 const operation:DatabaseOperation=isMongo.value?{action:'mongo.maskedAppend',...target,sourceDatabase,documents:maskedMongoPayload(rows),confirmed:true}:{action:'mysql.maskedAppend',...target,sourceDatabase,rows:maskedSqlPayload(rows),confirmed:true}
 const next=await execute(operation,false)
 if(!next)throw Error(error.value||'INVALID_INPUT: 脱敏传输目标或数据无效')
 return next.affectedRows??rows.length
}
function openMasking(){
 if(busy.value||!guardGridDraft()||!result.value?.rows.length||result.value.rows.length>500)return
 masking.value=result.value
}
async function openClipboardAppend(){
 if(busy.value||!guardGridDraft()||!canInsertRecord.value||!canImportRecords.value||edit.value||!result.value)return
 const version=generation,snapshot=result.value
 let initialText=''
 try{initialText=await window.dbex.readClipboardText()}catch{}
 if(disposed||version!==generation||result.value!==snapshot||busy.value||!canInsertRecord.value||!canImportRecords.value||!guardGridDraft())return
 try{
  const fields=newInsertFields()
  // Map clipboard columns in the currently visible grid order; generated and
  // automatic identities are excluded from positional mapping.
  let layout=lastGridLayout
  if(!layout)try{layout=normalizeGridLayout(JSON.parse(localStorage.getItem('dbex.grid-layout.v1:'+gridLayoutScope.value)||'null'),fields.map(f=>f.name))}catch{}
  const visibleFields=layout?visibleGridColumns(normalizeGridLayout(layout,fields.map(f=>f.name))):fields.map(f=>f.name)
  clipboardAppend.value={initialText,fields,visibleFields,uncertain:false,error:''}
 }catch(e){setError(e)}
}
async function closeClipboardAppend(){
 const draft=clipboardAppend.value
 if(!draft||busy.value)return
 clipboardAppend.value=undefined
 if(draft.uncertain)await loadData(offset.value)
}
async function saveClipboardAppend(batch:ReturnType<typeof prepareClipboardBatch>){
 const draft=clipboardAppend.value
 if(!draft||draft.uncertain||busy.value||!canInsertRecord.value||!canImportRecords.value)return
 const version=generation
 draft.error=''
 try{
  const operation:DatabaseOperation=isMongo.value?{action:'mongo.insert',...entity.value,documents:batch.mongoDocuments,confirmed:true}:{action:'mysql.import',...entity.value,rows:batch.sqlRows,confirmed:true}
  const next=await execute(operation,false)
  if(disposed||version!==generation||clipboardAppend.value!==draft)return
  if(next){clipboardAppend.value=undefined;await loadData(offset.value);notice.value=next.message||t('操作已完成');return}
  draft.error=error.value
  if(error.value&&(/PARTIAL_WRITE|BATCH_UNCERTAIN|TIMEOUT|SESSION_CLOSED|CANCELLED|PROTOCOL_CONNECTION_LOST|ECONNRESET|EPIPE|ETIMEDOUT/i.test(error.value)||isMongo.value&&/DATABASE_ERROR/.test(error.value)))draft.uncertain=true
 }catch(e){draft.error=messageOf(e)}
}
function canDuplicateRecord(row:number){
 if(busy.value||gridDirty.value||gridUncertain.value||edit.value||!canInsertRecord.value||!result.value||(!scalarInlineInsert.value&&!isMongo.value)||isMongo.value&&!editableRows.value)return false
 try{duplicateInsertDraft(result.value,structure.value,props.session.kind,primaryKeys.value,row);return true}catch{return false}
}
function duplicateRecord(row=selectedRow.value){
 if(!canDuplicateRecord(row)||!result.value)return
 try{
  sqlInsertFields.value=duplicateInsertDraft(result.value,structure.value,props.session.kind,primaryKeys.value,row)
  mongoInsertName.value='';browseView.value='grid';selectedRow.value=-1;error.value=''
 }catch(e){setError(e)}
}
const canBatchInsert=computed(()=>canInsertRecord.value&&!!result.value&&tab.value==='data'&&(isMongo.value||scalarInlineInsert.value&&structure.value?.objectCapabilities?.import===true||props.session.kind==='sqlite'&&!!structure.value?.objectCapabilities?.insert))
function openInsertBatch(){
 if(busy.value||!canBatchInsert.value||!guardGridDraft()||edit.value||!result.value)return
 try{
  const template=isMongo.value?newMongoInsertFields(result.value):newSqlInsertFields(structure.value!,structure.value!.rows.map(c=>c.name||c.Field),props.session.kind)
  insertBatchDraft.value={initial:[cloneInsertFields(template)],template,version:generation}
 }catch(e){setError(e)}
}
async function submitInsertBatch(batch:PreparedInsertBatch){
 const draft=insertBatchDraft.value
 if(!draft||draft.version!==generation||busy.value||!canBatchInsert.value||batch.kind==='mongo'!==isMongo.value)return null
 const base={...entity.value,confirmed:true as const}
 const operation:DatabaseOperation=batch.kind==='mongo'?{action:'mongo.insert',...base,documents:batch.documents}:{action:'mysql.insertBatch',...base,rows:batch.rows}
 const next=await execute(operation,false)
 if(draft===insertBatchDraft.value&&draft.version===generation){
  if(!next&&!error.value)throw Error(confirmationCancelledCode)
  // Retire the old page after any write attempt. Keep the review mounted.
  editableRows.value=false
  if(!next)throw Error(error.value||'GRID_INSERT: 新增结果未确认，请刷新核对')
 }
 return next
}
async function closeInsertBatch(attempted:boolean){
 if(busy.value)return
 insertBatchDraft.value=undefined
 if(attempted){result.value=null;editableRows.value=false;checked.value=[];selectedRow.value=-1;await loadData(0)}
}
function openInsert(){
 treeEdit.value=false
 if(busy.value||!guardGridDraft()||!canInsertRecord.value||edit.value)return
 editError.value='';editNotice.value='';error.value=''
 if(scalarInlineInsert.value||isMongo.value){
  try{mongoInsertName.value='';const fields=newInsertFields();browseView.value='grid';selectedRow.value=-1;sqlInsertFields.value=fields}catch(reason){setError(reason)}
  return
 }
 edit.value={mode:'insert',text:isMysql.value?'{} ':'{\n  "name": ""\n}',syntax:isMongo.value?'typed':undefined}
}
function setInsertValue(name:string,text:string){
 if(busy.value||!canWrite.value||gridUncertain.value)return
 const field=sqlInsertFields.value?.find(f=>f.name===name&&!f.generated)
 if(field){field.mode='value';field.text=text;error.value=''}
}
function setInsertMode(name:string,mode:InsertMode){
 if(busy.value||!canWrite.value||gridUncertain.value)return
 const field=sqlInsertFields.value?.find(f=>f.name===name&&!f.generated)
 if(field&&['default','value','null'].includes(mode)&&(mode!=='null'||field.nullable)){field.mode=mode;error.value=''}
}
async function discardSqlInsert(){
 if(busy.value||!sqlInsertFields.value)return
 const uncertain=gridUncertain.value
 sqlInsertFields.value=undefined;gridUncertain.value=false;error.value=''
 recordRecovery.clear(true)
 if(uncertain)await loadData(offset.value)
}
async function saveSqlInsert(){
 const draft=sqlInsertFields.value
 if(!draft||busy.value||!canInsertRecord.value||gridUncertain.value)return
 try{
  const version=generation
  let operation:DatabaseOperation
  if(isMongo.value){
   const document=prepareMongoInsert(draft)
   busy.value=true;try{await window.dbex.validateMongoDocument(document)}finally{busy.value=false}
   if(disposed||version!==generation||sqlInsertFields.value!==draft||!canInsertRecord.value)return
   operation={action:'mongo.insert',...entity.value,documents:[document],confirmed:true}
  }else if(inlineSqlInsert.value){
   const {values,binaryValues}=prepareSqlBinaryInsert(draft)
   operation=Object.keys(binaryValues).length?{action:'mysql.binaryInsert',...entity.value,values,binaryValues,confirmed:true}:{action:'mysql.insert',...entity.value,values,confirmed:true}
  }else operation={action:'mysql.insert',...entity.value,values:prepareSqlInsert(draft),confirmed:true}
  const next=await execute(operation,false)
  if(disposed||version!==generation||sqlInsertFields.value!==draft)return
  if(!next){
   if(/^(?:BATCH_UNCERTAIN|TIMEOUT|SESSION_CLOSED|CANCELLED|PARTIAL_WRITE):/.test(error.value)||/PROTOCOL_CONNECTION_LOST|ECONNRESET|EPIPE|ETIMEDOUT|PROTOCOL_SEQUENCE_TIMEOUT/.test(error.value)||error.value.includes('连接已断开'))gridUncertain.value=true
   return
  }
  // Clear the draft before any reload. A failed read must never offer to
  // repeat an INSERT that the server has already acknowledged.
  sqlInsertFields.value=undefined;recordRecovery.clear(true)
  await loadData(offset.value);notice.value=next.message||t('已保存 {0} 条记录',[1])
 }catch(reason){setError(reason)}
}
function openEdit() {
  treeEdit.value=false
  if(!guardGridDraft())return
  if (!canEditRow.value || busy.value || !props.session.writable || tab.value !== 'data') return
  editError.value = ''; editNotice.value = ''
  if (isMysql.value) {
    const original = result.value!.rawRows![selectedRow.value]
    edit.value = { mode: 'update', text: JSON.stringify(original, null, 2), original }
  } else {
    const originalDocument = result.value!.documents![selectedRow.value]
    if (!canSafelyEditMongoDocument(originalDocument, result.value?.bsonTypes?.[selectedRow.value])) { error.value = '文档包含无法安全编辑的 BSON 类型。'; return }
    const formatted = formatMongoDocument(originalDocument, result.value?.bsonTypes?.[selectedRow.value])
    edit.value = { mode: 'update', ...formatted, originalDocument }
  }
}
function editMongoTree(index:number){selectedRow.value=index;openEdit();if(edit.value?.mode==='update')openTreeEditor()}
function editMongoRow(index: number) {
  selectedRow.value = index
  openEdit()
}
async function mongoContextAction(action: 'add' | 'copy-value' | 'copy-document' | 'duplicate' | 'delete' | 'null' | 'empty' | 'filter', index: number, field?: string) {
  if(gridDirty.value&&!['copy-value','copy-document'].includes(action)){guardGridDraft();return}
  const document = result.value?.documents?.[index]
  if (!isMongo.value || !document || busy.value) return
  const metadata = result.value?.bsonTypes?.[index]
  try {
    if (action === 'copy-document' || action === 'copy-value') {
      const value = action === 'copy-document' ? JSON.stringify(JSON.parse(document), null, 2) : field === undefined ? undefined : mongoFieldText(document, metadata, field)
      if (value === undefined) return
      await window.dbex.copyText(value)
      notice.value = '已复制到剪贴板'
      return
    }
    if (tab.value !== 'data' || !hasEntity.value) return
    if (action === 'filter') {
      if (field === undefined) return
      const condition = mongoFieldFilter(document, metadata, field)
      if (!condition) return
      const previous = JSON.parse(appliedMongo.value.filter || '{}')
      if (!previous || typeof previous !== 'object' || Array.isArray(previous)) throw new Error('格式无效，请检查 JSON / BSON / SQL 输入')
      filter.value = JSON.stringify(Object.keys(previous).length ? { $and: [previous, condition] } : condition)
      projection.value = appliedMongo.value.projection; sort.value = appliedMongo.value.sort
      showMongoFilters.value = true; filterMode.value = 'text'
      await applyTextFilter()
      return
    }
    if (!canWrite.value) return
    if (action === 'add') { openInsert(); return }
    selectedRow.value = index
    if (!canEditRow.value || !canSafelyEditMongoDocument(document, metadata)) return
    if (action === 'delete') { await deleteRow(); return }
    editError.value = ''; editNotice.value = ''
    const formatted = mongoDocumentDraft(document, metadata, action, field)
    edit.value = action === 'duplicate' ? { mode: 'insert', ...formatted } : { mode: 'update', originalDocument: document, ...formatted }
  } catch (reason) { setError(reason) }
}
function mongoEditText(draft: NonNullable<typeof edit.value>): string {
  return draft.syntax === 'typed' ? parseMongoDocumentEditor(draft.text) : JSON.stringify(JSON.parse(draft.text))
}
function openTreeEditor(){
 if(!edit.value||edit.value.mode==='import')return
 useRawEjson();if(edit.value.syntax==='ejson')treeEdit.value=true
}
function useRawEjson() {
  if (!edit.value || validatingEdit.value || busy.value) return
  try {
    edit.value.text = JSON.stringify(JSON.parse(mongoEditText(edit.value)), null, 2)
    edit.value.syntax = 'ejson'
    editError.value = ''; editNotice.value = ''
  } catch (reason) { editError.value = messageOf(reason) }
}
async function validateEdit() {
  const draft = edit.value
  if (!draft || !isMongo.value || draft.mode === 'import' || validatingEdit.value || busy.value) return
  const before = draft.text
  validatingEdit.value = true; editError.value = ''; editNotice.value = ''
  try {
    await window.dbex.validateMongoDocument(mongoEditText(draft), draft.originalDocument)
    if (edit.value === draft && draft.text === before) editNotice.value = '文档验证通过'
  } catch (reason) { if (edit.value === draft && draft.text === before) editError.value = messageOf(reason) }
  finally { validatingEdit.value = false }
}
function rowKey(original: SqlRow): SqlRow {
  return Object.fromEntries(primaryKeys.value.map(key => {
    if (!(key in original)) throw new Error(`结果中缺少主键 ${key}`)
    return [key, original[key]]
  }))
}
async function saveEdit() {
  const draft = edit.value
  if (!draft || busy.value || validatingEdit.value || !canWrite.value || !supportsRecordMutation(draft.mode)) return
  try {
    let operation: DatabaseOperation
    if (isMysql.value) {
      if (draft.mode === 'import') {
        const values: unknown = JSON.parse(draft.text)
        if (!Array.isArray(values)) throw new Error('导入内容需要记录数组')
        operation = { action: 'mysql.import', ...entity.value, rows: values.map(validateSqlRow), confirmed: true }
      } else {
        const values = validateSqlRow(JSON.parse(draft.text))
        operation = draft.mode === 'insert'
          ? { action: 'mysql.insert', ...entity.value, values, confirmed: true }
          : { action: 'mysql.update', ...entity.value, key: rowKey(draft.original!), original: draft.original!, changes: Object.fromEntries(Object.entries(values).filter(([key, value]) => !Object.is(value, draft.original![key]))), confirmed: true }
      }
    } else {
      if (draft.mode === 'import') {
        const documents: unknown = JSON.parse(draft.text)
        if (!Array.isArray(documents)) throw new Error('导入内容需要 EJSON 文档数组')
        operation = { action: 'mongo.insert', ...entity.value, documents: documents.map(item => JSON.stringify(item)), confirmed: true }
      } else {
        const document = mongoEditText(draft)
        const version = generation
        validatingEdit.value = true
        try { await window.dbex.validateMongoDocument(document, draft.originalDocument) }
        finally { validatingEdit.value = false }
        if (disposed || version !== generation || edit.value !== draft || !canWrite.value) return
        operation = draft.mode === 'insert'
          ? { action: 'mongo.insert', ...entity.value, documents: [document], confirmed: true }
          : { action: 'mongo.replace', ...entity.value, original: draft.originalDocument!, document, confirmed: true }
      }
    }
    if (!await confirmWrite(draft.mode === 'update' ? '保存修改' : '插入记录', `${entityTitle()}\n${draft.mode === 'import' ? `本批 ${draft.count ?? '?'} 条记录。` : '将保存编辑器中的完整记录。'}\nMySQL 修改会核对主键与原始值，MongoDB 修改会核对原始文档。`)) return
    const next = await execute(operation, false)
    if (next) { closeEdit(); await loadData(offset.value) } else editError.value = error.value
  } catch (reason) { editError.value = messageOf(reason) }
}
async function deleteRow() {
  if(!guardGridDraft())return
  if (!canEditRow.value || busy.value || tab.value !== 'data' || !props.session.writable) return
  if (isMongo.value && !canSafelyEditMongoDocument(result.value!.documents![selectedRow.value], result.value?.bsonTypes?.[selectedRow.value])) { error.value = '文档包含无法安全编辑的 BSON 类型。'; return }
  if (!await confirmWrite('删除记录', `${entityTitle()}\n将删除当前选中的 1 条记录。`)) return
  try {
    const original = result.value?.rawRows?.[selectedRow.value]
    const next = await execute(isMysql.value
      ? { action: 'mysql.delete', ...entity.value, key: rowKey(original!), original: original!, confirmed: true }
      : { action: 'mongo.delete', ...entity.value, original: result.value!.documents![selectedRow.value], confirmed: true }, false)
    if (next) await loadData(offset.value)
  } catch (reason) { setError(reason) }
}
async function importData() {
  if(!guardGridDraft())return
  if(!canImportRecords.value)return
  try {
    const file = await window.dbex.importFile()
    if (!file) return
    if (isMysql.value) {
      const rows = sqlRowsFromFile(file)
      edit.value = { mode: 'import', text: JSON.stringify(rows, null, 2), count: rows.length }
    } else {
      const raw: unknown = JSON.parse(file.text)
      const documents = Array.isArray(raw) ? raw : [raw]
      if (!documents.length || documents.length > 500) throw new Error('每批导入 1–500 条 EJSON 文档')
      edit.value = { mode: 'import', text: JSON.stringify(documents, null, 2), count: documents.length }
    }
    editError.value = ''
  } catch (reason) { setError(reason) }
}
async function exportRows(indices:number[]){
 const snapshot=result.value;if(!snapshot||!indices.length||!guardGridDraft())return
 try{
  const rows=[...new Set(indices)].filter(i=>Number.isInteger(i)&&i>=0&&i<snapshot.rows.length)
  if(!rows.length)return
  if(isMongo.value&&!snapshot.documents||!isMongo.value&&!snapshot.rawRows)throw new Error('当前仅有预览值；不能据此覆盖完整字段。')
  const content=isMongo.value?'['+rows.map(i=>snapshot.documents![i]!).join(',\n')+']':JSON.stringify(rows.map(i=>snapshot.rawRows![i]),null,2)
  if(await window.dbex.exportFile((entity.value.entity||'query')+'-selected.json',content,'json'))notice.value=t('已导出所选 {0} 条记录',[rows.length])
 }catch(e){setError(e)}
}
async function exportData(format: 'csv' | 'json') {
  if (!result.value) return
  try {
    if(props.session.kind==='sqlite'&&result.value.rows.length&&!result.value.rawRows)throw new Error('SQLite 无法无损导出当前结果；请使用数据库备份。')
    const content = format === 'json'
      ? isMongo.value && result.value.documents ? '[' + result.value.documents.join(',\n') + ']' : JSON.stringify(result.value.rawRows || result.value.rows, null, 2)
      : csvFromRows(result.value.columns, result.value.rawRows || result.value.rows)
    if (await window.dbex.exportFile(`${entity.value.entity || 'query'}-page.${format}`, content, format)) notice.value = `已导出当前页 ${result.value.rows.length} 条记录`
  } catch (reason) { setError(reason) }
}
function openIndexCreation(){
 if(busy.value||!canWrite.value)return
 indexKeys.value='{"field":1}';indexOptions.value='{}';indexEditorMode.value='visual';indexHelpOpen.value=false;error.value='';indexDialog.value=true
}
function switchIndexEditor(mode:'visual'|'json'){
 if(busy.value||mode===indexEditorMode.value)return
 try{
  if(mode==='json'){
   const data=indexForm.value?.definition()
   if(!data)return
   indexKeys.value=data.keys;indexOptions.value=data.options
  }else parseIndexDraft(indexKeys.value,indexOptions.value)
  indexEditorMode.value=mode;error.value=''
 }catch(e){setError(e)}
}
function openIndexAlter(){
 const old=selectedIndexBaseline.value
 if(!old||busy.value||!canWrite.value)return
 error.value=''
 indexAlter.value={baseline:old.document,name:old.name,hidden:old.hidden,ttl:old.ttl,newHidden:old.hidden,newTtl:old.ttl===undefined?'':String(old.ttl),version:generation}
}
const indexAlterDelta=computed(()=>{
 const draft=indexAlter.value
 if(!draft)return undefined
 try{
  const changes:MongoIndexChanges={hidden:draft.newHidden}
  if(draft.ttl!==undefined){if(!/^\d+$/.test(draft.newTtl))return undefined;changes.expireAfterSeconds=Number(draft.newTtl)}
  return indexAlterChanges(draft.baseline,changes)
 }catch{return undefined}
})
async function saveIndexAlter(){
 const draft=indexAlter.value,changes=indexAlterDelta.value
 if(!draft||!changes||busy.value||draft.version!==generation||!canWrite.value)return
 if(!await confirmWrite('修改索引属性',entityTitle()+' / '+draft.name))return
 if(await execute({action:'mongo.alterIndex',...entity.value,baseline:draft.baseline,changes,confirmed:true},false)){
  indexAlter.value=undefined;await loadStructure()
 }
}
async function createIndex() {
  if(busy.value||!canWrite.value)return
  try{
    if(indexEditorMode.value==='visual'){
      const data=indexForm.value?.definition()
      if(!data)return
      indexKeys.value=data.keys;indexOptions.value=data.options
    }else parseIndexDraft(indexKeys.value,indexOptions.value)
  }catch(e){setError(e);return}
  if (!await confirmWrite('创建索引', `${entityTitle()}\n索引定义：${indexKeys.value}\n选项：${indexOptions.value}`)) return
  const next = await execute({ action: 'mongo.createIndex', ...entity.value, keys: indexKeys.value, options: indexOptions.value, confirmed: true }, false)
  if (next) { indexDialog.value = false; await loadStructure() }
}
async function loadIndexStats(){
  if(busy.value||!isMongo.value||!hasEntity.value||props.node?.readOnly)return
  const source=entityTitle()
  const next=await execute({action:'mongo.aggregate',...entity.value,pipeline:'[{"$indexStats":{}}]',limit:500},false)
  if(next)indexStats.value={source,data:next}
}
async function exportIndexStats(){
  const data=indexStats.value?.data
  if(!data?.documents||indexStatsTable.value?.incomplete)return
  try{await window.dbex.exportFile('index-stats.json','['+data.documents.join(',\n')+']','json')}catch(reason){setError(reason)}
}
async function dropIndex() {
  const name = structure.value?.rows[selectedRow.value]?.name
  if (!name || name === '_id_') return
  if (!await confirmWrite('删除索引', `${entityTitle()}\n删除索引 ${name}，可能影响查询性能。`)) return
  if (await execute({ action: 'mongo.dropIndex', ...entity.value, name, confirmed: true }, false)) await loadStructure()
}
async function openHistory() {
  historyOpen.value = true; historyError.value = ''
  try { snippets.value = await window.dbex.listSnippets() } catch (reason) { historyError.value = messageOf(reason) }
}
async function favorite(item?: QuerySnippet) {
  try {
    const saved = await window.dbex.saveSnippet(item ? { ...item, favorite: !item.favorite } : { name: snippetName.value.trim() || t('未命名查询'), kind: props.session.kind, database: entity.value.database, text: isMysql.value ? sql.value : pipeline.value, ...(isMysql.value?{parameters:parameters.value}:{}), ...(isMongo.value ? { mongoKind: 'aggregation' as const, entity: entity.value.entity, connectionId: props.session.connectionId } : {}), favorite: true })
    snippets.value = [saved, ...snippets.value.filter(value => value.id !== saved.id)]
    snippetName.value = ''
  } catch (reason) { historyError.value = messageOf(reason) }
}
async function removeSnippet(item: QuerySnippet) {
  try { await window.dbex.deleteSnippet(item.id); snippets.value = snippets.value.filter(value => value.id !== item.id) }
  catch (reason) { historyError.value = messageOf(reason) }
}
function useSnippet(item: QuerySnippet) {
  if (isMongo.value && item.entity && item.entity!==entity.value.entity) { historyError.value='请选择目标集合或视图。'; return }
  if (isMysql.value) { sql.value = item.text; parameters.value=item.parameters||'[]'; tab.value = 'query' } else { pipeline.value = item.text; tab.value = 'aggregation' }
  historyOpen.value = false
}
async function scanRedis(cursor='0',navigation:'reset'|'next'|'previous'|'first'='reset',batchOffset?:number){
  if(busy.value||!guardRedisDraft())return
  const version=generation
  const target=navigation==='reset'?{pattern:redisPattern.value,node:redisNode.value,keyType:redisKeyTypeFilter.value,expiry:redisExpiryFilter.value}:{...appliedRedisScan.value}
  const next=await execute({action:'redis.scan',cursor,offset:batchOffset,pattern:target.pattern,node:target.node||undefined,keyType:target.keyType,expiry:target.expiry})
  if(!next||version!==generation)return
  redisDetail.value=null;redisLoadedKey.value='';redisKey.value=''
  if(navigation==='reset'){
    appliedRedisScan.value={...target,node:next.redisScanNode||target.node}
    redisScanPositions.value=[{cursor:'0'}];redisScanIndex.value=0
  }else if(navigation==='next'){
    redisScanPositions.value=[...redisScanPositions.value.slice(0,redisScanIndex.value+1),{cursor,offset:batchOffset}];redisScanIndex.value++
  }else if(navigation==='previous')redisScanIndex.value=Math.max(0,redisScanIndex.value-1)
  else redisScanIndex.value=0
}
function previousRedisBatch(){
 const position=redisScanPositions.value[redisScanIndex.value-1]
 if(position)void scanRedis(position.cursor,'previous',position.offset)
}
function nextRedisBatch(){
 const next=result.value
 if(next?.nextCursor!==undefined)void scanRedis(next.nextCursor,'next',next.nextOffset)
}
function openRedisBatchTtl(){
 if(busy.value||!canWrite.value||!guardRedisDraft())return
 const keys=checked.value.map(index=>result.value?.rows[index]?.key).filter((key):key is string=>typeof key==='string')
 if(!keys.length)return
 error.value=''
 redisBatchTtl.value={keys:[...new Set(keys)],seconds:'3600',policy:'all',version:generation,attempted:false}
}
const redisBatchRequest=computed(()=>{
 const draft=redisBatchTtl.value
 if(!draft||draft.attempted||!/^(-1|[0-9]+)$/.test(draft.seconds))return undefined
 try{return normalizeRedisTtlBatch(draft.keys,Number(draft.seconds),draft.policy)}catch{return undefined}
})
async function saveRedisBatchTtl(){
 const draft=redisBatchTtl.value,request=redisBatchRequest.value
 if(!draft||!request||draft.version!==generation||busy.value||!canWrite.value)return
 draft.attempted=true
 const data=await execute({action:'redis.ttlBatch',...request,confirmed:true},false)
 if(redisBatchTtl.value===draft&&data?.redisTtlBatch)draft.report=data.redisTtlBatch
}
async function closeRedisBatchTtl(){
 if(busy.value)return
 const attempted=redisBatchTtl.value?.attempted
 redisBatchTtl.value=undefined
 if(attempted)await scanRedis('0','first')
}
async function openRedis(key?: string, cursor?: string, nextOffset?: number) {
  const target = key || redisKey.value
  if (!target||busy.value||!guardRedisDraft()) return
  selectedRow.value = result.value?.rows.findIndex(row => row.key === target) ?? -1
  redisKey.value = target
  const next = await execute({ action: 'redis.get', key: target, cursor, offset: nextOffset }, false)
  if (next && redisKey.value === target) {
    redisDetail.value = next;redisLoadedKey.value=target
    const type = next.redisType as RedisValueType | undefined
    if (type && mutationCommands[type]) redisType.value = type
    redisText.value = next.value || ''
    const ttl = next.ttl
    if (ttl !== undefined) redisOriginalTtl.value=redisTtl.value=ttl===-2?-1:ttl
  }
}
const redisStringEditable=computed(()=>!!redisDetail.value&&redisLoadedKey.value===redisKey.value&&redisDetail.value.redisType==='string'&&!redisDetail.value.truncated)
async function saveRedisString() {
  if(!redisStringEditable.value||busy.value||!canWrite.value||redisText.value===(redisDetail.value?.value||''))return
  if(!await confirmWrite('保存 Redis String',redisKey.value))return
  const submitted=redisText.value
  const next=await execute({action:'redis.set',key:redisKey.value,value:submitted,expected:redisDetail.value!.value||'',confirmed:true},false)
  if(next&&redisDetail.value){redisDetail.value={...redisDetail.value,value:submitted};notice.value=t('String 已保存')}
}
function openRedisTopology(){if(!busy.value&&!redisTopologyOpen.value&&guardRedisDraft())redisTopologyOpen.value=true}
async function browseRedisTopology(node:string,masters:string[]){
 if(busy.value||redisTopologyBusy.value||!guardRedisDraft())return
 redisTopologyOpen.value=false
 redisNodes.value=masters
 redisPattern.value=appliedRedisScan.value.pattern;redisKeyTypeFilter.value=appliedRedisScan.value.keyType;redisExpiryFilter.value=appliedRedisScan.value.expiry
 redisNode.value=node
 await scanRedis()
}
function openRedisMemory(){if(busy.value||redisMemoryScope.value||!guardRedisDraft())return;redisMemoryScope.value={...appliedRedisScan.value}}
function openRedisMemoryKey(key:string){redisMemoryScope.value=undefined;openRedisDesigner(key,'values')}
function openRedisDesigner(key?:string,tab:'properties'|'values'='properties'){
 if(busy.value||redisDesigner.value||!guardRedisDraft())return
 redisDesignerChanged.value=false;redisDesigner.value={key,tab}
}
async function closeRedisDesigner(){
 const key=redisDesigner.value?.key,changed=redisDesignerChanged.value
 redisDesigner.value=undefined;redisDesignerBusy.value=false;redisDesignerDirty.value=false;redisDesignerChanged.value=false
 if(changed&&key){await scanRedis('0','first');await openRedis(key)}
}
async function redisDesignerSaved(key:string){
 redisDesigner.value=undefined;redisDesignerBusy.value=false;redisDesignerDirty.value=false;redisDesignerChanged.value=false
 await scanRedis('0','first');await openRedis(key)
}
function stringArgs(text: string): string[] {
  const args: unknown = JSON.parse(text)
  if (!Array.isArray(args) || !args.every(value => typeof value === 'string')) throw new Error('参数需要 JSON 字符串数组，例如 ["field", "value"]')
  return args
}
async function mutateRedis() {
  if(!guardRedisDraft()||redisLoadedKey.value!==redisKey.value||!redisDetail.value||redisDetail.value.redisType!==redisType.value)return
  try {
    const args = stringArgs(redisArguments.value)
    if (!redisKey.value || !await confirmWrite(`执行 ${redisMutation.value}`, `${redisKey.value}\n参数：${redisArguments.value}`)) return
    if (await execute({ action: 'redis.mutate', key: redisKey.value, type: redisType.value, command: redisMutation.value, args, confirmed: true }, false)) await openRedis()
  } catch (reason) { setError(reason) }
}
async function setTtl() {
  if (!redisKey.value||redisLoadedKey.value!==redisKey.value||!redisDetail.value||redisDetail.value.redisType==='none'||!await confirmWrite('修改 TTL', `${redisKey.value}\n${redisTtl.value === -1 ? '移除过期时间' : `${redisTtl.value} 秒后过期`}`)) return
  if (await execute({ action: 'redis.ttl', key: redisKey.value, ttl: redisTtl.value, confirmed: true }, false)){redisOriginalTtl.value=redisTtl.value;notice.value=t('TTL已更新')}
}
async function deleteKeys() {
  const keys = checked.value.map(index => result.value?.rows[index]?.key).filter((key): key is string => typeof key === 'string')
  if (!keys.length||!guardRedisDraft()||!await confirmWrite('批量删除 Redis Key', `将删除当前页选中的 ${keys.length} 个 Key：\n${keys.slice(0, 15).join('\n')}${keys.length > 15 ? '\n…' : ''}`)) return
  if (await execute({ action: 'redis.delete', keys, confirmed: true }, false)) await scanRedis('0','first')
}
async function runRedisCommand(args:string[],write:boolean){
 if(busy.value||!guardRedisDraft())return null
 if(write&&!canWrite.value)return null
 if(write)redisConsoleNeedsRefresh.value=true
 return await execute({action:'redis.command',args,nativeReply:true,confirmed:write},false)
}
function checkRow(index: number) {
  if (!checked.value.includes(index) && checked.value.length >= 100) { error.value = '每批最多选择 100 个明确 Key'; return }
  checked.value = checked.value.includes(index) ? checked.value.filter(value => value !== index) : [...checked.value, index]
}
function checkAll() { checked.value = checked.value.length === Math.min(100, result.value?.rows.length || 0) ? [] : (result.value?.rows.slice(0, 100).map((_, index) => index) || []) }
async function changeTab(value: WorkbenchTab) {
  if(!guardGridDraft()||!guardRedisDraft())return
  if(value!=='structure')nativeReviewOpen.value=false
  tab.value = validWorkbenchTab(props.session.kind,value,props.node?.readOnly); selectedRow.value = -1
  if (value === 'structure') await loadStructure()
  else if(value==='data'&&isRedis.value&&redisConsoleNeedsRefresh.value){redisConsoleNeedsRefresh.value=false;await scanRedis('0','first')}
  else if (value === 'data' && hasEntity.value) await loadData()
}
watch(redisKey, () => { redisDetail.value=null;redisLoadedKey.value='';redisText.value='';redisOriginalTtl.value=redisTtl.value=-1;redisType.value='string' },{flush:'sync'})
watch(redisType, type => { redisMutation.value = mutationCommands[type][0] })
async function refreshSelection(version: number) {
  if (version !== generation || disposed || busy.value) return
  if (isMysql.value && props.node?.kind === 'database-query') { tab.value='query';return }
  if (hasEntity.value) {
    if (props.node?.kind === 'mongo-indexes') { tab.value='structure';await loadStructure();return }
    if(isMysql.value||tab.value==='structure'){
      await loadStructure()
      if(version!==generation||disposed)return
    }
    if(tab.value==='data')await loadData()
  }else if(isRedis.value&&props.node&&tab.value==='data'){
    const nodes=await execute({action:'redis.nodes'},false)
    if(version!==generation||disposed)return
    redisNodes.value=(nodes?.rows||[]).map(row=>row.node||row.id||row.address).filter(Boolean)
    await scanRedis()
  }
}
watch(()=>props.node?.id,()=>{
  generation++;nativeReviewOpen.value=false
  const restored=firstSelection?validWorkbenchTab(props.session.kind,props.initialTab,props.node?.readOnly):'data'
  firstSelection=false;tab.value=restored
  if(isMysql.value&&props.node?.kind==='database-query')tab.value='query'
  // Never carry unsaved SQL, parameters or aggregation text into a different
  // database/object scope. The recovery watcher keeps the previous draft.
  if(editorScopeKey!==undefined){
    const draft={sql:sql.value,parameters:parameters.value,pipeline:pipeline.value,filter:filter.value,projection:projection.value,sort:sort.value}
    editorCache.delete(editorScopeKey)
    if(JSON.stringify(draft).length<=200000)editorCache.set(editorScopeKey,draft)
    if(editorCache.size>30)editorCache.delete(editorCache.keys().next().value!)
  }
  editorScopeKey=JSON.stringify([props.node?.database||'',props.node?.entity||'',props.node?.kind||''])
  const remembered=editorCache.get(editorScopeKey)
  sql.value=remembered?.sql??(hasEntity.value&&isMysql.value?'SELECT * FROM '+quote(entity.value.database)+'.'+quote(entity.value.entity)+';':initialSql(props.session.kind))
  parameters.value=remembered?.parameters??'[]';lastQuery=undefined;pipeline.value=remembered?.pipeline??'[\n  { "$limit": 100 }\n]'
  browsePageSize.value=pageSizeFor(preferences.value,props.session.kind);customSize.value=browsePageSize.value;browseVisited.value={1:0};profileDialog.value=false;fileWizard.value=undefined;locatorOpen.value=false;locatorReturn.value=undefined;continuous.value=false;appendError.value=''
  redisScanPositions.value=[{cursor:'0'}];redisScanIndex.value=0;redisBatchTtl.value=undefined;gridDeleteReview.value=undefined
  visualFilter.value=newBrowseFilter();sqlWhere.value='';sqlWhereParameters.value='[]';appliedMysql.value=newBrowseFilter();appliedMongo.value={filter:'{}',projection:'{}',sort:'{}'}
  filter.value=remembered?.filter??'{}';projection.value=remembered?.projection??'{}';sort.value=remembered?.sort??'{}';filterMode.value=remembered&&(remembered.filter!=='{}'||remembered.projection!=='{}'||remembered.sort!=='{}')?'text':'builder';filterError.value=''
  totalRows.value=undefined;countLimited.value=false;pageInput.value=1;sqlQuerySummary.value='';sqlQueryParameters.value=[]
  gridDrafts.value=[];generator.value=undefined;masking.value=undefined;multiGeneration.value=false;committedGridRows.value=[];fkPicker.value=undefined;dataProfile.value=undefined;gridHistory.value=[];gridHistoryOpen.value=false;clipboardAppend.value=undefined;sqlInsertFields.value=undefined;insertBatchDraft.value=undefined;bsonCellDialog.value=undefined;inlineCell.value=undefined;columnDraft.value=undefined;fieldDialog.value=undefined;gridLayout.value=undefined;lastGridLayout=undefined;gridUncertain.value=false;gridNeedsRefresh.value=false;gridScope.value={kind:'row',row:-1};
  edit.value=null;documentView.value=undefined;mongoQuery.value='';result.value=null;structure.value=null;indexStats.value=undefined;pipelineDesigner.value=undefined;indexDialog.value=false;indexAlter.value=undefined;primaryKeys.value=[];selectedRow.value=-1;checked.value=[];offset.value=0;editableRows.value=false
  if(busy.value){pendingSelection=true;return}
  void refreshSelection(generation)
},{immediate:true})
watch(tab,value=>emit('tabChange',value),{immediate:true})
watch(()=>props.tabRequest,()=>{if(props.requestedTab)void changeTab(validWorkbenchTab(props.session.kind,props.requestedTab,props.node?.readOnly))})
const savedScope=()=>props.session.connectionId?{connectionId:props.session.connectionId,database:entity.value.database,entity:entity.value.entity}:undefined
const recovery=useQueryRecovery(()=>{
  const scope=savedScope();return scope&&isMysql.value?{...scope,kind:isExtendedSql(props.session.kind)?`${props.session.kind}-query` as const:props.session.kind==='sqlite'?'sqlite-query':props.session.kind==='mariadb'?'mariadb-query':'mysql-query'}:undefined
},()=>JSON.stringify({sql:sql.value,parameters:parameters.value}),text=>{
  try{const parsed=JSON.parse(text);if(typeof parsed.sql==='string'&&typeof parsed.parameters==='string'){sql.value=parsed.sql;parameters.value=parsed.parameters}}catch{}
})
const mongoRecovery=useQueryRecovery(()=>{
  const scope=savedScope();return scope&&isMongo.value&&hasEntity.value&&!libraryKind.value?{...scope,kind:'mongo-pipeline'}:undefined
},()=>pipeline.value,text=>{pipeline.value=text})
const mongoFindRecovery=useQueryRecovery(()=>{
  const scope=savedScope();return scope&&isMongo.value&&hasEntity.value&&!libraryKind.value?{...scope,kind:'mongo-query'}:undefined
},()=>JSON.stringify({filter:filter.value,projection:projection.value,sort:sort.value}),text=>{
  try{const value=JSON.parse(text);if(typeof value.filter==='string'&&typeof value.projection==='string'&&typeof value.sort==='string'){filter.value=value.filter;projection.value=value.projection;sort.value=value.sort;filterMode.value='text';showMongoFilters.value=true}}catch{}
})
const redisRecovery=useQueryRecovery(()=>{
  const scope=savedScope();return scope&&isRedis.value?{...scope,entity:'',kind:'redis-command'}:undefined
},()=>redisCommand.value,text=>{redisCommand.value=text})
const recordRecovery=useQueryRecovery(()=>{
  const scope=savedScope();return scope&&hasEntity.value&&!props.node?.readOnly&&!libraryKind.value&&(isMysql.value||isMongo.value)?{...scope,kind:'record-edit'}:undefined
},()=>sqlInsertFields.value?JSON.stringify({mode:isMongo.value?'mongo-inline-insert':'inline-insert',fields:sqlInsertFields.value.map(f=>({name:f.name,mode:f.mode,text:f.text,bsonType:f.bsonType}))}):edit.value?JSON.stringify(edit.value):'',text=>{
  const value=JSON.parse(text)
  if(isMongo.value&&value&&(value.mode==='mongo-inline-insert'||value.mode==='insert')){
    if(!canInsertRecord.value||!result.value||busy.value||gridDirty.value)throw Error('INVALID_RECOVERY: 查询草稿参数无效')
    sqlInsertFields.value=value.mode==='mongo-inline-insert'?restoreMongoGridDraft(value.fields):restoreMongoInsert(result.value,value.syntax==='typed'?parseMongoDocumentEditor(value.text):value.text)
    browseView.value='grid';selectedRow.value=-1;mongoInsertName.value='';return
  }
  if(scalarInlineInsert.value&&value&&(value.mode==='inline-insert'||value.mode==='insert')){
    if(!canInsertRecord.value||busy.value||gridDirty.value)throw Error('INVALID_RECOVERY: 查询草稿参数无效')
    const fields=newInsertFields()
    if(value.mode==='insert')restoreSqlInsert(fields,validateSqlRow(JSON.parse(value.text)))
    else{
      if(!Array.isArray(value.fields)||value.fields.length!==fields.length)throw Error('INVALID_RECOVERY: 查询草稿参数无效')
      const seen=new Set<string>()
      for(const item of value.fields){
        const field=fields.find(f=>f.name===item?.name)
        if(!field||seen.has(field.name)||!['default','value','null'].includes(item.mode)||typeof item.text!=='string'||field.generated&&item.mode!=='default'||item.mode==='null'&&!field.nullable)throw Error('INVALID_RECOVERY: 查询草稿参数无效')
        seen.add(field.name);field.mode=item.mode;field.text=item.text
      }
    }
    sqlInsertFields.value=fields;browseView.value='grid';selectedRow.value=-1;return
  }
  if(!value||!['insert','update','import'].includes(value.mode)||typeof value.text!=='string')throw new Error('INVALID_RECOVERY: 查询草稿参数无效')
  const restored:NonNullable<typeof edit.value>={mode:value.mode,text:value.text}
  if(value.mode==='update'){
    if(isMysql.value)restored.original=validateSqlRow(value.original)
    else if(typeof value.originalDocument==='string')restored.originalDocument=value.originalDocument
    else throw new Error('INVALID_RECOVERY: 查询草稿参数无效')
  }
  if(isMongo.value)restored.syntax=value.syntax==='typed'?'typed':'ejson'
  if(value.mode==='import'&&Number.isSafeInteger(value.count)&&value.count>=1&&value.count<=500)restored.count=value.count
  editError.value='';editNotice.value='';edit.value=restored;tab.value='data'
})
function closeEdit(){treeEdit.value=false;edit.value=null;recordRecovery.clear()}
watch(()=>preferences.value.records,()=>{limit.value=pageSizeFor(preferences.value,props.session.kind)},{deep:true})
// Commands remain bound to their existing guarded workflows. Menu selection
// rechecks the current item state so an open menu cannot bypass a busy/dirty change.
type WorkbenchAction = UiToolMenuItem & { run?: () => unknown }
const browseToolbarActions = computed<WorkbenchAction[]>(() => {
 if(tab.value!=='data'||isRedis.value)return []
 return [
  ...(locatorReturn.value?[{id:'restore-locator',label:t('返回原筛选'),icon:'undo',disabled:busy.value||gridDirty.value,run:restoreLocator}]:[]),
  {id:'continuous',label:t(continuous.value?'退出连续浏览':'连续浏览'),icon:'link',checked:continuous.value,disabled:busy.value||!result.value||gridDirty.value,run:toggleContinuous},
  ...(props.session.connectionId?[{id:'browse-profiles',label:t('浏览配置'),icon:'settings',disabled:busy.value||!hasEntity.value||gridDirty.value,run:openBrowseProfiles}]:[]),
 ]
})
const importToolbarActions = computed<WorkbenchAction[]>(() => {
 if(tab.value!=='data'||isRedis.value)return []
 return [
  ...(fileTransferSupported(props.session.kind)?[{id:'import-stream',label:t('流式导入向导'),icon:'wizard',disabled:busy.value||!hasEntity.value||gridDirty.value||continuous.value||props.node?.readOnly,run:()=>{fileWizard.value='import'}}]:[]),
  {id:'import-file',label:t('导入')+' '+(isMysql.value?'CSV / JSON':'EJSON'),icon:'import',disabled:busy.value||!hasEntity.value||!canImportRecords.value,run:importData},
  ...(scalarInlineInsert.value||isMongo.value?[{id:'append-clipboard',label:t('粘贴新增记录'),icon:'paste',disabled:busy.value||gridDirty.value||!canInsertRecord.value||!canImportRecords.value,run:openClipboardAppend}]:[]),
 ]
})
const exportToolbarActions = computed<WorkbenchAction[]>(() => [
 ...(tab.value==='data'&&!isRedis.value&&fileTransferSupported(props.session.kind)?[
  {id:'export-stream',label:t('流式导出向导'),icon:'wizard',disabled:busy.value||!hasEntity.value||gridDirty.value,run:()=>{fileWizard.value='export'}},
  {id:'export-divider',label:'',separator:true},
 ]:[]),
 {id:'export-json',label:t('导出当前页 JSON'),icon:'file-json',disabled:!result.value?.rows.length,run:()=>exportData('json')},
 {id:'export-csv',label:t('导出当前页 CSV'),icon:'file-csv',disabled:!result.value?.rows.length,run:()=>exportData('csv')},
])
const dataToolbarActions = computed<WorkbenchAction[]>(() => {
 if(tab.value!=='data'||isRedis.value)return []
 return [
  {id:'data-profile',label:t('数据分析'),icon:'analytics',disabled:busy.value||gridDirty.value||!result.value?.columns.length,run:()=>openDataProfile()},
  ...(inlineSqlInsert.value||isMongo.value?[{id:'data-generate',label:t('数据生成'),icon:'generate',disabled:busy.value||gridDirty.value||!hasEntity.value||!result.value||(inlineSqlInsert.value&&!structure.value),run:openGeneration}]:[]),
  ...(inlineSqlInsert.value&&props.session.connectionId?[{id:'multi-generate',label:t('多表数据生成'),icon:'generate',disabled:busy.value||gridDirty.value||!hasEntity.value||!result.value,run:openMultiGeneration}]:[]),
  ...(inlineSqlInsert.value||isMongo.value?[
   {id:'data-mask',label:t('数据脱敏'),icon:'mask',disabled:busy.value||gridDirty.value||!result.value?.rows.length||result.value.rows.length>500,run:openMasking},
   {id:'data-history-divider',label:'',separator:true},
   {id:'data-history',label:t('数据编辑历史'),icon:'history',disabled:busy.value,run:()=>{gridHistoryOpen.value=true}},
  ]:[]),
 ]
})
const recordToolbarActions = computed<WorkbenchAction[]>(() => {
 if(tab.value!=='data'||isRedis.value)return []
 return [
  ...(isMongo.value||scalarInlineInsert.value?[{id:'duplicate-record',label:t('复制记录'),icon:'copy',disabled:!canDuplicateRecord(selectedRow.value),run:()=>duplicateRecord()}]:[]),
  ...(canBatchInsert.value?[{id:'batch-insert',label:t('批量新增记录'),icon:'add',disabled:busy.value||gridDirty.value||gridUncertain.value||!!edit.value,run:openInsertBatch}]:[]),
  ...(gridScope.value.kind==='column'?[{id:'edit-column',label:t('修改整列'),icon:'columns',disabled:!canEditColumn(gridScope.value.field)||!!columnDraft.value,run:()=>{if(gridScope.value.kind==='column')beginColumn(gridScope.value.field)}}]:[]),
  ...(gridDeleteEligible.value?[{id:'batch-delete',label:t('批量删除记录')+' · '+gridDeleteChecked.value.length,icon:'remove',danger:true,title:t('当前页最多勾选 100 条完整记录'),disabled:busy.value||!canWrite.value||gridDirty.value||gridUncertain.value||!!edit.value||!gridDeleteChecked.value.length,run:openGridDelete}]:[]),
 ]
})
const redisToolbarActions = computed<WorkbenchAction[]>(() => {
 if(!isRedis.value||tab.value!=='data')return []
 return [
  {id:'redis-memory',label:t('内存分析'),icon:'analytics',disabled:busy.value||redisMemoryBusy.value,run:openRedisMemory},
  {id:'redis-topology',label:t('节点拓扑'),icon:'link',disabled:busy.value||redisTopologyBusy.value,run:openRedisTopology},
  {id:'redis-ttl',label:t('批量 TTL')+(checked.value.length?' '+checked.value.length:''),icon:'history',disabled:busy.value||!canWrite.value||!checked.value.length,run:openRedisBatchTtl},
  ...(!props.session.redisMode||props.session.redisMode==='standalone'?[
   {id:'redis-archive-divider',label:'',separator:true},
   {id:'redis-import',label:t('导入 Key 存档'),icon:'import',disabled:busy.value,run:()=>{if(guardRedisDraft())fileWizard.value='import'}},
   {id:'redis-export',label:t('导出 Key 存档'),icon:'export',disabled:busy.value||redisFilteredExport.value&&!checked.value.length,title:redisFilteredExport.value?t('按类型或过期状态筛选时仅导出明确选中的 Key。'):undefined,run:()=>{fileWizard.value='export'}},
  ]:[]),
 ]
})
function runWorkbenchAction(id:string){
 if(disposed||props.active===false)return
 const action=[...browseToolbarActions.value,...importToolbarActions.value,...exportToolbarActions.value,...dataToolbarActions.value,...recordToolbarActions.value,...redisToolbarActions.value].find(item=>item.id===id)
 if(!action||action.disabled||action.separator)return
 return action.run?.()
}
onBeforeUnmount(() => { disposed = true; generation++; if (inspectionTimer) clearTimeout(inspectionTimer) })
</script>

<template>
  <div class="workbench-shell"><MongoSavedObjects v-if="isMongo && libraryKind && node?.database" :key="node.id" :session="session" :database="node.database" :kind="libraryKind" :busy="busy" @busy-change="libraryBusy=$event" @disconnect="cancel" :run="async op => { const next=await execute(op,false); if(!next)throw new Error(error || '操作失败'); return next }" /><div v-else :class="['workbench', { 'mongo-workbench': isMongo }]">
    <MariaObjectDialog v-if="mariaObjectOpen&&node" :session="session" :node="node" @close="mariaObjectOpen=false" @session="emit('updateSession',$event)" @disconnect="emit('disconnect')"/><header class="workbench-header">
      <div class="workbench-object-heading">
        <span class="workbench-object-mark"><ObjectTreeIcon v-if="node" :node="node"/><UiIcon v-else name="database"/></span>
        <h2>{{ node?.kind === 'mongo-category' || node?.kind === 'database-query' ? t(node.label) : node?.label || session.name }}</h2>
        <span v-if="node?.database" class="workbench-object-context" :title="node.database">{{ node.database }}</span>
      </div>
      <div class="header-tools">
        <span v-if="session.transaction" class="transaction-badge"><UiIcon name="link"/>{{ t('事务进行中') }}</span>
        <span v-if="node?.readOnly" class="workbench-readonly"><UiIcon name="lock"/>{{ t('只读对象') }}</span>
        <UiToolButton v-else class="workbench-write-state" :class="{'is-writable':session.writable}" :icon="session.writable?'unlock':'lock'" :label="session.writable?t('写入已启用 · 锁定'):t('只读 · 启用写入')" :disabled="busy" @click="toggleWrite"/>
      </div>
    </header>
    <nav class="workbench-tabs" :aria-label="t('对象视图')">
      <div class="workbench-view-tabs">
        <button type="button" class="workbench-view-tab" :disabled="busy" :class="{active:tab==='data'}" :aria-pressed="tab==='data'" @click="changeTab('data')"><UiIcon :name="isRedis?'key':'grid'"/><span>{{isRedis?t('Key 浏览器'):t('数据')}}</span></button>
        <button v-if="isMysql" type="button" class="workbench-view-tab" :disabled="busy" :class="{active:tab==='query'}" :aria-pressed="tab==='query'" @click="changeTab('query')"><UiIcon name="code"/><span>{{t('SQL 编辑器')}}</span></button>
        <button v-if="isMongo" type="button" class="workbench-view-tab" :disabled="busy" :class="{active:tab==='aggregation'}" :aria-pressed="tab==='aggregation'" @click="changeTab('aggregation')"><UiIcon name="analytics"/><span>Aggregation</span></button>
        <button v-if="!isRedis&&(!node?.readOnly||nativeSqlInsert)" type="button" class="workbench-view-tab" :disabled="busy" :class="{active:tab==='structure'}" :aria-pressed="tab==='structure'" @click="changeTab('structure')"><UiIcon name="columns"/><span>{{isMysql?t('结构与索引'):t('索引')}}</span></button>
        <button v-if="isRedis" type="button" class="workbench-view-tab" :disabled="busy" :class="{active:tab==='console'}" :aria-pressed="tab==='console'" @click="changeTab('console')"><UiIcon name="terminal"/><span>{{t('命令台')}}</span></button>
        <UiToolButton v-if="session.kind==='mariadb'&&node?.kind==='table'" icon="history" :label="t(node.objectType==='sequence'?'序列状态':node.objectType==='system-versioned'?'历史版本':'分区')+'…'" :disabled="busy" @click="mariaObjectOpen=true"/>
      </div>
      <div class="workbench-inspector-tabs" role="group" :aria-label="t('对象详情')">
        <UiToolButton icon="info" compact :label="t('对象信息')" :active="inspectorTab==='info'" @click="openInspector('info')"/>
        <UiToolButton icon="code" compact :label="isRedis?t('检查命令'):'DDL'" :active="inspectorTab==='ddl'" @click="openInspector('ddl')"/>
        <UiToolButton icon="palette" compact :label="isMongo?t('BSON 类型配色'):t('数据类型配色')" :active="inspectorTab==='colors'" @click="openInspector('colors')"/>
        <UiToolButton v-if="!isRedis" icon="history" compact :label="t('历史 / 收藏')" @click="openHistory"/>
      </div>
    </nav>
    <div v-if="error" class="inline-message error" role="alert">{{ localize(error) }}<button class="ghost-icon" :aria-label="t('关闭错误')" @click="error = ''">×</button></div>
    <div v-if="notice" class="inline-message notice" role="status">{{ localize(notice) }}</div>
    <p v-if="recordRecovery.error.value" class="compact-help">{{ t(recordRecovery.error.value) }}</p>
    <div v-if="recordRecovery.available.value" class="recovery-banner"><span>{{ t('发现未保存的记录编辑草稿') }}</span><button class="btn secondary small" :disabled="!canWrite||busy||!!edit||gridDirty||((scalarInlineInsert||isMongo)&&!canInsertRecord)" @click="recordRecovery.restore">{{ t('恢复草稿') }}</button><button class="btn secondary small" :disabled="busy||!!edit||gridDirty" @click="recordRecovery.dismiss">{{ t('放弃草稿') }}</button><span v-if="!canWrite" class="muted-text">{{ t('当前会话只读，请先点击右上角“启用写入”。') }}</span></div><p v-if="node?.kind === 'gridfs-bucket'" class="compact-help">{{ t('GridFS 文件元数据浏览；暂不支持文件上传、下载和删除。') }}</p><p v-if="node?.kind === 'mongo-function'" class="compact-help">{{ t('仅查看已存储的函数，不执行服务器端 JavaScript。') }}</p>
    <div v-if="busy" class="operation-progress"><span class="progress-indicator"></span> {{ t('正在执行') }} <button v-if="tab !== 'data' || isRedis || session.kind==='sqlite'" class="btn secondary small" @click="cancel">{{ t('取消并断开') }}</button></div>

    <template v-if="isMysql && tab === 'query'">
      <div class="editor-toolbar query-action-toolbar ui-toolbar" role="toolbar" :aria-label="t('SQL 编辑器')">
        <div class="ui-tool-group">
          <UiToolButton icon="play" variant="primary" :label="t('运行选中 / 全部')" :title="t('运行选中 / 全部')+' · ⌘ / Ctrl ↵'" :disabled="busy" @click="runQuery()"/>
          <UiToolButton icon="code" :label="t('美化语句')" :disabled="busy" @click="beautifySql"/>
        </div>
        <span class="ui-tool-separator" aria-hidden="true"></span>
        <label class="inline-field">{{t('每页')}}<select v-model.number="limit"><option :value="100">100</option><option :value="200">200</option><option :value="500">500</option><option v-if="![100,200,500].includes(browsePageSize)" :value="browsePageSize">{{browsePageSize}}</option></select></label>
        <span class="toolbar-spacer"></span>
        <UiToolMenu icon="export" :label="t('导出')" :items="exportToolbarActions" @select="runWorkbenchAction"/>
        <div v-if="capabilities.transactions" class="ui-tool-group transaction-tools" role="group" :aria-label="t('事务操作')">
          <UiToolButton icon="link" compact :label="t('开始事务')" :disabled="busy||!canWrite||session.transaction" @click="transaction('mysql.begin')"/>
          <UiToolButton icon="check" compact :label="t('提交')" :disabled="busy||!session.transaction" @click="transaction('mysql.commit')"/>
          <UiToolButton icon="undo" compact :label="t('回滚')" :disabled="busy||!session.transaction" @click="transaction('mysql.rollback')"/>
        </div>
      </div>
      <p v-if="session.kind==='sqlserver'" class="compact-help">{{t('当前数据库采用模式 / 所有者层级。查询中请使用完整的模式和对象名称。')}}</p><p v-if="recovery.error.value && tab==='query'" class="compact-help">{{ t(recovery.error.value) }}</p><div v-if="recovery.available.value && tab==='query'" class="recovery-banner"><span>{{ t('发现未恢复的查询草稿') }}</span><button class="btn secondary small" @click="recovery.restore">{{ t('恢复草稿') }}</button><button class="btn secondary small" @click="recovery.dismiss">{{ t('放弃草稿') }}</button></div><div class="query-editor"><CodeEditor ref="sqlEditor" v-model="sql" language="sql" :sql-dialect="session.kind==='mongodb'||session.kind==='redis'?undefined:session.kind" :suggestions="structure?.rows.map(row => row.Field || row.name || '') || []" :table-suggestions="tableSuggestions" @execute="runQuery()" /></div>
      <label class="parameter-line">{{ t('参数') }} <input v-model="parameters" :aria-label="t('SQL 参数 JSON 数组')" placeholder='["value", 123]' spellcheck="false" /><span>{{nativeSqlInsert?t('绑定参数按数组顺序对应 {0}',[sqlParameterHint(session.kind)]):t('用 ? 绑定参数；每次仅执行一条 SQL')}}</span></label>
    </template>
    <template v-if="isMongo && tab === 'aggregation'">
      <div class="editor-toolbar aggregation-action-toolbar ui-toolbar" role="toolbar" :aria-label="t('运行 Aggregation')">
        <UiToolButton icon="play" variant="primary" :label="t('运行 Aggregation')" :disabled="busy||!hasEntity" @click="runAggregation"/>
        <UiToolButton icon="analytics" :label="t('聚合管道设计器')" :disabled="busy||!hasEntity||gridDirty" @click="openPipelineDesigner"/>
        <UiToolButton icon="view" compact :label="t('查看文档')" :disabled="selectedRow<0||!result?.documents?.[selectedRow]" @click="viewMongoDocument()"/>
        <UiToolMenu icon="export" :label="t('导出')" :items="exportToolbarActions" @select="runWorkbenchAction"/>
        <span class="toolbar-spacer"></span>
        <span class="muted-text workbench-toolbar-note" :title="t('EJSON 管道 · 禁止 $out / $merge · 最多')+' '+limit+' '+t('条')">{{t('EJSON 管道 · 禁止 $out / $merge · 最多')}} {{limit}} {{t('条')}}</span>
      </div>
      <p v-if="mongoRecovery.error.value && tab==='aggregation'" class="compact-help">{{ t(mongoRecovery.error.value) }}</p><div v-if="mongoRecovery.available.value && tab==='aggregation'" class="recovery-banner"><span>{{ t('发现未恢复的查询草稿') }}</span><button class="btn secondary small" @click="mongoRecovery.restore">{{ t('恢复草稿') }}</button><button class="btn secondary small" @click="mongoRecovery.dismiss">{{ t('放弃草稿') }}</button></div><div class="query-editor"><CodeEditor v-model="pipeline" language="json" completion-kind="mongodb" :suggestions="result?.columns || []" @execute="runAggregation" /></div>
    </template>
    <template v-if="isRedis&&tab==='console'"><p v-if="redisRecovery.error.value" class="compact-help">{{t(redisRecovery.error.value)}}</p><div v-if="redisRecovery.available.value" class="recovery-banner"><span>{{t('发现未恢复的查询草稿')}}</span><button class="btn secondary small" @click="redisRecovery.restore">{{t('恢复草稿')}}</button><button class="btn secondary small" @click="redisRecovery.dismiss">{{t('放弃草稿')}}</button></div></template>
    <RedisCommandConsole v-if="isRedis" v-show="tab==='console'" v-model="redisCommand" :busy="busy" :writable="canWrite" :run="runRedisCommand"/>
    <template v-if="tab === 'structure'">
      <div class="editor-toolbar structure-action-toolbar ui-toolbar" role="toolbar" :aria-label="t('结构与索引')">
        <div class="ui-tool-group">
          <UiToolButton v-if="canDesignObject(session.kind,node)" icon="table" variant="primary" :label="t(isMongo?'设计集合':'设计表')" :disabled="busy||session.transaction||gridDirty" @click="emit('designObject')"/>
          <UiToolButton v-if="nativeSqlInsert" icon="view" :label="t('原生结构审阅')" :disabled="busy||!hasEntity||session.transaction||gridDirty" @click="nativeReviewOpen=true"/>
          <UiToolButton icon="refresh" :label="t('刷新结构')" :disabled="busy||!hasEntity" @click="loadStructure"/>
        </div>
        <template v-if="capabilities.graphicalIndexes">
          <span class="ui-tool-separator" aria-hidden="true"></span>
          <div class="ui-tool-group" role="group" :aria-label="t('索引操作')">
            <UiToolButton icon="add" :label="t('新建索引')" :disabled="busy||!hasEntity||!canWrite" @click="openIndexCreation"/>
            <UiToolButton v-if="isMongo" icon="edit" :label="t('修改索引属性')" :disabled="busy||!canWrite||!selectedIndexBaseline" @click="openIndexAlter"/>
            <UiToolButton icon="remove" variant="danger" :label="t('删除选中索引')" :disabled="busy||!canWrite||selectedRow<0" @click="dropIndex"/>
            <UiToolButton v-if="isMongo" icon="analytics" :label="t('索引使用统计')" :disabled="busy||!hasEntity||!!node?.readOnly" @click="loadIndexStats"/>
          </div>
        </template>
        <span v-if="isMysql" class="muted-text workbench-toolbar-note" :title="t('主键：')+(primaryKeys.join(', ')||t('无（记录修改已禁用）'))">{{t('主键：')}}{{primaryKeys.join(', ')||t('无（记录修改已禁用）')}}</span>
      </div>
      <p v-if="nativeSqlInsert" class="compact-help">{{t('此引擎使用原生 SQL 管理结构；可在查询编辑器中执行经确认的 DDL。')}}</p>
      <NativeStructureReviewDialog v-if="nativeReviewOpen&&active!==false&&isExtendedSql(session.kind)" :key="session.id+JSON.stringify(entity)" :engine="session.kind" :schema="entity.database" :entity="entity.entity" :connection="session.name" :load="readNativeReview" @close="nativeReviewOpen=false"/>
      <ResultGrid v-if="structure" :columns="structure.columns" :rows="structure.rows" :selected="selectedRow" :bson-types="isMongo ? structure.bsonTypes : undefined" :documents="isMongo ? structure.documents : undefined" @select="selectedRow = $event" />
      <div v-else class="empty-state"><strong>{{ t('选择表或集合查看结构') }}</strong><span>{{ t('从左侧资源树选择一个对象。') }}</span></div>
    </template>
    <template v-else-if="isRedis && tab === 'console'"></template>
    <template v-else-if="isRedis && tab === 'data'">
      <div class="editor-toolbar redis-browser-toolbar ui-toolbar" role="toolbar" :aria-label="t('Key 浏览器')">
        <div class="redis-scan-fields">
          <input v-model="redisPattern" :aria-label="t('Redis Key 匹配模式')" placeholder="Key pattern: user:*" :disabled="busy" @keyup.enter="scanRedis()"/>
          <select v-model="redisKeyTypeFilter" :aria-label="t('Key 类型筛选')" :disabled="busy"><option v-for="kind in redisKeyTypes" :key="kind" :value="kind">{{kind==='all'?t('全部 Key 类型'):kind}}</option></select>
          <select v-model="redisExpiryFilter" :aria-label="t('过期状态筛选')" :disabled="busy"><option v-for="state in redisExpiryFilters" :key="state" :value="state">{{t(redisExpiryLabels[state])}}</option></select>
          <select v-if="redisNodes.length>1" v-model="redisNode" :aria-label="t('Cluster 节点')"><option value="">{{t('默认节点')}}</option><option v-for="nodeName in redisNodes" :key="nodeName" :value="nodeName">{{nodeName}}</option></select>
          <UiToolButton icon="search" variant="primary" :label="t('扫描 Key')" :disabled="busy" @click="scanRedis()"/>
        </div>
        <div class="ui-tool-group redis-key-tools">
          <UiToolButton icon="add" :label="t('新建 Key')" :disabled="busy" @click="openRedisDesigner()"/>
          <UiToolButton icon="edit" :label="t('设计 Key')" :disabled="busy||!(result?.rows[selectedRow]?.key||redisDetail&&redisKey)" @click="openRedisDesigner(result?.rows[selectedRow]?.key||redisKey)"/>
          <UiToolButton icon="remove" variant="danger" :label="t('删除选中')+(checked.length?' '+checked.length:'')" :disabled="busy||!canWrite||!checked.length" @click="deleteKeys"/>
          <span class="ui-tool-separator" aria-hidden="true"></span>
          <UiToolMenu icon="settings" :label="t('Key 工具')" :items="redisToolbarActions" @select="runWorkbenchAction"/>
        </div>
      </div>
      <p class="compact-help">{{t('当前扫描条件')}}: {{appliedRedisScan.pattern}} · {{appliedRedisScan.keyType==='all'?t('全部 Key 类型'):appliedRedisScan.keyType}} · {{t(redisExpiryLabels[appliedRedisScan.expiry])}}<template v-if="appliedRedisScan.node"> · {{appliedRedisScan.node}}</template> · {{t('SCAN 不是快照；空页不代表结束。')}}</p>
      <div class="redis-split"><div class="redis-key-list"><ResultGrid v-if="result" :columns="result.columns" :rows="result.rows" :redis-row-types="result.redisRowTypes" :active="active!==false" :checked="checked" :selected="selectedRow" :check-limit="100" selectable @check="checkRow" @check-all="checkAll" @select="selectedRow = $event" @open="openRedis(result.rows[$event].key)" /><div class="result-footer"><span>{{ t('双击 Key 打开 · 当前页') }} {{ result?.rows.length || 0 }} {{ t('个') }}</span><div class="browse-page-buttons"><button type="button" class="browse-icon" :aria-label="t('首批')" :title="t('首批')" :disabled="busy || redisScanIndex === 0" @click="scanRedis('0', 'first')"><UiIcon name="first"/></button><button type="button" class="browse-icon" :aria-label="t('上一批')" :title="t('上一批')" :disabled="busy || redisScanIndex === 0" @click="previousRedisBatch"><UiIcon name="chevron-left"/></button><span>{{ redisScanIndex + 1 }}</span><button type="button" class="browse-icon" :aria-label="t('下一批 →')" :title="t('下一批 →')" :disabled="busy || result?.nextCursor===undefined" @click="nextRedisBatch"><UiIcon name="chevron-right"/></button></div></div></div>
        <section class="redis-inspector"><div class="editor-toolbar"><input v-model="redisKey" :disabled="busy||redisQuickDirty" :aria-label="t('Redis Key 名称')" :placeholder="t('输入 Key 或双击左侧列表')" @keyup.enter="openRedis()" /><button class="btn secondary" :disabled="busy || !redisKey" @click="openRedis()">{{ t('读取') }}</button></div><div class="editor-toolbar"><label class="inline-field">{{ t('类型') }}<select v-model="redisType" disabled><option v-for="kind in Object.keys(mutationCommands)" :key="kind" :value="kind">{{ kind }}</option></select></label><label class="inline-field">{{ t('TTL（秒）') }}<input v-model.number="redisTtl" type="number" min="-1" :disabled="busy||!redisDetail||redisDetail.redisType==='none'" /></label><button class="btn secondary" :disabled="busy||!canWrite||!redisDetail||redisDetail.redisType==='none'||redisTtl===redisOriginalTtl" @click="setTtl">{{ t('保存 TTL') }}</button></div><p class="compact-help">{{ t('TTL = -1 永久，其他值须大于 0。列表与集合按页读取。') }}</p>
          <div v-if="redisDetail&&redisDetail.redisType!=='none'" class="editor-toolbar"><button class="btn primary small" :disabled="busy||redisQuickDirty" @click="openRedisDesigner(redisLoadedKey,'values')">{{t('打开原生编辑器')}}</button><span v-if="redisQuickDirty" class="muted-text">{{t('未保存修改')}}</span><button v-if="redisQuickDirty" class="btn secondary small" :disabled="busy" @click="resetRedisQuick">{{t('撤销值与 TTL 修改')}}</button></div>
          <template v-if="redisType === 'string'"><div class="redis-value-editor"><CodeEditor v-model="redisText" language="plaintext" :readonly="!redisStringEditable||!canWrite||busy" /></div><div class="editor-toolbar"><button class="btn primary" :disabled="busy||!canWrite||!redisStringEditable||redisText===(redisDetail?.value||'')" @click="saveRedisString">{{ t('保存 String') }}</button></div></template>
          <template v-else><ResultGrid v-if="redisDetail" :columns="redisDetail.columns" :rows="redisDetail.rows" :redis-row-types="redisDetail.redisRowTypes" /><div v-if="redisDetail?.nextCursor || redisDetail?.nextOffset !== undefined" class="editor-toolbar"><button class="btn secondary" :disabled="busy" @click="openRedis(undefined, redisDetail?.nextCursor, redisDetail?.nextOffset)">{{ t('下一页元素 →') }}</button></div><details class="redis-advanced-command"><summary>{{t('高级修改命令')}}</summary><div class="editor-toolbar"><select v-model="redisMutation" :aria-label="t('Redis 修改命令')"><option v-for="command in mutationCommands[redisType]" :key="command">{{ command }}</option></select><button class="btn primary" :disabled="busy || !canWrite || !redisKey" @click="mutateRedis">{{ t('执行修改') }}</button></div><label class="field mutation-arguments">{{ t('参数（不含命令与 Key）') }}<textarea v-model="redisArguments" rows="3" spellcheck="false" /></label><p class="compact-help">HSET: ["field", "value"] · LPUSH / SADD: ["value"]<br />ZADD: ["1", "member"] · XADD: ["*", "field", "value"]</p></details></template>
        </section>
      </div>
    </template>
    <template v-else>
      <div v-if="tab==='data'&&!isRedis" class="editor-toolbar browser-top-toolbar ui-toolbar" role="toolbar" :aria-label="t('数据操作')">
        <template v-if="tab==='data'&&!isRedis">
          <div class="ui-tool-group workbench-primary-tools">
            <UiToolButton icon="locate" :label="t('定位记录')" :disabled="busy||!hasEntity||gridDirty||!locatorKeys.length" @click="locatorOpen=true"/>
            <UiToolButton icon="edit" :label="t('编辑')" :disabled="busy||!canEditRow||!canWrite" @click="openEdit"/>
            <UiToolButton icon="filter" :label="t('查询条件')" :aria-expanded="showMongoFilters" :active="filtersActive||showMongoFilters" :class="{'active-filter':filtersActive||showMongoFilters}" @click="showMongoFilters=!showMongoFilters"/>
          </div>
          <span class="ui-tool-separator" aria-hidden="true"></span>
          <UiToolMenu icon="view" :label="t('浏览')" :items="browseToolbarActions" @select="runWorkbenchAction"/>
          <UiToolMenu icon="import" :label="t('导入')" :items="importToolbarActions" @select="runWorkbenchAction"/>
        </template>
        <UiToolMenu icon="export" :label="t('导出')" :items="exportToolbarActions" @select="runWorkbenchAction"/>
        <template v-if="tab==='data'&&!isRedis">
          <span class="ui-tool-separator" aria-hidden="true"></span>
          <UiToolMenu icon="analytics" :label="t('数据工具')" :items="dataToolbarActions" @select="runWorkbenchAction"/>
          <span v-if="continuous" class="workbench-mode-badge"><UiIcon name="link"/>{{t('连续浏览')}}</span>
        </template>
      </div>
      <section v-if="tab === 'data' && !isRedis && showMongoFilters" class="browse-filter-panel">
        <header class="filter-panel-header"><span>{{ t('查询条件') }}</span><div v-if="isMongo||isMysql" class="filter-mode-switch"><button type="button" :class="{ active: filterMode === 'builder' }" @click="filterMode = 'builder'">{{ t('创建工具') }}</button><button v-if="!nativeSqlInsert" type="button" :class="{ active: filterMode === 'text' }" @click="filterMode = 'text'">{{ t(isMysql?'SQL 条件':'文本') }}</button></div></header>
        <div v-if="filterError" class="inline-message error" role="alert">{{ localize(filterError) }}</div><p v-if="mongoFindRecovery.error.value" class="compact-help">{{ t(mongoFindRecovery.error.value) }}</p><div v-if="mongoFindRecovery.available.value" class="recovery-banner"><span>{{ t('发现未恢复的查询草稿') }}</span><button class="btn secondary small" @click="mongoFindRecovery.restore">{{ t('恢复草稿') }}</button><button class="btn secondary small" @click="mongoFindRecovery.dismiss">{{ t('放弃草稿') }}</button></div>
        <VisualQueryBuilder v-if="filterMode === 'builder'" v-model="visualFilter" :kind="isMysql ? 'mysql' : 'mongodb'" :key="node?.id" :fields="browseFields" :suggestions="field => filterSuggestions(result, field, isMongo)" :disabled="busy || !hasEntity" @apply="applyVisualFilter" @reset="resetBrowseFilter" />
        <div v-else-if="isMysql" class="sql-browse-filter">
          <div class="sql-browse-filter-fields"><label>{{t('SQL 条件')}}<textarea v-model="sqlWhere" :aria-label="t('SQL 条件')" placeholder="id >= 100 AND (name LIKE ? OR status IS NULL)" rows="3" spellcheck="false" :disabled="busy"/></label><label>{{t('SQL 参数 JSON 数组')}}<textarea v-model="sqlWhereParameters" :aria-label="t('SQL 参数 JSON 数组')" placeholder='["A%"]' rows="3" spellcheck="false" :disabled="busy"/></label></div>
          <div class="sql-browse-filter-actions"><span class="muted-text">{{t('仅输入 WHERE 后的条件；支持括号、常用比较、IN、BETWEEN、LIKE、NULL 和常用函数。排序使用列标题菜单。')}}</span><button class="btn primary" :disabled="busy||!hasEntity" @click="applyTextFilter">{{t('查询')}}</button><button class="btn secondary" :disabled="busy||!hasEntity" @click="resetBrowseFilter">{{t('重置筛选')}}</button></div>
        </div>
        <div v-else class="mongo-filters"><label>Filter<textarea v-model="filter" rows="3" spellcheck="false" /></label><label>Projection<textarea v-model="projection" rows="3" spellcheck="false" /></label><label>Sort<textarea v-model="sort" rows="3" spellcheck="false" /></label><button class="btn primary" :disabled="busy || !hasEntity" @click="applyTextFilter">{{ t('查询') }}</button><button class="btn secondary" :disabled="busy || !hasEntity" @click="resetBrowseFilter">{{ t('重置筛选') }}</button></div>
      </section>
      <div v-if="columnDraft" class="editor-toolbar grid-batch-editor"><strong>{{ columnDraft.field }}</strong><span class="muted-text">{{ t('当前页') }} · {{ result?.rows.length||0 }} {{ t('条记录') }}</span><input :value="columnDraft.text" :aria-label="t('整列修改值')" spellcheck="false" @input="columnDraft.text=($event.target as HTMLInputElement).value;columnDraft.changed=true" @keydown.enter.prevent.stop="stageColumn" @keydown.esc.prevent.stop="columnDraft=undefined;error=''" /><button class="btn secondary small" @click="stageColumn">{{ t('暂存修改') }}</button></div>
      <BrowseRecordView v-if="result && tab === 'data' && !isRedis && browseView !== 'grid'" :result="result" :selected="selectedRow" :mongo="isMongo" :mode="browseView" :offset="offset" @select="selectedRow = $event" @open="viewMongoDocument" @field="openField" @edit-tree="editMongoTree" />
      <template v-else-if="result"><div v-if="sqlInsertFields&&isMongo" class="editor-toolbar"><input v-model="mongoInsertName" :aria-label="t('字段名称')" :placeholder="t('字段名称')" :disabled="busy||!canWrite||gridUncertain" @keydown.enter.prevent="addMongoInsertField"/><button class="btn secondary small" :disabled="busy||!canWrite||gridUncertain||!mongoInsertName.trim()" @click="addMongoInsertField">{{t('新增字段')}}</button><span class="muted-text">{{t('未设置的字段不会写入文档')}}</span></div><ResultGrid :insert-fields="sqlInsertFields" :mongo-insert="isMongo&&!!sqlInsertFields" @insert-type="setMongoInsertType" :cell-menu="tab==='data'&&(scalarInlineInsert||isMongo)" :cell-menu-can="canGridMenu" @cell-menu-action="gridContextAction" :insert-busy="busy||!canWrite||gridUncertain" @insert-value="setInsertValue" @insert-mode="setInsertMode" @insert-save="saveSqlInsert" @insert-cancel="discardSqlInsert" :selectable="gridDeleteEligible" :checkable="gridDeleteCanSelect" :check-limit="GRID_DELETE_LIMIT" :checked="checked" @check="toggleGridDeleteRow" @check-all="toggleGridDeletePage" :workspace-tools="tab==='data'&&!isRedis" :layout-scope="tab==='data'?gridLayoutScope:undefined" :layout-value="gridLayout" :column-details="columnDetails" :export-selection="tab==='data'&&!gridDirty" @export-rows="exportRows" :exact-cell="exactCell" :marked-cell-text="tab==='data'&&!gridDirty?markedCellText:undefined" :can-undo-draft="!!draftJournal.undo.length&&!inlineCell&&!columnDraft&&!gridUncertain" :can-redo-draft="!!draftJournal.redo.length&&!inlineCell&&!columnDraft&&!gridUncertain" @undo-draft="moveDraft('undo')" @redo-draft="moveDraft('redo')" :editable-cell-text="gridEditingEnabled?(row,field)=>spec(row,field)?.text:undefined" @layout-change="rememberGridLayout" @stage-cells="stageCells" @cell-view="openField" :columns="insertColumns" :rows="result.rows" :column-types="isMysql ? result.columnTypes : undefined" :relational-kind="session.kind==='mongodb'||session.kind==='redis'||session.kind==='sqlite'?undefined:session.kind" :sqlite-types="result.sqliteTypes" :null-cells="result.nullCells" :redis-row-types="isRedis ? result.redisRowTypes : undefined" :selected="selectedRow" :offset="offset" :bson-types="isMongo ? result.bsonTypes : undefined"  :documents="isMongo ? result.documents : undefined" :document-menu="isMongo && !!result.documents?.length && !busy" :can-edit-document="isMongo && tab === 'data' && editableRows && canWrite && !busy" :can-add-document="isMongo && tab === 'data' && hasEntity && canWrite && !busy" :can-filter-document="isMongo && tab === 'data' && hasEntity && !busy" :active="active!==false" :action-columns="columnActionFields" :column-sort="tab==='data'?activeSortRules:[]" @column-action="handleColumnAction" :inline-cell="inlineCell" :inline-drafts="previewDraftMap"   :foreign-fields="foreignFields" :binary-cells="result.binaryCells" :binary-drafts="binaryDrafts" :special-cell="specialCell" @special-cell-view="openSpecialCell" @insert-editor="openInsertField" :can-inline-edit="canInlineEdit" :can-edit-column="canEditColumn" @inline-begin="beginInline" @inline-input="text=>{if(inlineCell)inlineCell.text=text}" @inline-finish="finishInline" @column-selected="selectGridColumn" @column-edit="beginColumn" @document-action="mongoContextAction" @document-edit="editMongoRow" @document-view="viewMongoDocument" @select="selectGridRow" @open="openResultRow" /></template>
      <div v-else class="empty-state"><span class="empty-icon">▤</span><strong>{{ hasEntity ? t('运行查询查看结果') : t('选择数据库中的表或集合') }}</strong><span>{{ isMysql ? t('可直接切换到 SQL 编辑器执行查询。') : t('使用左侧资源树选择目标。') }}</span></div>
      <div v-if="continuous" class="continuous-bar"><span>{{t('连续浏览为只读；已加载记录')}}, {{result?.rows.length||0}}</span><button class="btn secondary small" :disabled="busy||result?.nextOffset===undefined||result.nextOffset>1000000" @click="appendPage">{{t('加载更多')}}</button><span v-if="appendError" class="inline-message error">{{localize(appendError)}}</span></div>
      <footer v-if="tab === 'data' && !isRedis" class="result-footer browse-footer">
        <div class="browse-record-actions">
          <button class="browse-icon" type="button" :title="t('新增')" :aria-label="t('新增')" :disabled="busy || !hasEntity || !canInsertRecord || gridDirty || gridUncertain || !!edit" @click="openInsert"><UiIcon name="add"/></button>
          <button class="browse-icon" type="button" :title="t('删除')" :aria-label="t('删除')" :disabled="busy || !canEditRow || !canWrite || !!sqlInsertFields" @click="deleteRow"><UiIcon name="remove"/></button>
          <button class="browse-icon grid-save" type="button" :aria-label="t('保存表格修改')" :title="t('保存表格修改')" :disabled="busy||!scopeHasEdits||!canWrite||gridUncertain" @click="saveGridScope()"><UiIcon name="check"/></button>
          <button class="browse-icon grid-discard" type="button" :aria-label="t('取消表格修改')" :title="t('取消表格修改')" :disabled="busy||!scopeCanDiscard" @click="discardGridScope"><UiIcon name="close"/></button>
          <UiToolMenu v-if="recordToolbarActions.length" class="record-tools-menu" icon="more" compact :label="t('记录操作')" :items="recordToolbarActions" @select="runWorkbenchAction"/>
          <UiToolButton v-if="pendingGridCount>0" icon="check" variant="primary" :label="t('保存全部修改')" :disabled="busy||!gridCanWrite" @click="saveGridScope(true)"/><UiToolButton v-if="pendingGridCount>0||gridDrafts.length>0||gridUncertain" icon="undo" :label="t('取消全部修改')" :disabled="busy" @click="discardAllGrid"/>
          <button class="browse-icon" type="button" :title="t('刷新')" :aria-label="t('刷新')" :disabled="busy || !hasEntity" @click="loadData(offset)"><UiIcon name="refresh"/></button>
          <button class="browse-icon" type="button" :title="t('取消并断开')" :aria-label="t('取消并断开')" :disabled="!busy" @click="cancel"><UiIcon name="stop"/></button>
        </div>
        <span v-if="sqlInsertFields||pendingGridCount>0" class="grid-pending-indicator" role="status" :title="t('待保存修改')">{{ t('待保存修改') }} · {{ sqlInsertFields?1:pendingGridCount }}<template v-if="sqlInsertFields"> · {{t('新增记录')}}</template><template v-else-if="gridScope.kind==='column'"> · {{ gridScope.field }}</template></span>
        <span v-if="isMongo && mongoQuery" class="mongo-query-summary" dir="ltr" :title="mongoQuery">{{ mongoQuery }}</span><span v-else-if="isMysql && sqlQuerySummary" class="mongo-query-summary" dir="ltr" :title="sqlQuerySummary + (sqlQueryParameters.length ? '\n' + JSON.stringify(sqlQueryParameters) : '')">{{ sqlQuerySummary }}</span><span v-else class="toolbar-spacer"></span>
        <span class="browse-count">{{ result?.rows.length || 0 }} {{ t('条记录') }}<template v-if="totalRows"> / {{ countLimited ? '≥' : '' }}{{ totalRows }}</template></span>
        <div class="browse-page-buttons">
          <button class="browse-icon" type="button" :aria-label="t('首页')" :title="t('首页')" :disabled="busy || offset === 0" @click="loadData(0)"><UiIcon name="first"/></button>
          <button class="browse-icon" type="button" :aria-label="t('上一页')" :title="t('上一页')" :disabled="busy || offset === 0" @click="loadData(previousBrowseOffset)"><UiIcon name="chevron-left"/></button>
          <form class="browse-page-input" @submit.prevent="jumpPage"><input v-model.number="pageInput" :aria-label="t('页码')" type="number" min="1" :max="Math.floor(1000000 / browsePageSize) + 1" :disabled="busy || !hasEntity" /></form>
          <button class="browse-icon" type="button" :aria-label="t('下一页')" :title="t('下一页')" :disabled="busy || result?.nextOffset === undefined || result.nextOffset > 1000000" @click="result?.nextOffset !== undefined && loadData(result.nextOffset)"><UiIcon name="chevron-right"/></button>
          <button class="browse-icon" type="button" :aria-label="t('末页')" :title="t('末页')" :disabled="busy || !hasEntity" @click="lastBrowsePage"><UiIcon name="last"/></button>
          <label class="inline-field browse-page-size" :title="t('每页')"><UiIcon name="settings"/><select :value="browsePageSize" :aria-label="t('每页')" :disabled="busy || !hasEntity" @change="changeBrowseSize"><option :value="100">100</option><option :value="200">200</option><option :value="500">500</option><option v-if="![100,200,500].includes(browsePageSize)" :value="browsePageSize">{{browsePageSize}}</option></select></label>
        </div>
        <form class="browse-page-input custom-page-size" @submit.prevent="loadData(0,appliedMongo,appliedMysql,customSize)"><input v-model.number="customSize" type="number" min="1" max="500" :title="t('自定义每页数量')" :aria-label="t('自定义每页数量')" :disabled="busy"/><button class="browse-icon" :disabled="busy||!Number.isInteger(customSize)||customSize<1||customSize>500" :title="t('应用')" :aria-label="t('应用')"><UiIcon name="check"/></button></form>
        <div class="browse-view-buttons">
          <button class="browse-icon" type="button" :class="{ active: browseView === 'grid' }" :aria-label="t('表格视图')" :title="t('表格视图')" :aria-pressed="browseView === 'grid'" @click="changeBrowseView('grid')"><UiIcon name="grid"/></button>
          <button class="browse-icon" type="button" :class="{ active: browseView === 'record' }" :aria-label="t('记录视图')" :title="t('记录视图')" :aria-pressed="browseView === 'record'" @click="changeBrowseView('record')"><UiIcon name="view"/></button>
          <button class="browse-icon" type="button" :class="{ active: browseView === 'text' }" :aria-label="t('文本视图')" :title="t('文本视图')" :aria-pressed="browseView === 'text'" @click="changeBrowseView('text')"><UiIcon name="code"/></button>
        </div>
      </footer>
      <footer v-else class="result-footer"><span>{{ result?.rows.length || 0 }} {{ t('条记录') }}<span v-if="result?.durationMs !== undefined"> · {{ result.durationMs }} ms</span><span v-if="result?.truncated"> {{ t('· 已达到单页限制') }}</span></span><div class="result-page-controls"><button v-if="offset > 0 && tab === 'query'" class="btn secondary small" :disabled="busy" @click="runQuery(Math.max(0, offset - limit))">{{ t('← 上一页') }}</button><button v-if="result?.nextOffset !== undefined && tab === 'query'" class="btn secondary small" :disabled="busy" @click="runQuery(result.nextOffset)">{{ t('下一页 →') }}</button></div><span>{{ session.writable ? t('可写会话') : t('只读会话') }}</span></footer>
    </template>

    <Teleport to="body"><div v-if="gridDeleteReview&&active!==false" class="modal-backdrop" @keydown.esc.stop="closeGridDelete"><section class="dialog" role="dialog" aria-modal="true" :aria-label="t('批量删除记录')" style="width:min(900px,94vw)">
     <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{entityTitle()}}</span><h2>{{t('批量删除记录')}} · {{gridDeleteReview.selection.identities.length}}</h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="closeGridDelete">×</button></header>
     <div class="dialog-body" style="max-height:70vh;overflow:auto"><p class="inline-message error">{{t('仅删除明确选中的完整记录；逐行核对原始值。删除可能触发数据库约束或级联操作。')}}</p><p class="compact-help">{{t('事务表使用事务保护；非事务表和 MongoDB 逐条执行，失败后可能部分完成。')}}</p><p v-if="gridDeleteReview.error" class="inline-message error" role="alert">{{localize(gridDeleteReview.error)}}</p><p v-if="gridDeleteReview.attempted" class="compact-help">{{t('本次操作不会自动重试；关闭后刷新数据。')}}</p><div style="height:280px;overflow:auto"><ResultGrid :columns="gridDeleteReview.attempted?['identifier','status']:['identifier']" :rows="gridDeleteReview.selection.identities.map((identifier,i)=>({identifier,status:gridDeleteReview?.outcomes?.[i]?t(gridDeleteLabels[gridDeleteReview.outcomes[i]!]):''}))"/></div><p v-if="gridDeleteReview.report">{{t('已删除')}}: {{gridDeleteReview.report.completed}} / {{gridDeleteReview.report.total}} <template v-if="session.transaction"> · {{t('事务尚未提交')}}</template></p></div>
     <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="closeGridDelete">{{t(gridDeleteReview.attempted?'关闭':'取消')}}</button><button v-if="!gridDeleteReview.attempted" class="btn danger" :disabled="busy||!canWrite" @click="runGridDelete">{{t('审阅并删除')}}</button></footer></section></div></Teleport>
    <RecordLocator v-if="locatorOpen&&active!==false" :kind="session.kind" :database="entity.database" :entity="entity.entity" :keys="locatorKeys" :structure="structure" @locate="locateRecord" @close="locatorOpen=false"/>
    <Teleport to="body"><div v-if="redisBatchTtl&&active!==false" class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" :aria-label="t('批量 TTL')" style="width:min(820px,94vw)"><header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{entity.database}}</span><h2>{{t('批量 TTL')}} · {{redisBatchTtl.keys.length}}</h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="closeRedisBatchTtl">×</button></header>
      <div class="dialog-body" style="max-height:70vh;overflow:auto"><p class="compact-help">{{t('批量 TTL 按 Key 独立执行；失败后请核对，不是跨 Key 事务。')}}</p><template v-if="!redisBatchTtl.report"><label class="field">{{t('TTL（秒）')}}<input v-model="redisBatchTtl.seconds" :aria-label="t('批量 TTL 秒数')" :disabled="busy||redisBatchTtl.attempted" inputmode="numeric"/></label><p class="compact-help">{{t('TTL必须大于0或为-1（永久）')}}</p><label class="field">{{t('TTL 应用范围')}}<select v-model="redisBatchTtl.policy" :aria-label="t('TTL 应用范围')" :disabled="busy||redisBatchTtl.attempted"><option v-for="policy in redisTtlPolicies" :key="policy" :value="policy">{{t(redisPolicyLabels[policy])}}</option></select></label><pre style="white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;max-height:180px;overflow:auto">{{JSON.stringify(redisBatchTtl.keys,null,2)}}</pre></template>
      <template v-else><p>{{t('TTL 已更新')}}: {{redisBatchTtl.report.changed}} · {{t('未变化')}}: {{redisBatchTtl.report.unchanged}} · {{t('Key 不存在')}}: {{redisBatchTtl.report.missing}} · {{t('结果不确定')}}: {{redisBatchTtl.report.uncertain}} · {{t('未执行')}}: {{redisBatchTtl.report.notRun}}</p><p v-if="redisBatchTtl.report.uncertain||redisBatchTtl.report.notRun" class="inline-message error">{{t('REDIS_KEY_MANAGEMENT: 批量 TTL 未全部完成，请刷新核对')}}</p><div style="height:240px;overflow:auto"><ResultGrid :columns="['key','outcome']" :rows="redisBatchTtl.report.rows.map(row=>({key:row.key,outcome:t(redisOutcomeLabels[row.outcome])}))"/></div></template><p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p></div>
      <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="closeRedisBatchTtl">{{t(redisBatchTtl.attempted?'关闭':'取消')}}</button><button v-if="!redisBatchTtl.attempted" class="btn primary" :disabled="busy||!redisBatchRequest||!canWrite" @click="saveRedisBatchTtl">{{t('审阅并保存')}}</button></footer></section></div></Teleport>
    <RedisTopologyDialog v-if="redisTopologyOpen" :session="session" :active="active!==false" :masters="redisNodes" :initial-node="appliedRedisScan.node" @close="redisTopologyOpen=false" @busy-change="redisTopologyBusy=$event" @browse="browseRedisTopology"/>
    <RedisMemoryAnalysis v-if="redisMemoryScope" :session="session" :database="entity.database" :scope="redisMemoryScope" :active="active!==false" @close="redisMemoryScope=undefined" @busy-change="redisMemoryBusy=$event" @open="openRedisMemoryKey"/>
    <RedisKeyDesignerDialog v-if="redisDesigner" :active="active!==false" :session="session" :initial-key="redisDesigner.key" :initial-tab="redisDesigner.tab" @close="closeRedisDesigner" @session="emit('updateSession',$event)" @created="redisDesignerSaved" @changed="redisDesignerChanged=true" @busy-change="redisDesignerBusy=$event" @dirty-change="redisDesignerDirty=$event"/>
    <DataFileWizard v-if="fileWizard&&active!==false" :session="session" :database="entity.database" :entity="isRedis?'keyspace':entity.entity" :direction="fileWizard" :fields="isRedis?undefined:result?.columns" :filter="isMysql?appliedMysql:undefined" :mongo-filter="isMongo?appliedMongo.filter:undefined" :redis-pattern="isRedis?appliedRedisScan.pattern:undefined" :redis-selected-only="isRedis&&redisFilteredExport" :redis-keys="isRedis?checked.map(i=>result?.rows[i]?.key).filter((key):key is string=>typeof key==='string'):undefined" @close="fileWizard=undefined" @session="emit('updateSession',$event)" @completed="fileWizard==='import'&&(isRedis?scanRedis():loadData(0))"/>
    <BrowseProfilesDialog v-if="profileDialog&&active!==false" :session-id="session.id" :database="entity.database" :entity="entity.entity" :draft="currentProfile()" @apply="applyBrowseProfile" @close="profileDialog=false"/>
    <ForeignKeyPicker v-if="fkPicker&&active!==false" :references="fkPicker.references" :field="fkPicker.field" :run="runForeignLookup" :busy="busy" :can-select-reference="fkSelectable" @choose="chooseForeignKey" @close="fkPicker=undefined"/>
    <DataProfileDialog v-if="dataProfile&&active!==false" :result="dataProfile.result" :mongo="isMongo" :types="columnDetails" :initial-field="dataProfile.field" :offset="dataProfile.offset" :server-run="inlineSqlInsert||isMongo?runServerProfile:undefined" :busy="busy" @close="dataProfile=undefined"/>
    <GridHistoryDialog v-if="gridHistoryOpen&&active!==false" :entries="gridHistory" @clear="gridHistory=[]" @close="gridHistoryOpen=false"/>
    <MultiGenerationDialog v-if="multiGeneration&&active!==false" :session-id="session.id" :database="entity.database" :entity="entity.entity" :writable="canWrite&&!session.transaction" :busy="busy" :read-structure="readMultiStructure" :read-foreign="readMultiForeign" :submit="submitMultiGeneration" @close="refresh=>{multiGeneration=false;if(refresh)void loadData(offset)}"/>
    <DataGenerationDialog v-if="generator&&active!==false" :fields="generator.fields" :mongo="isMongo" :target="entityTitle()" :profile-scope="dataToolProfileScope" :references="fkReferences" :load-foreign="loadGenerationForeign" :busy="busy" :writable="canInsertRecord&&canImportRecords&&(isMongo||!!structure?.objectCapabilities?.import)" :uncertain="generator.uncertain" :error="generator.error" @save="saveGeneration" @close="closeGeneration"/>
    <DataMaskingDialog v-if="masking&&active!==false" :result="masking" :mongo="isMongo" :types="columnDetails" :target="entityTitle()" :profile-scope="dataToolProfileScope" :source-database="entity.database" :source-entity="entity.entity" :session-id="session.id" :source-connection-id="session.connectionId" :transfer="transferMasked" :writable="canWrite&&!session.transaction" @close="masking=undefined"/>
    <ClipboardAppendDialog v-if="clipboardAppend&&active!==false" :initial-text="clipboardAppend.initialText" :fields="clipboardAppend.fields" :visible-fields="clipboardAppend.visibleFields" :mongo="isMongo" :busy="busy" :uncertain="clipboardAppend.uncertain" :error="clipboardAppend.error" @save="saveClipboardAppend" @close="closeClipboardAppend"/>
    <GridInsertBatchDialog v-if="insertBatchDraft" :kind="session.kind" :target="entityTitle()" :initial="insertBatchDraft.initial" :template="insertBatchDraft.template" :keys="primaryKeys" :busy="busy" :active="active!==false" :submit="submitInsertBatch" @close="closeInsertBatch"/>
    <FieldValueDialog v-if="fieldDialog&&active!==false" v-bind="fieldDialogProps!" :mongo="isMongo" :database-kind="session.kind" @stage="stageField" @close="fieldDialog=undefined"/>
    <div v-if="documentView" class="modal-backdrop" @keydown.esc.stop="documentView = undefined">
      <section class="dialog document-dialog bson-view-dialog" role="dialog" aria-modal="true" :aria-label="t('查看文档')">
        <header class="dialog-header"><div><span class="eyebrow">{{ entityTitle() }}</span><h2>{{ t('查看文档') }}</h2></div><button class="icon-button" :aria-label="t('关闭弹窗')" @click="documentView = undefined">×</button></header>
        <nav class="subtabs"><button type="button" :class="{ active: documentViewMode === 'tree' }" @click="documentViewMode = 'tree'">{{ t('文档树') }}</button><button type="button" :class="{ active: documentViewMode === 'raw' }" @click="documentViewMode = 'raw'">{{ t('原始 EJSON') }}</button></nav>
        <BsonDocumentTree v-if="documentViewMode === 'tree'" :document="documentView.document" :metadata="documentView.metadata" />
        <pre v-else class="bson-raw-document" dir="ltr">{{ documentView.document }}</pre>
        <footer class="dialog-footer"><span class="toolbar-spacer"></span><button class="btn secondary" type="button" @click="documentView = undefined">{{ t('关闭') }}</button></footer>
      </section>
    </div>
    <Teleport to="body"><div v-if="bsonCellDialog" class="modal-backdrop" @keydown.esc.stop="bsonCellDialog=undefined"><section class="dialog" role="dialog" :aria-label="t('值类型')">
      <header class="dialog-header"><div><h2>{{bsonCellDialog.field}}</h2><span class="muted-text">{{bsonCellDialog.type}}</span></div><button class="icon-button" @click="bsonCellDialog=undefined">×</button></header>
      <div class="field" style="padding:12px"><label>{{t('字段值')}}</label><textarea v-model="bsonCellDialog.text" :aria-label="t('字段值')" rows="5" spellcheck="false"/><p v-if="bsonCellDialog.error" class="inline-message error">{{localize(bsonCellDialog.error)}}</p></div>
      <footer class="dialog-footer"><button class="btn secondary" @click="bsonCellDialog=undefined">{{t('取消')}}</button><button class="btn primary" @click="stageBsonCell">{{t('暂存修改')}}</button></footer>
    </section></div></Teleport>
    <div v-if="edit" class="modal-backdrop" @keydown.esc.stop="!busy && !validatingEdit && closeEdit()">
      <section :class="['dialog document-dialog', { 'mongo-edit-dialog': isMongo && edit.mode !== 'import' }]" role="dialog" aria-modal="true" aria-labelledby="edit-title">
        <header class="dialog-header"><div><span class="eyebrow">{{ entityTitle() }}</span><h2 id="edit-title">{{ edit.mode === 'update' ? t(isMongo ? '编辑文档' : '编辑记录') : edit.mode === 'import' ? t('导入预览') : t('新增记录') }}</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy || validatingEdit" @click="closeEdit">×</button></header>
        <div v-if="editError" class="inline-message error" role="alert">{{ localize(editError) }}</div>
        <div v-if="editNotice" class="inline-message notice" role="status">{{ t(editNotice) }}</div>
        <div v-if="isMongo && edit.mode !== 'import'" class="mongo-edit-mode"><span class="muted-text">{{ t(edit.syntax === 'typed' ? 'BSON 文档语法' : '原始 EJSON') }}</span><button v-if="edit.syntax === 'typed'" class="btn secondary small" type="button" :disabled="busy || validatingEdit" @click="useRawEjson">{{ t('原始 EJSON') }}</button><button class="btn secondary small" :disabled="busy||validatingEdit" @click="treeEdit?treeEdit=false:openTreeEditor()">{{t(treeEdit?'文本编辑器':'编辑文档树')}}</button><span class="toolbar-spacer"></span><span class="muted-text">{{ t(edit.mode === 'update' ? '修改时必须保留 _id' : '未指定 _id 时自动生成') }}</span></div>
        <p v-else class="compact-help">{{ isMysql ? t('JSON 字段值支持字符串、数字、布尔、null；BIGINT / DECIMAL 请使用字符串。省略自增字段可使用默认值。') : t('使用 Extended JSON 保留 ObjectId、Date、Decimal128 等 BSON 类型；修改时必须保留 _id。') }}</p>
        <div class="document-editor"><BsonTreeEditor v-if="isMongo&&treeEdit" v-model="edit.text" :readonly="!canWrite||busy||validatingEdit"/><CodeEditor v-else v-model="edit.text" :language="edit.syntax === 'typed' ? 'dbex-bson-document' : 'json'" :readonly="!canWrite || busy || validatingEdit" /></div>
        <footer class="dialog-footer"><button v-if="isMongo && edit.mode !== 'import'" class="btn secondary" type="button" :disabled="busy || validatingEdit" @click="validateEdit">{{ t(validatingEdit ? '处理中…' : '验证') }}</button><span v-if="isMongo && edit.mode !== 'import'" class="toolbar-spacer"></span><button class="btn secondary" :disabled="busy || validatingEdit" @click="closeEdit">{{ t('取消') }}</button><button class="btn primary" :disabled="busy || validatingEdit || !canWrite || !supportsRecordMutation(edit.mode)" @click="saveEdit">{{ t(isMongo && edit.mode === 'update' ? '更新' : isMongo && edit.mode === 'insert' ? '新增' : '审阅并保存') }}</button></footer>
      </section>
    </div>
    <Teleport to="body"><div v-if="indexStats&&active!==false" class="modal-backdrop" @keydown.esc.stop="indexStats=undefined"><section class="dialog mongo-index-dialog" style="width:min(1000px,94vw);height:min(680px,90vh);display:flex;flex-direction:column" role="dialog" aria-modal="true" :aria-label="t('索引使用统计')"><header class="dialog-header"><div><span class="eyebrow">{{indexStats.source}}</span><h2>{{t('索引使用统计')}}</h2></div><button class="icon-button" :aria-label="t('关闭')" @click="indexStats=undefined">×</button></header><p class="compact-help">{{t('统计来自服务器返回的各节点及起始时间，不代表索引永久使用次数。隐藏索引仍可能参与约束维护。')}}</p><p v-if="indexStatsTable?.incomplete" class="inline-message error">{{t('部分统计结果不完整。')}}</p><div style="flex:1;min-height:0;overflow:auto"><ResultGrid :columns="indexStatsTable?.columns||[]" :rows="indexStatsTable?.rows||[]"/></div><footer class="dialog-footer"><button class="btn secondary" :disabled="!indexStats.data.documents||indexStatsTable?.incomplete" @click="exportIndexStats">{{t('导出当前页 JSON')}}</button><button class="btn primary" @click="indexStats=undefined">{{t('关闭')}}</button></footer></section></div></Teleport>
    <MongoPipelineDesigner v-if="pipelineDesigner&&active!==false" :source="entityTitle()" :pipeline="pipelineDesigner.text" :busy="busy" :preview="previewPipeline" @apply="applyPipeline" @close="pipelineDesigner=undefined"/>
    <Teleport to="body"><div v-if="indexAlter&&active!==false" class="modal-backdrop"><section class="dialog" role="dialog" aria-modal="true" :aria-label="t('修改索引属性')">
     <header class="dialog-header"><div><span class="eyebrow">{{entityTitle()}} / {{indexAlter.name}}</span><h2>{{t('修改索引属性')}}</h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="indexAlter=undefined">×</button></header>
     <div class="dialog-body"><p class="compact-help">{{t('仅修改隐藏状态与已有 TTL；不会删除或重建索引。')}}</p><label class="checkbox-row"><input type="checkbox" v-model="indexAlter.newHidden" :disabled="busy"/>{{t('隐藏索引')}}</label><label v-if="indexAlter.ttl!==undefined" class="field">{{t('TTL（秒）')}}<input v-model="indexAlter.newTtl" type="text" inputmode="numeric" :disabled="busy" :aria-label="t('TTL（秒）')"/></label><p v-if="indexAlter.ttl!==undefined" class="inline-message error">{{t('TTL 索引会自动删除过期文档；请核对日期字段及过期时间。')}}</p><p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><pre v-if="indexAlterDelta" style="user-select:text;white-space:pre-wrap">{{JSON.stringify(indexAlterDelta,null,2)}}</pre></div>
     <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="indexAlter=undefined">{{t('取消')}}</button><button class="btn primary" :disabled="busy||!indexAlterDelta" @click="saveIndexAlter">{{t('审阅并保存')}}</button></footer>
    </section></div></Teleport>
    <div v-if="indexDialog&&active!==false" class="modal-backdrop">
      <section class="dialog mongo-index-dialog" role="dialog" aria-modal="true" aria-labelledby="index-title">
        <header class="dialog-header"><h2 id="index-title">{{ t('创建 MongoDB 索引') }}</h2><div class="index-dialog-actions"><button type="button" class="btn secondary small" :disabled="busy" :aria-expanded="indexHelpOpen" @click="indexHelpOpen=!indexHelpOpen"><span aria-hidden="true">ⓘ</span> {{ t('语法帮助') }}</button><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="indexDialog=false">×</button></div></header>
        <div v-if="error" class="inline-message error">{{ localize(error) }}</div>
        <div v-show="!indexHelpOpen" class="dialog-body index-edit-body">
          <nav class="subtabs"><button :class="{active:indexEditorMode==='visual'}" :disabled="busy" @click="switchIndexEditor('visual')">{{t('可视化索引设计')}}</button><button :class="{active:indexEditorMode==='json'}" :disabled="busy" @click="switchIndexEditor('json')">{{t('原始 EJSON')}}</button></nav>
          <MongoIndexForm v-if="indexEditorMode==='visual'" ref="indexForm" :keys="indexKeys" :options="indexOptions" :busy="busy" :fields="result?.columns"/>
          <template v-else>
          <label class="field field-wide">{{ t('索引字段 JSON') }}<textarea v-model="indexKeys" data-index-keys rows="4" :disabled="busy" spellcheck="false" dir="ltr" /></label>
          <label class="field field-wide">{{ t('索引选项') }} JSON<textarea v-model="indexOptions" data-index-options rows="4" :disabled="busy" spellcheck="false" dir="ltr" /></label>
          </template>
        </div>
        <div v-if="indexHelpOpen" class="dialog-body index-help-body"><MongoIndexHelp @apply="applyIndexExample" /></div>
        <footer class="dialog-footer"><button v-if="indexHelpOpen" class="btn primary" @click="indexHelpOpen=false">{{ t('返回') }}</button><template v-else><button class="btn secondary" :disabled="busy" @click="indexDialog=false">{{ t('取消') }}</button><button class="btn primary" :disabled="busy" @click="createIndex">{{ t('审阅并创建') }}</button></template></footer>
      </section>
    </div>
    <div v-if="historyOpen" class="modal-backdrop"><section class="dialog history-dialog" role="dialog" aria-modal="true" aria-labelledby="history-title"><header class="dialog-header"><h2 id="history-title">{{ t('查询历史与收藏') }}</h2><button class="icon-button" @click="historyOpen = false">×</button></header><div v-if="historyError" class="inline-message error">{{ localize(historyError) }}</div><div class="editor-toolbar"><input v-model="snippetName" :placeholder="t('当前编辑器内容的收藏名称')" /><button class="btn primary" @click="favorite()">{{ t('收藏当前内容') }}</button><label class="checkbox-row"><input v-model="historyOnlyFavorites" type="checkbox" /> {{ t('仅收藏') }}</label></div><div class="history-list"><article v-for="item in visibleSnippets" :key="item.id"><div><strong>{{ item.name }}</strong><small>{{ item.database || t('未指定数据库') }} · {{ new Date(item.updatedAt).toLocaleString(locale) }}</small><pre>{{ item.text.slice(0, 600) }}</pre></div><div class="history-actions"><button class="btn secondary small" @click="useSnippet(item)">{{ t('打开') }}</button><button class="btn secondary small" @click="favorite(item)">{{ item.favorite ? t('★ 已收藏') : t('☆ 收藏') }}</button><button class="btn danger-text small" @click="removeSnippet(item)">{{ t('删除') }}</button></div></article><div v-if="!visibleSnippets.length" class="empty-state">{{ t('暂无保存的查询') }}</div></div></section></div>
  </div><ObjectInspector v-if="props.active!==false && inspectorTab && !libraryKind && (hasEntity || isRedis && !!node || inspectorTab==='colors')" :kind="session.kind" :name="inspectorName || ''" :scope="inspectionKey" :database="node?.database" :connection="session.name" :tab="inspectorTab" :loading="inspectionLoading" :busy="busy" :inspection="inspection" :error="inspectionError" @change="openInspector" @close="closeGlobalInspector" @refresh="refreshInspection" /></div>
</template>

<style scoped>
.workbench{container-type:inline-size;container-name:db-workbench}
.workbench .workbench-header{min-height:40px;padding:5px 10px;gap:12px;border-bottom:1px solid var(--border-soft);background:var(--panel)}
.workbench .workbench-header .workbench-object-heading{display:flex;align-items:center;gap:9px;min-width:0;flex:1}
.workbench .workbench-object-heading h2{flex:0 1 auto;max-width:none;font-size:14px;font-weight:600;letter-spacing:-.12px}
.workbench-object-mark{width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;flex:none;border:1px solid var(--border-soft);border-radius:4px;background:color-mix(in srgb,var(--accent) 7%,var(--panel))}
.workbench-object-mark :deep(svg){width:18px;height:18px}
.workbench-object-context{max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:11px;padding-inline-start:9px;border-inline-start:1px solid var(--border)}
.header-tools{flex:none;gap:7px}
.workbench-readonly,.transaction-badge{display:inline-flex;align-items:center;gap:5px;font-size:11px;white-space:nowrap}
.workbench-readonly{color:var(--muted)}
.transaction-badge{padding:4px 6px;border:1px solid color-mix(in srgb,var(--warning) 25%,transparent);border-radius:3px;background:color-mix(in srgb,var(--warning) 8%,var(--panel))}
.workbench-write-state{font-size:11px!important;min-height:27px!important;border:1px solid var(--border-soft)!important;color:var(--muted)!important}
.workbench-write-state.is-writable{color:var(--warning)!important;border-color:color-mix(in srgb,var(--warning) 35%,var(--border))!important;background:color-mix(in srgb,var(--warning) 7%,var(--panel))!important}
.workbench-tabs{display:flex;align-items:stretch;gap:8px;min-height:35px;padding:0 9px;background:var(--panel);border-bottom:1px solid var(--border)}
.workbench-view-tabs{display:flex;align-items:center;gap:3px;min-width:0;flex:1;overflow-x:auto;scrollbar-width:none}
.workbench-view-tab{height:35px;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 10px;border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--muted);font-size:12px;white-space:nowrap}
.workbench-view-tab:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 6%,transparent);color:var(--text)}
.workbench-view-tab.active{border-bottom-color:var(--accent);color:var(--accent);font-weight:600;background:color-mix(in srgb,var(--accent) 4%,transparent)}
.workbench-inspector-tabs{display:flex;align-items:center;gap:3px;flex:none;padding-inline-start:7px;border-inline-start:1px solid var(--border-soft);margin-block:4px}
.workbench-inspector-tabs :deep(.ui-tool-button){min-height:25px;width:27px;min-width:27px;padding:4px}
.editor-toolbar.ui-toolbar{padding:5px 9px;gap:4px;min-height:38px;background:var(--toolbar-bg);border-bottom:1px solid var(--border-soft)}
.browser-top-toolbar{flex-wrap:nowrap;overflow:visible}
.browser-top-toolbar :deep(.ui-tool-button){white-space:nowrap;min-width:28px}
.browser-top-toolbar .ui-tool-group{flex:none}
.browser-top-toolbar .ui-tool-separator{margin-inline:3px}
.workbench-mode-badge{display:inline-flex;align-items:center;gap:4px;flex:none;font-size:10px;color:var(--accent);padding:3px 5px;white-space:nowrap;margin-inline-start:auto}
.workbench-mode-badge :deep(svg){width:13px;height:13px}
.query-action-toolbar,.aggregation-action-toolbar,.structure-action-toolbar{flex-wrap:nowrap;overflow:visible}
.workbench-toolbar-note{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.structure-action-toolbar .workbench-toolbar-note{margin-inline-start:auto}
.transaction-tools{border-inline-start:1px solid var(--border-soft);padding-inline-start:5px}
.redis-browser-toolbar{display:flex;flex-direction:column;align-items:stretch;gap:5px!important}
.redis-scan-fields{display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap}
.redis-scan-fields input{flex:1 1 150px;min-width:100px}
.redis-scan-fields select{min-width:95px;max-width:150px;flex:0 1 auto}
.redis-key-tools{display:flex;align-items:center;gap:3px}
.browse-footer{padding:4px 7px;gap:5px;align-items:center;background:var(--toolbar-bg);border-top:1px solid var(--border-soft)}
.browse-record-actions{display:flex;align-items:center;flex-wrap:nowrap;flex:none;gap:2px}
.record-tools-menu{display:inline-flex;margin-inline:2px}
.record-tools-menu :deep(.ui-tool-button){width:25px;min-width:25px;min-height:25px;padding:4px}
.browse-icon{border-radius:3px}
.browse-icon :deep(svg){width:16px;height:16px}
.browse-icon.grid-save:not(:disabled){color:var(--accent);background:color-mix(in srgb,var(--accent) 9%,transparent)}
.browse-page-buttons{display:flex;align-items:center;gap:2px;flex:none}
.browse-page-input input{width:46px;min-width:0;border-radius:3px;font-variant-numeric:tabular-nums}
.browse-page-input input::-webkit-inner-spin-button,.browse-page-input input::-webkit-outer-spin-button{appearance:none;margin:0}
.custom-page-size{display:flex;align-items:center;gap:1px;border-inline-start:1px solid var(--border-soft);padding-inline-start:5px;flex:none}
.custom-page-size input{width:39px}
.browse-page-size{gap:3px}
.browse-page-size :deep(svg){width:13px;height:13px;color:var(--muted)}
.browse-count{font-variant-numeric:tabular-nums;color:var(--muted)}
.browse-view-buttons{display:flex;align-items:center;flex:none;border-inline-start:1px solid var(--border-soft);padding-inline-start:4px}
:root[data-density=compact] .workbench .workbench-header{min-height:35px;padding-block:3px}
:root[data-density=compact] .workbench-tabs{min-height:31px}
:root[data-density=compact] .workbench-view-tab{height:31px}
:root[data-density=compact] .workbench-inspector-tabs{margin-block:3px}
:root[data-density=compact] .editor-toolbar.ui-toolbar{padding-block:3px;min-height:32px}
@container db-workbench (max-width:900px){
 .workbench-primary-tools :deep(.ui-tool-label){display:none}
 .structure-action-toolbar :deep(.ui-tool-label){display:none}
 .structure-action-toolbar .workbench-toolbar-note{font-size:10px}
}
@container db-workbench (max-width:650px){
 .workbench-object-context{display:none}
 .workbench-tabs{padding-inline:5px;gap:3px}
 .workbench-view-tabs{gap:0}
 .workbench-view-tab{padding-inline:7px;font-size:11px;gap:4px}
 .workbench-view-tab :deep(svg){width:14px;height:14px}
 .workbench-inspector-tabs{gap:1px;padding-inline-start:4px}
 .workbench-inspector-tabs :deep(.ui-tool-button){width:24px;min-width:24px}
 .browser-top-toolbar :deep(.ui-tool-label),.aggregation-action-toolbar :deep(.ui-tool-label){display:none}
 .query-action-toolbar .ui-tool-default :deep(.ui-tool-label){display:none}
 .workbench-mode-badge{font-size:0;gap:0;padding-inline:3px}
 .workbench-mode-badge :deep(svg){width:14px;height:14px}
 .browse-footer .mongo-query-summary{display:none}
 .browse-record-actions{flex-basis:100%}
 .browse-footer{column-gap:4px;row-gap:3px}
 .browse-footer .browse-count{margin-inline-end:auto}
}
@container db-workbench (max-width:430px){
 .editor-toolbar.browser-top-toolbar{padding-inline:5px;gap:3px}
 .browser-top-toolbar :deep(.ui-menu-trigger){padding-inline:5px}
 .workbench .workbench-header{gap:6px;padding-inline:7px}
 .workbench .workbench-header .workbench-object-heading{gap:6px}
 .workbench-object-mark{width:24px;height:24px}
 .workbench .workbench-object-heading h2{font-size:12px}
 .workbench-write-state{padding-inline:5px!important}
 .workbench-view-tab{padding-inline:6px}
 .workbench-view-tab :deep(svg){display:none}
 .query-action-toolbar :deep(.ui-tool-label){display:none}
 .aggregation-action-toolbar .workbench-toolbar-note{display:none}
 .redis-key-tools :deep(.ui-tool-label){display:none}
}
</style>
