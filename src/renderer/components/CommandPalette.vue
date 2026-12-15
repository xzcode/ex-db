<script setup lang="ts">
import {computed,nextTick,onMounted,ref,watch} from 'vue'
import {t} from '../i18n'
export interface PaletteEntry{id:string;label:string;detail?:string;shortcut?:string;group:string;disabled?:boolean}
const props=defineProps<{entries:PaletteEntry[]}>()
const emit=defineEmits<{close:[];choose:[id:string]}>()
const query=ref(''),active=ref(''),input=ref<HTMLInputElement>(),root=ref<HTMLElement>()
const matches=computed(()=>{const terms=query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);return props.entries.filter(e=>terms.every(term=>[e.label,e.detail,e.shortcut,e.group].join(' ').toLowerCase().includes(term)))})
const enabled=computed(()=>matches.value.filter(e=>!e.disabled))
watch(enabled,v=>{if(!v.some(e=>e.id===active.value))active.value=v[0]?.id||''},{immediate:true})
const optionId=(id:string)=>'palette-option-'+props.entries.findIndex(e=>e.id===id)
function scrollActive(){void nextTick(()=>{root.value?.querySelector('[data-palette-active=true]')?.scrollIntoView({block:'nearest'})})}
function move(delta:number){const v=enabled.value;if(!v.length)return;const i=v.findIndex(x=>x.id===active.value);active.value=v[(i+delta+v.length)%v.length]!.id;scrollActive()}
function choose(id=active.value){if(enabled.value.some(e=>e.id===id))emit('choose',id)}
function key(event:KeyboardEvent){
 if(event.isComposing)return
 if(event.key==='Escape'){event.preventDefault();event.stopPropagation();emit('close')}
 else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();move(event.key==='ArrowDown'?1:-1)}
 else if(event.key==='Enter'&&event.target===input.value){event.preventDefault();choose()}
}
onMounted(()=>void nextTick(()=>input.value?.focus()))
</script>
<template>
<Teleport to="body"><div class="modal-backdrop command-palette-backdrop" @click.self="emit('close')" @keydown="key"><section ref="root" class="dialog command-palette" role="dialog" aria-modal="true" :aria-label="t('命令面板')">
<header class="dialog-header"><h2>{{t('命令面板')}}</h2><button class="icon-button" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
<div class="palette-search"><input ref="input" v-model="query" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="dbex-command-results" :aria-activedescendant="active?optionId(active):undefined" :aria-label="t('搜索命令和已打开标签页')" :placeholder="t('搜索命令和已打开标签页')" autocomplete="off" spellcheck="false"/></div>
<div id="dbex-command-results" class="palette-results" role="listbox" :aria-label="t('命令列表')">
 <template v-for="entry in matches" :key="entry.id"><button :id="optionId(entry.id)" role="option" :aria-selected="active===entry.id" :aria-disabled="!!entry.disabled" :data-palette-active="active===entry.id" class="palette-option" :class="{active:active===entry.id}" :disabled="entry.disabled" tabindex="-1" @pointerenter="!entry.disabled&&(active=entry.id)" @click="choose(entry.id)">
  <span class="palette-item-text"><strong>{{entry.label}}</strong><small>{{entry.group}}{{entry.detail?' · '+entry.detail:''}}</small></span><kbd v-if="entry.shortcut">{{entry.shortcut}}</kbd>
 </button></template><p v-if="!matches.length" class="empty-state">{{t('没有匹配的命令')}}</p>
</div>
<footer class="dialog-footer palette-footer"><span><kbd>↑ ↓</kbd> {{t('选择')}}　<kbd>Enter</kbd> {{t('执行')}}　<kbd>Esc</kbd> {{t('关闭')}}</span><span class="toolbar-spacer"/><span>{{matches.length}}</span></footer>
</section></div></Teleport>
</template>
<style scoped>
.command-palette-backdrop{align-items:flex-start;padding-top:min(12vh,100px)}.command-palette{width:min(680px,94vw);max-height:78vh}.command-palette .dialog-header{padding:12px 16px}.palette-search{padding:10px 12px;flex:none}.palette-search input{width:100%;font-size:14px}.palette-results{padding:0 8px 8px;overflow:auto;min-height:80px;max-height:54vh}.palette-option{display:flex;width:100%;align-items:center;justify-content:space-between;gap:12px;background:transparent;border:1px solid transparent;text-align:start;padding:9px 10px;color:var(--text)}.palette-option.active{background:var(--selected);border-color:var(--border)}.palette-item-text{display:flex;flex-direction:column;gap:3px;min-width:0}.palette-item-text strong{font-size:13px;font-weight:550;overflow-wrap:anywhere}.palette-item-text small{color:var(--muted);font-size:11px;overflow-wrap:anywhere}.palette-option kbd,.palette-footer kbd{color:var(--muted);border:1px solid var(--border);border-radius:4px;padding:2px 5px;white-space:nowrap;font-size:11px}.palette-footer{font-size:11px;color:var(--muted);justify-content:space-between;padding:8px 12px}
</style>
