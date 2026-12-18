<script setup lang="ts">
import {computed,ref} from 'vue'
import {t,localize} from '../i18n'
import type {GridHistoryEntry} from '../../shared/grid-history'
const props=defineProps<{entries:GridHistoryEntry[]}>()
const emit=defineEmits<{close:[];clear:[]}>()
const filter=ref('all'),search=ref(''),selected=ref<number>()
const rows=computed(()=>props.entries.filter(e=>(filter.value==='all'||e.status===filter.value)&&(!search.value||[e.action,e.target,...e.statements.map(s=>s.sql)].some(v=>v.toLowerCase().includes(search.value.toLowerCase())))))
const entry=computed(()=>rows.value.find(e=>e.id===selected.value)||rows.value[0])
const sql=computed(()=>entry.value?.statements.map(s=>s.sql).join(';\n\n')||'')
const labels={success:'成功',failed:'失败',partial:'部分完成'} as const
async function copy(){if(sql.value)try{await window.dbex.copyText(sql.value)}catch{}}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="emit('close')"><section class="dialog grid-history-dialog" role="dialog" :aria-label="t('数据编辑历史')">
  <header class="dialog-header"><div><h2>{{t('数据编辑历史')}}</h2><span class="muted-text">{{t('仅保留当前编辑会话；SQL 显示实际执行的语句模板，不记录绑定参数。')}}</span></div><button class="icon-button" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
  <div class="editor-toolbar"><select v-model="filter" :aria-label="t('执行状态')"><option value="all">{{t('全部')}}</option><option value="success">{{t('成功')}}</option><option value="failed">{{t('失败')}}</option><option value="partial">{{t('部分完成')}}</option></select><input v-model="search" :aria-label="t('搜索历史')" :placeholder="t('搜索历史')"/><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!entries.length" @click="emit('clear')">{{t('清空历史')}}</button></div>
  <div class="history-body"><div class="history-list"><table class="data-table"><thead><tr><th>{{t('时间')}}</th><th>{{t('操作')}}</th><th>{{t('状态')}}</th><th>{{t('耗时')}}</th></tr></thead><tbody><tr v-for="item in rows" :key="item.id" :class="{selected:entry?.id===item.id}" @click="selected=item.id"><td>{{new Date(item.time).toLocaleTimeString()}}</td><td>{{item.action}}</td><td>{{t(labels[item.status])}}</td><td>{{item.durationMs}} ms</td></tr></tbody></table></div><div v-if="entry" class="history-detail"><strong>{{entry.target}} · {{entry.action}}</strong><p v-if="entry.error" class="inline-message error">{{localize(entry.error)}}</p><span v-if="entry.affectedRows!==undefined">{{t('已影响 {0} 条记录',[entry.affectedRows])}}</span><p v-if="entry.truncated" class="compact-help">{{t('部分语句因长度限制未显示。')}}</p><template v-if="entry.statements.length"><div v-for="(statement,i) in entry.statements" :key="i" class="history-statement"><small>{{i+1}} · {{statement.durationMs}} ms · {{t('参数')}} {{statement.parameterCount}} · {{t(statement.status==='success'?'成功':'失败')}}</small><pre>{{statement.sql}}</pre></div></template><p v-else class="compact-help">{{t('此操作没有可用的实际 SQL 语句。')}}</p></div></div>
  <footer class="dialog-footer"><button class="btn secondary" :disabled="!sql" @click="copy">{{t('复制语句')}}</button><button class="btn primary" @click="emit('close')">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.grid-history-dialog{width:min(1000px,94vw);height:min(640px,86vh);display:flex;flex-direction:column}.history-body{display:flex;flex:1;overflow:hidden;min-height:0}.history-list{width:45%;overflow:auto;min-width:250px;border-inline-end:1px solid var(--border)}.history-list td{white-space:nowrap}.history-detail{flex:1;overflow:auto;min-width:0;padding:12px}.history-statement{border-bottom:1px solid var(--border);padding:8px 0}.history-statement small{color:var(--muted)}.history-statement pre{font:12px monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}</style>
