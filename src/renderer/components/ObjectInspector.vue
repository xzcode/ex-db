<script setup lang="ts">
import {isExtendedSql} from '../../shared/extended-sql'
import {displayOperationError} from "../../shared/confirmation-cancel"
import { computed, ref, watch,onBeforeUnmount } from 'vue'
import { t, locale, localize } from '../i18n'
import type { DatabaseKind } from '../../shared/types'
import { formatBytes, type ObjectInspection, type ObjectMetric } from '../../shared/object-inspection'
import TypeColorPanel from './TypeColorPanel.vue'
import CodeEditor from './CodeEditor.vue'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'
import {inspectorPreferences,updateInspector} from '../inspector-preferences'

const props = defineProps<{ kind: DatabaseKind; name: string; database?: string; connection: string; scope?: string; tab: 'info' | 'ddl' | 'colors'; loading: boolean; busy: boolean; inspection?: ObjectInspection; error?: string }>()
const emit = defineEmits<{ change: [tab: 'info' | 'ddl' | 'colors']; close: []; refresh: [] }>()
const copyNotice = ref('')
const copyFailed = ref(false), outputBusy = ref(false)
const outputContext = computed(() => JSON.stringify([props.scope, props.kind, props.connection, props.database, props.name, props.tab]))
let outputRevision = 0, disposed = false
const expanded=computed(()=>inspectorPreferences.value.expanded)
let stopResize:(()=>void)|undefined
function resize(event:PointerEvent){
 event.preventDefault();event.stopPropagation();stopResize?.()
 const el=event.currentTarget as HTMLElement,aside=el.parentElement!
 const start=aside.getBoundingClientRect().width,x=event.clientX,rtl=document.documentElement.dir==='rtl'
 document.body.classList.add('resizing')
 function move(e:PointerEvent){updateInspector({expanded:false,width:Math.round(Math.max(220,Math.min(680,start+(rtl?e.clientX-x:x-e.clientX))))})}
 function end(){window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);document.body.classList.remove('resizing');stopResize=undefined}
 stopResize=end;window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end)
}
function resizeKey(event:KeyboardEvent){
 if(!['ArrowLeft','ArrowRight','Home'].includes(event.key))return
 event.preventDefault()
 const direction=(event.key==='ArrowLeft'?1:-1)*(document.documentElement.dir==='rtl'?-1:1)
 updateInspector({expanded:false,width:event.key==='Home'?310:Math.max(220,Math.min(680,inspectorPreferences.value.width+direction*12))})
}
onBeforeUnmount(()=>{disposed=true;outputRevision++;stopResize?.()})
const ddl = computed(() => props.inspection?.definition || '')
const canOutput = computed(() => !!ddl.value && !props.loading && !props.busy && !props.error && !outputBusy.value)
const objectLabel = computed(() => t(props.inspection?.kind === 'view' ? '视图' : (props.kind === 'mysql'||props.kind==='mariadb'||props.kind==='sqlite'||props.kind==='clickhouse'||isExtendedSql(props.kind)) ? '表' : props.kind === 'mongodb' ? '集合' : 'Key'))
function display(metric: ObjectMetric) {
  if (metric.format === 'bytes') return formatBytes(metric.value, locale.value)
  if (metric.format === 'boolean') return metric.value === 'true' ? t('是') : metric.value === 'false' ? t('否') : metric.value
  if (/^\d+$/.test(metric.value) && metric.label !== '自增值') {
    try { return new Intl.NumberFormat(locale.value).format(BigInt(metric.value)) } catch { /* Preserve original. */ }
  }
  return metric.value
}
async function output(action: () => Promise<string | undefined>) {
  if (!canOutput.value || disposed) return
  const revision = outputRevision
  outputBusy.value = true; copyNotice.value = ''; copyFailed.value = false
  try {
    const message = await action()
    if (!disposed && revision === outputRevision) copyNotice.value = message || ''
  } catch (error) {
    if (!disposed && revision === outputRevision) {
      copyNotice.value = displayOperationError(error)
      copyFailed.value = !!copyNotice.value
    }
  } finally { outputBusy.value = false }
}
function copy() {
  const definition = ddl.value
  return output(async () => { await window.dbex.copyText(definition); return '已复制到剪贴板' })
}
function exportDefinition() {
  const definition = ddl.value
  const suffix = (props.kind === 'mysql'||props.kind==='mariadb'||props.kind==='sqlite'||props.kind==='clickhouse'||isExtendedSql(props.kind)) ? '.sql' : props.kind === 'mongodb' ? '.js' : '.txt'
  const safe = props.name.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80) || 'object'
  return output(async () => await window.dbex.exportFile(safe + suffix, definition, 'text') ? '语句已导出' : undefined)
}
function refresh() { if (!props.busy && !props.loading && !outputBusy.value && props.name) emit('refresh') }
function commandKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLButtonElement)) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)')).filter(button => button.getClientRects().length)
  const index = buttons.indexOf(event.target)
  if (index < 0) return
  const step = (event.key === 'ArrowRight' ? 1 : -1) * (document.documentElement.dir === 'rtl' ? -1 : 1)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + step + buttons.length) % buttons.length
  event.preventDefault(); event.stopPropagation(); buttons[next]?.focus({ preventScroll: true })
}
// A completed clipboard or native file dialog belongs to this visit to this
// object. Returning to the same tab later must not revive its old feedback.
watch([outputContext, () => props.inspection, () => props.loading], () => {
  outputRevision++; copyNotice.value = ''; copyFailed.value = false
}, { flush: 'sync' })
</script>
<template>
  <aside :class="['object-inspector', { 'inspector-expanded': expanded }]" :aria-label="t('对象详情')" :style="{'--inspector-width':inspectorPreferences.width+'px'}">
    <span class="inspector-resizer" role="separator" aria-orientation="vertical" :aria-label="t('调整详情面板宽度')" :aria-valuemin="220" :aria-valuemax="680" :aria-valuenow="inspectorPreferences.width" tabindex="0" @pointerdown="resize" @keydown="resizeKey" @dblclick="updateInspector({expanded:false,width:310})"/>
    <nav class="inspector-tabs" role="toolbar" :aria-label="t('对象详情')" @keydown="commandKey">
      <button type="button" :title="t('对象信息')" :aria-label="t('对象信息')" :aria-pressed="tab === 'info'" :class="{ active: tab === 'info' }" @click="emit('change', 'info')"><UiIcon name="info"/></button>
      <button type="button" :title="kind === 'redis' ? t('检查命令') : 'DDL'" :aria-label="kind === 'redis' ? t('检查命令') : 'DDL'" :aria-pressed="tab === 'ddl'" :class="{ active: tab === 'ddl' }" @click="emit('change', 'ddl')"><span class="ddl-glyph">{{ kind === 'redis' ? 'CLI' : 'DDL' }}</span></button>
      <button type="button" :title="t('数据类型配色')" :aria-label="t('数据类型配色')" :aria-pressed="tab === 'colors'" :class="{ active: tab === 'colors' }" @click="emit('change', 'colors')"><UiIcon name="palette"/></button>
      <span class="toolbar-spacer"></span><button type="button" :title="t(expanded?'收起面板':'展开面板')" :aria-label="t(expanded?'收起面板':'展开面板')" :aria-pressed="expanded" @click="updateInspector({expanded:!expanded})"><UiIcon :name="expanded?'collapse':'expand'"/></button><button type="button" :title="t('关闭')" :aria-label="t('关闭')" @click="emit('close')"><UiIcon name="close"/></button>
    </nav>
    <template v-if="tab === 'colors'"><div class="inspector-scroll"><TypeColorPanel :kind="kind" /></div></template>
    <template v-else>
      <div class="inspector-object-header"><span class="inspector-object-icon"><UiIcon :name="kind==='redis'?'key':kind==='mongodb'?'document':'table'"/></span><div><strong :title="name">{{ name || t('未选择对象') }}</strong><span>{{ objectLabel }}</span></div><UiToolButton icon="refresh" :label="t('刷新')" compact :disabled="busy || loading || outputBusy || !name" @click="refresh"/></div>
      <div class="inspector-source"><span :title="connection">{{ connection }}</span><span v-if="database" :title="database">{{ database }}</span></div>
      <div v-if="!name" class="compact-help">{{ t('未选择对象') }}</div>
      <div v-else-if="loading" class="compact-help" role="status">{{ t('正在加载资源…') }}</div>
      <div v-else-if="error" class="inline-message error" role="alert">{{ localize(error) }}</div>
      <template v-else-if="tab === 'info'">
        <div class="inspector-scroll">
          <dl class="object-metrics"><template v-for="item in inspection?.metrics || []" :key="item.label"><dt>{{ t(item.label) }}</dt><dd>{{ display(item) }}</dd></template></dl>
          <p v-if="inspection?.infoNote" class="compact-help">{{ t(inspection.infoNote) }}</p>
          <p v-else-if="inspection && !inspection.metrics.length" class="compact-help">{{ t('部分元数据不可用或无读取权限。') }}</p>
        </div>
      </template>
      <template v-else>
        <div class="inspector-definition-toolbar" role="toolbar" :aria-label="t('DDL 工具栏')" :aria-busy="outputBusy" @keydown="commandKey"><UiToolButton icon="copy" :label="t('复制语句')" :disabled="!canOutput" @click="copy"/><UiToolButton icon="export" :label="t('导出语句')" :disabled="!canOutput" @click="exportDefinition"/></div>
        <div v-if="copyNotice" class="compact-help inspector-output-message" :class="{error:copyFailed}" :role="copyFailed?'alert':'status'">{{ localize(copyNotice) }}</div>
        <p v-if="inspection?.definitionNote" class="compact-help">{{ t(inspection.definitionNote) }}</p>
        <div v-if="ddl" class="inspector-definition"><CodeEditor :model-value="ddl" :sql-dialect="kind==='mongodb'||kind==='redis'?undefined:kind" :language="(kind === 'mysql'||kind==='mariadb'||kind==='sqlite'||kind==='clickhouse'||isExtendedSql(kind)) ? 'sql' : kind === 'mongodb' ? 'dbex-mongo-ddl' : 'plaintext'" readonly /></div>
      </template>
    </template>
  </aside>
</template>
<style scoped>
.inspector-tabs > button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.inspector-object-header { gap: 8px; padding: 10px 10px 8px; }
.inspector-object-icon { width: 30px; height: 30px; border-radius: 3px; }
.inspector-object-header strong { font-size: 13px; }
.inspector-source { padding: 0 10px 9px; }
.object-metrics { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 10px; padding: 4px 10px 10px; }
.object-metrics dt, .object-metrics dd { margin: 0; padding: 8px 0; border-bottom: 1px solid var(--border-soft); font-size: 12px; overflow-wrap: anywhere; }
.object-metrics dd { text-align: end; }
.inspector-output-message { margin: 0; padding: 7px 10px; overflow-wrap: anywhere; border-bottom: 1px solid var(--border-soft); }
.inspector-output-message.error { color: var(--danger); }
</style>
