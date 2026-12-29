<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { displayOperationError } from '../../shared/confirmation-cancel'
import { queryHistoryFor } from '../../shared/query-history'
import type { SessionInfo, QuerySnippet } from '../../shared/types'
import { useDialogFocus } from '../dialog-focus'
import { t, localize } from '../i18n'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'

const props = defineProps<{ session: SessionInfo; database: string }>()
const emit = defineEmits<{ close: []; load: [item: QuerySnippet] }>()
const root = ref<HTMLElement>(), searchInput = ref<HTMLInputElement>()
const items = ref<QuerySnippet[]>([]), selected = ref(''), search = ref(''), status = ref('all'), busy = ref(false), error = ref(''), copied = ref(false)
let disposed = false
const statusText = (value?: string) => value === 'success' ? '成功' : value === 'failed' ? '失败' : value === 'cancelled' ? '已取消' : '旧版记录'
const scoped = computed(() => queryHistoryFor(items.value, props.session.kind, props.session.connectionId, props.database))
const filtered = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  return scoped.value.filter(item => (status.value === 'all' || status.value === 'favorite' && item.favorite || status.value === item.execution?.status)
    && (!query || item.text.toLocaleLowerCase().includes(query) || item.name.toLocaleLowerCase().includes(query)))
})
const current = computed(() => filtered.value.find(item => item.id === selected.value))
const filteredActive = computed(() => !!search.value || status.value !== 'all')

// Filtering or deleting the selected record must leave the visible list usable.
watch(filtered, rows => { if (!rows.some(item => item.id === selected.value)) selected.value = rows[0]?.id || '' })
watch(selected, () => { error.value = ''; copied.value = false })
useDialogFocus(root, () => searchInput.value)
onBeforeUnmount(() => { disposed = true })

async function act(fn: () => Promise<void>) {
  if (busy.value || disposed) return
  busy.value = true; error.value = ''; copied.value = false
  try { await fn() }
  catch (reason) { if (!disposed) error.value = displayOperationError(reason) }
  finally { if (!disposed) busy.value = false }
}
async function reload() {
  const next = await window.dbex.listSnippets()
  if (disposed) return
  const focused = document.activeElement, ownedFocus = !!root.value?.contains(focused)
  items.value = next
  await nextTick()
  // Deletion can remove the focused row. Keep subsequent keyboard commands in
  // this dialog without taking focus from a control the user deliberately chose.
  if (!disposed && ownedFocus && (document.activeElement === document.body || !document.activeElement)) {
    const target = root.value?.querySelector<HTMLElement>('tbody tr[tabindex="0"]') || searchInput.value
    target?.focus({ preventScroll: true })
  }
}
async function favorite() {
  const item = current.value
  if (item) await act(async () => { await window.dbex.saveSnippet({ ...item, favorite: !item.favorite }); await reload() })
}
async function remove() {
  const item = current.value
  if (item) await act(async () => { await window.dbex.deleteSnippet(item.id); await reload() })
}
async function copy() {
  const item = current.value
  if (item) await act(async () => { await window.dbex.copyText(item.text); if (!disposed) copied.value = true })
}
function close() { if (!busy.value) emit('close') }
function dialogKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
  event.preventDefault(); event.stopPropagation(); close()
}
function load(item = current.value) {
  if (!busy.value && item && filtered.value.some(row => row.id === item.id)) emit('load', item)
}
function choose(item: QuerySnippet) { if (!busy.value) selected.value = item.id }
function clearFilters() { if (!busy.value) { search.value = ''; status.value = 'all'; searchInput.value?.focus() } }
async function rowKey(event: KeyboardEvent, item: QuerySnippet) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || busy.value) return
  if (event.key === 'Enter') { event.preventDefault(); load(item); return }
  if (event.key === ' ') { event.preventDefault(); choose(item); return }
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const at = filtered.value.findIndex(row => row.id === item.id)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? filtered.value.length - 1 : Math.max(0, Math.min(filtered.value.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))
  selected.value = filtered.value[next]?.id || ''
  await nextTick()
  const row = root.value?.querySelector<HTMLElement>('tbody tr[tabindex="0"]')
  row?.focus({ preventScroll: true }); row?.scrollIntoView({ block: 'nearest' })
}
onMounted(() => void act(reload))
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @keydown="dialogKey">
      <section ref="root" class="dialog query-history-dialog" role="dialog" aria-modal="true" :aria-label="t('查询执行历史')" :aria-busy="busy">
        <header class="dialog-header">
          <span class="history-heading-icon"><UiIcon name="history"/></span>
          <div class="history-heading"><h2>{{ t('查询执行历史') }}</h2><span class="muted-text" :title="session.name + ' / ' + database">{{ session.name }} / {{ database }}</span></div>
          <UiToolButton icon="close" :label="t('关闭')" compact variant="quiet" :disabled="busy" @click="close"/>
        </header>
        <div class="history-tools">
          <label class="history-search"><UiIcon name="search"/><input ref="searchInput" v-model="search" :aria-label="t('搜索查询')" :placeholder="t('搜索查询')" :readonly="busy" spellcheck="false"/></label>
          <select v-model="status" :aria-label="t('执行状态')" :disabled="busy"><option value="all">{{ t('全部') }}</option><option value="success">{{ t('成功') }}</option><option value="failed">{{ t('失败') }}</option><option value="cancelled">{{ t('已取消') }}</option><option value="favorite">{{ t('收藏') }}</option></select>
          <UiToolButton v-if="filteredActive" icon="filter" :label="t('清除筛选')" :disabled="busy" @click="clearFilters"/>
          <UiToolButton icon="refresh" :label="t('刷新')" :disabled="busy" @click="act(reload)"/>
        </div>
        <div class="history-list-meta" role="status"><span>{{ t('显示 {0} / {1} 条历史', [filtered.length, scoped.length]) }}</span><span v-if="busy">{{ t('处理中…') }}</span></div>
        <div class="history-list">
          <table class="data-table"><colgroup><col class="time-column"/><col/><col class="status-column"/><col class="metric-column"/><col class="metric-column"/><col class="metric-column"/></colgroup>
            <thead><tr><th scope="col">{{ t('执行时间') }}</th><th scope="col">{{ t('语句') }}</th><th scope="col">{{ t('执行状态') }}</th><th scope="col">{{ t('耗时') }}</th><th scope="col">{{ t('返回行数') }}</th><th scope="col">{{ t('受影响行数') }}</th></tr></thead>
            <tbody><tr v-for="item in filtered" :key="item.id" :class="{ selected: selected === item.id }" :tabindex="selected === item.id ? 0 : -1" :aria-selected="selected === item.id" :aria-disabled="busy" @click="choose(item)" @dblclick="load(item)" @keydown="rowKey($event, item)">
              <td :title="new Date(item.execution?.executedAt || item.updatedAt).toLocaleString()">{{ new Date(item.execution?.executedAt || item.updatedAt).toLocaleString() }}</td>
              <td :title="item.text"><span class="history-query-name"><UiIcon v-if="item.favorite" name="star" class="history-star"/><span>{{ item.name }}</span></span></td>
              <td><span class="history-status" :class="item.execution?.status || 'legacy'">{{ t(statusText(item.execution?.status)) }}</span><span v-if="item.execution?.errorCode" class="history-error-code" :title="item.execution.errorCode"> · {{ item.execution.errorCode }}</span></td>
              <td class="history-metric">{{ item.execution ? item.execution.durationMs + ' ms' : '—' }}</td><td class="history-metric">{{ item.execution?.returnedRows ?? '—' }}</td><td class="history-metric">{{ item.execution?.affectedRows ?? '—' }}</td>
            </tr></tbody>
          </table>
          <div v-if="!filtered.length && !busy" class="history-empty"><UiIcon :name="filteredActive ? 'search' : 'history'"/><strong>{{ t(filteredActive ? '没有匹配的历史记录' : '暂无执行历史') }}</strong></div>
        </div>
        <div v-if="current" class="history-preview">
          <div class="history-preview-heading"><UiIcon name="code"/><strong>{{ t('语句') }}</strong><span v-if="current.execution?.statements">{{ t('已完成 {0} / {1} 条语句', [current.execution.completed || 0, current.execution.statements]) }}</span><span v-if="current.execution?.truncated">{{ t('结果已截断') }}</span></div>
          <pre>{{ current.text }}</pre><div v-if="current.parameters" class="history-parameters"><span>{{ t('参数') }}</span><code>{{ current.parameters }}</code></div>
        </div>
        <p v-if="error" class="inline-message error history-feedback" role="alert">{{ localize(error) }}</p>
        <footer class="dialog-footer">
          <div class="query-history-actions"><UiToolButton icon="star" :label="t(current?.favorite ? '取消收藏' : '收藏')" :active="!!current?.favorite" :disabled="busy || !current" @click="favorite"/><UiToolButton icon="copy" :label="t('复制语句')" :disabled="busy || !current" @click="copy"/><UiToolButton icon="trash" :label="t('删除')" variant="danger" :disabled="busy || !current" @click="remove"/></div>
          <span v-if="copied" class="history-copy-status" role="status">{{ t('已复制到剪贴板') }}</span><span class="toolbar-spacer"/>
          <UiToolButton :label="t('关闭')" :disabled="busy" @click="close"/><UiToolButton icon="import" :label="t('载入到编辑器')" variant="primary" :disabled="busy || !current" @click="load()"/>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.query-history-dialog{width:min(1060px,94vw);height:min(710px,90vh);display:flex;flex-direction:column;overflow:hidden;border-radius:5px}
.dialog-header{flex:none;gap:10px;padding:12px 14px;background:var(--panel-raised);border-bottom:1px solid var(--border)}
.history-heading-icon{display:grid;place-items:center;width:32px;height:32px;background:var(--input);border:1px solid var(--border);border-radius:3px;color:var(--accent);flex:none}
.history-heading{flex:1;min-width:0}.history-heading h2{font-size:15px}.history-heading .muted-text{display:block;font-size:11px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.history-tools{display:flex;align-items:center;gap:7px;padding:10px 14px;flex:none;border-bottom:1px solid var(--border-soft)}
.history-search{display:flex;align-items:center;position:relative;flex:1;min-width:120px}.history-search>.ui-icon{position:absolute;inset-inline-start:9px;color:var(--muted);width:15px;height:15px}.history-search input{width:100%;padding:7px 9px;padding-inline-start:31px;font-size:12px}.history-tools select{padding:6px 9px;min-width:96px;font-size:12px}
.history-list-meta{display:flex;justify-content:space-between;gap:10px;padding:6px 14px;font-size:11px;color:var(--muted);background:var(--panel-raised);border-bottom:1px solid var(--border);font-variant-numeric:tabular-nums;flex:none}
.history-list{flex:1;min-height:100px;overflow:auto;background:var(--input)}.history-list table{width:100%;table-layout:fixed;min-width:700px}.time-column{width:174px}.status-column{width:142px}.metric-column{width:83px}.history-list th{position:sticky;top:0;z-index:1;background:var(--panel-raised);font-size:11px;padding:8px}.history-list td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:8px;font-size:12px}.history-list tr.selected>td{background:var(--selected)}.history-list tbody tr{cursor:default}.history-list tbody tr:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.history-query-name{display:flex;align-items:center;gap:5px;min-width:0}.history-query-name>span{overflow:hidden;text-overflow:ellipsis}.history-star{width:13px;height:13px;color:var(--warning)}.history-metric{font-variant-numeric:tabular-nums;text-align:end}.history-status{display:inline-block;font-size:11px;color:var(--muted)}.history-status.success{color:var(--success)}.history-status.failed{color:var(--danger)}.history-status.cancelled{color:var(--warning)}.history-error-code{font-size:10px;color:var(--muted)}
.history-empty{display:flex;align-items:center;justify-content:center;gap:9px;min-height:120px;color:var(--muted);padding:20px}.history-empty strong{font-size:12px;font-weight:500}
.history-preview{flex:none;border-top:1px solid var(--border);padding:0 14px 12px;max-height:34%;min-height:120px;overflow:auto;overflow-wrap:anywhere;user-select:text;background:var(--panel)}.history-preview-heading{display:flex;align-items:center;gap:7px;padding:9px 0;color:var(--muted);font-size:11px}.history-preview-heading>.ui-icon{width:14px;height:14px}.history-preview-heading strong{color:var(--text);font-weight:500;margin-inline-end:auto}.history-preview pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:12px;line-height:1.6}.history-parameters{display:flex;gap:10px;margin-top:10px;padding-top:8px;border-top:1px solid var(--border-soft);font-size:11px}.history-parameters>span{color:var(--muted);flex:none}.history-parameters code{overflow-wrap:anywhere;white-space:pre-wrap}
.history-feedback{flex:none;margin:0;padding:8px 14px;border-radius:0}.dialog-footer{flex:none;display:flex;align-items:center;gap:7px;padding:10px 14px;background:var(--panel-raised);border-top:1px solid var(--border);flex-wrap:wrap}.query-history-actions{display:flex;gap:5px;align-items:center}.history-copy-status{color:var(--success);font-size:11px}
.metric-column{width:96px}
@media(max-width:1000px){.time-column{width:155px}.status-column{width:128px}.metric-column{width:92px}.history-copy-status{display:none}}
</style>
