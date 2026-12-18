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

const props = defineProps<{ kind: DatabaseKind; name: string; database?: string; connection: string; tab: 'info' | 'ddl' | 'colors'; loading: boolean; busy: boolean; inspection?: ObjectInspection; error?: string }>()
const emit = defineEmits<{ change: [tab: 'info' | 'ddl' | 'colors']; close: []; refresh: [] }>()
const copyNotice = ref('')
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
onBeforeUnmount(()=>stopResize?.())
const ddl = computed(() => props.inspection?.definition || '')
const objectLabel = computed(() => t(props.inspection?.kind === 'view' ? '视图' : (props.kind === 'mysql'||props.kind==='mariadb'||props.kind==='sqlite'||props.kind==='clickhouse'||isExtendedSql(props.kind)) ? '表' : props.kind === 'mongodb' ? '集合' : 'Key'))
function display(metric: ObjectMetric) {
  if (metric.format === 'bytes') return formatBytes(metric.value, locale.value)
  if (metric.format === 'boolean') return metric.value === 'true' ? t('是') : metric.value === 'false' ? t('否') : metric.value
  if (/^\d+$/.test(metric.value) && metric.label !== '自增值') {
    try { return new Intl.NumberFormat(locale.value).format(BigInt(metric.value)) } catch { /* Preserve original. */ }
  }
  return metric.value
}
async function copy() {
  copyNotice.value = ''
  if (!ddl.value) return
  try { await window.dbex.copyText(ddl.value); copyNotice.value = '已复制到剪贴板' }
  catch (error) { copyNotice.value = displayOperationError(error) }
}
async function exportDefinition() {
  copyNotice.value = ''
  if (!ddl.value) return
  const suffix = (props.kind === 'mysql'||props.kind==='mariadb'||props.kind==='sqlite'||props.kind==='clickhouse'||isExtendedSql(props.kind)) ? '.sql' : props.kind === 'mongodb' ? '.js' : '.txt'
  const safe = props.name.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80) || 'object'
  try { if (await window.dbex.exportFile(safe + suffix, ddl.value, 'text')) copyNotice.value = '语句已导出' }
  catch (error) { copyNotice.value = displayOperationError(error) }
}
watch([() => props.name, () => props.tab], () => { copyNotice.value = '' })
</script>
<template>
  <aside :class="['object-inspector', { 'inspector-expanded': expanded }]" :aria-label="t('对象详情')" :style="{'--inspector-width':inspectorPreferences.width+'px'}">
    <span class="inspector-resizer" role="separator" aria-orientation="vertical" :aria-label="t('调整详情面板宽度')" :aria-valuemin="220" :aria-valuemax="680" :aria-valuenow="inspectorPreferences.width" tabindex="0" @pointerdown="resize" @keydown="resizeKey" @dblclick="updateInspector({expanded:false,width:310})"/>
    <nav class="inspector-tabs">
      <button type="button" :title="t('对象信息')" :aria-label="t('对象信息')" :aria-pressed="tab === 'info'" :class="{ active: tab === 'info' }" @click="emit('change', 'info')"><UiIcon name="info"/></button>
      <button type="button" :title="kind === 'redis' ? t('检查命令') : 'DDL'" :aria-label="kind === 'redis' ? t('检查命令') : 'DDL'" :aria-pressed="tab === 'ddl'" :class="{ active: tab === 'ddl' }" @click="emit('change', 'ddl')"><span class="ddl-glyph">{{ kind === 'redis' ? 'CLI' : 'DDL' }}</span></button>
      <button type="button" :title="t('数据类型配色')" :aria-label="t('数据类型配色')" :aria-pressed="tab === 'colors'" :class="{ active: tab === 'colors' }" @click="emit('change', 'colors')"><UiIcon name="palette"/></button>
      <span class="toolbar-spacer"></span><button type="button" :title="t('展开面板')" :aria-label="t('展开面板')" :aria-pressed="expanded" @click="updateInspector({expanded:!expanded})"><UiIcon :name="expanded?'collapse':'expand'"/></button><button type="button" :title="t('关闭')" :aria-label="t('关闭')" @click="emit('close')"><UiIcon name="close"/></button>
    </nav>
    <template v-if="tab === 'colors'"><div class="inspector-scroll"><TypeColorPanel :kind="kind" /></div></template>
    <template v-else>
      <div class="inspector-object-header"><span class="inspector-object-icon"><UiIcon :name="kind==='redis'?'key':kind==='mongodb'?'document':'table'"/></span><div><strong :title="name">{{ name || t('未选择对象') }}</strong><span>{{ objectLabel }}</span></div><UiToolButton icon="refresh" :label="t('刷新')" compact :disabled="busy || !name" @click="emit('refresh')"/></div>
      <div class="inspector-source"><span :title="connection">{{ connection }}</span><span v-if="database" :title="database">{{ database }}</span></div>
      <div v-if="!name" class="compact-help">{{ t('未选择对象') }}</div>
      <div v-else-if="loading" class="compact-help">{{ t('正在加载资源…') }}</div>
      <div v-else-if="error" class="inline-message error" role="alert">{{ localize(error) }}</div>
      <template v-else-if="tab === 'info'">
        <div class="inspector-scroll">
          <dl class="object-metrics"><template v-for="item in inspection?.metrics || []" :key="item.label"><dt>{{ t(item.label) }}</dt><dd>{{ display(item) }}</dd></template></dl>
          <p v-if="inspection?.infoNote" class="compact-help">{{ t(inspection.infoNote) }}</p>
          <p v-else-if="inspection && !inspection.metrics.length" class="compact-help">{{ t('部分元数据不可用或无读取权限。') }}</p>
        </div>
      </template>
      <template v-else>
        <div class="inspector-definition-toolbar" role="toolbar" :aria-label="t('DDL 工具栏')"><UiToolButton icon="copy" :label="t('复制语句')" :disabled="!ddl" @click="copy"/><UiToolButton icon="export" :label="t('导出语句')" :disabled="!ddl" @click="exportDefinition"/></div>
        <div v-if="copyNotice" class="compact-help">{{ localize(copyNotice) }}</div>
        <p v-if="inspection?.definitionNote" class="compact-help">{{ t(inspection.definitionNote) }}</p>
        <div v-if="ddl" class="inspector-definition"><CodeEditor :model-value="ddl" :sql-dialect="kind==='mongodb'||kind==='redis'?undefined:kind" :language="(kind === 'mysql'||kind==='mariadb'||kind==='sqlite'||kind==='clickhouse'||isExtendedSql(kind)) ? 'sql' : kind === 'mongodb' ? 'dbex-mongo-ddl' : 'plaintext'" readonly /></div>
      </template>
    </template>
  </aside>
</template>
