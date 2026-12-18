<script setup lang="ts">
import {computed} from 'vue'
import ObjectTreeIcon from './ObjectTreeIcon.vue'
import {t} from '../i18n'
import {mongoCategory} from '../../shared/mongo-catalog'
import {isQueryFolder} from '../../shared/saved-query'
import type {ExplorerNode,SessionInfo} from '../../shared/types'
import {colorStyle} from '../../shared/connection-appearance'
import {navigationRows,tableElementsSupported,type NavigationState,type NavigationRow,type TableElement} from '../../shared/navigation-tree'
interface TreeState extends NavigationState {loading:Set<string>;busy:boolean}
const props=defineProps<{session:SessionInfo;state?:TreeState;active:boolean;busy:boolean;color?:string;grouped?:boolean;query?:string;activeOnly?:boolean;locatedId?:string}>()
const emit=defineEmits<{select:[node:ExplorerNode];toggle:[node:ExplorerNode];toggleSection:[id:string];design:[node:ExplorerNode,section:TableElement['section'],name?:string];menu:[event:MouseEvent|KeyboardEvent,node?:ExplorerNode]}>()
function expandable(node:ExplorerNode){return tableElementsSupported(props.session.kind,node)||node.kind==='sql-category'&&node.sqlCategory!=='backups'||isQueryFolder(node)||node.kind==='database'||node.kind==='mongo-category'&&!!mongoCategory(node.category)?.expandable}
function isSelected(row:NavigationRow){const node=row.node;return !row.section&&!row.element&&props.active&&(props.state?.selected?.id===node.id||!!node.queryId&&props.state?.selected?.queryId===node.queryId)}
function label(node:ExplorerNode){return node.kind==='sql-category'||node.kind==='mongo-category'||node.kind==='query-folder'||node.kind==='sql-program'&&!node.entity?t(node.label):node.label}
const rows=computed(()=>props.state?navigationRows(props.state,props.query||'',!!props.activeOnly,label,expandable,t):[])
function toggle(row:NavigationRow){if(props.busy||!row.expandable)return;if(row.section)emit('toggleSection',row.id);else emit('toggle',row.node)}
function select(row:NavigationRow){
 if(props.busy)return
 if(row.element)return
 if(row.section){toggle(row);return}
 emit('select',row.node)
}
function design(row:NavigationRow){if(!props.busy&&row.element)emit('design',row.node,row.element.section,row.element.name)}
function context(event:MouseEvent|KeyboardEvent,row:NavigationRow){
 if(row.section||row.element){event.preventDefault();event.stopPropagation();return}
 emit('menu',event,row.node)
}
function key(event:KeyboardEvent,row:NavigationRow){
 if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
  if(row.expandable&&((event.key==='ArrowRight')!==row.expanded)){event.preventDefault();toggle(row)}
 }else if(event.key==='Enter'&&row.element){event.preventDefault();design(row)}
 else if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Home'||event.key==='End'){
  const current=event.currentTarget as HTMLButtonElement,all=[...current.closest('.connection-resources')!.querySelectorAll<HTMLButtonElement>('button.resource-node:not(:disabled)')],i=all.indexOf(current)
  const next=event.key==='Home'?all[0]:event.key==='End'?all.at(-1):all[i+(event.key==='ArrowDown'?1:-1)]
  if(next){event.preventDefault();next.focus();next.scrollIntoView({block:'nearest'})}
 }
}
</script>
<template>
 <div :class="['resource-list','connection-resources',{'has-color':!!color,'in-group':grouped}]" :style="colorStyle(color)" :data-resource-session="session.id" :data-active-session="active" @contextmenu.self="emit('menu',$event)">
  <span v-if="state?.busy" class="empty-tree">{{ t('正在加载资源…') }}</span>
  <span v-else-if="!rows.length&&!query&&!activeOnly" class="empty-tree">{{ t('无可见对象') }}</span>
  <template v-for="item in rows" :key="item.id">
   <span v-if="item.empty" class="empty-tree" :style="{paddingInlineStart:(42+item.depth*16)+'px'}">{{ t('无可见对象') }}</span>
   <button v-else :class="['resource-node',{'child-node':item.depth>0,'mongo-folder':item.node.kind==='mongo-category',active:isSelected(item),'navigation-located':locatedId===item.id,'navigation-element':!!item.element,'navigation-section':!!item.section}]" type="button"
     :style="{paddingInlineStart:(18+item.depth*16)+'px'}" :title="item.detail?item.label+' · '+item.detail:item.label" :data-node-id="item.id" :data-object-kind="item.element?'table-element':item.section?'table-section':item.node.kind" :data-object-type="item.node.objectType" :data-object-category="item.node.sqlCategory||item.node.category" :data-table-section="item.section||item.element?.section"
     :aria-expanded="item.expandable?item.expanded:undefined" :disabled="busy"
     @click="select(item)" @dblclick.stop="design(item)" @contextmenu.stop="context($event,item)" @keydown.shift.f10.prevent.stop="context($event,item)" @keydown="key($event,item)">
     <span class="arrow" :class="{'tree-expander':item.expandable}" :title="item.expandable?t(item.expanded?'折叠':'展开'):undefined" aria-hidden="true" @click.stop="item.expandable?toggle(item):select(item)">{{ item.expandable?item.expanded?'⌄':'›':'' }}</span>
     <span v-if="item.element" class="navigation-element-icon" aria-hidden="true">{{item.element.primary?'◆':item.element.section==='fields'?'▤':item.element.section==='indexes'?'≡':'↗'}}</span><span v-else-if="item.section" class="navigation-element-icon section-icon" aria-hidden="true">▰</span><ObjectTreeIcon v-else :node="item.node" class="object-tree-icon"/>
     <span class="ellipsis">{{ item.label }}</span><small v-if="item.element&&item.element.section==='fields'" class="navigation-field-type ellipsis">{{item.element.detail}}</small><small v-if="!item.element&&!item.section&&item.node.objectType" class="muted-text" :title="item.node.objectType">{{ item.node.objectType==='sequence'?'SEQ':'SV' }}</small><span v-if="!item.section&&!item.element&&state?.loading.has(item.node.id)">…</span>
   </button>
  </template>
 </div>
</template>
<style scoped>
.connection-resources{overflow:visible;min-width:0;padding:0 0 3px;background:transparent;margin-inline-start:0;border-inline-start:2px solid transparent}
.connection-resources.in-group{margin-inline-start:12px}
.connection-resources.has-color{border-inline-start-color:var(--connection-color);background:color-mix(in srgb,var(--connection-color) 9%,var(--panel))}
.connection-resources .resource-node{min-height:29px;padding-block:4px;padding-inline-end:6px;gap:5px;color:var(--text);font-size:12px}
.connection-resources .resource-node .ellipsis{flex:1;min-width:0}
.connection-resources .resource-node.active{background:var(--selected);color:var(--text)}
.connection-resources.has-color .resource-node.active{background:color-mix(in srgb,var(--connection-color) 26%,var(--panel))}
.connection-resources .object-tree-icon.database{color:var(--muted)}
.connection-resources .resource-node.active .object-tree-icon.database{color:var(--success)}
.connection-resources .empty-tree{padding:5px 10px 6px 32px}
.tree-expander{min-width:13px;align-self:stretch;display:grid;place-items:center;cursor:pointer}
.tree-expander:hover{background:var(--selected)}
.navigation-located{outline:1px solid var(--accent);outline-offset:-1px}
.navigation-element-icon{flex:0 0 17px;text-align:center;color:var(--accent)}
.navigation-section .section-icon{color:#bd9c58}
.connection-resources .navigation-field-type{flex:0 1 auto!important;font-size:10px;max-width:45%;color:var(--muted)}
</style>
