<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '../i18n'
import {bindingLabel} from '../shortcuts'
import {menuKeyboard} from '../menu-keyboard'
import type { ConnectionAppearancePatch, SavedConnection, SessionInfo } from '../../shared/types'
import {databaseCapabilities} from '../../shared/database-capabilities'
import {databaseNames} from '../../shared/connection-form'
import { colorStyle } from '../../shared/connection-appearance'
import {connectionMatches,sessionMatches} from '../../shared/navigation-tree'
import type {DatabaseKind} from '../../shared/types'
import ConnectionColorPicker from './ConnectionColorPicker.vue'
import DatabaseIcon from './DatabaseIcon.vue'
import UiIcon from './UiIcon.vue'

const props = defineProps<{ connections: SavedConnection[]; sessions: SessionInfo[]; current: string | null; busy: boolean; resourceMatches?:(id:string,query:string,activeOnly:boolean)=>boolean; canLocate?:boolean;renameGroup?:(previous:string,next:string)=>Promise<boolean> }>()
const emit = defineEmits<{
  refresh: []; refreshAll: []; closeAll: []; create: []; connect: [connection: SavedConnection]; activate: [id: string]; disconnect: [id: string];
  edit: [connection: SavedConnection]; remove: [connection: SavedConnection]; import: []; export: [id?: string];
  appearance: [id: string, patch: ConnectionAppearancePatch]; resourceMenu:[event:MouseEvent,sessionId:string]; createDatabase:[sessionId:string]; refreshResources:[sessionId:string]; collapseAll:[]; locate:[]
}>()
const refreshShortcut=computed(()=>bindingLabel('refresh'))
const navigationInput=ref<HTMLInputElement>()
function focusSearch(){navigationInput.value?.focus();navigationInput.value?.select()}
const filter = ref('')
const filtersOpen=ref(false),engineFilter=ref<DatabaseKind|'all'>('all'),starredOnly=ref(false),activeOnly=ref(false),flatten=ref(false)
const engines=Object.keys(databaseNames) as DatabaseKind[]
const filterActive=computed(()=>engineFilter.value!=='all'||starredOnly.value||activeOnly.value)
const hasFilters=computed(()=>filterActive.value||!!filter.value.trim())
const navKey='dbex.navigation-preferences.v1'
function clearFilters(restoreFocus=false){filter.value='';engineFilter.value='all';starredOnly.value=false;activeOnly.value=false;if(restoreFocus)focusSearch()}
function clearSearch(){filter.value='';focusSearch()}
function searchKey(event:KeyboardEvent){if(event.key==='Escape'&&!event.isComposing){event.preventDefault();event.stopPropagation();clearSearch()}}
function collapseAll(){
 filter.value='';activeOnly.value=false
 collapsed.value=[...groupNames.value];collapsedSessions.value=props.sessions.map(s=>s.id);emit('collapseAll')
}
function reveal(sessionId:string){
 const session=props.sessions.find(s=>s.id===sessionId)
 if(!session)return
 clearFilters()
 const connection=props.connections.find(c=>c.id===session.connectionId)
 if(connection?.group)collapsed.value=collapsed.value.filter(g=>g!==connection.group)
 expandSession(sessionId)
}
defineExpose({reveal,focusSearch})
function toggleStar(c:SavedConnection){if(!props.busy&&!c.locked)emit('appearance',c.id,{starred:!c.starred})}

const managerOpen=ref(false),managerFilter=ref('')
const rootMenu=ref<{x:number;y:number}>(),rootHost=ref<HTMLElement>()
let rootOrigin:HTMLElement|undefined,groupOrigin:HTMLElement|undefined,menuOrigin:HTMLElement|undefined
function restoreOrigin(origin:HTMLElement|undefined){
 if(origin?.isConnected&&origin.getClientRects().length&&!origin.matches(':disabled'))origin.focus({preventScroll:true})
}
function closeRootMenu(restore=false){rootMenu.value=undefined;if(restore)restoreOrigin(rootOrigin);rootOrigin=undefined}
function closeGroupMenu(restore=false){groupMenu.value=undefined;if(restore)restoreOrigin(groupOrigin);groupOrigin=undefined}
const newGroupOpen=ref(false),newGroupName=ref(''),groupError=ref(''),renamingGroup=ref(''),groupMenu=ref<{name:string;x:number;y:number}>(),groupMenuHost=ref<HTMLElement>(),groupSaving=ref(false)
const emptyGroups=ref<string[]>([])
const groupStorageKey='dbex.connection-groups.v1'
function loadGroups(){
 try{const values=JSON.parse(localStorage.getItem(groupStorageKey)||'[]');if(Array.isArray(values))emptyGroups.value=[...new Set<string>(values.filter(v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=80&&!/[\u0000-\u001f]/.test(v)))].slice(0,1000)}catch{}
}
function groupStorageChanged(event:StorageEvent){if(event.key===groupStorageKey)loadGroups()}
function persistGroups(){try{localStorage.setItem(groupStorageKey,JSON.stringify(emptyGroups.value))}catch{}}
const managed=computed(()=>props.connections.filter(c=>connectionMatches(c,managerFilter.value)))
async function showRootMenu(event:MouseEvent){
 if(props.busy)return
 closeMenu();closeGroupMenu();rootOrigin=(event.target as HTMLElement)?.closest<HTMLElement>('button,[tabindex]')||navigationInput.value;const point={x:event.clientX,y:event.clientY};rootMenu.value=point
 await nextTick()
 if(rootMenu.value&&rootHost.value){const r=rootHost.value.getBoundingClientRect();rootMenu.value={x:Math.max(4,Math.min(point.x,window.innerWidth-r.width-4)),y:Math.max(4,Math.min(point.y,window.innerHeight-r.height-4))};rootHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})}
}
function rootAction(action:'new'|'close'|'manage'|'group'|'refresh'){
 closeRootMenu(true)
 if(props.busy)return
 if(action==='new')emit('create')
 else if(action==='close')emit('closeAll')
 else if(action==='manage'){managerFilter.value='';managerOpen.value=true}
 else if(action==='group'){renamingGroup.value='';newGroupName.value='';groupError.value='';newGroupOpen.value=true}
 else emit('refreshAll')
}
function removeEmptyGroup(name:string){if(props.busy||props.connections.some(c=>c.group===name))return;emptyGroups.value=emptyGroups.value.filter(x=>x!==name);persistGroups()}
async function showGroupMenu(event:MouseEvent|KeyboardEvent,name:string){
 if(props.busy)return
 event.preventDefault();event.stopPropagation();closeRootMenu();closeMenu();groupOrigin=event.currentTarget as HTMLElement
 const rect=(event.currentTarget as HTMLElement).getBoundingClientRect(),point={x:'clientX' in event?event.clientX:rect.left,y:'clientY' in event?event.clientY:rect.bottom}
 groupMenu.value={name,...point};await nextTick()
 if(groupMenu.value&&groupMenuHost.value){const bounds=groupMenuHost.value.getBoundingClientRect();groupMenu.value={name,x:Math.max(4,Math.min(point.x,window.innerWidth-bounds.width-4)),y:Math.max(4,Math.min(point.y,window.innerHeight-bounds.height-4))};groupMenuHost.value.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true})}
}
function startGroupRename(){
 if(!groupMenu.value)return
 renamingGroup.value=groupMenu.value.name;newGroupName.value=renamingGroup.value;groupError.value='';newGroupOpen.value=true;groupMenu.value=undefined
}
async function createGroup(){
 const name=newGroupName.value.trim()
 if(!name||name.length>80||/[\u0000-\u001f]/.test(name))return
 if(groupSaving.value||props.busy)return
 const previous=renamingGroup.value
 if(name===previous){newGroupOpen.value=false;return}
 if(groupNames.value.some(x=>x===name)){groupError.value=t('分组已存在');return}
 if(previous){
  groupSaving.value=true
  try{
   if(props.connections.some(c=>c.group===previous)&&(!props.renameGroup||!await props.renameGroup(previous,name))){groupError.value=t('分组重命名失败');return}
   emptyGroups.value=emptyGroups.value.map(g=>g===previous?name:g);persistGroups()
   collapsed.value=collapsed.value.map(g=>g===previous?name:g);newGroupOpen.value=false;renamingGroup.value='';return
  }finally{groupSaving.value=false}
 }
 emptyGroups.value=[...emptyGroups.value,name];persistGroups();collapsed.value=collapsed.value.filter(x=>x!==name);newGroupOpen.value=false
}
function managerAction(action:'open'|'edit'|'remove'|'export'|'group',c:SavedConnection){
 if(props.busy)return
 if(action==='export'){emit('export',c.id);return}
 if(action==='group'){managerOpen.value=false;groupName.value=c.group||'';groupTarget.value=c.id;return}
 managerOpen.value=false
 if(action==='open')open(c)
 else if(action==='edit')emit('edit',c)
 else emit('remove',c)
}

const selected = ref('')
// A tree selection is singular; changing workspace tabs also updates its row.
// Selecting an offline connection can still inspect that row without connecting.
watch(()=>props.current,id=>{selected.value=props.sessions.find(session=>session.id===id)?.connectionId||''},{immediate:true})
const menu = ref<{ id: string; x: number; y: number }>()
const menuHost = ref<HTMLElement>()
const colorHost=ref<HTMLElement>()
const colorMenu=ref<{x:number;y:number}>()
const groupTarget = ref<string>()
const groupName = ref('')
const collapsed = ref<string[]>([])
const collapsedSessions=ref<string[]>([])
function sessionExpanded(id:string){return !collapsedSessions.value.includes(id)}
function expandSession(id:string){collapsedSessions.value=collapsedSessions.value.filter(value=>value!==id)}
function toggleSession(id:string){collapsedSessions.value=sessionExpanded(id)?[...collapsedSessions.value,id]:collapsedSessions.value.filter(value=>value!==id)}
watch(()=>props.sessions.map(item=>item.id),ids=>{collapsedSessions.value=collapsedSessions.value.filter(id=>ids.includes(id))})
const dragging = ref('')
const groupNames = computed(() => [...new Set([...emptyGroups.value,...props.connections.map(item => item.group).filter((x): x is string => Boolean(x))])].sort((a,b)=>a.localeCompare(b)))
function searchResources(session:SessionInfo|undefined,query:string){return !!session&&!!props.resourceMatches?.(session.id,query,activeOnly.value)}
const filtered=computed(()=>props.connections.filter(item=>{
 if(engineFilter.value!=='all'&&item.kind!==engineFilter.value||starredOnly.value&&!item.starred||activeOnly.value&&!active(item))return false
 return connectionMatches(item,filter.value)||searchResources(active(item),filter.value)
}))
function resourceQuery(item:SavedConnection){return connectionMatches(item,filter.value)?'':filter.value.trim()}
function resourcesVisible(session:SessionInfo,query:string){return sessionExpanded(session.id)||!!filter.value.trim()||activeOnly.value&&searchResources(session,query)}

const groups = computed(() => {
  const result = new Map<string, SavedConnection[]>()
  if(flatten.value)return [['',filtered.value]] as [string,SavedConnection[]][]
  for(const group of emptyGroups.value)if(!filterActive.value&&(!filter.value.trim()||group.toLowerCase().includes(filter.value.trim().toLowerCase())))result.set(group,[])
  for (const connection of filtered.value) {
    const group = connection.group || ''
    if (!result.has(group)) result.set(group, [])
    result.get(group)!.push(connection)
  }
  return [...result.entries()].sort(([a], [b]) => a ? b ? a.localeCompare(b) : 1 : b ? -1 : 0)
})
const temporary=computed(()=>props.sessions.filter(item=>!item.connectionId&&!starredOnly.value&&(engineFilter.value==='all'||item.kind===engineFilter.value)&&(sessionMatches(item,filter.value)||searchResources(item,filter.value))))
const navigationEmpty=computed(()=>!filtered.value.length&&!temporary.value.length&&!groups.value.some(([name])=>!!name))
const menuConnection = computed(() => props.connections.find(item => item.id === menu.value?.id))
const groupConnection = computed(() => props.connections.find(item => item.id === groupTarget.value))
function active(connection: SavedConnection) { return props.sessions.find(item => item.connectionId === connection.id && item.id === props.current) || props.sessions.find(item => item.connectionId === connection.id) }
function select(connection: SavedConnection) {
  selected.value = connection.id
  const session = active(connection)
  if (session) emit('activate', session.id)
}
function open(connection: SavedConnection) {
  if (props.busy || connection.locked) return
  selected.value = connection.id
  const session = active(connection)
  if (session) { expandSession(session.id);emit('activate', session.id) }
  else emit('connect', connection)
}
function toggleConnection(connection:SavedConnection){
 const session=active(connection)
 if(session)toggleSession(session.id)
 else open(connection)
}
function connectionTooltip(connection:SavedConnection){
 return [connection.name,connection.host,connection.sshEnabled?'SSH':'',connection.tlsEnabled?'TLS':'',connection.proxyEnabled?'PROXY':''].filter(Boolean).join(' · ')
}
function resourceAction(event:MouseEvent,action:'menu'|'refresh'|'create'){
 const connection=menuConnection.value
 const session=connection&&active(connection)
 if(!session||props.busy)return
 if(action==='menu')emit('resourceMenu',event,session.id)
 else if(action==='create')emit('createDatabase',session.id)
 else emit('refreshResources',session.id)
 closeMenu()
}
function expanded(group: string) { return Boolean(filter.value.trim())||filterActive.value || !collapsed.value.includes(group) }
function toggleGroup(group: string) {
  collapsed.value = collapsed.value.includes(group) ? collapsed.value.filter(x => x !== group) : [...collapsed.value, group]
}
function closeColorMenu(){colorMenu.value=undefined}
function closeMenu(restore=false) { closeColorMenu();menu.value = undefined;if(restore)restoreOrigin(menuOrigin);menuOrigin=undefined }
async function showColorMenu(event:MouseEvent|KeyboardEvent){
 if(!menu.value||menuConnection.value?.locked||props.busy)return
 const anchor=(event.currentTarget as HTMLElement).getBoundingClientRect()
 const parent=menuHost.value?.getBoundingClientRect()
 if(!parent)return
 colorMenu.value={x:Math.max(4,Math.min(parent.right-1,window.innerWidth-280)),y:anchor.top}
 await nextTick()
 if(!colorMenu.value||!colorHost.value||!menu.value)return
 const rect=colorHost.value.getBoundingClientRect(),width=rect.width
 const right=parent.right-1,left=parent.left-width+1
 colorMenu.value={x:Math.max(4,Math.min(right+width<=window.innerWidth-4?right:left>=4?left:window.innerWidth-width-4,window.innerWidth-width-4)),y:Math.max(4,Math.min(anchor.top,window.innerHeight-rect.height-4))}
 if(event.type==='click'||event.type==='keydown')colorHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
}
async function showMenu(event: MouseEvent, connection: SavedConnection, button = false) {
  if (props.busy) return
  selected.value = connection.id
  closeGroupMenu();closeRootMenu();menuOrigin=event.currentTarget as HTMLElement
  closeColorMenu()
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = button ? bounds.left : event.clientX
  const y = button ? bounds.bottom : event.clientY
  menu.value = { id: connection.id, x: Math.max(4, Math.min(x, window.innerWidth - 276)), y: Math.max(4, Math.min(y, window.innerHeight - 80)) }
  await nextTick()
  if (!menu.value || !menuHost.value) return
  const rect = menuHost.value.getBoundingClientRect()
  menu.value.y = Math.max(4, Math.min(menu.value.y, window.innerHeight - rect.height - 6))
  menuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}
function menuAction(action: 'open' | 'disconnect' | 'edit' | 'export' | 'remove' | 'group' | 'star') {
  const connection = menuConnection.value
  closeMenu(true)
  if (!connection || props.busy) return
  if (action === 'open') open(connection)
  else if (action === 'disconnect') { const session = active(connection); if (session) emit('disconnect', session.id) }
  else if (action === 'star') toggleStar(connection)
  else if (action === 'edit') emit('edit', connection)
  else if (action === 'export') emit('export', connection.id)
  else if (action === 'remove') emit('remove', connection)
  else { groupName.value = connection.group || ''; groupTarget.value = connection.id }
}
function setColor(value: string | undefined) {
  const connection = menuConnection.value
  if (!connection || props.busy || connection.locked) return
  closeMenu()
  emit('appearance', connection.id, { color: value || null })
}
function setGroup(value: string) {
  const connection = groupConnection.value
  if (!connection || props.busy || connection.locked) return
  const next = value.trim()
  groupTarget.value = undefined
  if (next) collapsed.value = collapsed.value.filter(x => x !== next)
  emit('appearance', connection.id, { group: next || null })
}
function startDrag(event: DragEvent, connection: SavedConnection) {
  if (props.busy || connection.locked || !event.dataTransfer) { event.preventDefault(); return }
  dragging.value = connection.id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-dbex-connection', connection.id)
}
function dropGroup(event: DragEvent, group: string) {
  const id = dragging.value
  dragging.value = ''
  if (!id || props.busy || event.dataTransfer?.getData('application/x-dbex-connection') !== id) return
  const item = props.connections.find(c => c.id === id)
  if (!item || item.locked || (item.group || '') === group) return
  collapsed.value = collapsed.value.filter(x => x !== group)
  emit('appearance', id, { group: group || null })
}
function resizeMenus(){closeMenu();closeRootMenu();closeGroupMenu()}
function outside(event: PointerEvent) { if(groupMenu.value&&!groupMenuHost.value?.contains(event.target as Node))groupMenu.value=undefined; if(rootMenu.value&&!rootHost.value?.contains(event.target as Node))rootMenu.value=undefined; if (menu.value && !menuHost.value?.contains(event.target as Node)&&!colorHost.value?.contains(event.target as Node)) closeMenu() }
function key(event: KeyboardEvent) { if(event.defaultPrevented||event.isComposing)return
 if(event.key==='Tab'&&(rootMenu.value||groupMenu.value||menu.value)){
  // Return to the trigger before the browser performs its normal Tab movement.
  if(rootMenu.value)closeRootMenu(true);else if(groupMenu.value)closeGroupMenu(true);else closeMenu(true)
  event.stopPropagation();return
 }
 if(rootMenu.value){menuKeyboard(event,rootHost.value,()=>closeRootMenu(true));return}
 if(groupMenu.value){menuKeyboard(event,groupMenuHost.value,()=>closeGroupMenu(true));return}
 if(menu.value&&!colorMenu.value&&['ArrowUp','ArrowDown','Home','End','Escape'].includes(event.key)){menuKeyboard(event,menuHost.value,()=>closeMenu(true));return}
 if(event.key==='Escape'&&newGroupOpen.value){if(!groupSaving.value)newGroupOpen.value=false;return}
 if(event.key==='Escape'&&managerOpen.value){managerOpen.value=false;return}
 if(event.key==='Escape'){
  if(colorMenu.value){event.preventDefault();event.stopPropagation();closeColorMenu();menuHost.value?.querySelector<HTMLButtonElement>('.context-color-trigger')?.focus();return}
  closeMenu();groupTarget.value=undefined
 }
}
onMounted(() => {
  loadGroups();window.addEventListener('storage',groupStorageChanged)
  try{const saved=JSON.parse(localStorage.getItem(navKey)||'{}');flatten.value=saved.flatten===true}catch{}
  try { const saved = JSON.parse(localStorage.getItem('dbex.collapsed-groups') || '[]'); if (Array.isArray(saved)) collapsed.value = saved.filter(x => typeof x === 'string').slice(0, 200) } catch { /* Optional preference. */ }
  window.addEventListener('pointerdown', outside)
  window.addEventListener('keydown', key)
  window.addEventListener('resize', resizeMenus)
})
watch(flatten,value=>{try{localStorage.setItem(navKey,JSON.stringify({flatten:value}))}catch{}})
watch(collapsed, value => { try { localStorage.setItem('dbex.collapsed-groups', JSON.stringify(value)) } catch { /* Optional preference. */ } })
onBeforeUnmount(() => { window.removeEventListener('storage',groupStorageChanged);window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', key); window.removeEventListener('resize', resizeMenus) })
</script>
<template>
  <aside class="sidebar connection-sidebar" @contextmenu.prevent="showRootMenu">
    <div class="sidebar-label"><span class="sidebar-heading-title"><UiIcon name="database"/>{{ t('连接列表') }}</span><div class="sidebar-heading-actions"><button type="button" class="ghost-icon" :title="t('管理连接')" :aria-label="t('管理连接')" :disabled="busy" @click="rootAction('manage')"><UiIcon name="settings"/></button><button type="button" class="ghost-icon" :title="t('＋ 新建连接')" :aria-label="t('＋ 新建连接')" :disabled="busy" @click="emit('create')"><UiIcon name="add"/></button><button type="button" class="ghost-icon" :title="t('刷新连接')" :aria-label="t('刷新连接')" :disabled="busy" @click="emit('refresh')"><UiIcon name="refresh"/></button></div></div>
    <div class="sidebar-search navigation-search">
      <div class="navigation-search-input"><UiIcon name="search"/><input ref="navigationInput" v-model="filter" :aria-label="t('筛选连接')" :placeholder="t('搜索连接 / 已加载对象')" @keydown="searchKey"/><button v-if="filter" type="button" class="ghost-icon" :title="t('清除搜索')" :aria-label="t('清除搜索')" @click="clearSearch"><UiIcon name="close"/></button></div>
      <div class="navigation-tools"><span class="navigation-result-count">{{t('连接数')}} {{filtered.length+temporary.length}}</span><button type="button" class="ghost-icon" :class="{selected:filtersOpen||filterActive}" :aria-expanded="filtersOpen" :title="t('导航筛选')" :aria-label="t('导航筛选')" @click="filtersOpen=!filtersOpen"><UiIcon name="filter"/></button><button type="button" class="ghost-icon" :class="{selected:starredOnly}" :aria-pressed="starredOnly" :title="t('仅收藏连接')" :aria-label="t('仅收藏连接')" @click="starredOnly=!starredOnly"><UiIcon name="star"/></button><button type="button" class="ghost-icon" :disabled="busy||!canLocate" :title="t('定位当前对象')" :aria-label="t('定位当前对象')" @click="emit('locate')"><UiIcon name="locate"/></button><button type="button" class="ghost-icon" :title="t('折叠全部')" :aria-label="t('折叠全部')" :disabled="busy" @click="collapseAll"><UiIcon name="collapse"/></button></div>
      <div v-if="filtersOpen" class="navigation-filters"><label class="inline-field navigation-engine-filter">{{t('数据库类型')}}<select v-model="engineFilter" :aria-label="t('导航数据库类型')"><option value="all">{{t('全部')}}</option><option v-for="kind in engines" :key="kind" :value="kind">{{t(databaseNames[kind])}}</option></select></label><label class="inline-field"><input type="checkbox" v-model="activeOnly"/>{{t('仅活动对象')}}</label><label class="inline-field"><input type="checkbox" v-model="flatten"/>{{t('扁平连接显示')}}</label></div>
      <div v-if="hasFilters" class="navigation-filter-summary" role="status"><span v-if="engineFilter!=='all'" class="navigation-filter-chip">{{t(databaseNames[engineFilter])}}</span><span v-if="starredOnly" class="navigation-filter-chip">{{t('仅收藏连接')}}</span><span v-if="activeOnly" class="navigation-filter-chip">{{t('仅活动对象')}}</span><span v-if="filter.trim()" class="navigation-filter-query" :title="filter.trim()">{{filter.trim()}}</span><button v-if="!navigationEmpty" type="button" class="navigation-clear-filters" @click="clearFilters(true)">{{t('清除筛选')}}</button></div>
      <small v-if="filter.trim()" class="navigation-search-hint">{{t('仅搜索已加载的对象，不自动连接或扫描数据库。')}}</small>
    </div>
    <div class="saved-list connection-tree" @scroll="closeMenu();rootMenu=undefined;groupMenu=undefined">
      <template v-for="[group, items] in groups" :key="group">
        <div v-if="group" class="connection-group" :data-group="group" @dragover.prevent @drop.prevent="dropGroup($event, group)">
          <button class="group-toggle" type="button" :aria-expanded="expanded(group)" @click="toggleGroup(group)" @contextmenu.stop.prevent="showGroupMenu($event,group)" @keydown.shift.f10.prevent.stop="showGroupMenu($event,group)"><span class="tree-chevron" :class="{ expanded: expanded(group) }" aria-hidden="true">›</span><span class="folder-icon" aria-hidden="true"><svg viewBox="0 0 20 16" fill="currentColor"><path d="M1 3a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2Z"/></svg></span><span class="ellipsis group-name">{{ group }}</span><span class="group-count">{{ items.length }}</span></button><button v-if="emptyGroups.includes(group)&&!connections.some(c=>c.group===group)" class="ghost-icon empty-group-remove" :title="t('删除空分组')" :aria-label="t('删除空分组')+' '+group" :disabled="busy" @click.stop="removeEmptyGroup(group)">×</button>
        </div>
        <template v-if="!group || expanded(group)">
          <template v-for="connection in items" :key="connection.id">
          <div class="connection-item" :class="{ 'has-color': !!connection.color, 'is-selected': selected === connection.id, 'in-group': !!group, 'is-open': !!active(connection) }" :style="colorStyle(connection.color)" :data-connection-id="connection.id" :data-color="connection.color || ''" :title="connectionTooltip(connection)" tabindex="0" :draggable="!connection.locked && !busy" @click="select(connection)" @dblclick="open(connection)" @keydown.enter.self.prevent="open(connection)" @keydown.shift.f10.prevent="showMenu($event as unknown as MouseEvent, connection, true)" @contextmenu.prevent.stop="showMenu($event, connection)" @dragstart="startDrag($event, connection)" @dragend="dragging = ''">
            <button type="button" class="tree-chevron connection-chevron" :class="{expanded:!!active(connection)&&resourcesVisible(active(connection)!,resourceQuery(connection))}" :aria-expanded="!!active(connection)&&resourcesVisible(active(connection)!,resourceQuery(connection))" :aria-label="t(active(connection)&&sessionExpanded(active(connection)!.id)?'折叠连接':'展开连接')+' '+connection.name" :disabled="busy||connection.locked" @click.stop="toggleConnection(connection)" @dblclick.stop>›</button>
            <DatabaseIcon :kind="connection.kind" size="small" />
            <div class="connection-description"><div class="connection-title"><strong :title="connectionTooltip(connection)">{{ connection.name }}</strong><span :class="['connection-indicator',{online:!!active(connection)}]" :title="t(active(connection)?'已连接':'未连接')"></span><span v-if="connection.starred" class="connection-star" :title="t('已收藏连接')">★</span><span v-if="connection.locked" class="tiny-badge">{{ t('待迁移') }}</span><span v-if="active(connection)?.transaction" class="tiny-badge">TX</span><span v-if="active(connection)?.writable" class="tiny-badge write">RW</span></div></div>
            <div class="connection-actions"><button v-if="!active(connection)" class="ghost-icon row-connect" :title="t('连接')" :aria-label="t('连接')" :disabled="busy || connection.locked" @click.stop="open(connection)" @dblclick.stop><UiIcon name="play"/></button><button class="ghost-icon row-menu" :title="t('连接菜单')" :aria-label="t('连接菜单')" :aria-expanded="menu?.id === connection.id" :disabled="busy" @pointerdown.stop @click.stop="showMenu($event, connection, true)" @dblclick.stop><UiIcon name="more"/></button></div>
          </div>
          <slot v-if="active(connection)&&resourcesVisible(active(connection)!,resourceQuery(connection))" name="resources" :session="active(connection)!" :grouped="!!group" :query="resourceQuery(connection)" :active-only="activeOnly" />
          </template>
        </template>
      </template>
      <template v-if="temporary.length">
        <div class="sidebar-label temporary-heading"><span>{{ t('活动会话') }}</span><span>{{ temporary.length }}</span></div>
        <template v-for="session in temporary" :key="session.id">
          <div class="temporary-session-row" :class="{selected:current===session.id}">
            <button type="button" class="tree-chevron connection-chevron" :class="{expanded:sessionExpanded(session.id)}" :aria-expanded="sessionExpanded(session.id)" :aria-label="t(sessionExpanded(session.id)?'折叠连接':'展开连接')+' '+session.name" @click="toggleSession(session.id)">›</button>
            <button type="button" class="active-item" @click="emit('activate',session.id)" :title="session.name+' · '+session.displayHost"><DatabaseIcon :kind="session.kind" size="small" /><span class="ellipsis">{{ session.name }}</span><span v-if="session.transaction" class="tiny-badge">TX</span><span v-if="session.writable" class="tiny-badge write">RW</span></button>
            <button v-if="session.kind!=='redis'" type="button" class="ghost-icon" :title="t('数据库菜单')" :disabled="busy" @click="emit('resourceMenu',$event,session.id)">···</button><button class="ghost-icon" type="button" :title="t('刷新资源树')" :disabled="busy" @click="emit('refreshResources',session.id)">↻</button>
          </div>
          <slot v-if="resourcesVisible(session,filter)" name="resources" :session="session" :grouped="false" :query="sessionMatches(session,filter)?'':filter.trim()" :active-only="activeOnly" />
        </template>
      </template>
      <div v-if="dragging" class="ungroup-drop" @dragover.prevent @drop.prevent="dropGroup($event, '')">{{ t('移出分组') }}</div>
      <div v-if="navigationEmpty" class="sidebar-empty"><UiIcon :name="hasFilters?'search':'database'"/><strong>{{ connections.length ? t('没有匹配的连接') : t('创建连接，或导入已有连接备份。') }}</strong><button v-if="hasFilters" type="button" class="btn secondary small" @click="clearFilters(true)">{{t('清除筛选')}}</button></div>
    </div>

    <div class="sidebar-bottom"><button class="btn secondary small" :disabled="busy" @click="emit('import')">{{ t('导入连接') }}</button><button class="btn secondary small" :disabled="busy || !connections.length" :title="t('导出全部连接及加密凭据')" @click="emit('export')">{{ t('导出连接') }}</button></div>
    <Teleport to="body">
      <div v-if="rootMenu" ref="rootHost" class="connection-context-menu connection-root-menu" :style="{left:rootMenu.x+'px',top:rootMenu.y+'px'}" @pointerdown.stop @contextmenu.prevent>
        <button class="context-action" @click="rootAction('new')">{{t('新建连接')}}</button>
        <button class="context-action" :disabled="busy||!sessions.length" @click="rootAction('close')">{{t('关闭所有连接')}}</button>
        <button class="context-action" @click="rootAction('manage')">{{t('管理连接')}}…</button>
        <div class="context-menu-divider"></div>
        <button class="context-action" @click="rootAction('group')">{{t('新建组')}}</button>
        <div class="context-menu-divider"></div>
        <button class="context-action root-refresh" @click="rootAction('refresh')"><span>{{t('刷新')}}</span><small>{{refreshShortcut}}</small></button>
      </div>
      <div v-if="managerOpen" class="modal-backdrop" @click.self="managerOpen=false" @contextmenu.stop>
        <section class="dialog connection-manager" role="dialog" aria-modal="true" :aria-label="t('管理连接')">
          <header class="dialog-header"><h2>{{t('管理连接')}}</h2><button class="icon-button" :aria-label="t('关闭')" @click="managerOpen=false">×</button></header>
          <div class="connection-manager-toolbar"><button class="btn primary" :disabled="busy" @click="managerOpen=false;emit('create')">＋ {{t('新建连接')}}</button><button class="btn secondary" :disabled="busy" @click="emit('refreshAll')">{{t('刷新')}}</button><button class="btn secondary" :disabled="busy" @click="managerOpen=false;rootAction('group')">{{t('新建组')}}</button><input v-model="managerFilter" :aria-label="t('筛选连接')" :placeholder="t('搜索名称 / 主机')"/></div>
          <div class="connection-manager-scroll"><table><thead><tr><th>{{t('名称')}}</th><th>{{t('数据库类型')}}</th><th>{{t('主机')}}</th><th>{{t('分组名称')}}</th><th>{{t('操作')}}</th></tr></thead><tbody>
            <tr v-for="c in managed" :key="c.id"><td><span class="manager-name"><DatabaseIcon :kind="c.kind" size="small"/>{{c.name}}<button class="ghost-icon manager-star" :disabled="busy||c.locked" :aria-label="t(c.starred?'取消收藏连接':'收藏连接')+' '+c.name" :aria-pressed="!!c.starred" @click="toggleStar(c)">{{c.starred?'★':'☆'}}</button></span></td><td>{{c.kind}}</td><td>{{c.host}}</td><td>{{c.group||'—'}}</td><td class="manager-actions"><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('open',c)">{{t('连接')}}</button><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('edit',c)">{{t('编辑连接')}}</button><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('group',c)">{{t('移动到分组')}}</button><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('export',c)">{{t('导出此连接')}}</button><button class="btn secondary small danger-text" :disabled="busy" @click="managerAction('remove',c)">{{t('删除配置')}}</button></td></tr>
          </tbody></table><p v-if="!managed.length" class="sidebar-empty">{{t('没有匹配的连接')}}</p></div>
          <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="managerOpen=false;emit('import')">{{t('导入连接')}}</button><button class="btn secondary" :disabled="busy||!connections.length" @click="emit('export')">{{t('导出连接')}}</button><span class="toolbar-spacer"></span><button class="btn secondary" @click="managerOpen=false">{{t('关闭')}}</button></footer>
        </section>
      </div>
      <div v-if="groupMenu" ref="groupMenuHost" class="connection-context-menu group-context-menu" :style="{left:groupMenu.x+'px',top:groupMenu.y+'px'}" @pointerdown.stop @contextmenu.prevent><button class="context-action" @click="startGroupRename">{{t('重命名分组')}}</button></div>
      <div v-if="newGroupOpen" class="modal-backdrop" @click.self="!groupSaving&&(newGroupOpen=false)"><section class="dialog" role="dialog" :aria-label="t(renamingGroup?'重命名分组':'新建组')" style="width:min(440px,90vw)"><header class="dialog-header"><h2>{{t(renamingGroup?'重命名分组':'新建组')}}</h2></header><form @submit.prevent="createGroup"><div class="dialog-body"><label class="field field-wide">{{t('分组名称')}}<input v-model="newGroupName" maxlength="80" :aria-label="t('分组名称')" :disabled="groupSaving" autofocus/></label><p v-if="groupError" class="inline-message error">{{groupError}}</p></div><footer class="dialog-footer"><button type="button" class="btn secondary" @click="newGroupOpen=false" :disabled="groupSaving">{{t('取消')}}</button><button type="submit" class="btn primary" :disabled="!newGroupName.trim()||groupSaving">{{t('确认')}}</button></footer></form></section></div>

      <div v-if="menu && menuConnection" ref="menuHost" class="connection-context-menu connection-main-menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @pointerdown.stop @contextmenu.prevent>
        <div class="context-title"><strong>{{ menuConnection.name }}</strong><small>{{ menuConnection.host }}</small></div>
        <button v-if="!active(menuConnection)" class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('open')">{{ t('连接') }}</button>
        <button v-if="active(menuConnection)" class="context-action" type="button" @pointerenter="closeColorMenu" @click="menuAction('disconnect')">{{ t('断开连接') }}</button>
        <button v-if="active(menuConnection)&&databaseCapabilities(menuConnection.kind).databaseAdministration" class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="active(menuConnection)?.transaction" @click="resourceAction($event,'create')">{{ t('新建数据库') }}…</button>
        <button v-if="active(menuConnection)" class="context-action" type="button" @pointerenter="closeColorMenu" @click="resourceAction($event,'refresh')">{{ t(menuConnection.kind==='redis'?'刷新资源树':'刷新数据库') }}</button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('star')">{{ t(menuConnection.starred?'取消收藏连接':'收藏连接') }}</button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('edit')">{{ t('编辑连接') }}</button>
        <button v-if="!menuConnection.locked" class="context-action context-color-trigger" type="button" :aria-label="t('连接颜色')" :aria-expanded="!!colorMenu" aria-haspopup="true" @pointerenter="showColorMenu" @click="showColorMenu" @keydown.right.prevent="showColorMenu"><span>{{t('连接颜色')}}</span><span class="context-current-color" :class="{'no-current-color':!menuConnection.color}" :style="{backgroundColor:menuConnection.color}" :title="menuConnection.color||t('无颜色')">{{menuConnection.color?'':'∕'}}</span><span aria-hidden="true">›</span></button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('group')">{{ t('移动到分组') }}</button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('export')">{{ t('导出此连接') }}</button>
        <button class="context-action danger" type="button" @pointerenter="closeColorMenu" @click="menuAction('remove')">{{ t('删除配置') }}</button>
      </div>
      <div v-if="menu&&menuConnection&&colorMenu" ref="colorHost" class="connection-context-menu connection-color-submenu" :style="{left:colorMenu.x+'px',top:colorMenu.y+'px'}" @pointerdown.stop @contextmenu.prevent @keydown.left.self.prevent="closeColorMenu"><div class="context-heading">{{t('连接颜色')}}</div><ConnectionColorPicker :model-value="menuConnection.color" :disabled="busy" @update:model-value="setColor"/></div>
      <div v-if="groupConnection" class="modal-backdrop connection-group-backdrop" @click.self="groupTarget = undefined">
        <section class="dialog connection-group-dialog" role="dialog" aria-modal="true" :aria-label="t('移动到分组')"><header class="dialog-header"><h2>{{ t('移动到分组') }}</h2><button class="icon-button" :aria-label="t('关闭弹窗')" @click="groupTarget = undefined">×</button></header><form @submit.prevent="setGroup(groupName)"><div class="dialog-body"><label class="field field-wide">{{ t('分组名称') }}<input v-model.trim="groupName" list="dbex-group-names" maxlength="80" :placeholder="t('选择已有分组或输入新名称')" autofocus /><datalist id="dbex-group-names"><option v-for="name in groupNames" :key="name" :value="name" /></datalist></label></div><footer class="dialog-footer"><button v-if="groupConnection.group" class="btn secondary" type="button" @click="setGroup('')">{{ t('移出分组') }}</button><span class="toolbar-spacer"></span><button class="btn secondary" type="button" @click="groupTarget = undefined">{{ t('取消') }}</button><button class="btn primary" type="submit">{{ t('确认') }}</button></footer></form></section>
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.connection-group{display:flex;align-items:center}.group-toggle{min-width:0;flex:1}.empty-group-remove{width:22px;flex:none;color:var(--muted)}.root-refresh{display:flex;justify-content:space-between;gap:12px}.root-refresh small{color:var(--muted)}.connection-manager{width:min(1100px,94vw);max-width:none;height:min(680px,88vh);display:flex;flex-direction:column}.connection-manager-toolbar{display:flex;gap:8px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border);flex-wrap:wrap}.connection-manager-toolbar input{margin-inline-start:auto;min-width:140px}.connection-manager-scroll{flex:1;min-height:0;overflow:auto}.connection-manager table{width:100%;border-collapse:collapse;font-size:12px}.connection-manager th,.connection-manager td{text-align:start;padding:9px 12px;border-bottom:1px solid var(--border-soft)}.connection-manager th{position:sticky;top:0;background:var(--header-bg);z-index:1}.manager-name{display:flex;align-items:center;gap:8px}.manager-actions{white-space:nowrap}.manager-actions button{margin:2px}.connection-manager tr:hover td{background:var(--selected)}
</style>
<style scoped>
.connection-actions .ghost-icon{padding:2px;overflow:hidden}
.connection-actions .ui-icon{width:16px;height:16px}
.navigation-search{display:grid;gap:4px;padding-bottom:6px}
.navigation-search-input{display:flex;align-items:center;min-width:0;position:relative}
.navigation-search-input input{min-width:0;padding-inline-end:25px}
.navigation-search-input .ghost-icon{position:absolute;inset-inline-end:3px;height:20px;width:20px}
.navigation-tools{display:flex;gap:4px;align-items:center;justify-content:flex-end}
.navigation-tools .ghost-icon{width:27px;height:25px;display:grid;place-items:center;font-size:16px}
.navigation-tools .selected{background:var(--selected);color:var(--text);box-shadow:inset 0 0 0 1px var(--border)}
.navigation-filters{display:flex;flex-wrap:wrap;gap:6px 12px;padding:6px;border:1px solid var(--border);font-size:12px}
.navigation-filters label{display:flex;gap:5px;align-items:center}
.navigation-filters select{max-width:112px}
.navigation-search-hint{font-size:10px;color:var(--muted)}
.connection-star,.manager-star[aria-pressed=true]{color:#d5a74b}
.manager-star{margin-inline-start:3px}
.sidebar-heading-title{display:flex;align-items:center;gap:7px;font-weight:600;color:var(--text)}
.sidebar-heading-title .ui-icon{width:15px;height:15px;color:var(--accent)}
.sidebar-heading-actions .ghost-icon{height:25px;width:25px}
.sidebar-heading-actions .ui-icon{width:15px;height:15px}
.navigation-search-input>.ui-icon{position:absolute;inset-inline-start:9px;width:14px;height:14px;color:var(--muted);pointer-events:none}
.navigation-search-input input{padding-inline-start:29px;min-height:31px;background:var(--input)}
.navigation-search-input .ghost-icon .ui-icon{width:13px;height:13px}
.navigation-tools{gap:2px}
.navigation-tools .ui-icon{width:15px;height:15px}
.navigation-tools [aria-pressed=true] .ui-icon{fill:color-mix(in srgb,var(--accent) 20%,transparent)}
.navigation-result-count{margin-inline-end:auto;padding-inline-start:2px;font-size:10px;color:var(--muted);font-variant-numeric:tabular-nums}
.navigation-filters{padding:8px;background:var(--panel);border-radius:4px;gap:8px}
.navigation-engine-filter{flex:1 1 100%;min-width:0;justify-content:space-between}
.navigation-engine-filter select{flex:1;min-width:75px;max-width:150px;padding:5px 6px}
.navigation-filter-summary{display:flex;gap:4px;flex-wrap:wrap;align-items:center;min-width:0;font-size:10px}
.navigation-filter-chip{padding:2px 5px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:var(--selected);border:1px solid var(--border-soft);border-radius:3px;color:var(--accent)}
.navigation-filter-query{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px;color:var(--text)}
.navigation-clear-filters{margin-inline-start:auto;padding:2px 3px;flex:none;border:0;background:transparent;color:var(--accent);font-size:10px}
.navigation-clear-filters:hover{text-decoration:underline}
.navigation-search-hint{line-height:1.5;padding:2px}
.sidebar-empty{display:flex;flex-direction:column;align-items:center;gap:10px;padding:28px 8px;text-align:center}
.sidebar-empty>.ui-icon{width:28px;height:28px;color:var(--muted);opacity:.7}
.sidebar-empty strong{font-size:12px;font-weight:400;line-height:1.6}
.connection-item.is-selected .connection-title strong{font-weight:600}
</style>
