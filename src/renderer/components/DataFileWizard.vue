<script setup lang="ts">
import { displayOperationError } from '../../shared/confirmation-cancel'
import { isExtendedSql } from '../../shared/extended-sql'
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { t, localize } from '../i18n'
import { useDialogFocus } from '../dialog-focus'
import type { SessionInfo } from '../../shared/types'
import { fileTransferSupported, dataFileEncodings, type DataFileEncoding, type FileTransferPreset, type DataFileFormat, type DataFilePolicy, type FieldMapping, type FieldConversion, type FilePreview, type FileTransferJob, type FileTransferRequest } from '../../shared/file-transfer'
import type { BrowseFilter } from '../../shared/browse-filter'
import ResultGrid from './ResultGrid.vue'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'

const props = defineProps<{ session: SessionInfo; database: string; entity: string; direction: 'import' | 'export'; fields?: string[]; filter?: BrowseFilter; mongoFilter?: string; redisPattern?: string; redisKeys?: string[]; redisSelectedOnly?: boolean }>()
const emit = defineEmits<{ close: []; session: [SessionInfo]; completed: [] }>()
const context = { sessionId: props.session.id, database: props.database, entity: props.entity, direction: props.direction }
const currentContext = computed(() => context.sessionId === props.session.id && context.database === props.database && context.entity === props.entity && context.direction === props.direction)
const mongo = computed(() => props.session.kind === 'mongodb')
const redis = computed(() => props.session.kind === 'redis')
const nativeSql = computed(() => isExtendedSql(props.session.kind))
const nativeTransferError = 'FILE_TRANSFER: 原生数据库支持可视化筛选及 CSV/JSONL/Excel/Parquet 追加导入导出'
const dialog = ref<HTMLElement>()
useDialogFocus(dialog, () => dialog.value?.querySelector<HTMLSelectElement>('select:not(:disabled)') || undefined)
const redisScope = ref<'pattern' | 'selected'>(props.redisSelectedOnly || props.redisKeys?.length ? 'selected' : 'pattern')
const redisMatch = ref(props.redisPattern || '*')
const format = ref<DataFileFormat>('jsonl'), encoding = ref<DataFileEncoding>('utf-8'), delimiter = ref(',')
const preview = ref<FilePreview>(), mapping = ref<FieldMapping[]>([]), policy = ref<DataFilePolicy>('append')
const preserve = ref(true), skipInvalid = ref(false), filterEnabled = ref(false), allFields = ref(true), exportFields = ref<string[]>([]), fieldText = ref('')
const presets = ref<FileTransferPreset[]>([]), presetId = ref(''), presetName = ref(''), presetMapping = ref<FieldMapping[]>()
const targetFields = ref<string[]>([]), busy = ref(false), error = ref(''), job = ref<FileTransferJob>(), step = ref(1), initialized = ref(false), cancelling = ref(false)
const writable = ref(props.session.writable)
const canPersist = computed(() => !!props.session.connectionId && !redis.value)
const running = computed(() => job.value?.state === 'running')
const locked = computed(() => busy.value || running.value || !currentContext.value)
const stateLabel: Record<string, string> = { running: '正在执行', completed: '操作已完成', failed: '失败', cancelled: '已取消', uncertain: '结果不确定' }
const conversions: FieldConversion[] = ['auto', 'string', 'integer', 'decimal', 'double', 'boolean', 'ejson', 'binary']
const autoFields = computed(() => redis.value || mongo.value && format.value === 'jsonl' && preserve.value)
const selectedFields = computed(() => mongo.value ? fieldText.value.split(/\r?\n/).map(v => v.trim()).filter(Boolean) : exportFields.value)
const effectiveMapping = computed(() => mapping.value.filter(m => m.target.trim()))
const mappingIssue = computed(() => !preview.value || autoFields.value ? '' : !effectiveMapping.value.length ? '请至少映射一个目标字段。' : new Set(effectiveMapping.value.map(m => m.target)).size !== effectiveMapping.value.length ? '多个源字段不能写入同一个目标字段。' : '')
const textFormat = computed(() => !['xlsx', 'parquet'].includes(format.value))
const nativeOptionsAllowed = computed(() => !nativeSql.value || format.value !== 'sql' && (context.direction !== 'import' || policy.value === 'append'))
const canStart = computed(() => !locked.value && initialized.value && step.value !== 3 && nativeOptionsAllowed.value && fileTransferSupported(props.session.kind) && (context.direction === 'import' ? !!preview.value && !preview.value.previewError && writable.value && !mappingIssue.value : redis.value ? (redisScope.value === 'selected' ? !!props.redisKeys?.length : !props.redisSelectedOnly && !!redisMatch.value.trim()) : format.value === 'jsonl' && allFields.value || selectedFields.value.length > 0))
const sampleRows = computed(() => preview.value?.sample.map(row => Object.fromEntries(Object.entries(row).map(([key, v]) => [key, v === null ? null : typeof v === 'string' ? v : JSON.stringify(v)]))) || [])
const canFilter = computed(() => nativeSql.value ? !!props.filter && props.filter.raw === undefined : !!props.filter || !!props.mongoFilter && props.mongoFilter !== '{}')
const policyLabel = computed(() => redis.value && policy.value === 'upsert' ? '覆盖同名 Key' : policy.value === 'upsert' ? '按主键插入或更新' : policy.value === 'replace' ? '清空目标表后传输' : '追加数据，冲突时停止')
let timer: ReturnType<typeof setInterval> | undefined, disposed = false, polling = false, notified = false

async function act(fn: () => Promise<void>) {
  if (disposed || locked.value) return
  busy.value = true; error.value = ''
  try { await fn() } catch (e) { if (!disposed && currentContext.value) error.value = displayOperationError(e) }
  finally { if (!disposed) busy.value = false }
}
function close() { if (!disposed && !locked.value) emit('close') }
function keydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
  event.preventDefault(); event.stopPropagation(); close()
}
async function initialize() {
  initialized.value = false
  if (!redis.value && !mongo.value) {
    const result = await window.dbex.execute(context.sessionId, { action: 'mysql.structure', database: context.database, entity: context.entity })
    if (disposed || !currentContext.value) return
    if (result.truncated || !result.rows.length || result.rows.some(row => !(row.name || row.Field))) throw Error('字段信息不完整，请重新读取后再执行。')
    targetFields.value = result.rows.filter(r => {
      const extra = r.extra || r.Extra || ''
      return !/\bHIDDEN\b/i.test(extra) && (context.direction === 'export' || !(nativeSql.value ? /\b(?:GENERATED|IDENTITY|COMPUTED)\b/i : /GENERATED/i).test(extra))
    }).map(r => String(r.name || r.Field || '')).filter(Boolean)
    if (context.direction === 'export' && !targetFields.value.length) throw Error('字段信息不完整，请重新读取后再执行。')
    exportFields.value = [...targetFields.value]
  } else if (mongo.value) {
    targetFields.value = [...(props.fields || [])]; fieldText.value = targetFields.value.join('\n')
  }
  if (!disposed && currentContext.value) initialized.value = true
}
function resetPreview() { preview.value = undefined; mapping.value = []; if (context.direction === 'import') step.value = 1 }
function mapFields(mode: 'preset' | 'name' | 'position' | 'clear' = 'preset') {
  if (!preview.value || redis.value || mode !== 'preset' && locked.value) return
  mapping.value = preview.value.fields.map((source, index) => {
    const prior = mode === 'preset' ? presetMapping.value?.find(m => m.source === source) : undefined
    if (prior) return { ...prior, target: mongo.value || targetFields.value.includes(prior.target) ? prior.target : '' }
    const target = mode === 'clear' || mode === 'preset' && presetMapping.value ? '' : mode === 'position' ? targetFields.value[index] || '' : mongo.value || targetFields.value.includes(source) ? source : ''
    return { source, target, conversion: 'auto' }
  })
  if (mode === 'preset' && presetMapping.value?.some(m => !preview.value!.fields.includes(m.source))) error.value = '部分配置源字段未出现在文件样本中，请检查字段映射。'
  presetMapping.value = undefined
}
async function reloadPresets() {
  if (!canPersist.value || disposed) return
  const values = await window.dbex.listFilePresets(context.sessionId, context.database, context.entity, context.direction)
  if (!disposed && currentContext.value) presets.value = values
}
function loadPreset() {
  if (locked.value || !initialized.value) return
  const p = presets.value.find(x => x.id === presetId.value); if (!p) return
  const o = p.options
  if (nativeSql.value && (o.format === 'sql' || context.direction === 'import' && o.policy !== undefined && o.policy !== 'append')) { error.value = nativeTransferError; return }
  error.value = ''; presetName.value = p.name; format.value = o.format; delimiter.value = o.delimiter; encoding.value = o.encoding || 'utf-8'
  policy.value = o.policy || 'append'; preserve.value = !!o.preserveDocuments; skipInvalid.value = !!o.skipInvalid
  presetMapping.value = o.mapping?.map(m => ({ ...m })); allFields.value = o.fields === undefined
  if (mongo.value) fieldText.value = (o.fields || props.fields || []).join('\n'); else exportFields.value = o.fields ? [...o.fields] : [...targetFields.value]
  filterEnabled.value = p.useCurrentFilter && canFilter.value
  resetPreview(); step.value = 1
}
async function savePreset(update = false) {
  if (!initialized.value || !presetName.value.trim() || update && !presetId.value || context.direction === 'import' && (!preview.value || preview.value.previewError || mappingIssue.value)) return
  await act(async () => {
    const { token, worksheet, database, entity, direction, filter, mongoFilter, ...options } = request()
    const saved = await window.dbex.saveFilePreset(context.sessionId, context.database, context.entity, context.direction, { name: presetName.value, options, useCurrentFilter: filterEnabled.value }, update ? presetId.value : undefined)
    if (disposed || !currentContext.value) return
    await reloadPresets()
    if (!disposed && currentContext.value) { presetId.value = saved.id; presetName.value = saved.name }
  })
}
async function removePreset() {
  if (!presetId.value) return
  const id = presetId.value
  await act(async () => {
    await window.dbex.removeFilePreset(context.sessionId, context.database, context.entity, context.direction, id)
    if (disposed || !currentContext.value) return
    presetId.value = ''; presetName.value = ''; presetMapping.value = undefined
    await reloadPresets()
  })
}
async function exportReport() {
  const id = job.value?.id
  if (!id || !job.value?.hasErrorReport || running.value) return
  await act(async () => { await window.dbex.exportFileTransferReport(id) })
}
async function chooseFile() {
  if (!initialized.value) return
  await act(async () => {
    try {
      const file = await window.dbex.pickDataFile(context.sessionId, format.value, delimiter.value, encoding.value)
      if (disposed || !currentContext.value || !file) return
      preview.value = file; mapFields(); step.value = 2
    } catch (e) { if (!disposed) resetPreview(); throw e }
  })
}
async function changeWorksheet(event: Event) {
  const select = event.target as HTMLSelectElement, sheet = select.value, previous = preview.value
  if (locked.value || !previous || previous.format !== 'xlsx' || sheet === previous.worksheet) return
  await act(async () => {
    try {
      const file = await window.dbex.selectFileWorksheet(context.sessionId, previous.token, sheet)
      if (disposed || !currentContext.value) return
      preview.value = file; mapFields(); step.value = 2
    } catch (e) { if (!disposed) resetPreview(); throw e }
  })
  if (!disposed) select.value = preview.value?.worksheet || ''
}
async function unlock() {
  await act(async () => {
    const session = await window.dbex.setWriteAccess(context.sessionId, true)
    if (!disposed && currentContext.value) { writable.value = session.writable; emit('session', session) }
  })
}
function request(): FileTransferRequest {
  if (!nativeOptionsAllowed.value) throw Error(nativeTransferError)
  const base = { direction: context.direction, database: context.database, entity: context.entity, format: format.value, delimiter: delimiter.value, encoding: context.direction === 'import' ? encoding.value : 'utf-8' as const }
  if (redis.value) {
    if (context.direction === 'import') return { ...base, token: preview.value!.token, policy: policy.value }
    if (props.redisSelectedOnly && redisScope.value !== 'selected') throw Error('REDIS_KEY_MANAGEMENT: 参数无效')
    return { ...base, ...(redisScope.value === 'selected' ? { redisKeys: [...(props.redisKeys || [])] } : { redisPattern: redisMatch.value }) }
  }
  if (context.direction === 'import') return { ...base, token: preview.value!.token, ...(preview.value?.worksheet ? { worksheet: preview.value.worksheet } : {}), policy: policy.value, preserveDocuments: autoFields.value, mapping: autoFields.value ? undefined : effectiveMapping.value.map(item => ({ ...item })), skipInvalid: skipInvalid.value }
  return { ...base, fields: allFields.value && format.value === 'jsonl' ? undefined : [...selectedFields.value], ...(filterEnabled.value ? { filter: props.filter ? JSON.parse(JSON.stringify(props.filter)) : undefined, mongoFilter: props.mongoFilter } : {}) }
}
function acceptJob(next: FileTransferJob) {
  job.value = next
  if (next.state === 'completed' && !notified) { notified = true; emit('completed') }
}
async function start() {
  if (!canStart.value) return
  const snapshot = request()
  await act(async () => {
    const next = await window.dbex.startFileTransfer(context.sessionId, snapshot)
    if (!next) return
    if (disposed || !currentContext.value) { if (next.state === 'running') await window.dbex.cancelFileTransfer(next.id); return }
    step.value = 3; acceptJob(next)
  })
}
async function cancel() {
  const id = job.value?.id
  if (!id || !running.value || cancelling.value || disposed) return
  cancelling.value = true
  try { await window.dbex.cancelFileTransfer(id); if (!disposed) await poll() }
  catch (e) { if (!disposed && job.value?.id === id) error.value = displayOperationError(e) }
  finally { if (!disposed) cancelling.value = false }
}
async function poll() {
  const id = job.value?.id
  if (disposed || polling || !id || !running.value) return
  polling = true
  try {
    const next = await window.dbex.getFileTransferJob()
    if (!disposed && currentContext.value && next?.id === id && job.value?.id === id) acceptJob(next)
  } catch (e) { if (!disposed && job.value?.id === id) error.value = displayOperationError(e) }
  finally { polling = false }
}
function back() {
  if (locked.value) return
  step.value = 1; preview.value = undefined; mapping.value = []; job.value = undefined; notified = false; error.value = ''
}
async function prepare() { await act(async () => { await initialize(); if (!disposed) await reloadPresets() }) }
watch(() => props.session.writable, value => { writable.value = value })
watch(format, v => { if (v === 'xlsx' || v === 'parquet') encoding.value = 'utf-8' })
watch([format, delimiter, encoding], resetPreview)
watch(policy, p => { if (p === 'replace') skipInvalid.value = false })
onMounted(() => { timer = setInterval(() => void poll(), 500); void prepare() })
onBeforeUnmount(() => { disposed = true; if (timer) clearInterval(timer); if (running.value && job.value) void window.dbex.cancelFileTransfer(job.value.id).catch(() => {}) })
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop"><section ref="dialog" class="dialog data-file-wizard" role="dialog" aria-modal="true" tabindex="-1" @keydown="keydown" :aria-label="t(direction==='import'?'流式导入向导':'流式导出向导')">
  <header class="dialog-header"><UiIcon :name="direction==='import'?'import':'export'"/><div><h2>{{t(direction==='import'?'流式导入向导':'流式导出向导')}}</h2><span class="muted-text">{{session.name}} / {{database}} / {{entity}}</span></div><button class="icon-button" :aria-label="t('关闭窗口')" :disabled="locked" @click="close"><UiIcon name="close"/></button></header>
  <div class="file-wizard-steps"><span :class="{active:step===1}" :aria-current="step===1?'step':undefined">1 · {{t(direction==='import'?'文件与格式':'导出设置')}}</span><span v-if="direction==='import'" :class="{active:step===2}" :aria-current="step===2?'step':undefined">2 · {{t('预览与字段映射')}}</span><span :class="{active:step===3}" :aria-current="step===3?'step':undefined">{{direction==='import'?3:2}} · {{t('执行结果')}}</span></div>
  <div v-if="error" class="inline-message error" role="alert">{{localize(error)}}</div>
  <fieldset v-if="step!==3" class="file-wizard-body" :disabled="locked" :aria-label="t(direction==='import'?'导入设置':'导出设置')">
   <div v-if="!initialized" class="file-preparation" role="status"><span>{{t(busy?'正在读取…':'字段未就绪')}}</span><UiToolButton v-if="!busy" icon="refresh" :label="t('重新读取字段')" @click="prepare"/></div>
   <div v-if="canPersist" class="file-preset-toolbar"><select v-model="presetId" :aria-label="t('文件传输配置')" :disabled="busy" @change="presetName=presets.find(p=>p.id===presetId)?.name||''"><option value="">{{t('文件传输配置')}}</option><option v-for="p in presets" :key="p.id" :value="p.id">{{p.name}}</option></select><UiToolButton icon="folder" :label="t('应用配置')" :disabled="busy||!initialized||!presetId" @click="loadPreset"/><input v-model="presetName" :aria-label="t('配置名称')" :placeholder="t('配置名称')"/><UiToolButton icon="save" :label="t('另存当前配置')" :disabled="busy||!initialized||!presetName.trim()||direction==='import'&&(!preview||!!preview.previewError||!!mappingIssue)" @click="savePreset()"/><UiToolButton icon="refresh" :label="t('更新配置')" :disabled="busy||!initialized||!presetId||!presetName.trim()||direction==='import'&&(!preview||!!preview.previewError||!!mappingIssue)" @click="savePreset(true)"/><UiToolButton icon="trash" :label="t('删除')" variant="danger" :disabled="busy||!presetId" @click="removePreset"/></div>
   <div class="file-wizard-options"><label class="field">{{t('格式')}}<select v-model="format" :aria-label="t('格式')" :disabled="busy"><option value="jsonl">{{redis?t('Redis Key 原生存档'):'JSONL / EJSON'}}</option><template v-if="!redis"><option value="csv">CSV</option><option value="xlsx">Excel (.xlsx)</option><option value="parquet">Parquet (.parquet)</option><option v-if="!mongo&&!nativeSql" value="sql">SQL INSERT (.sql)</option></template></select></label><label v-if="format==='csv'" class="field">{{t('分隔符')}}<select v-model="delimiter" :disabled="busy"><option value=",">,</option><option value=";">;</option><option :value="'\t'">Tab</option><option value="|">|</option></select></label><label v-if="direction==='import'&&textFormat&&!redis" class="field">{{t('文件编码')}}<select v-model="encoding" :aria-label="t('文件编码')" :disabled="busy"><option v-for="e in dataFileEncodings" :key="e">{{e}}</option></select></label><span v-else-if="textFormat" class="muted-text">UTF-8</span><UiToolButton v-if="direction==='import'" icon="folder" :label="t('选择数据文件')" :disabled="busy||!initialized" @click="chooseFile"/><span v-if="preview" class="muted-text">{{preview.name}} · {{(preview.size/1048576).toFixed(2)}} MiB</span></div>
   <p v-if="nativeSql" class="compact-help">{{t('原生数据库支持 CSV、JSONL、Excel 和 Parquet；导入仅追加数据，包含不支持字段的对象需要单独处理。')}}</p>
   <p v-if="redis" class="compact-help">{{t('Redis 原生存档使用 SCAN、DUMP 和 RESTORE，保留二进制 Key、原始值和绝对过期时间；只支持独立实例。导入先校验完整文件，不会清空数据库。')}}</p>
   <p v-else-if="format==='xlsx'" class="compact-help">{{t('Excel 使用首行表头；大整数及高精度小数可保存为文本，二进制使用 Base64，NULL 使用空值标记。导入不执行公式；导出超过单工作表容量时自动分表。')}}</p>
   <p v-else-if="format==='parquet'" class="compact-help">{{t('Parquet 按列类型和行组流式处理，支持精确整数、小数、二进制和 NULL；SQLite 动态类型及 BSON 使用扩展 JSON 表示。')}}</p>
   <p v-else-if="format==='sql'" class="compact-help">{{t('SQL 数据文件仅解析单表、带字段列表的 INSERT VALUES；不会执行 DDL、DELETE 或任意 SQL。标准字符串使用双单引号转义。')}}</p>
   <p v-else class="compact-help">{{t('按批次流式处理，不限制文件总行数。CSV 为文本格式，JSONL 保留扩展类型；大整数请使用字符串或扩展 JSON。')}}</p>
   <template v-if="direction==='import'&&preview">
    <label v-if="preview.format==='xlsx'&&preview.worksheets?.length" class="field file-worksheet">{{t('Excel 工作表')}}<select :value="preview.worksheet" :aria-label="t('Excel 工作表')" :disabled="busy" @change="changeWorksheet"><option v-for="sheet in preview.worksheets" :key="sheet" :value="sheet">{{sheet}}</option><option v-if="preview.worksheets.length>1" value="*">{{t('全部工作表（表头相同）')}}</option></select></label>
    <p v-if="preview.previewError" class="inline-message error" role="alert">{{localize(preview.previewError)}}</p>
    <section v-else class="file-sample"><header><UiIcon name="table"/><strong>{{t('文件数据预览')}} · {{preview.sample.length}}</strong></header><ResultGrid :columns="preview.fields" :rows="sampleRows" resize-all/></section>
    <p v-if="!preview.previewError" class="compact-help">{{t('预览仅显示文件样本；执行时处理完整文件。')}}</p>
    <div class="file-wizard-options"><label v-if="mongo&&format==='jsonl'" class="migration-check"><input v-model="preserve" type="checkbox"/>{{t('保留完整文档（包括未出现在样本中的字段）')}}</label><label class="field">{{t('写入模式')}}<select v-model="policy" :aria-label="t('写入模式')"><option value="append">{{t('追加数据，冲突时停止')}}</option><option v-if="!nativeSql" value="upsert">{{t(redis?'覆盖同名 Key':'按主键插入或更新')}}</option><option v-if="!mongo&&!redis&&!nativeSql" value="replace">{{t('清空目标表后传输')}}</option></select></label><label v-if="policy!=='replace'&&!redis"><input v-model="skipInvalid" type="checkbox"/>{{t('跳过转换失败的记录')}}</label></div>
    <p v-if="policy!=='append'" class="inline-message error">{{t(redis?'将覆盖同名 Key，请先备份。':policy==='replace'?'将清空目标表，请先备份。':'将更新匹配主键的记录，请确认字段映射。')}}</p>
    <div v-if="!autoFields" class="file-mapping-toolbar" role="toolbar" :aria-label="t('字段映射')"><strong>{{t('字段映射')}}</strong><UiToolButton icon="link" :label="t('按名称映射')" @click="mapFields('name')"/><UiToolButton v-if="!mongo" icon="columns" :label="t('按顺序映射')" @click="mapFields('position')"/><UiToolButton icon="close" :label="t('清除映射')" @click="mapFields('clear')"/><span class="toolbar-spacer"/><span>{{t('已映射 {0} / {1} 个字段',[effectiveMapping.length,mapping.length])}}</span></div>
    <p v-if="mappingIssue" class="inline-message error" role="alert">{{t(mappingIssue)}}</p>
    <div v-if="!autoFields" class="file-mapping"><table><thead><tr><th>{{t('源字段')}}</th><th>{{t('目标字段')}}</th><th>{{t('类型转换')}}</th></tr></thead><tbody><tr v-for="item in mapping" :key="item.source"><td>{{item.source}}</td><td><input v-if="mongo" v-model="item.target" :aria-label="t('目标字段')+' · '+item.source"/><select v-else v-model="item.target" :aria-label="t('目标字段')+' · '+item.source"><option value="">{{t('不导入')}}</option><option v-for="f in targetFields" :key="f" :value="f">{{f}}</option></select></td><td><select v-model="item.conversion" :aria-label="t('类型转换')+' · '+item.source"><option v-for="c in conversions" :key="c" :value="c">{{c}}</option></select></td></tr></tbody></table></div>
   </template>
   <template v-else-if="direction==='export'&&redis">
    <div class="file-wizard-options"><label><input v-model="redisScope" type="radio" value="pattern" :disabled="redisSelectedOnly"/>{{t('导出匹配的 Key')}}</label><label><input v-model="redisScope" type="radio" value="selected" :disabled="!redisKeys?.length"/>{{t('导出选中 Key')}} · {{redisKeys?.length||0}}</label></div>
    <label v-if="redisScope==='pattern'" class="field">{{t('Redis Key 匹配模式')}}<input v-model="redisMatch" maxlength="1024" :aria-label="t('Redis Key 匹配模式')" spellcheck="false"/></label>
    <p v-if="redisSelectedOnly" class="compact-help">{{t('按类型或过期状态筛选时仅导出明确选中的 Key。')}}</p>
    <p class="compact-help">{{t('SCAN 不是数据库快照；扫描期间发生的修改可能影响存档内容。')}}</p>
   </template>
   <template v-else-if="direction==='export'">
    <label v-if="canFilter"><input v-model="filterEnabled" type="checkbox"/>{{t('仅导出当前筛选匹配记录')}}</label>
    <label v-if="format==='jsonl'"><input v-model="allFields" type="checkbox"/>{{t('全部字段')}}</label>
    <template v-if="!allFields||format!=='jsonl'"><label v-if="mongo" class="field">{{t('导出字段（每行一个）')}}<textarea v-model="fieldText" rows="8" spellcheck="false"/></label><div v-else class="file-mapping"><label v-for="field in targetFields" :key="field"><input type="checkbox" v-model="exportFields" :value="field"/>{{field}}</label></div></template>
    <p class="compact-help">{{t('导出全部匹配记录，而不是当前页；完成后原子发布新文件，不覆盖已有文件。')}}</p>
   </template>
   <div class="file-execution-summary"><UiIcon :name="direction==='import'?'import':'export'"/><div><small>{{t(direction==='import'?'目标对象':'源对象')}}</small><strong :title="session.name+' / '+database+' / '+entity">{{database}} / {{entity}}</strong></div><div><small>{{t(direction==='import'?'写入模式':'导出范围')}}</small><strong>{{t(direction==='import'?policyLabel:redis&&redisScope==='selected'?'导出选中 Key':'全部匹配记录')}}</strong></div><span class="toolbar-spacer"/><button v-if="direction==='import'&&!writable" class="btn secondary" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
  </fieldset>
  <div v-else-if="job" class="file-wizard-body">
   <div class="file-result-title" role="status"><UiIcon :name="job.state==='completed'?'check':job.state==='running'?'refresh':'info'"/><div><h3>{{t(stateLabel[job.state]||job.state)}}</h3><span :title="job.file">{{job.file}}</span></div></div>
   <progress v-if="running" class="file-job-progress"/>
   <div class="file-job-metrics"><div><small>{{t('已读取行数')}}</small><strong>{{job.read.toLocaleString()}}</strong></div><div><small>{{t('已提交行数')}}</small><strong>{{job.committed.toLocaleString()}}</strong></div><div><small>{{t('已跳过行数')}}</small><strong>{{job.skipped.toLocaleString()}}</strong></div><div><small>{{t('读取数据量')}}</small><strong>{{(job.bytes/1048576).toFixed(2)}} MiB</strong></div></div>
   <p v-if="job.error" class="inline-message error">{{localize(job.error)}}</p><p v-if="job.state==='uncertain'" class="inline-message error">{{t('结果不确定，请核对目标数据，不要直接重试。')}}</p>
   <table v-if="job.errors?.length"><thead><tr><th>{{t('记录')}}</th><th>{{t('错误')}}</th></tr></thead><tbody><tr v-for="item in job.errors" :key="item.row"><td>{{item.row}}</td><td>{{item.code}}</td></tr></tbody></table><button v-if="job.hasErrorReport&&!running" class="btn secondary" :disabled="busy" @click="exportReport">{{t('导出完整转换错误报告')}}</button><p v-if="job.skipped>(job.errors?.length||0)" class="compact-help">{{t('只显示前 200 条转换错误，跳过总数如上。')}}</p>
  </div>
  <footer class="dialog-footer"><button v-if="running" class="btn secondary danger-text" :disabled="cancelling" @click="cancel">{{t(cancelling?'正在取消…':'取消任务')}}</button><button v-else-if="step!==1" class="btn secondary" :disabled="busy" @click="back">{{t('重新配置')}}</button><span class="toolbar-spacer"/><button class="btn secondary" :disabled="locked" @click="close">{{t('关闭')}}</button><button v-if="step!==3" class="btn primary" :disabled="!canStart" @click="start">{{t('确认执行')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.data-file-wizard{width:min(980px,94vw);height:min(760px,92vh);display:flex;flex-direction:column}.file-wizard-steps{display:flex;gap:20px;padding:9px 16px;font-size:12px;border-bottom:1px solid var(--border);color:var(--muted)}.file-wizard-steps .active{color:var(--accent);font-weight:600}.file-wizard-body{border:0;margin:0;min-inline-size:0;flex:1;min-height:0;overflow:auto;padding:12px 16px;display:flex;flex-direction:column;gap:12px}.file-wizard-options{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.file-wizard-options .field{display:flex;align-items:center;gap:7px}.file-sample{display:flex;flex-direction:column;height:210px;min-height:100px;border:1px solid var(--border);padding:6px;gap:4px}.file-mapping{overflow:auto;min-height:120px;max-height:320px;border:1px solid var(--border)}.file-mapping table{width:100%;border-collapse:collapse}.file-mapping th,.file-mapping td{padding:6px 9px;text-align:start;border-bottom:1px solid var(--border-soft)}.file-mapping th{position:sticky;top:0;background:var(--header-bg)}.file-mapping>label{display:flex;padding:5px;gap:6px}.file-job-metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.file-job-metrics>div{display:flex;flex-direction:column;gap:7px;background:var(--panel-raised);padding:12px}.file-job-metrics strong{font-size:20px}.file-job-metrics small{color:var(--muted)}.file-job-progress{width:100%;height:10px;accent-color:var(--accent)}.file-preset-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding-bottom:8px;border-bottom:1px solid var(--border)}.file-preset-toolbar input{min-width:110px;flex:1}.file-preset-toolbar select{max-width:220px}.file-worksheet{display:flex;align-items:center;gap:10px}.file-worksheet select{max-width:420px}
.data-file-wizard .dialog-header{gap:10px}.data-file-wizard .dialog-header>div{flex:1;min-width:0}.data-file-wizard .dialog-header .muted-text{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.file-preparation{display:flex;align-items:center;gap:8px;color:var(--muted)}.file-sample>header{display:flex;align-items:center;gap:7px;flex:none;padding:3px 4px}.file-sample{flex:none;height:190px}.file-mapping-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px}.file-mapping-toolbar>strong{margin-inline-end:5px}.file-mapping-toolbar>span:last-child{color:var(--muted)}.file-execution-summary{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:10px 12px;background:var(--panel-raised);border:1px solid var(--border);margin-top:auto}.file-execution-summary>div{display:flex;flex-direction:column;min-width:0;gap:4px}.file-execution-summary small{color:var(--muted)}.file-execution-summary strong{font-size:12px;overflow-wrap:anywhere}.file-result-title{display:flex;align-items:center;gap:10px;padding:6px 0}.file-result-title>div{min-width:0;display:flex;flex-direction:column;gap:5px}.file-result-title h3{margin:0;font-size:15px}.file-result-title span{overflow-wrap:anywhere;color:var(--muted)}.file-mapping th:first-child{width:35%}.file-mapping td select,.file-mapping td input{max-width:100%}.file-wizard-body:disabled{opacity:1}.file-job-metrics{gap:8px}.file-job-metrics>div{border:1px solid var(--border);padding:10px}@media(max-width:720px){.file-wizard-steps{gap:9px;font-size:11px}.file-wizard-body{padding:10px}.file-job-metrics{grid-template-columns:repeat(2,1fr)}.file-execution-summary{gap:10px}.file-preset-toolbar select{max-width:180px}}
</style>
