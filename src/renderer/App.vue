<script setup lang="ts">
import {displayOperationError} from "../shared/confirmation-cancel"
import {migrationUiMode} from './migration-ui'
import { databaseCapabilities } from '../shared/database-capabilities'
import { t, localize } from './i18n'
import brandLogo from '../../build/icon-brand.png'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import ConnectionDialog from './ConnectionDialog.vue'
import ConnectionSidebar from './components/ConnectionSidebar.vue'
import {navigationRows,navigationPath,buildTableElements,tableElementsSupported,type TableElements,type TableElement} from '../shared/navigation-tree'
import DatabaseIcon from './components/DatabaseIcon.vue'
import UiIcon from './components/UiIcon.vue'
import './workspace-toolbar.css'
import ConnectionResourceTree from './components/ConnectionResourceTree.vue'
import { colorStyle } from '../shared/connection-appearance'
import DatabaseWorkbench from './DatabaseWorkbench.vue'
import ObjectList from './components/ObjectList.vue'
import ObjectBatchDialog from './components/ObjectBatchDialog.vue'
import {canBatchObject,type ObjectBatchMode,type ObjectBatchResult} from '../shared/object-batch'
import {objectIdentity,organizationScope} from '../shared/catalog-organization'
import CatalogInspector from './components/CatalogInspector.vue'
import ObjectActionDialog from './components/ObjectActionDialog.vue'
import type {ObjectActionMode} from './components/ObjectActionDialog.vue'
import {objectMenu,batchObjectMenu,batchOpenSupported,batchMenuModes,type ObjectMenuAction} from '../shared/object-menu'
import {nativeToolTasks,type NativeToolTask} from '../shared/preferences'
import {catalogInspection} from '../shared/catalog-inspection'
import {openGlobalInspector} from './inspector-preferences'
import SavedQueryEditor from './components/SavedQueryEditor.vue'
import ClickHouseWorkbench from './components/ClickHouseWorkbench.vue'
import MysqlAccountAdminDialog from './components/MysqlAccountAdminDialog.vue'
import MongoAccountAdminDialog from './components/MongoAccountAdminDialog.vue'
import RedisAclAdminDialog from './components/RedisAclAdminDialog.vue'
import ClickHouseAccountAdminDialog from './components/ClickHouseAccountAdminDialog.vue'
import {queryFolder,isQueryFolder,folderQueryMode,savedQueryNode,querySummary,type QueryMode,type QuerySummary} from '../shared/saved-query'
import {mysqlCategoryNodes,mysqlPhysicalCategory,mysqlProgramKind} from '../shared/mysql-catalog'
import {quoteSqlUi} from './sql-engine-ui'
import {isExtendedSql} from '../shared/extended-sql'
import {isMysqlFamily} from '../shared/relational-capabilities'
import ObjectTreeIcon from './components/ObjectTreeIcon.vue'
import { mongoCategory, mongoCategoryNodes } from '../shared/mongo-catalog'
import { protectedDatabase,canCreateObject,canDesignObject } from '../shared/database-admin'
import PreferencesDialog from './components/PreferencesDialog.vue'
import {workspaceStorageKey,PRIMARY_WORKSPACE} from '../shared/workspace-windows'
import { normalizeWorkspace, mergePendingWorkspace,forgetWorkspaceConnection,workspacePosition, categoryForNode, matchWorkspaceNode, validWorkbenchTab, type WorkspacePosition,type WorkspaceSnapshot, type WorkbenchTab } from '../shared/workspace-recovery'
import CommandPalette,{type PaletteEntry} from './components/CommandPalette.vue'
import {orderedTabs,togglePinned,moveWorkspaceTab,closeTabRange,type TabCloseRange} from '../shared/workspace-tabs'
import {menuKeyboard} from './menu-keyboard'
import {matchesShortcut,bindingLabel,editingTarget,visibleModal} from './shortcuts'
import {shortcutActions,type ShortcutAction} from '../shared/shortcuts'
import { preferences, resolvedTheme,savePreferences } from './preferences'
import NativeToolDialog from './components/NativeToolDialog.vue'
import DatabaseMaintenanceDialog from './components/DatabaseMaintenanceDialog.vue'
import BackupCenterDialog from './components/BackupCenterDialog.vue'
import AutomationWorkspace from './components/AutomationWorkspace.vue'
import MigrationDialog from './components/MigrationDialog.vue'
import DataCompareDialog from './components/DataCompareDialog.vue'
import {compareSupported} from '../shared/data-compare'
import {migrationSupported,type MigrationMode} from '../shared/migration'
import NativeCliDialog from './components/NativeCliDialog.vue'
import ProgramDesignerDialog from './components/ProgramDesignerDialog.vue'
import MysqlEventDialog from './components/MysqlEventDialog.vue'
import MysqlRoutineDialog from './components/MysqlRoutineDialog.vue'
import DataSearchDialog from './components/DataSearchDialog.vue'
import SchemaModelDialog from './components/SchemaModelDialog.vue'
import type {TableChange} from '../shared/object-design'
import ServerActivityDialog from './components/ServerActivityDialog.vue'
import {programKinds,type ProgramKind} from '../shared/program-design'
import TableAlterDialog from './components/TableAlterDialog.vue'
import CollectionDesignerDialog from './components/CollectionDesignerDialog.vue'
import MongoViewDesignerDialog from './components/MongoViewDesignerDialog.vue'
import MongoGridFsWorkbench from './components/MongoGridFsWorkbench.vue'
import TableDesignerDialog from './components/TableDesignerDialog.vue'
import DatabaseActionsDialog from './components/DatabaseActionsDialog.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import { useConfirmation } from './composables/useConfirmation'
import type { ConnectionAppearancePatch, ConnectionDraft, ExplorerNode, SavedConnection, SessionInfo } from '../shared/types'

interface ObjectTab {node:ExplorerNode;initialText?:string;pinned?:boolean;tab?:WorkbenchTab;requestedTab?:WorkbenchTab;tabRequest?:number;busy?:boolean;dirty?:boolean;mounted?:boolean}
interface QueryEditorHandle {requestClose:()=>Promise<boolean>}
const queryEditors=new Map<string,QueryEditorHandle>()
const queryEditorKey=(id:string,tabId:string)=>JSON.stringify([id,tabId])
function registerQueryEditor(id:string,tabId:string,instance:unknown){
 const key=queryEditorKey(id,tabId)
 if(instance&&typeof (instance as QueryEditorHandle).requestClose==='function')queryEditors.set(key,instance as QueryEditorHandle)
 else queryEditors.delete(key)
}
interface ExplorerState { roots: ExplorerNode[]; children: Record<string, ExplorerNode[]>; expanded: string[]; tableElements?:Record<string,TableElements>; selected?: ExplorerNode; tab?:WorkbenchTab; busy: boolean; loading: Set<string>; tabs:ObjectTab[]; activeObject?:string; catalog?:ExplorerNode; catalogVisible:boolean; catalogSelection?:ExplorerNode;groupRequest?:{id:number;nodes:ExplorerNode[]}; catalogBusy?:boolean; pendingCatalogOpen?:{catalogId?:string;nodeIds:string[]}; catalogRevision?:number; baseBusy?:boolean; accountAdminBusy?:boolean; baseDirty?:boolean; externalQueryTasks?:Set<string>; baseTab?:WorkbenchTab }
const connections = ref<SavedConnection[]>([])
const sessions = ref<SessionInfo[]>([])
const explorers = reactive<Record<string, ExplorerState>>({})
const current = ref<string | null>(null)
const activeSession = computed(() => sessions.value.find(item => item.id === current.value))
const sidebarRef=ref<InstanceType<typeof ConnectionSidebar>>()
const located=ref<{sessionId:string;id:string}>()
function resourceLabel(node:ExplorerNode){return node.kind==='sql-category'||node.kind==='mongo-category'||node.kind==='query-folder'||node.kind==='sql-program'&&!node.entity?t(node.label):node.label}
function resourceMatches(id:string,query:string,activeOnly:boolean){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 return !!state&&!!session&&navigationRows(state,query,activeOnly,resourceLabel,n=>expandable(n)||tableElementsSupported(session.kind,n),t).length>0
}
function collapseNavigation(){for(const state of Object.values(explorers))state.expanded=[];located.value=undefined}
const canLocate=computed(()=>!!current.value&&!!explorers[current.value]&&!sessionBusy(explorers[current.value]))
function toggleTableSection(id:string,key:string){
 const state=explorers[id];if(!state||sessionBusy(state))return
 state.expanded=state.expanded.includes(key)?state.expanded.filter(x=>x!==key):[...state.expanded,key]
}
function invalidateTableElements(state:ExplorerState,database?:string,entity?:string){
 const tables=[...state.roots,...Object.values(state.children).flat()].filter(n=>n.kind==='table'&&(!database||n.database===database)&&(!entity||n.entity===entity))
 for(const node of tables){
  const elements=state.tableElements?.[node.id]
  if(elements){const ids=new Set([node.id,...elements.groups.map(g=>g.id)]);state.expanded=state.expanded.filter(id=>!ids.has(id));delete state.tableElements![node.id]}
 }
}
async function toggleNavigationBranch(id:string,node:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||busy.value||sessionBusy(state))return
 if(state.expanded.includes(node.id)){state.expanded=state.expanded.filter(x=>x!==node.id);return}
 if(tableElementsSupported(session.kind,node)){
  if(state.tableElements?.[node.id]){state.expanded.push(node.id);return}
  state.loading.add(node.id)
  try{
   const result=await window.dbex.execute(id,{action:session.kind==='clickhouse'?'clickhouse.tableDesign':'mysql.tableDesign',database:node.database!,entity:node.entity!})
   if(explorers[id]!==state)return
   if(!result.tableDesign)throw Error('OBJECT_DESIGN: 无法完整读取对象结构')
   const elements=buildTableElements(node,result.tableDesign)
   state.tableElements??={};state.tableElements[node.id]=elements
   state.expanded=[...new Set([...state.expanded,node.id,...elements.groups.filter(g=>g.section==='fields').map(g=>g.id)])]
  }catch(e){if(explorers[id]===state)error.value=messageOf(e)}
  finally{if(explorers[id]===state)state.loading.delete(node.id)}
  return
 }
 if(!expandable(node))return
 state.expanded.push(node.id);await loadCatalog(id,node)
}
async function locateActiveObject(){
 const id=current.value,session=activeSession.value,state=id?explorers[id]:undefined
 if(!id||!session||!state||busy.value||sessionBusy(state))return
 showSidebar();await nextTick()
 sidebarRef.value?.reveal(id)
 const active=state.tabs.find(item=>item.node.id===state.activeObject)?.node
 let target=active||state.catalogSelection||state.selected||state.catalog
 if(target?.kind==='saved-query'&&!target.queryId&&target.database&&session.kind!=='redis')target=actualQueryFolder(state,target.database,session.kind,target.queryMode||(session.kind==='mongodb'?'mongo-find':'sql'))
 if(target?.kind==='database-query'&&target.database)target=state.roots.find(n=>n.database===target!.database)||target
 let path=target?navigationPath(state,target):undefined
 if(!path&&target?.database){
  const root=state.roots.find(n=>n.database===target!.database)
  if(root){
   await loadCatalog(id,root)
   if(explorers[id]!==state||current.value!==id)return
   path=navigationPath(state,target)
   if(!path){
    const children=state.children[root.id]||[]
    let parent:ExplorerNode|undefined
    if(target.kind==='saved-query'&&target.queryMode)parent=children.find(n=>isQueryFolder(n)&&folderQueryMode(n)===target!.queryMode)
    else if(isMysqlFamily(session.kind))parent=children.find(n=>n.sqlCategory===mysqlPhysicalCategory(target!))
    else if(session.kind==='mongodb')parent=children.find(n=>n.category===categoryForNode({...target!,database:target!.database!}))
    if(parent){await loadCatalog(id,parent);if(explorers[id]!==state||current.value!==id)return;path=navigationPath(state,target)}
   }
  }
 }
 if(path){
  state.expanded=[...new Set([...state.expanded,...path.slice(0,-1).map(n=>n.id)])]
  located.value={sessionId:id,id:path.at(-1)!.id}
 }else if(target){notice.value=t('当前对象未出现在已加载目录中，请刷新资源树。');located.value=undefined}
 await nextTick()
 if(current.value!==id)return
 const tree=[...document.querySelectorAll<HTMLElement>('[data-resource-session]')].find(el=>el.dataset.resourceSession===id)
 const row=located.value?.sessionId===id&&[...(tree?.querySelectorAll<HTMLButtonElement>('[data-node-id]')||[])].find(el=>el.dataset.nodeId===located.value?.id)
 if(row){row.focus({preventScroll:true});row.scrollIntoView({block:'nearest'})}
 else if(session.connectionId){const header=[...document.querySelectorAll<HTMLElement>('[data-connection-id]')].find(el=>el.dataset.connectionId===session.connectionId);header?.focus({preventScroll:true});header?.scrollIntoView({block:'nearest'})}
}

function expandable(node:ExplorerNode) { return node.kind==='sql-category'&&node.sqlCategory!=='backups'||isQueryFolder(node)||node.kind==='database' || node.kind==='mongo-category' && !!mongoCategory(node.category)?.expandable }
type DatabaseMode='create'|'drop'|'search'|'import'|'export'|'schema'
const dbMenu=ref<{sessionId:string;node?:ExplorerNode;nodes?:ExplorerNode[];catalog?:boolean;x:number;y:number}>()
const dbMenuHost=ref<HTMLElement>()
let dbMenuOrigin:HTMLElement|undefined
const cliDialog=ref<{sessionId:string;database:string}>()
const cliSession=computed(()=>sessions.value.find(item=>item.id===cliDialog.value?.sessionId))
const compareDialog=ref<{sourceId?:string;database?:string;entity?:string}>()
function openDataCompare(session=activeSession.value,database?:string,entity?:string){
 if(!session||!compareSupported(session.kind)||!session.connectionId){compareDialog.value={};return}
 const selected=explorers[session.id]?.selected
 compareDialog.value={sourceId:session.connectionId,database:database||selected?.database||explorers[session.id]?.catalog?.database,entity:entity||(selected?.kind==='table'||selected?.kind==='collection'?selected.entity:undefined)}
}
const migrationDialog=ref<{mode:MigrationMode;sourceId?:string;database?:string;objects?:string[]}>()
function openMigration(mode:MigrationMode,session=activeSession.value,database?:string,objects?:string[]){
 if(session&&isExtendedSql(session.kind)&&mode==='schema')return
 if(!session||!migrationSupported(session.kind)||!session.connectionId){migrationDialog.value={mode};return}
 migrationDialog.value={mode:migrationUiMode(mode,session.kind),sourceId:session.connectionId,database:database||explorers[session.id]?.selected?.database||explorers[session.id]?.catalog?.database,objects}
}
const nativeDialog=ref<{sessionId:string;database:string;task?:NativeToolTask;entity?:string;returnToBackup?:boolean}>()
const nativeSession=computed(()=>sessions.value.find(item=>item.id===nativeDialog.value?.sessionId))
const backupDialog=ref<{sessionId:string;database?:string}>()
const automationOpen=ref(false)
const backupSession=computed(()=>sessions.value.find(s=>s.id===backupDialog.value?.sessionId))
function openBackupCenter(session=activeSession.value,database?:string){if(!session||isExtendedSql(session.kind)||busy.value||sessionBusy(explorers[session.id])||backupDialog.value||nativeDialog.value||maintenanceDialog.value||accountDialog.value)return;backupDialog.value={sessionId:session.id,database}}
function backupBusyChanged(value:boolean){const id=backupDialog.value?.sessionId;if(id&&explorers[id])explorers[id].accountAdminBusy=value}
function nativeBusyChanged(value:boolean){const id=nativeDialog.value?.sessionId;if(id&&explorers[id])explorers[id].accountAdminBusy=value}
function backupNative(database:string){const id=backupDialog.value?.sessionId;if(!id)return;backupDialog.value=undefined;nativeDialog.value={sessionId:id,database,returnToBackup:true}}
function closeNativeTool(){const previous=nativeDialog.value;nativeDialog.value=undefined;if(previous?.returnToBackup&&sessions.value.some(s=>s.id===previous.sessionId))backupDialog.value={sessionId:previous.sessionId,database:previous.database}}
function backupMaintenance(database:string){const id=backupDialog.value?.sessionId;if(!id)return;backupDialog.value=undefined;maintenanceDialog.value={sessionId:id,database}}
const maintenanceDialog=ref<{sessionId:string;database:string}>()
const maintenanceSession=computed(()=>sessions.value.find(item=>item.id===maintenanceDialog.value?.sessionId))
function maintenanceBusyChanged(value:boolean){const id=maintenanceDialog.value?.sessionId;if(id&&explorers[id])explorers[id].accountAdminBusy=value}
const accountDialog=ref<string>()
const accountInitialDatabase=ref<string>()
const accountSession=computed(()=>sessions.value.find(s=>s.id===accountDialog.value))
function openAccountAdmin(session=activeSession.value,database?:string){if(!session||!['mysql','mariadb','mongodb','redis','clickhouse'].includes(session.kind)||busy.value||sessionBusy(explorers[session.id])||accountDialog.value)return;accountInitialDatabase.value=database||undefined;accountDialog.value=session.id}
function accountBusyChanged(value:boolean){const id=accountDialog.value;if(id&&explorers[id])explorers[id].accountAdminBusy=value}
const dbDialog=ref<{sessionId:string;database:string;mode:DatabaseMode;entity?:string;afterSelect?:'structure'}>()
type AdvancedDialogKind='events'|'routines'|'search'|'activity'
const advancedDialog=ref<{kind:AdvancedDialogKind;sessionId:string;database?:string;entity?:string}>()
const advancedSession=computed(()=>sessions.value.find(s=>s.id===advancedDialog.value?.sessionId))
let advancedCatalogDirty=false
function openAdvanced(kind:AdvancedDialogKind,session=activeSession.value,database?:string,entity?:string){
 if(!session||isExtendedSql(session.kind)||session.transaction||busy.value||sessionBusy(explorers[session.id])||advancedDialog.value)return
 if((kind==='events'||kind==='routines')&&(!isMysqlFamily(session.kind)||!database)||kind==='search'&&session.kind==='redis'||kind==='activity'&&session.kind==='sqlite')return
 closeDbMenu();current.value=session.id;advancedCatalogDirty=false;advancedDialog.value={kind,sessionId:session.id,database,entity}
}
function advancedBusyChanged(value:boolean){
 const dialog=advancedDialog.value,id=dialog?.sessionId;if(id&&explorers[id])explorers[id].accountAdminBusy=value
 if(!value&&advancedCatalogDirty&&dialog){advancedCatalogDirty=false;void refreshAdvancedCatalog(dialog)}
}
async function refreshAdvancedCatalog(dialog:NonNullable<typeof advancedDialog.value>){
 const state=explorers[dialog.sessionId]
 if(!state||dialog.kind!=='events')return
 const folder=Object.values(state.children).flat().find(n=>n.database===dialog.database&&n.kind==='sql-category'&&n.sqlCategory==='events')
 if(folder&&state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)
}
function advancedChanged(){advancedCatalogDirty=true}
function advancedSearchSelected(node:ExplorerNode){
 const id=advancedDialog.value?.sessionId,state=id?explorers[id]:undefined
 if(!id||!state||sessionBusy(state))return
 advancedDialog.value=undefined;current.value=id;openObject(state,node)
}
const programDialog=ref<{sessionId:string;database:string;kind?:ProgramKind;entity?:string}>()
const programDialogSession=computed(()=>sessions.value.find(s=>s.id===programDialog.value?.sessionId))
function programBusyChanged(value:boolean){const id=programDialog.value?.sessionId;if(id&&explorers[id])explorers[id].accountAdminBusy=value}
const schemaModelDialog=ref<{sessionId?:string;database?:string;entities?:string[]}>()
const schemaModelSession=computed(()=>sessions.value.find(s=>s.id===schemaModelDialog.value?.sessionId))
function openSchemaModel(session=activeSession.value,database?:string,entities?:string[]){
 if(busy.value||schemaModelDialog.value||session&&sessionBusy(explorers[session.id]))return
 const supported=session&&['mysql','mariadb','sqlite'].includes(session.kind)
 closeDbMenu();schemaModelDialog.value={sessionId:supported?session.id:undefined,database:supported?database:undefined,entities:supported?entities:undefined}
}
function schemaModelBusyChanged(value:boolean){const id=schemaModelDialog.value?.sessionId;if(id&&explorers[id])explorers[id].accountAdminBusy=value}
function schemaModelNode(session:SessionInfo,node:ExplorerNode):ExplorerNode{
 const state=explorers[session.id]
 const existing=state?.tabs.map(t=>t.node).find(n=>n.kind==='table'&&n.database===node.database&&n.entity===node.entity)||Object.values(state?.children||{}).flat().find(n=>n.kind==='table'&&n.database===node.database&&n.entity===node.entity)
 return existing||{...node,id:session.kind==='sqlite'?JSON.stringify(['sqlite',node.database,node.entity]):'table:'+node.database+':'+node.entity}
}
function schemaModelSelected(input:ExplorerNode){
 const session=schemaModelSession.value,state=session?explorers[session.id]:undefined
 if(!session||!state||!input.database||!input.entity||sessionBusy(state))return
 const node=schemaModelNode(session,input)
 if(state.tabs.length>=12&&!state.tabs.some(t=>t.node.id===node.id)){error.value='最多打开 12 个对象标签页，请先关闭不使用的标签页。';return}
 schemaModelDialog.value=undefined;current.value=session.id
 openObject(state,node)
}
function schemaModelDesign(input:{node:ExplorerNode;changes:TableChange[];revision:string}){
 const session=schemaModelSession.value,state=session?explorers[session.id]:undefined
 if(!session||!state||sessionBusy(state)||session.transaction||!input.node.database||!input.node.entity)return
 const node=schemaModelNode(session,input.node)
 if(!canDesignObject(session.kind,node))return
 if(state.tabs.some(tab=>tab.node.database===node.database&&tab.node.entity===node.entity&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 schemaModelDialog.value=undefined;current.value=session.id
 tableDialog.value={sessionId:session.id,database:node.database!,entity:node.entity!,modelChanges:input.changes,modelRevision:input.revision}
}
function schemaModelSql(input:{database:string;sql:string}){
 const session=schemaModelSession.value,state=session?explorers[session.id]:undefined
 if(!session||!state||sessionBusy(state)||session.transaction||!input.database||!input.sql)return
 if(state.tabs.length>=12){error.value='最多打开 12 个对象标签页，请先关闭不使用的标签页。';return}
 const draftId=crypto.randomUUID(),node:ExplorerNode={id:'query-draft:'+draftId,draftId,kind:'saved-query',label:'模型变更 SQL',database:input.database,queryMode:'sql'}
 schemaModelDialog.value=undefined;current.value=session.id
 openObject(state,node,'query')
 const tab=state.tabs.find(t=>t.node.id===node.id)
 if(tab)tab.initialText=input.sql
}
const tableDialog=ref<{sessionId:string;database:string;entity?:string;section?:TableElement['section'];field?:string;modelChanges?:TableChange[];modelRevision?:string}>()
const tableDialogSession=computed(()=>sessions.value.find(s=>s.id===tableDialog.value?.sessionId))
const viewDialog=ref<{sessionId:string;database:string;mode:'create'|'edit'|'drop';entity?:string;source?:string}>()
const viewDialogSession=computed(()=>sessions.value.find(s=>s.id===viewDialog.value?.sessionId))
const objectBatchDialog=ref<{sessionId:string;database:string;nodes:ExplorerNode[];mode:ObjectBatchMode}>()
const objectBatchSession=computed(()=>sessions.value.find(s=>s.id===objectBatchDialog.value?.sessionId))
const objectDialog=ref<{sessionId:string;node:ExplorerNode;mode:ObjectActionMode}>()
const objectDialogSession=computed(()=>sessions.value.find(s=>s.id===objectDialog.value?.sessionId))
const dbDialogSession=computed(()=>sessions.value.find(item=>item.id===dbDialog.value?.sessionId))
const dbMenuSession=computed(()=>sessions.value.find(item=>item.id===dbMenu.value?.sessionId))
const isObjectMenu=computed(()=>!!dbMenu.value?.node&&dbMenu.value.node.kind!=='database')
const objectMenuItems=computed(()=>{
 const session=dbMenuSession.value,menu=dbMenu.value
 if(!session||!menu?.node||!isObjectMenu.value)return []
 const nodes=menu.nodes||[menu.node]
 const items=nodes.length>1?batchObjectMenu(session.kind,nodes,!!session.connectionId,session.transaction):objectMenu(session.kind,menu.node,!!session.connectionId,session.transaction)
 if(menu.catalog&&session.connectionId&&organizationScope(session.connectionId,session.kind,explorers[session.id]?.catalog)&&nodes.every(n=>!!objectIdentity(n)))items.push({action:'group-objects',label:'移动到对象分组',divider:true})
 return items
})
const busy = ref(false)
const error = ref('')
const notice = ref('')
const dialogOpen = ref(false)
const connectionDraft = ref<ConnectionDraft>()
const theme = computed(()=>resolvedTheme(preferences.value.theme))
const preferencesOpen=ref(false)
const workspaceId=window.dbex?.workspaceWindowId||PRIMARY_WORKSPACE
const workspaceKey=workspaceStorageKey(workspaceId)
async function newWorkspaceWindow(){await task(async()=>{await window.dbex.newWorkspaceWindow()})}
const paletteOpen=ref(false)
let paletteOrigin:HTMLElement|undefined
function openPalette(){paletteOrigin=document.activeElement instanceof HTMLElement?document.activeElement:undefined;paletteOpen.value=true}
function closePalette(restoreFocus=true){const origin=paletteOrigin;paletteOpen.value=false;paletteOrigin=undefined;if(restoreFocus)void nextTick(()=>{if(origin?.isConnected)origin.focus({preventScroll:true})})}
const paletteEntries=computed<PaletteEntry[]>(()=>{
 const commands:PaletteEntry[]=shortcutActions.filter(a=>a[3]==='workspace'&&a[0]!=='commandPalette').map(([id,label])=>({id:'command:'+id,label:t(label),group:t('命令'),shortcut:bindingLabel(id),disabled:!commandAvailable(id)}))
 const active=activeSession.value,state=active?explorers[active.id]:undefined
 const tabs:PaletteEntry[]=(state?.tabs||[]).map(item=>({id:'tab:'+item.node.id,label:objectTabTitle(item.node),detail:item.node.database,group:t('已打开对象'),disabled:!active||busy.value||sessionBusy(state)}))
 const connected:PaletteEntry[]=sessions.value.map(s=>({id:'session:'+s.id,label:s.name,detail:s.displayHost,group:t('连接'),disabled:busy.value}))
 return [...commands,...tabs,...connected]
})
function choosePalette(id:string){
 const entry=paletteEntries.value.find(x=>x.id===id)
 if(!entry||entry.disabled)return
 closePalette(false)
 if(id.startsWith('command:')){executeCommand(id.slice(8) as ShortcutAction);return}
 if(id.startsWith('session:')){const s=sessions.value.find(x=>x.id===id.slice(8));if(s)current.value=s.id;return}
 const sid=current.value,tab=sid?explorers[sid]?.tabs.find(x=>x.node.id===id.slice(4)):undefined
 if(sid&&tab)activateObject(sid,tab.node)
}

function activeDatabase(){const s=activeSession.value,state=s?explorers[s.id]:undefined;return state?.selected?.database||state?.catalog?.database||state?.roots[0]?.database}
function cycleObject(delta:number){const id=current.value,state=id?explorers[id]:undefined;if(!id||!state||sessionBusy(state)||!state.tabs.length)return;const i=state.tabs.findIndex(t=>t.node.id===state.activeObject),next=i<0?(delta>0?0:state.tabs.length-1):(i+delta+state.tabs.length)%state.tabs.length;activateObject(id,state.tabs[next]!.node)}
function cycleConnection(delta:number){const all=sessions.value;if(all.length<2)return;const index=all.findIndex(s=>s.id===current.value);current.value=all[(index+delta+all.length)%all.length]!.id}
function commandAvailable(action:ShortcutAction){
 const s=activeSession.value,state=s?explorers[s.id]:undefined,ready=!!s&&!sessionBusy(state)
 if(busy.value||!workspaceReady.value||tabBatchBusy.value)return false
 switch(action){
  case 'preferences':case 'newWindow':case 'newConnection':case 'commandPalette':case 'searchNavigation':case 'refresh':case 'toggleSidebar':return true
  case 'newQuery':return ready&&s!.kind!=='redis'&&!!activeDatabase()&&(state?.tabs.length??0)<12
  case 'nextObject':case 'previousObject':return ready&&!!state?.tabs.length
  case 'closeObject':return ready&&!!state?.activeObject&&!state.tabs.find(t=>t.node.id===state.activeObject)?.pinned
  case 'nextConnection':case 'previousConnection':return sessions.value.length>1
  case 'locate':return canLocate.value
  case 'backup':return ready&&!isExtendedSql(s!.kind)
  case 'accounts':return ready&&s!.kind!=='sqlite'&&!isExtendedSql(s!.kind)
  case 'events':case 'routines':return ready&&isMysqlFamily(s!.kind)&&!!activeDatabase()&&!s!.transaction
  case 'dataSearch':return ready&&s!.kind!=='redis'&&!isExtendedSql(s!.kind)&&!s!.transaction
  case 'serverActivity':return ready&&s!.kind!=='sqlite'&&!isExtendedSql(s!.kind)&&!s!.transaction
  case 'schemaModel':return !schemaModelDialog.value&&(!s||!sessionBusy(state))
  case 'maintenance':return ready&&!!activeDatabase()&&['mysql','mariadb','sqlite','mongodb'].includes(s!.kind)&&!s!.transaction&&!protectedDatabase(s!.kind,activeDatabase()!)
  case 'automation':return !automationOpen.value
  case 'structureSync':return !isExtendedSql(s?.kind)
  case 'dataTransfer':case 'dataCompare':return true
  case 'catalog':return ready&&s!.kind!=='redis'
  default:return false
 }
}
function executeCommand(action:ShortcutAction){
 if(!commandAvailable(action))return
 const s=activeSession.value,id=s?.id,state=id?explorers[id]:undefined
 closeDbMenu()
 switch(action){
  case 'preferences':preferencesOpen.value=true;break
  case 'newWindow':void newWorkspaceWindow();break
  case 'newConnection':newConnection();break
  case 'commandPalette':openPalette();break
  case 'searchNavigation':showSidebar();void nextTick(()=>sidebarRef.value?.focusSearch());break
  case 'newQuery':if(id)openQuery(id,activeDatabase());break
  case 'refresh':void refreshAllConnections();break
  case 'locate':void locateActiveObject();break
  case 'nextObject':cycleObject(1);break
  case 'previousObject':cycleObject(-1);break
  case 'nextConnection':cycleConnection(1);break
  case 'previousConnection':cycleConnection(-1);break
  case 'closeObject':if(id&&state?.activeObject)void closeObject(id,state.activeObject);break
  case 'backup':openBackupCenter(s,activeDatabase());break
  case 'automation':automationOpen.value=true;break
  case 'accounts':openAccountAdmin(s,activeDatabase());break
  case 'events':openAdvanced('events',s,activeDatabase());break
  case 'routines':openAdvanced('routines',s,activeDatabase());break
  case 'dataSearch':openAdvanced('search',s,activeDatabase());break
  case 'serverActivity':openAdvanced('activity',s);break
  case 'schemaModel':openSchemaModel(s,activeDatabase());break
  case 'maintenance':if(id&&activeDatabase())maintenanceDialog.value={sessionId:id,database:activeDatabase()!};break
  case 'structureSync':openMigration('schema');break
  case 'dataTransfer':openMigration('structure-data');break
  case 'dataCompare':openDataCompare();break
  case 'catalog':if(id)activateCatalog(id);break
  case 'toggleSidebar':toggleSidebar();break
 }
}
function settingsKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.repeat||visibleModal()||tabMenu.value||dbMenu.value||tabBatchBusy.value||[...document.querySelectorAll<HTMLElement>('[data-ui-tool-menu][role="menu"],.connection-context-menu')].some(menu=>menu.getClientRects().length>0&&getComputedStyle(menu).visibility!=='hidden'))return
 for(const [action,,,scope] of shortcutActions){
  if(scope!=='workspace'||!matchesShortcut(event,action))continue
  // Explicit command and settings shortcuts are usable from an editor;
  // navigation/closing/refresh must not steal an editable field's input.
  if(editingTarget(event)&&!['commandPalette','preferences','newWindow','newQuery','searchNavigation'].includes(action))return
  event.preventDefault();event.stopPropagation();executeCommand(action);return
 }
}
const sidebarWidth = ref(300)
const sidebarVisible=computed(()=>preferences.value.layout.sidebarVisible)
function showSidebar(){if(!sidebarVisible.value)savePreferences({...preferences.value,layout:{...preferences.value.layout,sidebarVisible:true}})}
function toggleSidebar(){savePreferences({...preferences.value,layout:{...preferences.value.layout,sidebarVisible:!sidebarVisible.value}})}
const activeScope=computed(()=>{const s=activeSession.value,state=s?explorers[s.id]:undefined,n=state?.selected;return [n?.database,n?.entity].filter(Boolean).join('.')})
const workspaceBusyCount=computed(()=>sessions.value.filter(s=>sessionBusy(explorers[s.id])).length)
const toolbarEntries=computed(()=>[
 ...(!isExtendedSql(activeSession.value?.kind)?[{id:'structureSync' as const,label:'结构同步',shortLabel:'同步',icon:'schema-sync',group:'data'}]:[]),
 {id:'dataTransfer' as const,label:'数据传输',shortLabel:'传输',icon:'transfer',group:'data'},
 {id:'dataCompare' as const,label:'数据比较',shortLabel:'比较',icon:'compare',group:'data'},
 {id:'schemaModel' as const,label:'数据库模型',shortLabel:'模型',icon:'model',group:'data'},
 {id:'automation' as const,label:'自动化中心',shortLabel:'自动化',icon:'history',group:'data'},
 ...(activeSession.value&&activeSession.value.kind!=='sqlite'&&!isExtendedSql(activeSession.value.kind)?[{id:'accounts' as const,label:'用户与权限',shortLabel:'用户',icon:'users',group:'admin'}]:[]),
 ...(activeSession.value&&activeSession.value.kind!=='redis'&&!isExtendedSql(activeSession.value.kind)?[{id:'dataSearch' as const,label:'搜索数据',shortLabel:'搜索',icon:'search',group:'admin'}]:[]),
 ...(activeSession.value&&activeSession.value.kind!=='sqlite'&&!isExtendedSql(activeSession.value.kind)?[{id:'serverActivity' as const,label:'会话监控',shortLabel:'监控',icon:'activity',group:'admin'}]:[]),
 ...(activeSession.value&&!isExtendedSql(activeSession.value.kind)?[{id:'backup' as const,label:'备份管理',shortLabel:'备份',icon:'backup',group:'admin'}]:[]),
 {id:'commandPalette' as const,label:'命令面板',shortLabel:'命令',icon:'command',group:'workspace'}
])
const toolbarGroups=computed(()=>[
 {id:'data',label:'数据工具'},
 {id:'admin',label:'数据库管理'},
 {id:'workspace',label:'工作区操作'}
].map(group=>({...group,entries:toolbarEntries.value.filter(entry=>entry.group===group.id)})).filter(group=>group.entries.length))
function toolbarKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)||!(event.currentTarget instanceof HTMLElement)||!(event.target instanceof HTMLButtonElement))return
 const toolbar=event.currentTarget,buttons=[...toolbar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter(button=>button.getClientRects().length>0)
 if(!buttons.length)return
 const index=buttons.indexOf(event.target),rtl=getComputedStyle(toolbar).direction==='rtl'
 const delta=(event.key==='ArrowRight'?1:-1)*(rtl?-1:1)
 const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+delta+buttons.length)%buttons.length
 event.preventDefault();event.stopPropagation();buttons[next]?.focus()
}
function workspaceTabKey(event:KeyboardEvent){
 if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
 const host=event.currentTarget as HTMLElement,target=event.target
 if(!(target instanceof HTMLButtonElement)||!target.matches('.session-tab>.tab,.object-tab-main,.object-list-tab'))return
 const buttons=[...host.querySelectorAll<HTMLButtonElement>('.session-tab>.tab:not(:disabled),.object-tab-main:not(:disabled),.object-list-tab:not(:disabled)')].filter(b=>b.getClientRects().length)
 const at=buttons.indexOf(target);if(at<0||!buttons.length)return
 const step=(event.key==='ArrowRight'?1:-1)*(getComputedStyle(host).direction==='rtl'?-1:1)
 const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+step+buttons.length)%buttons.length
 event.preventDefault();event.stopPropagation();const button=buttons[next]!
 button.focus({preventScroll:true})
 const bounds=host.getBoundingClientRect(),item=button.getBoundingClientRect()
 if(item.left<bounds.left)host.scrollLeft+=item.left-bounds.left
 else if(item.right>bounds.right)host.scrollLeft+=item.right-bounds.right
}
function restoreWorkspaceTabFocus(id:string){
 void nextTick(()=>{
  if(current.value!==id||visibleModal()||document.activeElement!==document.body)return
  const bar=[...document.querySelectorAll<HTMLElement>('.object-tabbar')].find(e=>e.getClientRects().length)
  bar?.querySelector<HTMLButtonElement>('.object-tab-main[aria-pressed=true]:not(:disabled),.object-list-tab[aria-pressed=true]:not(:disabled)')?.focus({preventScroll:true})
 })
}
const { confirmation, confirm, answer } = useConfirmation()
let stopResize: (() => void) | undefined
let restoringWorkspace=true
const workspaceReady=ref(false)
const pendingWorkspace=ref<WorkspaceSnapshot>(normalizeWorkspace({}))
function workspaceSnapshot(){
  const positions:Record<string,WorkspacePosition>=Object.create(null)
  const ids:string[]=[]
  for(const s of sessions.value){
    if(!s.connectionId||ids.includes(s.connectionId))continue
    ids.push(s.connectionId)
    const state=explorers[s.id]
    positions[s.connectionId]={...workspacePosition(state?.selected,state?.tab),tabs:state?.tabs.map(item=>workspacePosition(item.node,item.tab,!!item.pinned))}
  }
  return mergePendingWorkspace(normalizeWorkspace({ids,active:activeSession.value?.connectionId,positions}),pendingWorkspace.value)
}
function persistWorkspace(){if(restoringWorkspace)return;try{localStorage.setItem(workspaceKey,JSON.stringify(workspaceSnapshot()))}catch{}}
watch(workspaceSnapshot,persistWorkspace,{deep:true})
function ordinarySessionBusy(state?:ExplorerState){return !!state&&(state.busy||state.loading.size>0||!!state.baseBusy||!!state.accountAdminBusy||!!state.externalQueryTasks?.size||state.tabs.some(tab=>tab.busy))}
function sessionBusy(state?:ExplorerState){return ordinarySessionBusy(state)||!!state?.catalogBusy}
function catalogInspectorBlocked(id:string){return busy.value||ordinarySessionBusy(explorers[id])||!!explorers[id]?.pendingCatalogOpen||!!accountDialog.value||!!maintenanceDialog.value||!!backupDialog.value||!!dbDialog.value||!!nativeDialog.value||!!cliDialog.value||!!objectDialog.value||!!advancedDialog.value||!!schemaModelDialog.value||!!programDialog.value||!!tableDialog.value||!!viewDialog.value||!!migrationDialog.value||dbMenu.value?.sessionId===id}
function selectCatalogObject(id:string,node?:ExplorerNode){
 const state=explorers[id];if(!state)return
 // A new selection supersedes an open intent waiting on the old preview.
 if(state.catalogSelection?.id!==node?.id)state.pendingCatalogOpen=undefined
 state.catalogSelection=node
}
// Catalog inspection shares the session's serialized execution lane. Never
// bypass a real busy operation, cancel its connection, or issue parallel SQL.
// Opening is foreground intent: retain it while the read-only preview drains.
function queueCatalogOpen(id:string,nodes:ExplorerNode[]){
 const state=explorers[id]
 if(!state||!state.catalogVisible||current.value!==id||busy.value||ordinarySessionBusy(state)||visibleModal()||!nodes.length)return
 state.pendingCatalogOpen={catalogId:state.catalog?.id,nodeIds:nodes.map(n=>n.id)}
 drainCatalogOpen(id)
}
function drainCatalogOpen(id:string){
 const state=explorers[id],request=state?.pendingCatalogOpen
 if(!state||!request||state.catalogBusy)return
 state.pendingCatalogOpen=undefined
 if(!state.catalogVisible||current.value!==id||request.catalogId!==state.catalog?.id||busy.value||ordinarySessionBusy(state)||visibleModal())return
 const live=new Map(catalogNodes(state).map(n=>[n.id,n]))
 if(request.nodeIds.some(nodeId=>!live.has(nodeId)))return
 const nodes=request.nodeIds.map(nodeId=>live.get(nodeId)!)
 if(nodes.length>1)openCatalogBatch(id,nodes)
 else if(nodes[0])void toggleRoot(nodes[0],true,id)
}
function catalogInspectorBusyChanged(id:string,value:boolean){
 const state=explorers[id]
 if(!state)return
 state.catalogBusy=value
 if(!value)drainCatalogOpen(id)
}
function workbenchTabChanged(id:string,tab:WorkbenchTab,objectId?:string){
 const state=explorers[id];if(!state)return
 if(objectId){const item=state.tabs.find(x=>x.node.id===objectId);if(item)item.tab=tab;if(state.activeObject===objectId)state.tab=tab}
 else{state.baseTab=tab;if(!state.activeObject&&!state.catalogVisible)state.tab=tab}
}
function workbenchBusyChanged(id:string,value:boolean,objectId?:string){
 const state=explorers[id];if(!state)return
 if(objectId){const item=state.tabs.find(x=>x.node.id===objectId);if(item)item.busy=value}
 else state.baseBusy=value
}
function workbenchExternalQueryBusy(owner:string,objectId:string,target:string,value:boolean){
 const state=explorers[target];if(!state)return
 const key=JSON.stringify([owner,objectId])
 if(value){state.externalQueryTasks??=new Set();state.externalQueryTasks.add(key)}
 else state.externalQueryTasks?.delete(key)
}
function workbenchDirtyChanged(id:string,value:boolean,objectId?:string){const state=explorers[id];if(!state)return;if(!objectId){state.baseDirty=value;return}const item=state.tabs.find(x=>x.node.id===objectId);if(item)item.dirty=value}
function showCatalog(state:ExplorerState,node=state.catalog){
 state.pendingCatalogOpen=undefined
 if(state.catalog?.id!==node?.id)state.catalogSelection=undefined
 state.catalog=node;state.catalogVisible=true;state.activeObject=undefined;state.selected=node;state.tab='data'
}
function openObject(state:ExplorerState,node:ExplorerNode,tab?:WorkbenchTab,pinned=false){
 let item=state.tabs.find(x=>x.node.id===node.id||!!node.queryId&&x.node.queryId===node.queryId)
 if(!item){
   if(state.tabs.length>=12){error.value='最多打开 12 个对象标签页，请先关闭不使用的标签页。';return}
   state.tabs.push({node,tab,...(pinned?{pinned:true}:{}),mounted:!restoringWorkspace});item=state.tabs[state.tabs.length-1]!
 }
 if(pinned)item.pinned=true
 if(!restoringWorkspace)item.mounted=true
 state.activeObject=item.node.id;state.catalogVisible=false;state.selected=item.node;state.tab=item.tab||'data'
}
function openCatalogBatch(id:string,nodes:ExplorerNode[]){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||busy.value||sessionBusy(state)||!nodes.length||!nodes.every(batchOpenSupported))return
 const live=new Map(catalogNodes(state).map(n=>[n.id,n]))
 if(nodes.some(n=>!live.has(n.id)))return
 const existing=(node:ExplorerNode)=>state.tabs.some(x=>x.node.id===node.id||!!node.queryId&&node.queryId===x.node.queryId)
 const fresh=nodes.filter(n=>!existing(n))
 if(state.tabs.length+fresh.length>12){error.value='最多打开 12 个对象标签页，请先关闭不使用的标签页。';return}
 // Only mount/execute the final active object. Other selected tabs are lazy.
 for(const n of fresh)state.tabs.push({node:live.get(n.id)!,mounted:false})
 current.value=id;openObject(state,live.get(nodes.at(-1)!.id)!)
}
function activateObject(id:string,node:ExplorerNode){const state=explorers[id];if(!state||sessionBusy(state))return;openObject(state,node)}
function activateCatalog(id:string){const state=explorers[id];if(!state||sessionBusy(state))return;showCatalog(state);if(state.catalog)void loadCatalog(id,state.catalog)}
function catalogNodes(state?:ExplorerState):ExplorerNode[]{
 if(!state)return []
 if(!state.catalog)return state.roots
 const children=state.children[state.catalog.id]||[]
 if(state.catalog.kind==='database'&&children.some(n=>n.kind==='sql-category'))return children.filter(n=>n.sqlCategory==='tables'||n.sqlCategory==='views').flatMap(n=>state.children[n.id]||[])
 return children.filter(node=>state.catalog?.kind!=='database'||node.kind!=='query-folder')
}
function objectTabTitle(node:ExplorerNode){return node.kind==='sql-category'||node.kind==='mongo-category'||node.kind==='database-query'||node.kind==='query-folder'||node.kind==='saved-query'&&!node.queryId?t(node.label):node.label}
function objectTabTooltip(node:ExplorerNode,session:SessionInfo){return objectTabTitle(node)+(node.database?'@'+node.database:'')+' ('+session.name+')'}
async function mayCloseTab(id:string,state:ExplorerState,item:ObjectTab):Promise<boolean>{
 if(!item.dirty)return true
 if(item.node.kind!=='saved-query')return confirm({title:t('关闭'),message:t('关闭标签页将丢弃未保存的修改。'),danger:false,confirmLabel:t('关闭')})
 const editor=queryEditors.get(queryEditorKey(id,item.node.id))
 if(!editor)return false
 current.value=id;openObject(state,item.node,item.tab)
 await nextTick()
 return editor.requestClose()
}
async function closeObject(id:string,objectId:string){
 const state=explorers[id];if(!state||sessionBusy(state)||tabBatchBusy.value)return
 const index=state.tabs.findIndex(x=>x.node.id===objectId);if(index<0)return
 const item=state.tabs[index]!
 const focusOwned=!!(document.activeElement instanceof Element&&document.activeElement.closest('.object-tab')?.querySelector('.object-tab-main')?.getAttribute('data-object-tab-id')===objectId)
 if(item.pinned||!await mayCloseTab(id,state,item))return
 // Saving refreshes the query catalog asynchronously. That unrelated
 // refresh must not veto a successful Save & Close.
 if(explorers[id]!==state||!state.tabs.includes(item)||item.busy)return
 state.tabs=state.tabs.filter(x=>x.node.id!==objectId)
 if(state.activeObject===objectId){
   const next=state.tabs[Math.max(0,index-1)]
   if(next)openObject(state,next.node)
   else showCatalog(state)
 }
 if(focusOwned)restoreWorkspaceTabFocus(id)
}
const tabMenu=ref<{sessionId:string;objectId:string;x:number;y:number}>()
const tabMenuHost=ref<HTMLElement>()
let tabMenuOrigin:HTMLElement|undefined
const tabMenuState=computed(()=>tabMenu.value?explorers[tabMenu.value.sessionId]:undefined)
const tabMenuItem=computed(()=>tabMenuState.value?.tabs.find(t=>t.node.id===tabMenu.value?.objectId))
const tabMenuIndex=computed(()=>tabMenuState.value?.tabs.indexOf(tabMenuItem.value!)??-1)
const tabBatchBusy=ref(false)
function closeTabMenuOnResize(){closeTabMenu()}
function closeTabMenu(focus=false){const origin=tabMenuOrigin;tabMenu.value=undefined;tabMenuOrigin=undefined;if(focus)void nextTick(()=>{if(origin?.isConnected)origin.focus({preventScroll:true})})}
async function showTabMenu(event:MouseEvent|KeyboardEvent,id:string,objectId:string){
 const state=explorers[id]
 if(!state||busy.value||sessionBusy(state)||tabBatchBusy.value||visibleModal())return
 event.preventDefault();event.stopPropagation();closeDbMenu()
 tabMenuOrigin=event.currentTarget as HTMLElement
 const rect=tabMenuOrigin.getBoundingClientRect(),mouse='clientX'in event
 tabMenu.value={sessionId:id,objectId,x:mouse?event.clientX:rect.left,y:mouse?event.clientY:rect.bottom}
 await nextTick()
 if(tabMenu.value&&tabMenuHost.value){const r=tabMenuHost.value.getBoundingClientRect();tabMenu.value.x=Math.max(4,Math.min(tabMenu.value.x,window.innerWidth-r.width-4));tabMenu.value.y=Math.max(4,Math.min(tabMenu.value.y,window.innerHeight-r.height-4));tabMenuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()}
}
function tabTargets(mode:TabCloseRange){const state=tabMenuState.value,id=tabMenu.value?.objectId;return state&&id?closeTabRange(state.tabs,id,mode):[]}
function tabCanMove(delta:number){const state=tabMenuState.value,item=tabMenuItem.value,index=tabMenuIndex.value,other=state?.tabs[index+delta];return !!item&&!!other&&!!item.pinned===!!other.pinned}
async function closeTabsInRange(id:string,objectId:string,mode:TabCloseRange){
 const state=explorers[id];if(!state||sessionBusy(state)||tabBatchBusy.value)return
 const items=closeTabRange(state.tabs,objectId,mode)
 if(!items.length)return
 const previous=state.activeObject,index=state.tabs.findIndex(t=>t.node.id===previous)
 tabBatchBusy.value=true
 try{
  // Obtain all user decisions before removing any tab. Saves selected in
  // individual prompts may already persist, but no tab disappears on cancel.
  if(!await mayCloseTabs(id,items))return
  if(explorers[id]!==state||items.some(t=>t.busy||t.pinned||!state.tabs.includes(t)))return
  const ids=new Set(items.map(t=>t.node.id))
  state.tabs=state.tabs.filter(t=>!ids.has(t.node.id))
  const keep=state.tabs.find(t=>t.node.id===previous)||state.tabs[Math.min(Math.max(index,0),state.tabs.length-1)]
  if(keep)openObject(state,keep.node)
  else showCatalog(state)
 }finally{tabBatchBusy.value=false}
}
function tabAction(action:'pin'|'moveLeft'|'moveRight'|'close'|TabCloseRange){
 const menu=tabMenu.value,state=tabMenuState.value,item=tabMenuItem.value
 if(!menu||!state||!item||sessionBusy(state)||tabBatchBusy.value)return
 const index=state.tabs.indexOf(item)
 closeTabMenu()
 if(action==='pin'){state.tabs=togglePinned(state.tabs,item.node.id);return}
 if(action==='moveLeft'||action==='moveRight'){const target=state.tabs[index+(action==='moveLeft'?-1:1)];if(target)state.tabs=moveWorkspaceTab(state.tabs,item.node.id,target.node.id);return}
 if(action==='close'){void closeObject(menu.sessionId,item.node.id);return}
 void closeTabsInRange(menu.sessionId,item.node.id,action)
}
const draggedTab=ref<{sessionId:string;objectId:string}>()
function tabDragStart(event:DragEvent,id:string,item:ObjectTab){if(!event.dataTransfer||busy.value||sessionBusy(explorers[id])||tabBatchBusy.value){event.preventDefault();return}draggedTab.value={sessionId:id,objectId:item.node.id};event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-dbex-tab','tab')}
function tabDragOver(event:DragEvent,id:string,item:ObjectTab){const drag=draggedTab.value,state=explorers[id];if(drag?.sessionId===id&&state&&!sessionBusy(state)&&state.tabs.some(t=>t.node.id===drag.objectId&&!!t.pinned===!!item.pinned)){event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect='move'}}
function tabDrop(event:DragEvent,id:string,item:ObjectTab){event.preventDefault();const drag=draggedTab.value,state=explorers[id];draggedTab.value=undefined;if(drag?.sessionId===id&&state&&!sessionBusy(state)&&!tabBatchBusy.value&&event.dataTransfer?.getData('application/x-dbex-tab')==='tab')state.tabs=moveWorkspaceTab(state.tabs,drag.objectId,item.node.id)}
async function mayCloseTabs(id:string,items:ObjectTab[]):Promise<boolean>{
 const state=explorers[id];if(!state)return false
 for(const item of items){if(explorers[id]!==state||!await mayCloseTab(id,state,item))return false}
 return true
}
async function loadCatalog(id:string,node:ExplorerNode,force=false){
 const state=explorers[id];if(!state||state.loading.has(node.id)||(!force&&state.children[node.id]))return
 state.loading.add(node.id)
 try{
   const session=sessions.value.find(s=>s.id===id)
   if(!session)return
   const database=node.database||node.label
   if(force&&(node.kind==='database'||node.sqlCategory==='tables'))invalidateTableElements(state,database)
   let children:ExplorerNode[]
   if(isQueryFolder(node))children=session.connectionId?(await window.dbex.listSavedQueries(id,database,folderQueryMode(node))).map(savedQueryNode):[]
   else if(isMysqlFamily(session.kind)&&(node.kind==='database'||node.kind==='sql-category'&&(node.sqlCategory==='tables'||node.sqlCategory==='views'))){
     const root=state.roots.find(n=>n.database===database)
     if(!root)return
     const folders=mysqlCategoryNodes(database),first=!state.children[root.id]
     const objects=await window.dbex.children(id,database,undefined,true)
     if(explorers[id]!==state)return
     state.children[root.id]=[...folders.filter(n=>n.sqlCategory!=='backups'),queryFolder(database,session.kind),...folders.filter(n=>n.sqlCategory==='backups')]
     for(const folder of folders.filter(n=>n.sqlCategory==='tables'||n.sqlCategory==='views'))state.children[folder.id]=objects.filter(n=>mysqlPhysicalCategory(n)===folder.sqlCategory)
     if(first&&state.expanded.includes(root.id))state.expanded=[...new Set([...state.expanded,folders[0]!.id])]
     children=state.children[node.id]||[]
   }else if(isMysqlFamily(session.kind)&&node.kind==='sql-category'){
     const kind=mysqlProgramKind(node.sqlCategory)
     if(kind){
      const result=await window.dbex.execute(id,{action:'program.list',database,kind})
      children=(result.programObjects||[]).map(item=>({id:JSON.stringify(['sql-program',database,item.kind,item.name]),kind:'sql-program',sqlCategory:node.sqlCategory,database,entity:item.name,label:item.name}))
      if(result.nextOffset!==undefined)children.push({id:node.id+':more',kind:'sql-program',sqlCategory:node.sqlCategory,database,label:'更多对象…'})
     }else if(node.sqlCategory==='events'){
      const result=await window.dbex.execute(id,{action:'mysql.query',database,sql:'SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME LIMIT 500',parameters:[database],limit:500})
      children=result.rows.map(row=>({id:JSON.stringify(['sql-event',database,row.EVENT_NAME]),kind:'sql-event',sqlCategory:'events',database,entity:row.EVENT_NAME,label:row.EVENT_NAME||'',readOnly:true}))
     }else children=[]
   }else{
     children=await window.dbex.children(id,database,node.category,true)
     if(node.kind==='database'&&session.kind!=='mongodb'&&session.kind!=='redis')children=[...children,queryFolder(database,session.kind)]
   }
   if(explorers[id]===state){state.children[node.id]=children;if(state.catalog?.id===node.id){state.catalogSelection=catalogNodes(state).find(n=>n.id===state.catalogSelection?.id);state.catalogRevision=(state.catalogRevision||0)+1}}
 }catch(reason){if(explorers[id]===state)error.value=messageOf(reason)}
 finally{if(explorers[id]===state)state.loading.delete(node.id)}
}
async function refreshCatalog(id:string){
 const state=explorers[id];if(!state||sessionBusy(state))return
 if(state.catalog)await loadCatalog(id,state.catalog,true)
 else await refreshRoots(id)
}
async function restorePosition(session:SessionInfo,position:WorkspacePosition|undefined){
  const state=explorers[session.id]
  if(!state||!position)return
  state.tab=validWorkbenchTab(session.kind,position.tab,!!position.pinned)
  const desired=position.node
  if(!desired){state.baseTab=state.tab;if(state.tabs.length&&session.kind!=='redis')showCatalog(state);return}
  const root=state.roots.find(n=>n.database===desired.database)
  if(!root)return
  if(desired.kind==='database'){showCatalog(state,root);state.expanded=[...new Set([...state.expanded,root.id])];await loadCatalog(session.id,root);return}
  if(desired.kind==='keyspace'){state.selected=root;state.baseTab=state.tab;return}
  if(desired.kind==='saved-query'&&desired.queryId&&session.connectionId&&session.kind!=='redis'){
    const item=await window.dbex.getSavedQuery(session.id,desired.database,desired.queryId)
    state.catalog=queryFolder(desired.database,session.kind,item.mode)
    openObject(state,savedQueryNode(querySummary(item)),position.tab,!!position.pinned);return
  }
  if((desired.kind==='query-folder'||desired.kind==='mongo-category'&&(desired.category==='queries'||desired.category==='pipelines'))&&session.kind!=='redis'){
    const folder=queryFolder(desired.database,session.kind,desired.queryMode||(session.kind==='mongodb'?(desired.category==='pipelines'?'mongo-aggregation':'mongo-find'):'sql'))
    showCatalog(state,folder);await loadCatalog(session.id,root);state.expanded=[...new Set([...state.expanded,root.id,folder.id])];await loadCatalog(session.id,folder);return
  }
  if(desired.kind==='database-query'&&databaseCapabilities(session.kind).editor==='query'){openQuery(session.id,desired.database);return}
  if(desired.kind==='saved-query'&&desired.draftId&&session.connectionId&&session.kind!=='redis'){
    const mode=desired.queryMode||(session.kind==='mongodb'?'mongo-find':'sql')
    if((session.kind==='mongodb')===(mode==='sql'))return
    state.catalog=queryFolder(desired.database,session.kind,mode)
    openObject(state,{id:'query-draft:'+desired.draftId,draftId:desired.draftId,kind:'saved-query',label:'未命名查询',database:desired.database,queryMode:mode},position.tab,!!position.pinned)
    return
  }
  if(desired.kind==='saved-query'){showCatalog(state,root);return}

  await loadCatalog(session.id,root)
  const children=state.children[root.id]||[];state.expanded=[...new Set([...state.expanded,root.id])]
  let found=matchWorkspaceNode(children,desired)
  if(isMysqlFamily(session.kind)&&!found){
    const folder=children.find(n=>n.kind==='sql-category'&&n.sqlCategory===mysqlPhysicalCategory(desired as unknown as ExplorerNode))
    if(folder){await loadCatalog(session.id,folder);state.expanded=[...new Set([...state.expanded,folder.id])];state.catalog=folder;found=matchWorkspaceNode(state.children[folder.id]||[],desired)}
  }
  if(session.kind==='mongodb'&&!found){
    const category=categoryForNode(desired)
    const folder=children.find(n=>n.kind==='mongo-category'&&n.category===category)
    if(folder&&expandable(folder)){
      const objects=await window.dbex.children(session.id,root.database||root.label,category,true)
      state.children[folder.id]=objects;state.expanded.push(folder.id);state.catalog=folder
      found=matchWorkspaceNode(objects,desired)
    }
  }
  state.catalog=state.catalog||root
  if(found&&!expandable(found))openObject(state,found,validWorkbenchTab(session.kind,position.tab,found.readOnly),!!position.pinned)
  else{showCatalog(state,found||root);if(found&&expandable(found))await loadCatalog(session.id,found)}
}

function messageOf(reason: unknown) { return displayOperationError(reason) }
async function task<T>(callback: () => Promise<T>): Promise<T | undefined> {
  if (busy.value) return undefined
  busy.value = true; error.value = ''; notice.value = ''
  try { return await callback() } catch (reason) { error.value = messageOf(reason); return undefined }
  finally { busy.value = false }
}
async function refreshConnections() {
  try { connections.value = await window.dbex.listConnections();return true } catch (reason) { error.value = messageOf(reason);return false }
}
async function refreshRoots(id: string, preserve=false) {
  const state = explorers[id]
  if (!state || state.busy) return
  state.busy = true
  try {
    const roots = await window.dbex.roots(id)
    if (explorers[id] !== state) return
    const exists=(database?:string)=>!database||roots.some(root=>root.database===database)
    invalidateTableElements(state)
    if(preserve){
      const keep=new Set([...roots,...Object.values(state.children).flat().filter(n=>exists(n.database))].map(n=>n.id))
      state.children=Object.fromEntries(Object.entries(state.children).filter(([id])=>keep.has(id)))
      state.expanded=state.expanded.filter(id=>keep.has(id))
    }else{state.children={};state.expanded=[];state.tableElements={}}
    state.roots=roots
    state.tabs=state.tabs.filter(tab=>exists(tab.node.database)||tab.dirty)
    if(state.catalog&&!exists(state.catalog.database)){state.catalog=undefined;state.catalogSelection=undefined}
    if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state)
    if(state.selected?.database&&!exists(state.selected.database))state.selected=undefined
    if (sessions.value.find(item => item.id === id)?.kind === 'redis') state.selected = roots[0]
    if(sessions.value.find(item=>item.id===id)?.kind==='clickhouse'&&!state.activeObject&&!state.catalog)showCatalog(state)
  } catch (reason) { if (explorers[id] === state) error.value = messageOf(reason) }
  finally { if (explorers[id] === state) state.busy = false }
}
async function startSession(session: SessionInfo) {
  if (sessions.value.some(item => item.id === session.id)) { current.value = session.id; return }
  explorers[session.id] = { roots: [], children: {}, expanded: [], busy: false, loading: new Set(),tabs:[],catalogVisible:false }
  sessions.value.push(session); current.value = session.id
  if(session.connectionId){try{localStorage.setItem('dbex.last-connection',session.connectionId)}catch{}}
  await refreshRoots(session.id)
}
function updateSession(session: SessionInfo) { sessions.value = sessions.value.map(item => item.id === session.id ? session : item) }
async function connectSaved(connection: SavedConnection) {
  const existing = sessions.value.find(item => item.connectionId === connection.id)
  if (existing) { current.value = existing.id; return }
  const session = await task(() => window.dbex.connectSaved(connection.id))
  if (session){
    await startSession(session)
    const position=pendingWorkspace.value.positions[connection.id]
    if(pendingWorkspace.value.ids.includes(connection.id)){
      const wasRestoring=restoringWorkspace
      restoringWorkspace=true
      try{
        for(const tab of position?.tabs||[])try{await restorePosition(session,tab)}catch(reason){error.value=messageOf(reason)}
        try{await restorePosition(session,position)}catch(reason){error.value=messageOf(reason)}
        const state=explorers[session.id],activeTab=state?.tabs.find(tab=>tab.node.id===state.activeObject)
        if(state)state.tabs=orderedTabs(state.tabs)
        if(activeTab)activeTab.mounted=true
        pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,connection.id)
      }finally{restoringWorkspace=wasRestoring;persistWorkspace()}
    }
  }
}
async function renameConnectionGroup(previous:string,next:string){
 const updated=await task(()=>window.dbex.renameConnectionGroup(previous,next))
 if(!updated)return false
 connections.value=updated
 return true
}
async function updateAppearance(id: string, patch: ConnectionAppearancePatch) {
  await task(async () => {
    const updated = await window.dbex.updateConnectionAppearance(id, patch)
    connections.value = connections.value.map(item => item.id === id ? updated : item)
  })
}
function sessionColor(session?: SessionInfo): string | undefined {
  return connections.value.find(item => item.id === session?.connectionId)?.color
}
function newConnection() { connectionDraft.value = undefined; dialogOpen.value = true }
async function editConnection(connection: SavedConnection) {
  const draft = await task(() => window.dbex.editConnection(connection.id))
  if (draft) { connectionDraft.value = draft; dialogOpen.value = true }
}
async function deleteConnection(connection: SavedConnection) {
  if (!await confirm({ title: t('删除保存的连接'), message: t('删除“{0}”的本地连接配置，并断开其活动会话。未提交事务将回滚；数据库中已提交的数据不受影响。', [connection.name]), danger: true, confirmLabel: t('删除配置') })) return
  await task(async () => { await window.dbex.deleteConnection(connection.id);pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,connection.id); for (const session of [...sessions.value]) if (session.connectionId === connection.id) removeSession(session.id); await refreshConnections() })
}
function removeSession(id: string) {
  if(programDialog.value?.sessionId===id)programDialog.value=undefined
  if(advancedDialog.value?.sessionId===id)advancedDialog.value=undefined
  if(accountDialog.value===id)accountDialog.value=undefined
  if(maintenanceDialog.value?.sessionId===id)maintenanceDialog.value=undefined
  if(backupDialog.value?.sessionId===id)backupDialog.value=undefined
  if(viewDialog.value?.sessionId===id)viewDialog.value=undefined
  sessions.value = sessions.value.filter(item => item.id !== id)
  delete explorers[id]
  if (current.value === id) current.value = sessions.value[0]?.id || null
}
async function disconnect(id: string) {
  const session = sessions.value.find(item => item.id === id)
  if (!session) return
  if(explorers[id]?.accountAdminBusy){notice.value=t('请先结束正在执行的操作。');return}
  if(advancedDialog.value?.sessionId===id)advancedDialog.value=undefined
  if(accountDialog.value===id)accountDialog.value=undefined
  if(maintenanceDialog.value?.sessionId===id)maintenanceDialog.value=undefined
  if(backupDialog.value?.sessionId===id)backupDialog.value=undefined
  if(session.kind==='redis'&&explorers[id]?.baseBusy){notice.value=t('请先结束正在执行的操作。');return}
  if(explorers[id]?.baseDirty&&!await confirm({title:t('关闭'),message:t('断开连接将丢弃尚未保存的 Redis 值或成员修改。'),danger:false,confirmLabel:t('断开连接')}))return
  if(!await mayCloseTabs(id,[...(explorers[id]?.tabs||[])]))return
  if (session.transaction && !await confirm({ title: t('断开并回滚事务'), message: t('“{0}”仍有打开的事务。断开连接会回滚尚未提交的修改。', [session.name]), danger: true, confirmLabel: t('回滚并断开') })) return
  await task(async () => { await window.dbex.disconnect(id);if(session.connectionId)pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,session.connectionId); removeSession(id) })
}
async function closeAllConnections(){
 if(busy.value||sessions.value.some(s=>sessionBusy(explorers[s.id]))){notice.value=t('请先结束正在执行的操作。');return}
 for(const id of sessions.value.map(s=>s.id)){
  await disconnect(id)
  if(sessions.value.some(s=>s.id===id))break
 }
}
async function refreshAllConnections(){
 if(busy.value)return
 await refreshConnections()
 for(const s of [...sessions.value])if(!sessionBusy(explorers[s.id]))await refreshVisibleTree(s.id)
}
function closeDbMenu(restoreFocus=false){
 const origin=dbMenuOrigin,host=dbMenuHost.value
 dbMenu.value=undefined;dbMenuOrigin=undefined
 if(restoreFocus)void nextTick(()=>{
  if(!origin?.isConnected||!origin.getClientRects().length||getComputedStyle(origin).visibility==='hidden'||origin.matches(':disabled,[aria-disabled=true]')||visibleModal())return
  const active=document.activeElement
  // Escape returns to the originating row; pointer dismissal and newly opened
  // dialogs keep their own focus instead of being pulled back into the tree.
  if(!active||active===document.body||!active.isConnected||host?.contains(active))origin.focus({preventScroll:true})
 })
}
function closeDbMenuOnResize(){closeDbMenu()}
function outsideMenu(event:PointerEvent){if(dbMenu.value&&!dbMenuHost.value?.contains(event.target as Node))closeDbMenu();if(tabMenu.value&&!tabMenuHost.value?.contains(event.target as Node))closeTabMenu()}
function menuKey(event:KeyboardEvent){if(event.defaultPrevented)return;if(tabMenu.value){menuKeyboard(event,tabMenuHost.value,()=>closeTabMenu(true));return}if(dbMenu.value)menuKeyboard(event,dbMenuHost.value,()=>closeDbMenu(true))}
async function showDbMenu(event:MouseEvent|KeyboardEvent,node?:ExplorerNode,sessionId=current.value||'',nodes?:ExplorerNode[]){
  const session=sessions.value.find(item=>item.id===sessionId)
  if(!session||databaseCapabilities(session.kind).browser==='keyspace'||busy.value||ordinarySessionBusy(explorers[session.id])||dbDialog.value||nativeDialog.value||objectDialog.value||objectBatchDialog.value||tableDialog.value||viewDialog.value||advancedDialog.value||schemaModelDialog.value||programDialog.value||migrationDialog.value)return
  if(node&&node.kind!=='database'&&!objectMenu(session.kind,node,!!session.connectionId,session.transaction).length&&!nodes?.some(objectIdentity))return
  if((!node||node.kind==='database')&&sessionBusy(explorers[session.id]))return
  event.preventDefault();event.stopPropagation();closeTabMenu()
  dbMenuOrigin=event.currentTarget as HTMLElement
  const rect=dbMenuOrigin.getBoundingClientRect()
  const mouse='clientX' in event
  current.value=session.id
  dbMenu.value={sessionId:session.id,node,...(nodes?{nodes,catalog:true}:{}),x:Math.max(4,Math.min(mouse?event.clientX:rect.left,window.innerWidth-254)),y:Math.max(4,Math.min(mouse?event.clientY:rect.bottom,window.innerHeight-60))}
  await nextTick()
  if(dbMenu.value&&dbMenuHost.value){
    dbMenu.value.y=Math.max(4,Math.min(dbMenu.value.y,window.innerHeight-dbMenuHost.value.getBoundingClientRect().height-4))
    dbMenuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
  }
}
function clearDatabase(state:ExplorerState,database:string){
  invalidateTableElements(state,database)
  const known=[...state.roots,...Object.values(state.children).flat()]
  for(const key of Object.keys(state.children)){
    const root=known.find(item=>item.id===key)
    if(root?.database===database||state.children[key]?.some(item=>item.database===database)){
      delete state.children[key];state.expanded=state.expanded.filter(id=>id!==key)
    }
  }
  state.tabs=state.tabs.filter(item=>item.node.database!==database)
  if(state.catalog?.database===database){state.catalog=undefined;state.catalogSelection=undefined}
  if(state.selected?.database===database||state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state)

}
function actualQueryFolder(state:ExplorerState,database:string,kind:import('../shared/saved-query').QueryEngine,mode:QueryMode){
 const matches=(node:ExplorerNode|undefined):node is ExplorerNode=>!!node&&node.database===database&&isQueryFolder(node)&&folderQueryMode(node)===mode
 return Object.values(state.children).flat().find(matches)||(matches(state.catalog)?state.catalog:queryFolder(database,kind,mode))
}
function openQuery(id:string,database?:string,explicitMode?:QueryMode){
 const state=explorers[id],session=sessions.value.find(item=>item.id===id)
 if(!state||!session||!database||sessionBusy(state)||session.kind==='redis')return
 const mode=explicitMode||(session.kind==='mongodb'?(state.catalog?.database===database&&isQueryFolder(state.catalog)?folderQueryMode(state.catalog!):'mongo-find'):'sql')
 state.catalog=actualQueryFolder(state,database,session.kind,mode)
 const draftId=crypto.randomUUID()
 const node:ExplorerNode={id:'query-draft:'+draftId,draftId,kind:'saved-query',label:'未命名查询',database,queryMode:mode}
 openObject(state,node,mode==='sql'?'query':'data')
}
function querySaved(id:string,tabId:string,value:QuerySummary){
 const state=explorers[id],item=state?.tabs.find(t=>t.node.id===tabId)
 if(!state||!item)return
 item.node={...savedQueryNode(value),id:tabId}
 if(state.activeObject===tabId)state.selected=item.node
 const folder=actualQueryFolder(state,value.database,value.kind,value.mode)
 void loadCatalog(id,folder,true)
}
async function catalogQueryAction(id:string,action:'copy'|'delete'|'export'|'export-sql'|'import'|'rename',node?:ExplorerNode,newName?:string,explicitFolder?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(x=>x.id===id),folder=explicitFolder||state?.catalog
 if(!state||!session?.connectionId||!folder?.database||!isQueryFolder(folder)||sessionBusy(state))return
 const database=folder.database,mode=folderQueryMode(folder)
 const opened=node?.queryId?state.tabs.find(tab=>tab.node.queryId===node.queryId):undefined
 if((action==='delete'||action==='rename')&&opened?.dirty){error.value='请先保存或关闭已修改的查询。';return}
 if(action==='rename'&&opened){error.value='请先关闭已打开的查询，再重命名。';return}
 const ok=await task(async()=>{
   if(action==='import')await window.dbex.importSavedQuery(id,database,mode)
   else if(node?.queryId){
     if(action==='copy')await window.dbex.copySavedQuery(id,database,node.queryId)
     if(action==='delete'){
       await window.dbex.deleteSavedQuery(id,database,node.queryId,node.queryRevision||'')
       state.tabs=state.tabs.filter(tab=>tab.node.queryId!==node.queryId)
       if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state,folder)
     }
     if(action==='rename'){
       const item=await window.dbex.getSavedQuery(id,database,node.queryId)
       await window.dbex.saveQueryObject(id,database,{id:item.id,revision:node.queryRevision,draft:{...item,name:newName||''}})
     }
     if(action==='export'||action==='export-sql')await window.dbex.exportSavedQuery(id,database,node.queryId,action==='export-sql'?'sql':'json')
   }
   return true
 })
 if(ok)await loadCatalog(id,folder,true)
}
function objectParent(state:ExplorerState,session:SessionInfo,node:ExplorerNode){
 if(node.kind==='database'||node.kind==='sql-category'||expandable(node))return node
 if(isMysqlFamily(session.kind)&&mysqlPhysicalCategory(node))return Object.values(state.children).flat().find(n=>n.kind==='sql-category'&&n.database===node.database&&n.sqlCategory===mysqlPhysicalCategory(node))||state.roots.find(n=>n.database===node.database)
 if(isQueryFolder(node)||node.kind==='saved-query')return session.kind==='redis'?undefined:actualQueryFolder(state,node.database||'',session.kind,node.queryMode||'sql')
 return Object.values(state.children).flat().find(n=>n.kind==='mongo-category'&&n.database===node.database&&n.category===(node.kind==='view'?'views':node.kind==='mongo-indexes'?'indexes':node.kind==='mongo-function'?'functions':node.kind==='gridfs-bucket'?'gridfs':'collections'))||state.roots.find(n=>n.database===node.database)
}
async function previewObject(id:string,node:ExplorerNode,tab:'info'|'ddl'){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||!catalogInspection(session.kind,node))return
 const folder=objectParent(state,session,node)
 if(!folder)return
 showCatalog(state,folder);state.catalogSelection=node
 openGlobalInspector(tab)
 if(!state.children[folder.id])await loadCatalog(id,folder)
}
async function refreshObjectCatalog(id:string,node:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session)return
 const parent=objectParent(state,session,node)
 if(parent){await loadCatalog(id,parent,true)}
 else await refreshRoots(id)
}
function openCreateObject(id:string,node?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id),scope=node||state?.catalog
 if(!state||!session||!scope?.database||!canCreateObject(session.kind,scope)||session.transaction||busy.value||sessionBusy(state))return
 closeDbMenu();current.value=id
 tableDialog.value={sessionId:id,database:scope.database}
}
function openMongoView(id:string,mode:'create'|'edit'|'drop',node?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id),scope=node||state?.catalog
 if(!state||session?.kind!=='mongodb'||!scope?.database||protectedDatabase('mongodb',scope.database)||session.transaction||busy.value||ordinarySessionBusy(state)||viewDialog.value)return
 if(mode!=='create'&&(scope.kind!=='view'||!scope.entity))return
 if(mode!=='create'&&state.tabs.some(tab=>tab.node.database===scope.database&&tab.node.entity===scope.entity&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 closeDbMenu();current.value=id
 viewDialog.value={sessionId:id,database:scope.database,mode,...(mode==='create'?(['collection','view'].includes(scope.kind)&&scope.entity?{source:scope.entity}:{}):{entity:scope.entity})}
}
async function mongoViewSaved(name:string,dropped:boolean){
 const dialog=viewDialog.value;viewDialog.value=undefined
 if(!dialog)return
 const state=explorers[dialog.sessionId],root=state?.roots.find(n=>n.database===dialog.database)
 if(!state||!root)return
 state.tabs=state.tabs.filter(tab=>tab.dirty||tab.node.kind!=='view'||tab.node.database!==dialog.database||tab.node.entity!==name)
 if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))state.activeObject=undefined
 state.expanded=[...new Set([...state.expanded,root.id])]
 if(!state.children[root.id])await loadCatalog(dialog.sessionId,root)
 const parent=state.children[root.id]?.find(n=>n.category==='views')||mongoCategoryNodes(dialog.database).find(n=>n.category==='views')!
 state.expanded=[...new Set([...state.expanded,parent.id])]
 showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true)
 if(!dropped&&explorers[dialog.sessionId]===state)state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===name)
 notice.value=dropped?'视图已删除':dialog.mode==='create'?'视图已创建':'视图定义已保存'
}
function openPrograms(id:string,node?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id),scope=node||state?.catalog||state?.selected
 if(!state||!session||!scope?.database||!programKinds(session.kind).length||session.transaction||busy.value||ordinarySessionBusy(state))return
 if(state.tabs.some(tab=>tab.node.database===scope.database&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 closeDbMenu();const kind=scope.kind==='view'?'view':mysqlProgramKind(scope.sqlCategory);programDialog.value={sessionId:id,database:scope.database,...(kind?{kind,entity:scope.entity}:{})}
}
async function programChanged(name:string,kind:ProgramKind){
 const dialog=programDialog.value;if(!dialog)return
 const state=explorers[dialog.sessionId],root=state?.roots.find(n=>n.database===dialog.database)
 if(!state||!root)return
 if(kind==='view')state.tabs=state.tabs.filter(tab=>tab.dirty||tab.node.kind!=='view'||tab.node.database!==dialog.database||tab.node.entity!==name)
 if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))state.activeObject=undefined
 if(kind==='view'&&(state.children[root.id]||state.catalog?.database===dialog.database))await loadCatalog(dialog.sessionId,root,true)
 else{const folder=state.children[root.id]?.find(n=>mysqlProgramKind(n.sqlCategory)===kind);if(folder&&state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)}
 notice.value='操作已完成'
}
function openDesignObject(id:string,node?:ExplorerNode,section?:TableElement['section'],field?:string){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||!node?.database||!node.entity||!canDesignObject(session.kind,node)||session.transaction||busy.value||ordinarySessionBusy(state))return
 if(state.tabs.some(tab=>tab.node.database===node.database&&tab.node.entity===node.entity&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 closeDbMenu();current.value=id;tableDialog.value={sessionId:id,database:node.database,entity:node.entity,section,field:section==='fields'?field:undefined}
}
async function tableCreated(name:string){
 const dialog=tableDialog.value,session=tableDialogSession.value
 tableDialog.value=undefined
 if(!dialog||!session)return
 const state=explorers[dialog.sessionId],root=state?.roots.find(n=>n.database===dialog.database)
 if(!state||!root)return
 // Existing data views cache column metadata. Close only clean affected
 // object tabs after a confirmed schema change; all unrelated editors stay.
 if(dialog.entity){
  invalidateTableElements(state,dialog.database,dialog.entity)
  state.tabs=state.tabs.filter(tab=>tab.node.database!==dialog.database||tab.node.entity!==dialog.entity)
  if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))state.activeObject=undefined
 }
 state.expanded=[...new Set([...state.expanded,root.id])]
 let parent=root
 if(isMysqlFamily(session.kind)){if(!state.children[root.id])await loadCatalog(dialog.sessionId,root);parent=state.children[root.id]?.find(n=>n.sqlCategory==='tables')||root;state.expanded=[...new Set([...state.expanded,parent.id])]}
 if(session.kind==='mongodb'){
  if(!state.children[root.id])await loadCatalog(dialog.sessionId,root)
  parent=state.children[root.id]?.find(n=>n.category==='collections')||mongoCategoryNodes(dialog.database).find(n=>n.category==='collections')!
  state.expanded=[...new Set([...state.expanded,parent.id])]
 }
 showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true)
 if(explorers[dialog.sessionId]===state)state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===name)
 if(session.kind==='mongodb'){
  for(const folder of state.children[root.id]||[])if(folder.category==='indexes'&&state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)
 }
 notice.value=session.kind==='mongodb'?dialog.entity?'集合结构已保存':'集合已创建':dialog.entity?'表结构已保存':'表已创建'
}
async function runObjectMenu(action:ObjectMenuAction){
 const menu=dbMenu.value,session=dbMenuSession.value,node=menu?.node
 if(!menu||!session||!node)return
 const entry=objectMenuItems.value.find(i=>i.action===action)
 if(!entry||entry.disabled)return
 const state=explorers[session.id]
 if(!state||sessionBusy(state)||busy.value)return
 closeDbMenu()
 const id=session.id,database=node.database||'',entity=node.entity,nodes=menu.nodes||[node]
 if(action==='schema-model'){openSchemaModel(session,database,nodes.filter(n=>n.kind==='table'&&n.entity).map(n=>n.entity!));return}
 if(action==='group-objects'){state.groupRequest={id:(state.groupRequest?.id||0)+1,nodes};return}
 const batchMode=batchMenuModes[action]
 if(batchMode){openObjectBatch(id,nodes,batchMode);return}
 if(nodes.length>1){
  if(action==='open'){openCatalogBatch(id,nodes);return}
  if(action==='copy-name'||action==='copy-qualified'){await task(()=>window.dbex.copyText(nodes.map(n=>action==='copy-qualified'&&n.database?(isExtendedSql(session.kind)?quoteSqlUi(session.kind,n.database)+'.'+quoteSqlUi(session.kind,n.entity||n.label):n.database+'.'+(n.entity||n.label)):n.label).join('\n')));return}
  if(action==='sync-structure'||action==='transfer-data'){openMigration(action==='sync-structure'?'schema':'structure-data',session,database,nodes.map(n=>n.entity!));return}
  return
 }
 if(action==='events'||action==='routines'){openAdvanced(action,session,database,entity);return}
 if(action==='data-search'){openAdvanced('search',session,database);return}
 if(action==='open'){await toggleRoot(node,true,id);return}
 if(action==='refresh'){await refreshObjectCatalog(id,node);return}
 if(action==='inspect'||action==='ddl'){await previewObject(id,node,action==='ddl'?'ddl':'info');return}
 if(action==='structure'){
  const item=state.tabs.find(tab=>tab.node.id===node.id)
  if(item){item.requestedTab='structure';item.tabRequest=(item.tabRequest||0)+1}
  openObject(state,node,'structure');return
 }
 if(action==='copy-name'||action==='copy-qualified'){await task(()=>window.dbex.copyText(action==='copy-qualified'&&database?(isExtendedSql(session.kind)?quoteSqlUi(session.kind,database)+'.'+quoteSqlUi(session.kind,entity||node.label):database+'.'+(entity||node.label)):node.label));return}
 if(action==='query'){openQuery(id,database,isQueryFolder(node)?folderQueryMode(node):undefined);return}
 if(action==='sync-structure'||action==='transfer-data'){openMigration(action==='sync-structure'?'schema':'structure-data',session,database,entity?[entity]:undefined);return}
 if(action==='index-target'){dbDialog.value={sessionId:id,database,mode:'search',afterSelect:'structure'};return}
 if(action==='schema'||action==='import'||action==='export'){dbDialog.value={sessionId:id,database,mode:action,entity};return}
 if(nativeToolTasks.includes(action as NativeToolTask)){nativeDialog.value={sessionId:id,database,task:action as NativeToolTask,entity:node.kind==='collection'?entity:undefined};return}
 if(action==='programs'||action==='design-program'){openPrograms(id,node);return}
 if(action==='create-view'||action==='design-view'||action==='drop-view'){openMongoView(id,action==='create-view'?'create':action==='design-view'?'edit':'drop',node);return}
 if(action==='design-table'||action==='design-collection'){openDesignObject(id,node);return}
 if(action==='create-table'||action==='create-collection'){openCreateObject(id,node);return}
 if(action==='rename-table'||action==='rename-collection'||action==='drop-collection'||action==='clear-collection'){
  if(state.tabs.some(tab=>tab.node.database===database&&tab.node.entity===entity&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
  objectDialog.value={sessionId:id,node,mode:action};return
 }
 if(action==='query-rename'){objectDialog.value={sessionId:id,node,mode:'query-rename'};return}
 if(action==='query-copy'||action==='query-delete'||action==='query-export'||action==='query-export-sql'||action==='query-import'){
  const folder=isQueryFolder(node)?node:objectParent(state,session,node)
  if(action==='query-delete'&&!await confirm({title:t('删除已保存的查询？'),message:node.label,danger:true,confirmLabel:t('删除')}))return
  await catalogQueryAction(id,action.slice(6) as 'copy'|'delete'|'export'|'export-sql'|'import',isQueryFolder(node)?undefined:node,undefined,folder)
 }
}
function openObjectBatch(id:string,nodes:ExplorerNode[],mode:ObjectBatchMode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id),database=nodes[0]?.database
 if(!state||!session||!database||busy.value||sessionBusy(state)||session.transaction||!nodes.length||nodes.length>100||!nodes.every(n=>n.database===database&&canBatchObject(session.kind,n,mode)))return
 if(state.tabs.some(tab=>tab.node.database===database&&nodes.some(n=>tab.node.entity===n.entity)&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 objectBatchDialog.value={sessionId:id,database,nodes,mode}
}
async function closeObjectBatch(result?:ObjectBatchResult,attempted=false){
 const dialog=objectBatchDialog.value
 objectBatchDialog.value=undefined
 if(!dialog||!attempted)return
 const state=explorers[dialog.sessionId],session=sessions.value.find(s=>s.id===dialog.sessionId)
 if(!state||!session)return
 // Invalidate affected data tabs even if the server response was uncertain.
 // Copying does not modify source records and should leave their editors intact.
 if(!['copy-structure','copy-data'].includes(dialog.mode)){
  const names=new Set(dialog.nodes.map(n=>n.entity))
  state.tabs=state.tabs.filter(tab=>tab.dirty||tab.node.database!==dialog.database||!names.has(tab.node.entity))
  if(state.activeObject&&!state.tabs.some(t=>t.node.id===state.activeObject))showCatalog(state)
 }
 invalidateTableElements(state,dialog.database)
 const parent=objectParent(state,session,dialog.nodes[0]!)
 if(parent)await loadCatalog(dialog.sessionId,parent,true)
 if(session.kind==='mongodb')for(const folder of Object.values(state.children).flat().filter(n=>n.database===dialog.database&&n.category==='indexes'))if(state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)
 if(result?.uncertain||!result)notice.value=t('请刷新并检查数据库实际状态，不要直接重试。')
}
async function objectRenamedQuery(name:string){
 const dialog=objectDialog.value,session=objectDialogSession.value
 if(!dialog||!session)return
 const state=explorers[dialog.sessionId],folder=state?objectParent(state,session,dialog.node):undefined
 objectDialog.value=undefined
 await catalogQueryAction(dialog.sessionId,'rename',dialog.node,name,folder)
}
async function objectChanged(name?:string){
 const dialog=objectDialog.value,session=objectDialogSession.value
 objectDialog.value=undefined
 if(!dialog||!session)return
 const state=explorers[dialog.sessionId],node=dialog.node
 if(!state)return
 const database=node.database||'',entity=node.entity
 // Invalidate opened object/index tabs after collection mutations, without
 // closing unrelated editors or losing unrelated connection state.
 if(dialog.mode!=='create-collection'){
  state.tabs=state.tabs.filter(tab=>tab.node.database!==database||tab.node.entity!==entity)
  if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state)
 }
 const root=state.roots.find(n=>n.database===database)
 if(dialog.mode==='rename-table'){
  const parent=objectParent(state,session,node)
  if(parent){state.expanded=[...new Set([...state.expanded,...(root?[root.id]:[]),parent.id])];showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true);state.catalogSelection=catalogNodes(state).find(n=>n.entity===name)}
  notice.value='操作已完成';return
 }
 if(root&&dialog.mode==='create-collection'){
  state.expanded=[...new Set([...state.expanded,root.id])]
  if(!state.children[root.id])await loadCatalog(dialog.sessionId,root)
 }
 const parent=Object.values(state.children).flat().find(n=>n.kind==='mongo-category'&&n.database===database&&n.category==='collections')||mongoCategoryNodes(database).find(n=>n.category==='collections')
 if(!parent)return
 state.expanded=[...new Set([...state.expanded,parent.id])]
 showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true)
 if(name)state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===name)
 else if(dialog.mode==='clear-collection')state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===entity)
 // Refresh cached index lists, preserving expanded branches and other tabs.
 for(const folder of Object.values(state.children).flat().filter(n=>n.kind==='mongo-category'&&n.database===database&&n.category==='indexes'))if(state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)
 notice.value='操作已完成'
}
async function dbMenuAction(action:DatabaseMode|'schema-model'|'events'|'routines'|'data-search'|'server-activity'|'programs'|'create-object'|'create-view'|'close'|'query'|'refresh'|'native'|'sqlite-backup'|'cli'|'sync-structure'|'transfer-data'|'account-admin'|'maintenance'|'backup-center'){
  const menu=dbMenu.value, session=dbMenuSession.value
  closeDbMenu()
  if(!menu||!session||current.value!==session.id)return
  const state=explorers[session.id],database=menu.node?.database||''
  if(!state)return
  if(action==='events'||action==='routines'){openAdvanced(action,session,database);return}
  if(action==='data-search'){openAdvanced('search',session,database);return}
  if(action==='server-activity'){openAdvanced('activity',session);return}
  if(action==='schema-model'){openSchemaModel(session,database);return}
  if(action==='account-admin'){openAccountAdmin(session,database);return}
  if(action==='backup-center'){openBackupCenter(session,database);return}
  if(action==='maintenance'){if(database&&['mysql','mariadb','sqlite','mongodb'].includes(session.kind)&&!protectedDatabase(session.kind,database)&&!session.transaction&&!busy.value&&!sessionBusy(state)&&!maintenanceDialog.value&&!accountDialog.value&&!nativeDialog.value)maintenanceDialog.value={sessionId:session.id,database};return}
  if(action==='programs'){openPrograms(session.id,menu.node);return}
  if(action==='create-object'){openCreateObject(session.id,menu.node);return}
  if(action==='create-view'){openMongoView(session.id,'create',menu.node);return}
  if(action==='sync-structure'||action==='transfer-data'){openMigration(action==='sync-structure'?'schema':'structure-data',session,database);return}
  if(action==='sqlite-backup'){if(databaseCapabilities(session.kind).backup==='file')void task(async()=>{if(await window.dbex.backupSqlite(session.id))notice.value='操作已完成'});return}
  if(action==='cli'){if(database&&['mysql','mariadb','sqlite'].includes(session.kind))cliDialog.value={sessionId:session.id,database};return}
  if(action==='native'){if(database&&databaseCapabilities(session.kind).backup==='native-tools')nativeDialog.value={sessionId:session.id,database};return}
  if(action==='refresh'){if(menu.node)await loadCatalog(session.id,menu.node,true);else await refreshRoots(session.id,true);return}
  if(action==='close'){if(!await mayCloseTabs(session.id,state.tabs.filter(tab=>tab.node.database===database)))return;clearDatabase(state,database);return}
  if(action==='query'){
    if(!database)return
    openQuery(session.id,database)
    return
  }
  if(!databaseCapabilities(session.kind).databaseAdministration&&(action==='create'||action==='drop'))return
  if(action!=='create'&&!database)return
  if(action==='drop'&&(protectedDatabase(session.kind,database)||session.transaction))return
  dbDialog.value={sessionId:session.id,database,mode:action}
}
function openCreateDatabase(id:string){
 const session=sessions.value.find(s=>s.id===id)
 if(!session||!databaseCapabilities(session.kind).databaseAdministration||session.transaction||busy.value||sessionBusy(explorers[id]))return
 current.value=id;dbDialog.value={sessionId:id,database:'',mode:'create'}
}
async function databaseChanged(database:string){
  const dialog=dbDialog.value
  if(!dialog)return
  dbDialog.value=undefined
  const state=explorers[dialog.sessionId]
  if(state)clearDatabase(state,database)
  notice.value=dialog.mode==='drop'?'数据库已删除':'数据库已创建'
  await refreshRoots(dialog.sessionId,true)
}
function databaseObjectSelected(node:ExplorerNode){
  const dialog=dbDialog.value
  if(!dialog)return
  dbDialog.value=undefined
  const state=explorers[dialog.sessionId]
  if(state){if(state.catalog?.database!==node.database)state.catalog=state.roots.find(root=>root.database===node.database);if(dialog.afterSelect==='structure'&&node.readOnly){error.value='只读对象';return}
    openObject(state,node,dialog.afterSelect)}
}
watch(()=>explorers[current.value||'']?.selected?.id,()=>{located.value=undefined})
watch(current,(_id,previous)=>{if(previous&&explorers[previous])explorers[previous].pendingCatalogOpen=undefined;located.value=undefined;if(tabMenu.value?.sessionId!==current.value)closeTabMenu();if(dbMenu.value?.sessionId!==current.value)closeDbMenu();const id=activeSession.value?.connectionId;if(id){try{localStorage.setItem('dbex.last-connection',id)}catch{}}})
function revealActiveTab(barSelector:string,tabSelector:string){
 const bar=[...document.querySelectorAll<HTMLElement>(barSelector)].find(el=>el.getClientRects().length>0)
 const tab=bar?.querySelector<HTMLElement>(tabSelector)
 if(!bar||!tab)return
 const viewport=bar.getBoundingClientRect(),item=tab.getBoundingClientRect()
 // Scroll only the owning strip, never the whole workspace or editor. This
 // also handles RTL scrollLeft coordinates without moving keyboard focus.
 if(item.left<viewport.left)bar.scrollLeft+=item.left-viewport.left
 else if(item.right>viewport.right)bar.scrollLeft+=item.right-viewport.right
}
watch(current,()=>{void nextTick(()=>revealActiveTab('.tabbar','.session-tab.active'))},{flush:'post'})
watch(()=>[current.value,explorers[current.value||'']?.activeObject,explorers[current.value||'']?.catalogVisible],()=>{
 void nextTick(()=>revealActiveTab('.object-tabbar','.object-tab.active,.object-list-tab.active'))
},{flush:'post'})
async function toggleRoot(node: ExplorerNode,fromList=false,id=current.value||'') {
  const state=explorers[id],session=sessions.value.find(item=>item.id===id)
  if(!session||!state||sessionBusy(state))return
  current.value=id
  if(node.kind==='sql-category'&&node.sqlCategory==='backups'&&node.database){nativeDialog.value={sessionId:id,database:node.database};return}
  if(node.kind==='sql-program'){openPrograms(id,node);return}
  if(node.kind==='sql-event'&&isMysqlFamily(session.kind)&&node.database&&node.entity){openAdvanced('events',session,node.database,node.entity);return}
  if(!expandable(node)){
    if(node.kind==='keyspace'){state.selected=node;state.catalogVisible=false;return}
    if(node.kind==='saved-query'&&node.database&&node.queryMode&&session.kind!=='redis')state.catalog=actualQueryFolder(state,node.database,session.kind,node.queryMode)
    openObject(state,node);return
  }
  showCatalog(state,node)
  if(!fromList&&state.expanded.includes(node.id)){state.expanded=state.expanded.filter(value=>value!==node.id);return}
  if(!state.expanded.includes(node.id))state.expanded.push(node.id)
  await loadCatalog(id,node)
}
async function importConnections() {
  await task(async () => { const count = await window.dbex.importConnections(); await refreshConnections(); notice.value = `已导入 ${count} 个连接配置` })
}
async function exportConnections(id?: string) {
  await task(async () => { if (await window.dbex.exportConnections(id)) notice.value = '连接备份已导出（包含加密凭据），其他 EX DB 可直接导入，请妥善保管文件。' })
}
async function refreshVisibleTree(id:string){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||sessionBusy(state))return
 const branches:ExplorerNode[]=[]
 const visit=(n:ExplorerNode)=>{if(!state.expanded.includes(n.id)||!expandable(n))return;branches.push(n);for(const c of state.children[n.id]||[])visit(c)}
 for(const root of state.roots)visit(root)
 await refreshRoots(id,true)
 if(explorers[id]!==state)return
 state.busy=true
 try{
  for(const node of branches){
   if(explorers[id]!==state)return
   const exists=navigationPath(state,node)
   if(!exists)continue
   // A MySQL database refresh retrieves both physical object categories.
   if(isMysqlFamily(session.kind)&&node.kind==='sql-category'&&['tables','views'].includes(node.sqlCategory||'')&&branches.some(b=>b.kind==='database'&&b.database===node.database))continue
   await loadCatalog(id,exists.at(-1)!,true)
  }
 }finally{if(explorers[id]===state)state.busy=false}
}
function refreshSessionResources(id:string){if(!busy.value&&!sessionBusy(explorers[id]))void refreshVisibleTree(id)}
function persistView() {
  try { localStorage.setItem('dbex.view', JSON.stringify({ theme: theme.value, sidebar: sidebarWidth.value })) } catch { /* UI preferences are optional. */ }
}
function resize(event: PointerEvent) {
  event.preventDefault(); stopResize?.()
  const start = event.clientX
  const width = sidebarWidth
  const initial = width.value
  const direction = document.documentElement.dir === 'rtl' ? -1 : 1
  function move(value: PointerEvent) { width.value = Math.max(170, Math.min(520, initial + direction * (value.clientX - start))) }
  function stop() { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); document.body.classList.remove('resizing'); persistView(); stopResize = undefined }
  stopResize = stop
  document.body.classList.add('resizing')
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true })
}
function resizeKey(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight','Home','End'].includes(event.key)) return
  event.preventDefault()
  const width = sidebarWidth
  if(event.key==='Home'||event.key==='End'){width.value=event.key==='Home'?170:520;persistView();return}
  width.value = Math.max(170, Math.min(520, width.value + (event.key === 'ArrowRight' ? 10 : -10) * (document.documentElement.dir === 'rtl' ? -1 : 1))); persistView()
}
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem('dbex.view') || '{}')
    if (Number.isFinite(saved.sidebar)) sidebarWidth.value = Math.max(170, Math.min(520, saved.sidebar))
  } catch { /* Ignore invalid preference data. */ }
  document.documentElement.dataset.theme = theme.value
  window.addEventListener('pointerdown',outsideMenu); window.addEventListener('keydown',menuKey); window.addEventListener('keydown',settingsKey,true); window.addEventListener('resize',closeDbMenuOnResize); window.addEventListener('resize',closeTabMenuOnResize)
  void (async()=>{
    try{
      const restore=preferences.value.startup==='workspace'
      if(restore)pendingWorkspace.value=normalizeWorkspace(JSON.parse(localStorage.getItem(workspaceKey)||'{}'))
      const available=await refreshConnections()
      if(!available)return
      if(preferences.value.startup==='lastConnection'){
        const id=localStorage.getItem('dbex.last-connection');const item=connections.value.find(value=>value.id===id&&!value.locked)
        if(item&&!sessions.value.length)await connectSaved(item)
      }else if(preferences.value.startup==='workspace'){
        const saved=pendingWorkspace.value
        for(const id of saved.ids){
          const item=connections.value.find(value=>value.id===id)
          if(!item)pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,id)
          else if(!item.locked)await connectSaved(item)
        }
        const active=sessions.value.find(s=>s.connectionId===saved.active);if(active)current.value=active.id
      }
    }catch{}finally{restoringWorkspace=false;workspaceReady.value=true;persistWorkspace();if(window.dbex.restoreWorkspaceWindows)await window.dbex.restoreWorkspaceWindows(preferences.value.startup==='workspace').catch(()=>{})}
  })()
})
onBeforeUnmount(() => { stopResize?.(); window.removeEventListener('pointerdown',outsideMenu); window.removeEventListener('keydown',menuKey); window.removeEventListener('keydown',settingsKey,true); window.removeEventListener('resize',closeDbMenuOnResize); window.removeEventListener('resize',closeTabMenuOnResize) })
</script>

<template>
  <main class="desktop workspace-chrome" :style="{ '--sidebar-width': sidebarWidth + 'px' }">
    <header class="topbar workspace-commandbar"><div class="brand"><img class="brand-symbol" :src="brandLogo" alt="" draggable="false" aria-hidden="true"/><div class="brand-wordmark"><strong>EX DB</strong><span class="brand-subtitle">DATABASE WORKSPACE</span></div></div><div class="top-actions" role="toolbar" :aria-label="t('工作区工具栏')" data-no-drag @keydown="toolbarKey">
      <button class="icon-button sidebar-toggle-button workspace-utility-button" type="button" :aria-label="t('切换连接侧栏')" :title="t('切换连接侧栏')+' · '+bindingLabel('toggleSidebar')" :aria-pressed="sidebarVisible" @click="toggleSidebar"><UiIcon name="panel-left"/></button>
      <div v-for="group in toolbarGroups" :key="group.id" class="workspace-toolbar-group" :data-group="group.id" role="group" :aria-label="t(group.label)">
        <button v-for="entry in group.entries" :key="entry.id" type="button" class="workspace-tool-button" :class="{'migration-toolbar-button':entry.id==='structureSync'||entry.id==='dataTransfer','compare-toolbar-button':entry.id==='dataCompare','account-toolbar-button':entry.id==='accounts','backup-toolbar-button':entry.id==='backup','command-palette-button':entry.id==='commandPalette'}" :disabled="!commandAvailable(entry.id)" :aria-label="t(entry.label)" :title="t(entry.label)+(bindingLabel(entry.id)?' · '+bindingLabel(entry.id):'')" @click="executeCommand(entry.id)"><span class="workspace-tool-glyph" aria-hidden="true"><UiIcon :name="entry.icon"/></span><span class="workspace-tool-label">{{t(entry.shortLabel)}}</span></button>
      </div>
      <button class="icon-button preferences-button workspace-utility-button" type="button" :aria-label="t('偏好设置')" :title="t('偏好设置')+' · '+bindingLabel('preferences')" :disabled="!commandAvailable('preferences')" @click="executeCommand('preferences')"><UiIcon name="settings"/></button>
    </div></header>
    <div class="workspace"><ConnectionSidebar v-show="sidebarVisible" ref="sidebarRef" :connections="connections" :sessions="sessions" :current="current" :busy="busy" :resource-matches="resourceMatches" :can-locate="canLocate" :rename-group="renameConnectionGroup" @collapse-all="collapseNavigation" @locate="locateActiveObject" @refresh="refreshConnections" @refresh-all="refreshAllConnections" @close-all="closeAllConnections" @create="newConnection" @connect="connectSaved" @activate="current = $event" @disconnect="disconnect" @edit="editConnection" @remove="deleteConnection" @import="importConnections" @export="exportConnections" @appearance="updateAppearance" @resource-menu="(event,id)=>showDbMenu(event,undefined,id)" @create-database="openCreateDatabase" @refresh-resources="refreshSessionResources">
        <template #resources="{session,grouped,query,activeOnly}">
          <ConnectionResourceTree :session="session" :state="explorers[session.id]" :active="session.id===current" :busy="busy||sessionBusy(explorers[session.id])" :color="sessionColor(session)" :grouped="grouped" :query="query" :active-only="activeOnly" :located-id="located?.sessionId===session.id?located.id:undefined" @toggle="node=>toggleNavigationBranch(session.id,node)" @toggle-section="id=>toggleTableSection(session.id,id)" @design="(node,section,name)=>openDesignObject(session.id,node,section,name)" @select="node=>{located=undefined;toggleRoot(node,false,session.id)}" @menu="(event,node)=>showDbMenu(event,node,session.id)" />
        </template>
      </ConnectionSidebar>
      <div v-show="sidebarVisible" class="resize-handle" role="separator" :aria-label="t('调整连接列表宽度')" aria-orientation="vertical" :aria-valuenow="sidebarWidth" :aria-valuemin="170" :aria-valuemax="520" tabindex="0" @pointerdown="resize($event)" @keydown="resizeKey($event)"></div>
      <section class="main-panel"><div v-show="preferences.alwaysShowTabs || sessions.length > 1" class="tabbar" @keydown="workspaceTabKey"><div v-if="!sessions.length" class="tab active">{{ t('欢迎') }}</div><div v-for="session in sessions" :key="session.id" :class="['session-tab', { active: current === session.id, 'has-color': !!sessionColor(session) }]" :style="colorStyle(sessionColor(session))" :data-color="sessionColor(session) || ''"><button class="tab" :title="session.name" :aria-pressed="current===session.id" @click="current = session.id"><DatabaseIcon :kind="session.kind" size="small" /><span class="ellipsis session-tab-name">{{ session.name }}</span></button><button class="tab-close" :title="t('断开 {0}', [session.name])" :disabled="busy" @click="disconnect(session.id)">×</button></div><div class="tab-filler"></div><span v-if="busy" class="tab-trailing">{{ t('正在连接 / 处理…') }}</span></div><div v-if="error" class="inline-message error" role="alert">{{ localize(error) }}<button class="ghost-icon" :aria-label="t('关闭错误')" @click="error = ''">×</button></div><div v-if="notice" class="inline-message notice">{{ localize(notice) }}</div>
        <div v-if="!current" class="welcome-body empty-workspace" aria-hidden="true"></div>
        <div v-else class="data-area"><div class="content-pane"><template v-if="workspaceReady">
  <section v-for="session in sessions" v-show="session.id===current" :key="session.id" class="object-workspace">
    <nav v-if="session.kind!=='redis'" class="object-tabbar" :aria-label="t('对象')" @keydown="workspaceTabKey">
      <button class="object-list-tab" type="button" :aria-pressed="!!explorers[session.id]?.catalogVisible" :class="{active:explorers[session.id]?.catalogVisible}" :disabled="sessionBusy(explorers[session.id])" @click="activateCatalog(session.id)">{{ t('对象') }}</button>
      <div v-for="item in explorers[session.id]?.tabs||[]" :key="item.node.id" :class="['object-tab',{'active':explorers[session.id]?.activeObject===item.node.id,'has-color':!!sessionColor(session),pinned:!!item.pinned}]" :style="colorStyle(sessionColor(session))" @dragover="tabDragOver($event,session.id,item)" @drop="tabDrop($event,session.id,item)">
        <button class="object-tab-main" type="button" :data-object-tab-id="item.node.id" :aria-pressed="explorers[session.id]?.activeObject===item.node.id" :title="objectTabTooltip(item.node,session)" :disabled="sessionBusy(explorers[session.id])" @click="activateObject(session.id,item.node)" @contextmenu.prevent.stop="showTabMenu($event,session.id,item.node.id)" @keydown.shift.f10.prevent.stop="showTabMenu($event,session.id,item.node.id)" :draggable="!sessionBusy(explorers[session.id])&&!tabBatchBusy" @dragstart="tabDragStart($event,session.id,item)" @dragend="draggedTab=undefined"><ObjectTreeIcon :node="item.node" class="catalog-object-icon"/><span v-if="item.pinned" class="tab-pin-indicator" :title="t('已固定')" aria-hidden="true">◆</span><span class="ellipsis object-tab-label"><span class="object-tab-name">{{ objectTabTitle(item.node) }}</span><span v-if="item.node.database" class="object-tab-scope">@{{ item.node.database }}</span></span><span v-if="item.dirty" class="object-dirty" aria-hidden="true">•</span></button>
        <button v-if="!item.pinned" class="tab-close" type="button" :title="t('关闭')+' '+objectTabTitle(item.node)" :aria-label="t('关闭')+' '+objectTabTitle(item.node)" :disabled="sessionBusy(explorers[session.id])" @click="closeObject(session.id,item.node.id)">×</button>
      </div>
    </nav>
    <div v-if="explorers[session.id]?.catalogVisible" class="workbench-shell catalog-shell">
      <ObjectList :kind="session.kind" :connection-id="session.connectionId" :group-request="explorers[session.id]?.groupRequest" :node="explorers[session.id]?.catalog" :nodes="catalogNodes(explorers[session.id])" :selected-id="explorers[session.id]?.catalogSelection?.id" :inspector-available="!isQueryFolder(explorers[session.id]?.catalog)" :busy="busy||sessionBusy(explorers[session.id])" :open-blocked="busy||ordinarySessionBusy(explorers[session.id])" :can-save-queries="!!session.connectionId" :transaction="session.transaction" @programs="node=>openPrograms(session.id,node)" @create-object="openCreateObject(session.id)" @create-view="openMongoView(session.id,'create')" @design-view="node=>openMongoView(session.id,'edit',node)" @drop-view="node=>openMongoView(session.id,'drop',node)" @design-object="node=>openDesignObject(session.id,node)" @select="selectCatalogObject(session.id,$event)" @menu="(event,node,nodes)=>showDbMenu(event,node,session.id,nodes)" @open-batch="nodes=>queueCatalogOpen(session.id,nodes)" @query-action="(action,node,name)=>catalogQueryAction(session.id,action,node,name)" @open="queueCatalogOpen(session.id,[$event])" @query="openQuery(session.id,explorers[session.id]?.catalog?.database)" @refresh="refreshCatalog(session.id)" />
      <CatalogInspector v-if="!isQueryFolder(explorers[session.id]?.catalog)" :session="session" :node="explorers[session.id]?.catalogSelection" :active="session.id===current" :blocked="catalogInspectorBlocked(session.id)" :revision="explorers[session.id]?.catalogRevision" @busy-change="value=>catalogInspectorBusyChanged(session.id,value)" @disconnect="removeSession(session.id)"/>
    </div>
    <DatabaseWorkbench v-if="session.kind!=='clickhouse'" v-show="!explorers[session.id]?.catalogVisible&&!explorers[session.id]?.activeObject" :session="session" :node="session.kind==='redis'?explorers[session.id]?.selected:undefined" :initial-tab="explorers[session.id]?.baseTab" :active="session.id===current&&!explorers[session.id]?.catalogVisible&&!explorers[session.id]?.activeObject" @tab-change="workbenchTabChanged(session.id,$event)" @busy-change="workbenchBusyChanged(session.id,$event)" @dirty-change="workbenchDirtyChanged(session.id,$event)" @update-session="updateSession" @disconnect="removeSession(session.id)" @refresh-tree="refreshRoots(session.id)" />
    <template v-for="item in explorers[session.id]?.tabs||[]" :key="item.node.id">
    <template v-if="item.mounted">
      <SavedQueryEditor v-if="item.node.kind==='saved-query'" :ref="instance=>registerQueryEditor(session.id,item.node.id,instance)" v-show="explorers[session.id]?.activeObject===item.node.id" :session="session" :available-sessions="sessions" :node="item.node" :initial-text="item.initialText" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" :table-suggestions="Object.values(explorers[session.id]?.children||{}).flat().filter(n=>(n.kind==='table'||n.kind==='view')&&n.database===item.node.database).map(n=>n.label)" @saved="querySaved(session.id,item.node.id,$event)" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @dirty-change="workbenchDirtyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @execution-busy="(id,value)=>workbenchExternalQueryBusy(session.id,item.node.id,id,value)" @disconnect="removeSession($event)" />
    <ClickHouseWorkbench v-else-if="session.kind==='clickhouse'" v-show="explorers[session.id]?.activeObject===item.node.id" :session="session" :node="item.node" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" :initial-tab="item.tab" :requested-tab="item.requestedTab" :tab-request="item.tabRequest" @tab-change="workbenchTabChanged(session.id,$event,item.node.id)" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @dirty-change="workbenchDirtyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @design-object="openDesignObject(session.id,item.node)" @disconnect="removeSession(session.id)" />
    <MongoGridFsWorkbench v-else-if="session.kind==='mongodb'&&item.node.kind==='gridfs-bucket'" v-show="explorers[session.id]?.activeObject===item.node.id" :session="session" :node="item.node" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @disconnect="removeSession(session.id)"/>
    <DatabaseWorkbench v-else v-show="explorers[session.id]?.activeObject===item.node.id"  :session="session" :node="item.node" :initial-tab="item.tab" :requested-tab="item.requestedTab" :tab-request="item.tabRequest" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" :table-suggestions="Object.values(explorers[session.id]?.children || {}).flat().filter(n=>(n.kind==='table'||n.kind==='view')&&n.database===item.node.database).map(n=>n.label)" @tab-change="workbenchTabChanged(session.id,$event,item.node.id)" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @dirty-change="workbenchDirtyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @design-object="openDesignObject(session.id,item.node)" @disconnect="removeSession(session.id)" @refresh-tree="refreshRoots(session.id)" />
    </template>
    </template>
  </section>
</template></div></div>
      </section>
    </div>
    <footer class="statusbar workspace-statusbar"><span class="status-dot" :class="{offline:!activeSession}"></span><span class="status-connection" :title="activeSession?.displayHost">{{activeSession?.name||t('未连接数据库')}}<template v-if="activeSession"> · {{activeSession.displayHost}}</template></span><span v-if="activeSession" class="workspace-access" :class="{writable:activeSession.writable}">{{t(activeSession.writable?'写入已启用':'只读')}}</span><span v-if="activeSession?.transaction" class="transaction-text">{{t('事务尚未提交')}}</span><span v-if="activeScope" class="status-scope" :title="activeScope">{{activeScope}}</span><span v-if="workspaceBusyCount" class="status-running">{{t('活动任务连接')}}: {{workspaceBusyCount}}</span><span class="status-right">{{t('连接数')}} {{sessions.length}} · EX DB</span></footer>
    <Teleport to="body"><div v-if="dbMenu" ref="dbMenuHost" class="connection-context-menu database-context-menu" :style="{left:dbMenu.x+'px',top:dbMenu.y+'px'}" @contextmenu.prevent @pointerdown.stop>
      <div class="context-title"><strong>{{ dbMenu.nodes&&dbMenu.nodes.length>1?t('已选中 {0} 个对象',[dbMenu.nodes.length]):dbMenu.node?objectTabTitle(dbMenu.node):dbMenuSession?.name }}</strong></div>
      <template v-if="isObjectMenu"><template v-for="item in objectMenuItems" :key="item.action"><div v-if="item.divider" class="context-menu-divider"></div><button type="button" :class="['context-action',{danger:item.danger}]" :disabled="item.disabled||sessionBusy(explorers[dbMenu.sessionId])" @click="runObjectMenu(item.action)">{{t(item.label)}}</button></template></template>
      <template v-else>
      <button v-if="dbMenu.node" class="context-action" @click="dbMenuAction('close')">{{ t('关闭数据库') }}</button>
      <button v-if="dbMenuSession&&['mysql','mariadb','mongodb','redis','clickhouse'].includes(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('account-admin')">{{t('用户与权限')}}…</button>
      <button v-if="dbMenuSession && databaseCapabilities(dbMenuSession.kind).databaseAdministration" class="context-action" :disabled="dbMenuSession?.transaction" @click="dbMenuAction('create')">{{ t('新建数据库') }}…</button>
      <button v-if="dbMenu.node&&dbMenuSession&&canCreateObject(dbMenuSession.kind,dbMenu.node)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('create-object')">{{t(dbMenuSession.kind==='mongodb'?'新建集合':'新建表')}}</button>
      <button v-if="dbMenu.node&&dbMenuSession?.kind==='mongodb'&&!protectedDatabase('mongodb',dbMenu.node.database||'')" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('create-view')">{{t('新建视图')}}</button>
      <button v-if="dbMenu.node&&dbMenuSession&&!isExtendedSql(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('backup-center')">{{t('备份管理')}}…</button>
      <button v-if="dbMenu.node&&dbMenuSession&&['mysql','mariadb','sqlite','mongodb'].includes(dbMenuSession.kind)&&!protectedDatabase(dbMenuSession.kind,dbMenu.node.database||'')" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('maintenance')">{{t('数据库维护')}}…</button>
      <button v-if="dbMenu.node&&dbMenuSession&&isMysqlFamily(dbMenuSession.kind)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('events')">{{t('事件管理')}}…</button>
      <button v-if="dbMenu.node&&dbMenuSession&&isMysqlFamily(dbMenuSession.kind)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('routines')">{{t('运行存储过程')}}…</button>
      <button v-if="dbMenuSession&&dbMenuSession.kind!=='redis'&&!isExtendedSql(dbMenuSession.kind)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('data-search')">{{t('搜索数据')}}…</button>
      <button v-if="dbMenuSession&&dbMenuSession.kind!=='sqlite'&&!isExtendedSql(dbMenuSession.kind)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('server-activity')">{{t('会话监控')}}…</button>
      <button v-if="dbMenuSession&&['mysql','mariadb','sqlite'].includes(dbMenuSession.kind)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('schema-model')">{{t('数据库模型')}}…</button>
      <button v-if="dbMenu.node&&dbMenuSession&&programKinds(dbMenuSession.kind).length" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('programs')">{{t('视图与程序对象')}}…</button>
      <button v-if="dbMenu.node && dbMenuSession && databaseCapabilities(dbMenuSession.kind).databaseAdministration" class="context-action danger" :disabled="protectedDatabase(dbMenuSession?.kind || 'mongodb',dbMenu.node.database || '') || dbMenuSession?.transaction" @click="dbMenuAction('drop')">{{ t('删除数据库') }}…</button>
      <template v-if="dbMenu.node"><div class="context-menu-divider"></div><button class="context-action" @click="dbMenuAction('query')">{{ t('新建查询') }}</button><button class="context-action" @click="dbMenuAction('search')">{{ t('查找数据库对象') }}…</button><div class="context-menu-divider"></div><button v-if="dbMenuSession && databaseCapabilities(dbMenuSession.kind).backup==='file'" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('sqlite-backup')">{{ t('备份数据库') }}…</button><button v-if="dbMenuSession&&['mysql','mariadb','sqlite'].includes(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('cli')">{{t('原生数据库 CLI')}}…</button><button v-if="dbMenuSession && databaseCapabilities(dbMenuSession.kind).backup==='native-tools'" class="context-action" @click="dbMenuAction('native')">{{ t('外部工具') }}…</button><button v-if="dbMenuSession?.connectionId&&dbMenuSession.kind!=='redis'&&!isExtendedSql(dbMenuSession.kind)&&migrationSupported(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('sync-structure')">{{t('结构同步')}}…</button><button v-if="dbMenuSession?.connectionId&&migrationSupported(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('transfer-data')">{{t('数据传输')}}…</button><button v-if="dbMenuSession?.kind!=='clickhouse'" class="context-action" @click="dbMenuAction('schema')">{{ t('导出结构脚本') }}…</button><button v-if="dbMenuSession?.kind!=='clickhouse'" class="context-action" @click="dbMenuAction('import')">{{ t('导入数据') }}…</button><button v-if="dbMenuSession?.kind!=='clickhouse'" class="context-action" @click="dbMenuAction('export')">{{ t('导出数据') }}…</button></template>
      <div class="context-menu-divider"></div><button class="context-action" @click="dbMenuAction('refresh')">{{ t('刷新') }}</button>
      </template>
    </div></Teleport>
    <DataCompareDialog v-if="compareDialog" :connections="connections" :source-id="compareDialog.sourceId" :database="compareDialog.database" :entity="compareDialog.entity" @close="compareDialog=undefined"/>
    <MigrationDialog v-if="migrationDialog" :connections="connections" :initial-mode="migrationDialog.mode" :source-id="migrationDialog.sourceId" :database="migrationDialog.database" :initial-objects="migrationDialog.objects" @close="migrationDialog=undefined"/>
    <NativeCliDialog v-if="cliDialog&&cliSession" :session="cliSession" :database="cliDialog.database" @close="cliDialog=undefined" @session="updateSession"/>
    <BackupCenterDialog v-if="backupDialog&&backupSession" :key="backupSession.id" :session="backupSession" :databases="explorers[backupDialog.sessionId]?.roots.map(r=>r.database||r.label)||[]" :initial-database="backupDialog.database" @close="backupDialog=undefined" @session="updateSession" @busy-change="backupBusyChanged" @native="backupNative" @maintenance="backupMaintenance" @disconnect="removeSession(backupSession.id)"/>
    <AutomationWorkspace v-if="automationOpen" @close="automationOpen=false"/>
    <DatabaseMaintenanceDialog v-if="maintenanceDialog&&maintenanceSession" :key="maintenanceSession.id" :session="maintenanceSession" :database="maintenanceDialog.database" @close="maintenanceDialog=undefined" @session="updateSession" @busy-change="maintenanceBusyChanged" @disconnect="removeSession(maintenanceSession.id)"/>
    <NativeToolDialog v-if="nativeDialog&&nativeSession" :key="nativeSession.id" :session="nativeSession" :database="nativeDialog.database" :initial-task="nativeDialog.task" :initial-entity="nativeDialog.entity" @close="closeNativeTool" @session="updateSession" @busy-change="nativeBusyChanged" @disconnect="removeSession(nativeSession.id);nativeDialog=undefined" />
    <ClickHouseAccountAdminDialog v-if="accountDialog&&accountSession?.kind==='clickhouse'" :key="accountSession.id" :session="accountSession" :databases="explorers[accountDialog]?.roots.map(r=>r.database||r.label)||[]" @close="accountDialog=undefined" @session="updateSession" @busy-change="accountBusyChanged" @disconnect="removeSession(accountSession.id)"/>
    <RedisAclAdminDialog v-else-if="accountDialog&&accountSession?.kind==='redis'" :key="accountSession.id" :session="accountSession" @close="accountDialog=undefined" @session="updateSession" @busy-change="accountBusyChanged" @disconnect="removeSession(accountSession.id)"/>
    <MongoAccountAdminDialog v-else-if="accountDialog&&accountSession?.kind==='mongodb'" :key="accountSession.id" :session="accountSession" :databases="explorers[accountDialog]?.roots.map(r=>r.database||r.label)||[]" :initial-database="accountInitialDatabase" @close="accountDialog=undefined" @session="updateSession" @busy-change="accountBusyChanged" @disconnect="removeSession(accountSession.id)"/>
    <MysqlAccountAdminDialog v-else-if="accountDialog&&accountSession" :key="accountSession.id" :session="accountSession" :databases="explorers[accountDialog]?.roots.map(r=>r.database||r.label)||[]" @close="accountDialog=undefined" @session="updateSession" @busy-change="accountBusyChanged" @disconnect="removeSession(accountSession.id)"/>
    <DatabaseActionsDialog v-if="dbDialog && dbDialogSession" :session="dbDialogSession" :database="dbDialog.database" :mode="dbDialog.mode" :initial-entity="dbDialog.entity" :existing="explorers[dbDialog.sessionId]?.roots.map(item=>item.database || item.label) || []" @close="dbDialog=undefined" @changed="databaseChanged" @select="databaseObjectSelected" @session="updateSession" />
    <SchemaModelDialog v-if="schemaModelDialog" :session="schemaModelSession" :database="schemaModelDialog.database" :initial-entities="schemaModelDialog.entities" @close="schemaModelDialog=undefined" @busy-change="schemaModelBusyChanged" @select="schemaModelSelected($event)" @edit="schemaModelDesign" @sql="schemaModelSql"/>
    <MysqlEventDialog v-if="advancedDialog?.kind==='events'&&advancedSession&&advancedDialog.database" :key="advancedSession.id+':'+advancedDialog.database" :session="advancedSession" :database="advancedDialog.database" :entity="advancedDialog.entity" @close="advancedDialog=undefined" @session="updateSession" @busy-change="advancedBusyChanged" @changed="advancedChanged" @disconnect="removeSession(advancedSession.id)"/>
    <MysqlRoutineDialog v-else-if="advancedDialog?.kind==='routines'&&advancedSession&&advancedDialog.database" :key="advancedSession.id+':'+advancedDialog.database" :session="advancedSession" :database="advancedDialog.database" :entity="advancedDialog.entity" @close="advancedDialog=undefined" @session="updateSession" @busy-change="advancedBusyChanged" @changed="advancedChanged" @disconnect="removeSession(advancedSession.id)"/>
    <DataSearchDialog v-else-if="advancedDialog?.kind==='search'&&advancedSession" :session="advancedSession" :database="advancedDialog.database" @close="advancedDialog=undefined" @busy-change="advancedBusyChanged" @select="advancedSearchSelected"/>
    <ServerActivityDialog v-else-if="advancedDialog?.kind==='activity'&&advancedSession" :key="advancedSession.id" :session="advancedSession" @close="advancedDialog=undefined" @session="updateSession" @busy-change="advancedBusyChanged" @disconnect="removeSession(advancedSession.id)"/>
    <ProgramDesignerDialog v-if="programDialog&&programDialogSession" :key="programDialogSession.id+':'+programDialog.database" :session="programDialogSession" :database="programDialog.database" :kind="programDialog.kind" :entity="programDialog.entity" @close="programDialog=undefined" @session="updateSession" @created="programChanged" @busy-change="programBusyChanged" @disconnect="removeSession(programDialogSession.id)"/>
    <MongoViewDesignerDialog v-if="viewDialog&&viewDialogSession" :session="viewDialogSession" :database="viewDialog.database" :entity="viewDialog.entity" :initial-source="viewDialog.source" :mode="viewDialog.mode" @close="viewDialog=undefined" @session="updateSession" @changed="mongoViewSaved"/>
    <CollectionDesignerDialog v-if="tableDialog&&tableDialogSession?.kind==='mongodb'" :session="tableDialogSession" :database="tableDialog.database" :entity="tableDialog.entity" @close="tableDialog=undefined" @session="updateSession" @created="tableCreated"/>
    <TableAlterDialog v-else-if="tableDialog&&tableDialogSession&&tableDialog.entity" :session="tableDialogSession" :database="tableDialog.database" :entity="tableDialog.entity" :initial-section="tableDialog.section" :initial-field="tableDialog.field" :initial-changes="tableDialog.modelChanges" :initial-revision="tableDialog.modelRevision" @close="tableDialog=undefined" @session="updateSession" @created="tableCreated"/>
    <TableDesignerDialog v-else-if="tableDialog&&tableDialogSession" :session="tableDialogSession" :database="tableDialog.database" @close="tableDialog=undefined" @session="updateSession" @created="tableCreated"/>
    <ObjectBatchDialog v-if="objectBatchDialog&&objectBatchSession" :session="objectBatchSession" :database="objectBatchDialog.database" :nodes="objectBatchDialog.nodes" :mode="objectBatchDialog.mode" @close="closeObjectBatch" @session="updateSession" @disconnect="removeSession(objectBatchSession.id);objectBatchDialog=undefined"/>
    <ObjectActionDialog v-if="objectDialog&&objectDialogSession" :session="objectDialogSession" :node="objectDialog.node" :mode="objectDialog.mode" @close="objectDialog=undefined" @session="updateSession" @changed="objectChanged" @rename-query="objectRenamedQuery"/>
    <CommandPalette v-if="paletteOpen" :entries="paletteEntries" @close="closePalette()" @choose="choosePalette"/>
    <Teleport to="body"><div v-if="tabMenu&&tabMenuItem" ref="tabMenuHost" class="connection-context-menu object-tab-menu" :style="{left:tabMenu.x+'px',top:tabMenu.y+'px'}" @contextmenu.prevent @pointerdown.stop>
      <button class="context-action" @click="tabAction('pin')">{{t(tabMenuItem.pinned?'取消固定':'固定标签页')}}</button>
      <button class="context-action" :disabled="!tabCanMove(-1)" @click="tabAction('moveLeft')">{{t('向左移动标签页')}}</button>
      <button class="context-action" :disabled="!tabCanMove(1)" @click="tabAction('moveRight')">{{t('向右移动标签页')}}</button>
      <div class="context-menu-divider"/>
      <button class="context-action" :disabled="!!tabMenuItem.pinned" @click="tabAction('close')">{{t('关闭当前对象标签页')}}</button>
      <button class="context-action" :disabled="!tabTargets('others').length" @click="tabAction('others')">{{t('关闭其他未固定标签页')}}</button>
      <button class="context-action" :disabled="!tabTargets('left').length" @click="tabAction('left')">{{t('关闭左侧未固定标签页')}}</button>
      <button class="context-action" :disabled="!tabTargets('right').length" @click="tabAction('right')">{{t('关闭右侧未固定标签页')}}</button>
      <button class="context-action" :disabled="!tabTargets('all').length" @click="tabAction('all')">{{t('关闭全部未固定标签页')}}</button>
    </div></Teleport>
    <PreferencesDialog v-if="preferencesOpen" v-show="!dialogOpen" :connection-busy="busy" @create-connection="newConnection" @new-window="newWorkspaceWindow" @close="preferencesOpen=false" />
    <ConnectionDialog v-if="dialogOpen" :draft="connectionDraft" @close="dialogOpen = false" @saved="refreshConnections" @connected="startSession" />
    <ConfirmDialog v-if="confirmation" v-bind="confirmation" @confirm="answer(true)" @cancel="answer(false)" />
  </main>
</template>
