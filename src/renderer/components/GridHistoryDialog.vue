<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { displayOperationError } from '../../shared/confirmation-cancel'
import type { GridHistoryEntry } from '../../shared/grid-history'
import { useDialogFocus } from '../dialog-focus'
import { t, localize } from '../i18n'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'

const props = defineProps<{ entries: GridHistoryEntry[] }>()
const emit = defineEmits<{ close: []; clear: [] }>()
const root = ref<HTMLElement>(), searchInput = ref<HTMLInputElement>()
const filter = ref('all'), search = ref(''), selected = ref<number>(), copying = ref(false), error = ref(''), copied = ref(false)
let disposed = false
const rows = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  return props.entries.filter(entry => (filter.value === 'all' || entry.status === filter.value)
    && (!query || [entry.action, entry.target, ...entry.statements.map(statement => statement.sql)].some(value => value.toLocaleLowerCase().includes(query))))
})
const entry = computed(() => rows.value.find(item => item.id === selected.value))
const sql = computed(() => entry.value?.statements.map(statement => statement.sql).join(';\n\n') || '')
const filteredActive = computed(() => !!search.value || filter.value !== 'all')
const labels = { success: '成功', failed: '失败', partial: '部分完成' } as const

watch(rows, items => { if (!items.some(item => item.id === selected.value)) selected.value = items[0]?.id }, { immediate: true })
watch(entry, () => { error.value = ''; copied.value = false })
useDialogFocus(root, () => searchInput.value)
onBeforeUnmount(() => { disposed = true })

async function copy() {
  const source = entry.value, text = sql.value
  if (!source || !text || copying.value) return
  copying.value = true; error.value = ''; copied.value = false
  try {
    await window.dbex.copyText(text)
    if (!disposed && entry.value === source) copied.value = true
  } catch (reason) {
    // Selection may change while the native clipboard operation is pending.
    if (!disposed && entry.value === source) error.value = displayOperationError(reason)
  } finally { if (!disposed) copying.value = false }
}
function clearFilters() { filter.value = 'all'; search.value = ''; searchInput.value?.focus() }
function dialogKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
  event.preventDefault(); event.stopPropagation(); emit('close')
}
function clear() {
  if (copying.value || !props.entries.length) return
  selected.value = undefined; error.value = ''; copied.value = false
  clearFilters(); emit('clear')
}
async function rowKey(event: KeyboardEvent, item: GridHistoryEntry) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selected.value = item.id; return }
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const at = rows.value.findIndex(row => row.id === item.id)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.value.length - 1 : Math.max(0, Math.min(rows.value.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))
  selected.value = rows.value[next]?.id
  await nextTick()
  const row = root.value?.querySelector<HTMLElement>('tbody tr[tabindex="0"]')
  row?.focus({ preventScroll: true }); row?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @keydown="dialogKey">
      <section ref="root" class="dialog grid-history-dialog" role="dialog" aria-modal="true" :aria-label="t('数据编辑历史')">
        <header class="dialog-header">
          <span class="history-heading-icon"><UiIcon name="history"/></span>
          <div class="history-heading"><h2>{{ t('数据编辑历史') }}</h2><span class="muted-text">{{ t('仅保留当前编辑会话；SQL 显示实际执行的语句模板，不记录绑定参数。') }}</span></div>
          <UiToolButton icon="close" :label="t('关闭')" compact variant="quiet" @click="emit('close')"/>
        </header>
        <div class="history-tools">
          <label class="history-search"><UiIcon name="search"/><input ref="searchInput" v-model="search" :aria-label="t('搜索历史')" :placeholder="t('搜索历史')" spellcheck="false"/></label>
          <select v-model="filter" :aria-label="t('执行状态')"><option value="all">{{ t('全部') }}</option><option value="success">{{ t('成功') }}</option><option value="failed">{{ t('失败') }}</option><option value="partial">{{ t('部分完成') }}</option></select>
          <UiToolButton v-if="filteredActive" icon="filter" :label="t('清除筛选')" @click="clearFilters"/>
          <span class="history-tool-divider"/><UiToolButton icon="trash" :label="t('清空历史')" :disabled="copying || !entries.length" @click="clear"/>
        </div>
        <div class="history-list-meta" role="status">{{ t('显示 {0} / {1} 条历史', [rows.length, entries.length]) }}</div>
        <div class="history-body" :class="{ 'is-empty': !entry }">
          <div class="history-list">
            <table class="data-table"><colgroup><col class="time-column"/><col/><col class="status-column"/><col class="duration-column"/></colgroup><thead><tr><th scope="col">{{ t('时间') }}</th><th scope="col">{{ t('操作') }}</th><th scope="col">{{ t('状态') }}</th><th scope="col">{{ t('耗时') }}</th></tr></thead>
              <tbody><tr v-for="item in rows" :key="item.id" :class="{ selected: entry?.id === item.id }" :aria-selected="entry?.id === item.id" :tabindex="entry?.id === item.id ? 0 : -1" @click="selected = item.id" @keydown="rowKey($event, item)">
                <td :title="new Date(item.time).toLocaleString()">{{ new Date(item.time).toLocaleTimeString() }}</td><td :title="item.target + ' · ' + item.action">{{ item.action }}</td><td><span class="history-status" :class="item.status">{{ t(labels[item.status]) }}</span></td><td class="history-metric">{{ item.durationMs }} ms</td>
              </tr></tbody>
            </table>
            <div v-if="!rows.length" class="history-empty"><UiIcon :name="filteredActive ? 'search' : 'history'"/><strong>{{ t(filteredActive ? '没有匹配的历史记录' : '暂无执行历史') }}</strong></div>
          </div>
          <div v-if="entry" class="history-detail">
            <div class="history-detail-heading"><UiIcon name="code"/><div><strong>{{ entry.target }}</strong><span>{{ entry.action }}</span></div><span class="history-status" :class="entry.status">{{ t(labels[entry.status]) }}</span></div>
            <p v-if="entry.error" class="inline-message error">{{ localize(entry.error) }}</p>
            <div class="history-detail-metrics"><span>{{ entry.durationMs }} ms</span><span v-if="entry.affectedRows !== undefined">{{ t('已影响 {0} 条记录', [entry.affectedRows]) }}</span></div>
            <p v-if="entry.truncated" class="compact-help">{{ t('部分语句因长度限制未显示。') }}</p>
            <template v-if="entry.statements.length"><div v-for="(statement, i) in entry.statements" :key="i" class="history-statement">
              <div class="history-statement-meta"><span class="statement-order">{{ i + 1 }}</span><span>{{ statement.durationMs }} ms</span><span>{{ t('参数') }} {{ statement.parameterCount }}</span><span class="history-status" :class="statement.status">{{ t(statement.status === 'success' ? '成功' : '失败') }}</span></div>
              <pre>{{ statement.sql }}</pre>
            </div></template>
            <p v-else class="history-no-sql"><UiIcon name="info"/>{{ t('此操作没有可用的实际 SQL 语句。') }}</p>
          </div>
        </div>
        <p v-if="error" class="inline-message error history-feedback" role="alert">{{ localize(error) }}</p>
        <footer class="dialog-footer">
          <UiToolButton icon="copy" :label="t('复制语句')" :disabled="copying || !sql" @click="copy"/><span v-if="copied" class="history-copy-status" role="status">{{ t('已复制到剪贴板') }}</span><span class="toolbar-spacer"/><UiToolButton :label="t('关闭')" variant="primary" @click="emit('close')"/>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.grid-history-dialog{width:min(1060px,94vw);height:min(660px,88vh);display:flex;flex-direction:column;overflow:hidden;border-radius:5px}
.dialog-header{flex:none;gap:10px;padding:12px 14px;background:var(--panel-raised);border-bottom:1px solid var(--border)}.history-heading-icon{display:grid;place-items:center;width:32px;height:32px;background:var(--input);border:1px solid var(--border);border-radius:3px;color:var(--accent);flex:none}.history-heading{flex:1;min-width:0}.history-heading h2{font-size:15px}.history-heading .muted-text{display:block;font-size:11px;line-height:1.5;margin-top:3px}
.history-tools{display:flex;align-items:center;gap:7px;padding:10px 14px;flex:none;border-bottom:1px solid var(--border-soft)}.history-search{display:flex;align-items:center;position:relative;flex:1;min-width:120px}.history-search>.ui-icon{position:absolute;inset-inline-start:9px;color:var(--muted);width:15px;height:15px}.history-search input{width:100%;padding:7px 9px;padding-inline-start:31px;font-size:12px}.history-tools select{padding:6px 9px;min-width:96px;font-size:12px}.history-tool-divider{width:1px;height:20px;background:var(--border);margin:0 2px}
.history-list-meta{flex:none;padding:6px 14px;color:var(--muted);font-size:11px;background:var(--panel-raised);border-bottom:1px solid var(--border);font-variant-numeric:tabular-nums}
.history-body{display:grid;grid-template-columns:minmax(330px,44%) minmax(0,1fr);flex:1;min-height:0;overflow:hidden}.history-body.is-empty{grid-template-columns:1fr}.history-list{overflow:auto;min-width:0;border-inline-end:1px solid var(--border);background:var(--input)}.history-list table{width:100%;table-layout:fixed;min-width:330px}.time-column{width:91px}.status-column{width:67px}.duration-column{width:70px}.history-list th{position:sticky;top:0;z-index:1;background:var(--panel-raised);font-size:11px;padding:8px}.history-list td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;padding:8px}.history-list tr.selected>td{background:var(--selected)}.history-list tbody tr{cursor:default}.history-list tbody tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.history-metric{font-variant-numeric:tabular-nums;text-align:end}.history-status{font-size:11px;color:var(--muted);flex:none}.history-status.success{color:var(--success)}.history-status.failed{color:var(--danger)}.history-status.partial{color:var(--warning)}
.history-detail{overflow:auto;min-width:0;padding:12px 14px;background:var(--panel)}.history-detail-heading{display:flex;align-items:center;gap:8px;margin-bottom:10px}.history-detail-heading>.ui-icon{color:var(--accent);width:16px;height:16px}.history-detail-heading>div{flex:1;min-width:0}.history-detail-heading strong{display:block;overflow-wrap:anywhere;font-size:13px;font-weight:600}.history-detail-heading>div>span{display:block;color:var(--muted);font-size:11px;margin-top:3px}.history-detail-metrics{display:flex;align-items:center;gap:12px;font-size:11px;color:var(--muted);padding-bottom:12px;font-variant-numeric:tabular-nums}.history-statement{border:1px solid var(--border);margin-bottom:10px;border-radius:3px;overflow:hidden;background:var(--input)}.history-statement-meta{display:flex;align-items:center;gap:10px;padding:6px 9px;color:var(--muted);font-size:11px;background:var(--panel-raised);border-bottom:1px solid var(--border-soft);font-variant-numeric:tabular-nums}.history-statement-meta>.history-status{margin-inline-start:auto}.statement-order{color:var(--text);font-weight:600}.history-statement pre{font:12px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;margin:0;padding:11px}
.history-empty{display:flex;align-items:center;justify-content:center;gap:9px;min-height:150px;color:var(--muted);padding:20px}.history-empty strong{font-size:12px;font-weight:500}.history-no-sql{display:flex;gap:7px;align-items:flex-start;color:var(--muted);font-size:12px;line-height:1.6;padding:14px 0;border-top:1px solid var(--border-soft)}.history-no-sql>.ui-icon{width:15px;height:15px;margin-top:2px}
.history-feedback{flex:none;margin:0;padding:8px 14px;border-radius:0}.dialog-footer{flex:none;display:flex;align-items:center;gap:8px;padding:10px 14px;background:var(--panel-raised);border-top:1px solid var(--border)}.history-copy-status{color:var(--success);font-size:11px}
@media(max-width:900px){.history-body{grid-template-columns:minmax(310px,44%) minmax(0,1fr)}.time-column{width:82px}.duration-column{width:60px}.history-list th,.history-list td{padding:7px 6px}.history-list table{min-width:310px}}
</style>
