<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { DatabaseOperation, ExplorerNode, OperationResult, SessionInfo } from '../../shared/types'
import { displayOperationError } from '../../shared/confirmation-cancel'
import {
  compileDataSearch, dataSearchFields, dataSearchSupported, dataSearchTargetKey,
  DATA_SEARCH_MAX_FIELDS, DATA_SEARCH_MAX_OBJECTS, runDataSearch, validateDataSearch,
  type DataSearchField, type DataSearchMode, type DataSearchReport, type DataSearchTarget,
} from '../../shared/data-search'
import { localize, t } from '../i18n'
import { vDesignerDialog } from '../designer-dialog'

const props = defineProps<{ session: SessionInfo; database?: string }>()
const emit = defineEmits<{ close: []; select: [node: ExplorerNode]; 'busy-change': [busy: boolean] }>()
interface Selection extends DataSearchTarget { available: DataSearchField[]; loaded: boolean; truncated: boolean; error: string }
const databases = ref<string[]>([]), database = ref(props.database || '')
const objects = ref<ExplorerNode[]>([]), objectFilter = ref(''), selections = ref<Selection[]>([]), activeKey = ref('')
const fieldInput = ref(''), mode = ref<DataSearchMode>('contains'), text = ref(''), perObjectLimit = ref(50)
const loading = ref(false), running = ref(false), stopping = ref(false), error = ref('')
const report = shallowRef<DataSearchReport>()
const supported = computed(() => dataSearchSupported(props.session.kind))
const mongo = computed(() => props.session.kind === 'mongodb')
const busy = computed(() => loading.value || running.value)
const active = computed(() => selections.value.find(value => dataSearchTargetKey(value.node) === activeKey.value))
const visibleObjects = computed(() => objects.value.filter(node => node.label.toLocaleLowerCase().includes(objectFilter.value.toLocaleLowerCase())))
const options = computed(() => ({ mode: mode.value, text: text.value, perObjectLimit: perObjectLimit.value }))
const invalid = computed(() => {
  try { validateDataSearch(options.value); return '' } catch (reason) { return displayOperationError(reason) }
})
const canSearch = computed(() => supported.value && !busy.value && !props.session.transaction && !invalid.value && selections.value.length > 0 && selections.value.every(value => value.fields.length > 0))
const stateLabels = { queued: '待搜索', running: '正在搜索', completed: '已完成', failed: '搜索失败', cancelled: '已取消', limited: '已达到总预览上限' } as const
let disposed = false, controller: AbortController | undefined, queryInFlight = false

watch(busy, value => emit('busy-change', value), { flush: 'sync' })
function fail(reason: unknown) { if (!disposed) error.value = displayOperationError(reason) }
function selected(node: ExplorerNode) { return selections.value.some(value => dataSearchTargetKey(value.node) === dataSearchTargetKey(node)) }
async function action(callback: () => Promise<void>) {
  if (busy.value) return
  loading.value = true; error.value = ''
  try { await callback() } catch (reason) { fail(reason) } finally { loading.value = false }
}
async function readObjects() {
  objects.value = []; objectFilter.value = ''
  if (!database.value) return
  const db = database.value
  const values = await window.dbex.children(props.session.id, db, mongo.value ? 'collections' : undefined)
  const views = mongo.value ? await window.dbex.children(props.session.id, db, 'views') : []
  if (disposed) return
  const seen = new Set<string>()
  objects.value = [...values, ...views].filter(node => {
    if (!node.entity || !['table', 'view', 'collection'].includes(node.kind)) return false
    const key = dataSearchTargetKey({ ...node, database: node.database || db })
    if (seen.has(key)) return false
    seen.add(key); return true
  }).map(node => ({ ...node, database: node.database || db }))
}
async function changeDatabase() { await action(readObjects) }
async function loadFields(selection: Selection) {
  if (selection.loaded || mongo.value || !dataSearchSupported(props.session.kind)) return
  selection.error = ''
  try {
    const result = await window.dbex.execute(props.session.id, {
      action: props.session.kind === 'clickhouse' ? 'clickhouse.structure' : 'mysql.structure',
      database: selection.node.database!, entity: selection.node.entity!,
    })
    if (disposed) return
    selection.available = dataSearchFields(props.session.kind, result); selection.loaded = true; selection.truncated = !!result.truncated
  } catch (reason) { selection.error = displayOperationError(reason) }
}
async function toggleObject(node: ExplorerNode) {
  if (busy.value) return
  const key = dataSearchTargetKey(node), index = selections.value.findIndex(value => dataSearchTargetKey(value.node) === key)
  if (index >= 0) {
    selections.value.splice(index, 1)
    if (activeKey.value === key) activeKey.value = selections.value[0] ? dataSearchTargetKey(selections.value[0].node) : ''
    return
  }
  if (selections.value.length >= DATA_SEARCH_MAX_OBJECTS) { error.value = 'DATA_SEARCH: 请选择 1–100 个不同对象'; return }
  selections.value.push({ node: { ...node }, fields: [], available: [], loaded: mongo.value, truncated: false, error: '' })
  activeKey.value = key; fieldInput.value = ''
  await action(() => loadFields(selections.value.at(-1)!))
}
function focusSelection(selection: Selection) { activeKey.value = dataSearchTargetKey(selection.node); fieldInput.value = '' }
function toggleField(field: DataSearchField) {
  if (busy.value || !active.value || !field.supported) return
  const index = active.value.fields.indexOf(field.name)
  if (index >= 0) active.value.fields.splice(index, 1)
  else if (active.value.fields.length < DATA_SEARCH_MAX_FIELDS) active.value.fields.push(field.name)
  else error.value = 'DATA_SEARCH: 每个对象请选择 1–50 个字段'
}
function selectFields() {
  if (!busy.value && active.value) active.value.fields = active.value.available.filter(field => field.supported).slice(0, DATA_SEARCH_MAX_FIELDS).map(field => field.name)
}
function addField() {
  if (!active.value || busy.value || !mongo.value) return
  try {
    compileDataSearch('mongodb', { node: active.value.node, fields: [fieldInput.value] }, { mode: 'exact', text: '', perObjectLimit: 1 })
    if (active.value.fields.length >= DATA_SEARCH_MAX_FIELDS && !active.value.fields.includes(fieldInput.value)) throw Error('DATA_SEARCH: 每个对象请选择 1–50 个字段')
    if (!active.value.available.some(field => field.name === fieldInput.value)) active.value.available.push({ name: fieldInput.value, type: '', supported: true })
    if (!active.value.fields.includes(fieldInput.value)) active.value.fields.push(fieldInput.value)
    fieldInput.value = ''; error.value = ''
  } catch (reason) { fail(reason) }
}
async function query(operation: DatabaseOperation): Promise<OperationResult> {
  queryInFlight = true
  try { return await window.dbex.executeQuery(props.session.id, operation) } finally { queryInFlight = false }
}
async function sampleFields() {
  const selection = active.value
  if (!selection || !mongo.value || props.session.transaction) return
  await action(async () => {
    const result = await query({ action: 'mongo.find', database: selection.node.database!, entity: selection.node.entity!, limit: 20, settings: { maxTimeMS: 10000, batchSize: 20 } })
    if (disposed) return
    const seen = new Set(selection.available.map(field => field.name))
    for (const field of dataSearchFields('mongodb', result)) if (!seen.has(field.name)) { seen.add(field.name); selection.available.push(field) }
    selection.truncated = true // A sample is never a complete collection schema.
  })
}
async function start() {
  if (!canSearch.value || !dataSearchSupported(props.session.kind)) return
  running.value = true; error.value = ''; stopping.value = false; controller = new AbortController()
  try {
    await runDataSearch(props.session.kind, selections.value, options.value, {
      execute: query, signal: controller.signal,
      progress: value => { if (!disposed) report.value = { ...value, results: value.results.map(result => ({ ...result })) } },
    })
  } catch (reason) { fail(reason) } finally { running.value = false; stopping.value = false; controller = undefined }
}
async function cancel() {
  if (!running.value || stopping.value) return
  stopping.value = true; controller?.abort()
  if (queryInFlight) {
    try { await window.dbex.cancelQuery(props.session.id) } catch (reason) { fail(reason) }
  }
}
function close() { if (!busy.value) emit('close') }
function openObject(node: ExplorerNode) { if (!busy.value) emit('select', node) }
onMounted(async () => {
  if (!supported.value) return
  await action(async () => {
    const roots = await window.dbex.roots(props.session.id)
    if (disposed) return
    databases.value = [...new Set(roots.filter(node => node.kind === 'database').map(node => node.database || node.label))]
    if (database.value && !databases.value.includes(database.value)) databases.value.unshift(database.value)
    if (!database.value) database.value = databases.value[0] || ''
    await readObjects()
  })
})
onBeforeUnmount(() => {
  disposed = true; controller?.abort()
  if (queryInFlight) void window.dbex.cancelQuery(props.session.id).catch(() => undefined)
  emit('busy-change', false)
})
</script>

<template>
  <div class="modal-backdrop" @mousedown.self="close">
    <section v-designer-dialog class="dialog data-search-dialog" role="dialog" aria-modal="true" :aria-label="t('搜索数据')" @keydown.esc.stop.prevent="close">
      <header class="dialog-header"><h2>{{ t('搜索数据') }}</h2><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
      <main class="data-search-body">
        <p v-if="!supported" class="data-search-note">{{ t('Redis 请使用现有 SCAN 键搜索；这里不扫描键值。') }}</p>
        <template v-else>
          <p class="data-search-note">{{ t('仅搜索明确选择的对象和字段。按服务器的标量文本表示区分大小写；% 和 _ 等字符均按字面匹配。搜索可能扫描所选对象。') }}</p>
          <p v-if="session.transaction" role="alert" class="error">{{ t('请先显式提交或回滚当前事务，再使用独立数据搜索。') }}</p>
          <div class="data-search-scope">
            <section class="data-search-panel" :aria-label="t('搜索对象')">
              <label>{{ t('数据库') }}<select v-model="database" :aria-label="t('数据库')" :disabled="busy" @change="changeDatabase"><option v-for="db in databases" :key="db" :value="db">{{ db }}</option></select></label>
              <input v-model="objectFilter" :aria-label="t('筛选对象名称')" :placeholder="t('筛选对象名称')" :disabled="busy">
              <div class="data-search-object-list">
                <label v-for="node in visibleObjects" :key="dataSearchTargetKey(node)" class="data-search-choice">
                  <input type="checkbox" :checked="selected(node)" :disabled="busy" @change="toggleObject(node)"><span>{{ node.label }}</span><small>{{ t(node.kind === 'view' ? '视图' : node.kind === 'collection' ? '集合' : '表') }}</small>
                </label>
                <p v-if="!visibleObjects.length && !loading" class="data-search-note">{{ t('没有可搜索的对象') }}</p>
              </div>
              <small>{{ t('对象目录受现有连接的目录读取上限限制。') }}</small>
            </section>
            <section class="data-search-panel" :aria-label="t('搜索字段')">
              <h3>{{ t('已选对象与字段') }} <span>{{ selections.length }} / {{ DATA_SEARCH_MAX_OBJECTS }}</span></h3>
              <div class="data-search-selection-list">
                <button v-for="selection in selections" :key="dataSearchTargetKey(selection.node)" type="button" class="data-search-selection" :class="{ active: dataSearchTargetKey(selection.node) === activeKey }" :disabled="busy" @click="focusSelection(selection)">
                  <span>{{ selection.node.database }}.{{ selection.node.entity }}</span><small>{{ t('{0} 个字段', [selection.fields.length]) }}</small>
                </button>
              </div>
              <template v-if="active">
                <div class="data-search-field-actions"><button class="btn" :disabled="busy || !active.available.some(field => field.supported)" @click="selectFields">{{ t('选择可搜索字段') }}</button><button class="btn" :disabled="busy || !active.fields.length" @click="active.fields = []">{{ t('清空字段选择') }}</button><button v-if="active.error" class="btn" :disabled="busy" @click="action(() => loadFields(active!))">{{ t('重试') }}</button></div>
                <p v-if="active.error" role="alert" class="error">{{ localize(active.error) }}</p>
                <div v-if="mongo" class="data-search-mongo-fields">
                  <label>{{ t('顶层字段名称') }}<input v-model="fieldInput" :aria-label="t('顶层字段名称')" :disabled="busy" @keydown.enter.prevent="addField"></label>
                  <button class="btn" :disabled="busy || !fieldInput" @click="addField">{{ t('添加字段') }}</button>
                  <button class="btn" :disabled="busy || session.transaction" @click="sampleFields">{{ t('读取字段样本（20 文档）') }}</button>
                  <small>{{ t('字段名按顶层字面名称处理，点号不代表嵌套路径。样本不包含所有字段；可手动添加。') }}</small>
                </div>
                <div class="data-search-field-list">
                  <label v-for="field in active.available" :key="field.name" class="data-search-choice" :title="field.supported ? field.type : t('二进制或复合类型不参与文本搜索')">
                    <input type="checkbox" :checked="active.fields.includes(field.name)" :disabled="busy || !field.supported" @change="toggleField(field)"><span>{{ field.name }}</span><small>{{ field.type }}</small>
                  </label>
                </div>
                <small v-if="active.truncated">{{ t('字段列表为有限预览，不保证覆盖全部字段。') }}</small>
                <small>{{ t('每个对象最多选择 50 个字段；同一行任一所选字段匹配即可。') }}</small>
              </template>
              <p v-else class="data-search-note">{{ t('先勾选对象，再明确选择要搜索的字段。') }}</p>
            </section>
          </div>
          <div class="data-search-options">
            <label>{{ t('匹配方式') }}<select v-model="mode" :aria-label="t('匹配方式')" :disabled="busy"><option value="contains">{{ t('包含字面文本') }}</option><option value="exact">{{ t('精确文本') }}</option><option value="null">{{ t('NULL（不含缺失字段）') }}</option></select></label>
            <label class="data-search-text">{{ t('搜索文本') }}<input v-model="text" :aria-label="t('搜索文本')" :disabled="busy || mode === 'null'" :placeholder="mode === 'exact' ? t('留空匹配空字符串') : ''"></label>
            <label>{{ t('每对象预览行数') }}<input v-model.number="perObjectLimit" :aria-label="t('每对象预览行数')" type="number" min="1" max="500" step="1" :disabled="busy"></label>
          </div>
          <p v-if="invalid" class="data-search-note">{{ localize(invalid) }}</p>
          <p class="data-search-note">{{ t('每次最多预览 1000 行 / 4 MiB，每个值最多显示 1000 字符；不执行总数统计。结果仅在此窗口临时保留。') }}</p>
          <section v-if="report" class="data-search-results" :aria-label="t('搜索结果')">
            <p role="status" aria-live="polite">{{ t(stateLabels[report.state]) }} · {{ t('已处理 {0} / {1} 个对象，预览 {2} 行', [report.processed, report.results.length, report.rowCount]) }}</p>
            <article v-for="result in report.results" :key="dataSearchTargetKey(result.target.node)" class="data-search-result">
              <header><strong>{{ result.target.node.database }}.{{ result.target.node.entity }}</strong><span>{{ t(stateLabels[result.state]) }} · {{ result.rows.length }}</span><button class="btn" :disabled="busy" @click="openObject(result.target.node)">{{ t('打开对象') }}</button></header>
              <p v-if="result.error" role="alert" class="error">{{ localize(result.error) }}</p>
              <p v-if="result.truncated" class="data-search-note">{{ t('结果已截断；显示的是预览行数，并非匹配总数。') }}</p>
              <p v-if="result.valuesTruncated" class="data-search-note">{{ t('部分预览值超过 1000 字符，已缩短显示。') }}</p>
              <div v-if="result.rows.length" class="data-search-result-table"><table class="data-table"><thead><tr><th v-for="column in result.columns" :key="column">{{ column }}</th></tr></thead><tbody><tr v-for="(row, rowIndex) in result.rows" :key="rowIndex"><td v-for="(column, columnIndex) in result.columns" :key="column" :title="row[column]"><span v-if="result.nullCells[rowIndex]?.includes(columnIndex)" class="data-search-null">NULL</span><span v-else-if="result.missingCells[rowIndex]?.includes(columnIndex)" class="data-search-null">{{ t('缺失字段') }}</span><span v-else>{{ row[column] }}</span></td></tr></tbody></table></div>
            </article>
          </section>
        </template>
        <p v-if="error" role="alert" class="error">{{ localize(error) }}</p>
      </main>
      <footer class="dialog-footer"><span v-if="loading">{{ t('正在读取…') }}</span><button class="btn" :disabled="busy" @click="close">{{ t('关闭') }}</button><button v-if="running" class="btn" :disabled="stopping" @click="cancel">{{ t(stopping ? '正在取消…' : '取消搜索') }}</button><button v-else-if="supported" class="btn primary" :disabled="!canSearch" @click="start">{{ t('开始搜索') }}</button></footer>
    </section>
  </div>
</template>

<style scoped>
.data-search-dialog{width:min(1080px,95vw);max-height:92vh;display:flex;flex-direction:column}
.data-search-body{padding:12px 16px;overflow:auto;min-height:0}
.data-search-note{color:var(--muted);font-size:12px;line-height:1.5;margin:6px 0}
.data-search-scope{display:grid;grid-template-columns:minmax(200px,.85fr) minmax(300px,1.15fr);gap:12px;margin:12px 0}
.data-search-panel{border:1px solid var(--border);padding:10px;min-width:0;display:flex;flex-direction:column;gap:8px}
.data-search-panel h3{font-size:13px;margin:0;display:flex;justify-content:space-between}
.data-search-panel label:not(.data-search-choice),.data-search-options label{display:flex;flex-direction:column;gap:5px;font-size:12px}
.data-search-panel small{font-size:11px;color:var(--muted)}
.data-search-object-list{height:235px;overflow:auto}
.data-search-choice{display:flex;align-items:center;gap:7px;min-height:28px;font-size:12px}
.data-search-choice input{flex:none;width:auto}.data-search-choice span{overflow:hidden;text-overflow:ellipsis;white-space:pre;flex:1;min-width:0}.data-search-choice small{white-space:nowrap;max-width:45%;overflow:hidden;text-overflow:ellipsis}
.data-search-selection-list{display:flex;gap:4px;max-height:72px;overflow:auto;flex-wrap:wrap}
.data-search-selection{border:1px solid var(--border);background:transparent;color:inherit;padding:4px 7px;display:flex;gap:8px;max-width:100%;font-size:12px}.data-search-selection.active{border-color:var(--accent);background:var(--input)}.data-search-selection span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.data-search-field-actions{display:flex;gap:5px;flex-wrap:wrap}.data-search-field-list{max-height:165px;overflow:auto;min-height:45px}
.data-search-mongo-fields{display:flex;gap:5px;align-items:flex-end;flex-wrap:wrap}.data-search-mongo-fields label{flex:1;min-width:160px}.data-search-mongo-fields small{width:100%;line-height:1.5}
.data-search-options{display:flex;gap:10px;align-items:flex-end}.data-search-text{flex:1}.data-search-options input[type=number]{width:110px}
.data-search-results{border-top:1px solid var(--border);margin-top:10px;padding-top:8px}.data-search-results>p{font-size:12px}
.data-search-result{margin:8px 0;border:1px solid var(--border);padding:8px}.data-search-result>header{display:flex;gap:10px;align-items:center;font-size:12px}.data-search-result>header strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}.data-search-result>header span{color:var(--muted);white-space:nowrap}
.data-search-result-table{overflow:auto;max-height:230px;margin-top:8px}.data-search-result-table table{min-width:100%}.data-search-result-table td{max-width:360px;white-space:pre;overflow:hidden;text-overflow:ellipsis;user-select:text}.data-search-null{font-style:italic;color:var(--muted)}
.dialog-footer>span{margin-right:auto;font-size:12px;color:var(--muted)}
@media(max-width:750px){.data-search-scope{grid-template-columns:1fr}.data-search-object-list{height:135px}.data-search-options{flex-wrap:wrap}.data-search-text{min-width:180px}.data-search-result>header{flex-wrap:wrap}}
</style>
