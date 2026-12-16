<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ExplorerNode, SessionInfo } from '../../shared/types'
import type { TableChange } from '../../shared/object-design'
import { displayOperationError, isConfirmationCancelled } from '../../shared/confirmation-cancel'
import {
  compileSchemaModelPlan, layoutSchemaModel, modelTableName, newSchemaModel, projectSchemaModel,
  schemaModelBounds, schemaModelExternalTables, schemaModelKinds, schemaModelSvg, validateSchemaModel,
  SCHEMA_MODEL_MAX_TABLES, type SchemaModelDocument, type SchemaModelKind, type SchemaModelSummary,
} from '../../shared/schema-model'
import type { SchemaModelCatalog } from '../../shared/schema-model-operations'
import { newTableColumn } from '../../shared/table-designer'
import { t, localize } from '../i18n'
import { vDesignerDialog } from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import SchemaModelCanvas from './SchemaModelCanvas.vue'
import SchemaModelEditor from './SchemaModelEditor.vue'

const props = defineProps<{ session?: SessionInfo; database?: string; initialEntities?: string[] }>()
const emit = defineEmits<{
  close: []; 'busy-change': [busy: boolean]; select: [node: ExplorerNode];
  edit: [input: { node: ExplorerNode; changes: TableChange[]; revision: string }]; sql: [input: { database: string; sql: string }];
}>()
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const supportedSession = computed(() => !!props.session && schemaModelKinds.includes(props.session.kind as SchemaModelKind))
const initialKind = supportedSession.value ? props.session!.kind as SchemaModelKind : 'mysql'
const model = ref<SchemaModelDocument>(newSchemaModel(initialKind, props.database || (initialKind === 'sqlite' ? 'main' : 'model'), t('未命名模型')))
const saved = ref(JSON.stringify(model.value)), pending = ref(false), selectedId = ref(''), selectedRelation = ref('')
const error = ref(''), message = ref(''), work = ref<'' | 'library' | 'file' | 'catalog' | 'reverse'>(''), stopping = ref(false)
const left = ref<'tables' | 'reverse' | 'library' | 'new'>(supportedSession.value ? 'reverse' : 'library')
const mainTab = ref<'canvas' | 'preview'>('canvas'), tableFilter = ref('')
const library = ref<SchemaModelSummary[]>([]), libraryFilter = ref('')
const newKind = ref<SchemaModelKind>(initialKind), newDatabase = ref(props.database || (initialKind === 'sqlite' ? 'main' : 'model')), newName = ref(t('未命名模型'))
const databases = ref<string[]>([]), database = ref(props.database || ''), catalog = ref<SchemaModelCatalog>(), catalogSearch = ref('')
const catalogFilter = ref(''), selectedEntities = ref<string[]>([...new Set(props.initialEntities || [])].slice(0, SCHEMA_MODEL_MAX_TABLES)), reverseName = ref('')
const exportFormat = ref<'json' | 'svg' | 'png'>('json'), canvas = ref<InstanceType<typeof SchemaModelCanvas>>()
const busy = computed(() => work.value !== ''), dirty = computed(() => JSON.stringify(model.value) !== saved.value)
const graph = computed(() => projectSchemaModel(model.value))
const visibleTables = computed(() => graph.value.tables.filter(item => item.name.toLocaleLowerCase().includes(tableFilter.value.toLocaleLowerCase())))
const visibleLibrary = computed(() => library.value.filter(item => (item.name + ' ' + item.database).toLocaleLowerCase().includes(libraryFilter.value.toLocaleLowerCase())))
const activeTable = computed(() => model.value.tables.find(item => item.id === selectedId.value))
const relation = computed(() => graph.value.relations.find(item => item.id === selectedRelation.value))
const external = computed(() => schemaModelExternalTables(graph.value).find(item => item.id === selectedId.value))
const plan = computed(() => {
  try { return compileSchemaModelPlan(model.value) }
  catch (reason) { return { steps: [], sql: '', warnings: [], errors: [displayOperationError(reason)], destructive: false, editorSafe: false } }
})
const canUseSession = computed(() => supportedSession.value && props.session!.kind === model.value.kind)
const canSendSql = computed(() => canUseSession.value && !props.session!.transaction && !busy.value && !pending.value && plan.value.editorSafe && !plan.value.errors.length && !!plan.value.sql)
const canReverse = computed(() => supportedSession.value && !props.session!.transaction && !!database.value && selectedEntities.value.length > 0 && !busy.value)
let disposed = false, readInFlight = false
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
watch(newKind, value => { if (value === 'sqlite') newDatabase.value = 'main'; else if (newDatabase.value === 'main') newDatabase.value = 'model' })
watch(() => model.value.tables.map(item => item.id).join('|'), () => { if (!model.value.tables.some(item => item.id === selectedId.value) && !external.value) { selectedId.value = ''; pending.value = false } })
function fail(reason: unknown) { if (!disposed && !isConfirmationCancelled(reason)) error.value = displayOperationError(reason) }
function localizePlanMessage(value: string) { const match = /^(.*?): ((?:SCHEMA_MODEL|OBJECT_DESIGN|TABLE_DESIGN):[\s\S]*)$/.exec(value); return match ? match[1] + ': ' + localize(match[2]!) : localize(value) }
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value || pending.value || busy.value) {
    event.preventDefault(); event.returnValue = ''; error.value = t('模型有未保存的修改或正在处理。请保存或关闭模型后再退出应用。')
  }
}
function canReplace() { return !busy.value && (!(dirty.value || pending.value) || window.confirm(t('当前模型有未保存的修改。继续将放弃这些修改，是否继续？'))) }
function leaveEditor() { if (pending.value && !window.confirm(t('放弃尚未加入模型的编辑？'))) return false; pending.value = false; return true }
function close() { if (canReplace()) emit('close') }
async function run(kind: Exclude<typeof work.value, ''>, callback: () => Promise<void>) {
  if (busy.value) return
  work.value = kind; error.value = ''; message.value = ''; stopping.value = false
  try { await callback() } catch (reason) { fail(reason) } finally { work.value = ''; stopping.value = false }
}
function replace(value: SchemaModelDocument, persisted: boolean) {
  model.value = validateSchemaModel(value); saved.value = persisted ? JSON.stringify(model.value) : ''
  selectedId.value = ''; selectedRelation.value = ''; pending.value = false; mainTab.value = 'canvas'; tableFilter.value = ''
}
async function updateLibrary() { const values = await window.dbex.listSchemaModels(); if (!disposed) library.value = values }
async function showLibrary() { if (busy.value) return; left.value = 'library'; await run('library', updateLibrary) }
async function loadModel(id: string) {
  if (!canReplace()) return
  await run('file', async () => { const value = await window.dbex.getSchemaModel(id); if (!disposed) { replace(value, true); left.value = 'tables'; message.value = t('已打开本地模型。') } })
}
async function deleteModel(summary: SchemaModelSummary) {
  if (busy.value) return
  if (summary.id === model.value.id && !canReplace()) return
  await run('file', async () => {
    await window.dbex.deleteSchemaModel(summary.id)
    if (summary.id === model.value.id) replace(newSchemaModel(model.value.kind, model.value.database, t('未命名模型')), true)
    await updateLibrary(); message.value = t('本地模型已删除。')
  })
}
function newModel() {
  if (!canReplace()) return
  try { const value = validateSchemaModel(newSchemaModel(newKind.value, newDatabase.value, newName.value)); replace(value, false); left.value = 'tables'; error.value = ''; message.value = t('空模型已创建，可添加表。') }
  catch (reason) { fail(reason) }
}
async function saveModel() {
  if (pending.value) { error.value = t('请先把当前编辑加入模型，或取消编辑。'); return }
  await run('file', async () => {
    const value = await window.dbex.saveSchemaModel(clone(model.value))
    if (disposed) return
    model.value = value; saved.value = JSON.stringify(value); message.value = t('模型已保存在本机。'); await updateLibrary()
  })
}
async function importModel() {
  if (!canReplace()) return
  await run('file', async () => {
    const value = await window.dbex.importSchemaModel()
    if (value && !disposed) { replace(value, false); left.value = 'tables'; message.value = t('已导入模型，点击保存可加入本地模型列表。') }
  })
}
async function pngData(value: SchemaModelDocument) {
  const box = schemaModelBounds(projectSchemaModel(value)), width = Math.ceil(box.width), height = Math.ceil(box.height + 76)
  if (!width || !height) throw Error(t('模型图片无法生成，请尝试 SVG 导出。'))
  const scale = Math.min(1, 8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)))
  const outputWidth = Math.max(1, Math.floor(width * scale)), outputHeight = Math.max(1, Math.floor(height * scale))
  // Shrink the generated SVG viewport before decoding. A portable model can
  // have far-apart coordinates; never allocate an image at that world size.
  const svg = new DOMParser().parseFromString(schemaModelSvg(value), 'image/svg+xml')
  svg.documentElement.setAttribute('width', String(outputWidth)); svg.documentElement.setAttribute('height', String(outputHeight))
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
  await image.decode()
  const output = document.createElement('canvas'); output.width = outputWidth; output.height = outputHeight
  const context = output.getContext('2d')
  if (!context) throw Error(t('模型图片无法生成，请尝试 SVG 导出。'))
  context.fillStyle = '#ffffff'; context.fillRect(0, 0, output.width, output.height); context.drawImage(image, 0, 0, output.width, output.height)
  const data = output.toDataURL('image/png')
  if (!data.startsWith('data:image/png;base64,')) throw Error(t('模型图片无法生成，请尝试 SVG 导出。'))
  const content = data.slice(data.indexOf(',') + 1)
  output.width = 1; output.height = 1
  return { content, scaled: scale < 1 }
}
async function exportModel() {
  if (pending.value) { error.value = t('请先把当前编辑加入模型，或取消编辑。'); return }
  await run('file', async () => {
    const value = clone(model.value), format = exportFormat.value, png = format === 'png' ? await pngData(value) : undefined
    if (await window.dbex.exportSchemaModel(value, format, png?.content)) message.value = png?.scaled ? t('PNG 已按画布比例缩小导出；完整矢量图可导出 SVG。') : t('模型已导出。')
  })
}
async function readCatalog(offset = 0) {
  if (!props.session || !database.value) return
  readInFlight = true
  try {
    const result = await window.dbex.executeQuery(props.session.id, { action: 'schemaModel.catalog', database: database.value, offset, limit: 50, search: catalogFilter.value })
    if (!disposed && !stopping.value) {
      if (!result.schemaModelCatalog) throw Error('SCHEMA_MODEL: 无法完整读取模型目录')
      catalog.value = result.schemaModelCatalog
    }
  } finally { readInFlight = false }
}
async function showReverse() {
  if (busy.value) return
  left.value = 'reverse'
  if (!supportedSession.value || props.session!.transaction) return
  await run('catalog', async () => {
    if (!databases.value.length) {
      const roots = await window.dbex.roots(props.session!.id)
      if (disposed) return
      databases.value = [...new Set(roots.filter(item => item.kind === 'database').map(item => item.database || item.label))]
      if (database.value && !databases.value.includes(database.value)) databases.value.unshift(database.value)
      if (!database.value) database.value = databases.value[0] || ''
    }
    if (!reverseName.value) reverseName.value = database.value
    await readCatalog(0)
  })
}
async function changeDatabase() {
  catalog.value = undefined; catalogFilter.value = ''; catalogSearch.value = ''; selectedEntities.value = []; reverseName.value = database.value
  await run('catalog', () => readCatalog(0))
}
async function filterCatalog() { catalogFilter.value = catalogSearch.value; await run('catalog', () => readCatalog(0)) }
function toggleEntity(name: string) {
  if (busy.value) return
  const index = selectedEntities.value.indexOf(name)
  if (index >= 0) selectedEntities.value.splice(index, 1)
  else if (selectedEntities.value.length < SCHEMA_MODEL_MAX_TABLES) selectedEntities.value.push(name)
  else error.value = t('每个模型最多读取 200 个表，请分组建模。')
}
function selectPage() {
  if (busy.value) return
  const next = [...new Set([...selectedEntities.value, ...(catalog.value?.tables.map(item => item.name) || [])])]
  if (next.length > SCHEMA_MODEL_MAX_TABLES) { error.value = t('每个模型最多读取 200 个表，请分组建模。'); return }
  selectedEntities.value = next
}
async function reverseModel() {
  if (!canReverse.value || !canReplace()) return
  let loaded = false
  await run('reverse', async () => {
    readInFlight = true
    try {
      const result = await window.dbex.executeQuery(props.session!.id, { action: 'schemaModel.read', database: database.value, entities: [...selectedEntities.value], name: reverseName.value || database.value })
      if (disposed || stopping.value) { if (!disposed) message.value = t('模型读取已取消。'); return }
      if (!result.schemaModel) throw Error('SCHEMA_MODEL: 无法完整读取数据库结构')
      replace(result.schemaModel, false); left.value = 'tables'; message.value = t('已读取 {0} 个表及其结构关系。', [result.schemaModel.tables.length])
      loaded = true
    } catch (reason) { if (stopping.value || /CANCELLED|操作已取消/.test(displayOperationError(reason))) message.value = t('模型读取已取消。'); else throw reason }
    finally { readInFlight = false }
  })
  if (loaded && !disposed) { await nextTick(); canvas.value?.fit() }
}
async function cancel() {
  if (!readInFlight || stopping.value || !props.session) return
  stopping.value = true
  try { if (!await window.dbex.cancelQuery(props.session.id)) { stopping.value = false; message.value = t('当前执行已结束或尚未开始。') } }
  catch (reason) { fail(reason); stopping.value = false }
}
function selectTable(id: string) {
  if (busy.value || selectedId.value !== id && !leaveEditor()) return
  selectedId.value = id; selectedRelation.value = ''; error.value = ''
}
function selectRelation(id: string) {
  if (busy.value || !leaveEditor()) return
  selectedRelation.value = id; selectedId.value = ''; error.value = ''
}
function selectAndFocus(id: string) { selectTable(id); if (selectedId.value === id) canvas.value?.focusNode(id) }
function moveTable(id: string, x: number, y: number) {
  if (busy.value) return
  const value = model.value.tables.find(item => item.id === id)
  if (value) { value.x = x; value.y = y }
}
function changeView(value: SchemaModelDocument['view']) { if (!busy.value) model.value.view = value }
async function autoLayout() {
  if (busy.value) return
  try { model.value = layoutSchemaModel(model.value); error.value = ''; await nextTick(); canvas.value?.fit() } catch (reason) { fail(reason) }
}
async function addTable() {
  if (busy.value || !leaveEditor()) return
  if (model.value.tables.length >= SCHEMA_MODEL_MAX_TABLES) { error.value = t('每个模型最多读取 200 个表，请分组建模。'); return }
  const names = new Set(model.value.tables.map(item => modelTableName(item).toLowerCase()))
  let number = 1; while (names.has('table_' + number)) number++
  const id = crypto.randomUUID(), definition = { name: 'table_' + number, columns: [newTableColumn(model.value.kind, 'id', true)], ...(model.value.kind !== 'sqlite' ? { engine: 'InnoDB' } : {}) }
  const x = Math.round((180 - model.value.view.x) / model.value.view.zoom), y = Math.round((100 - model.value.view.y) / model.value.view.zoom)
  model.value.tables.push({ id, x: Math.max(-1000000, Math.min(1000000, x)), y: Math.max(-1000000, Math.min(1000000, y)), definition, changes: [] })
  selectedId.value = id; selectedRelation.value = ''; mainTab.value = 'canvas'; left.value = 'tables'; error.value = ''; await nextTick(); canvas.value?.focusNode(id)
}
function node(database: string, entity: string): ExplorerNode { return { id: JSON.stringify(['schema-model', database, entity]), kind: 'table', database, entity, label: entity } }
function openTable(id = selectedId.value) {
  const value = graph.value.tables.find(item => item.id === id) || schemaModelExternalTables(graph.value).find(item => item.id === id)
  if (!value || !canUseSession.value || 'existing' in value && !value.existing || !canReplace()) return
  emit('select', node(value.database, value.name))
}
function editTable() {
  const value = activeTable.value
  if (!value?.source || !canUseSession.value || props.session!.transaction || !canReplace()) return
  emit('edit', { node: node(value.source.database, value.source.entity), changes: clone(value.changes), revision: value.source.revision })
}
function sendSql() { if (canSendSql.value && canReplace()) emit('sql', { database: model.value.database, sql: plan.value.sql }) }
async function copySql() {
  await run('file', async () => { await window.dbex.copyText(plan.value.sql); message.value = t('SQL 预览已复制。') })
}
async function exportSql() { await run('file', async () => { if (await window.dbex.exportFile(model.value.name + '.sql', plan.value.sql, 'text')) message.value = t('SQL 预览已导出。') }) }
function revealStep(id: string) { if (!leaveEditor()) return; mainTab.value = 'canvas'; selectTable(id); void nextTick(() => canvas.value?.focusNode(id)) }
function showPreview() { if (pending.value) { error.value = t('请先把当前编辑加入模型，或取消编辑。'); return } mainTab.value = 'preview' }
onMounted(async () => {
  window.addEventListener('beforeunload', beforeUnload)
  await run('library', updateLibrary)
  if (supportedSession.value && !disposed) await showReverse()
})
onBeforeUnmount(() => { window.removeEventListener('beforeunload', beforeUnload); disposed = true; if (readInFlight && props.session) void window.dbex.cancelQuery(props.session.id).catch(() => undefined); emit('busy-change', false) })
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @keydown.esc.stop.prevent="close">
      <section v-designer-dialog class="dialog schema-model-dialog" role="dialog" aria-modal="true" :aria-label="t('数据库模型')">
        <header class="dialog-header"><div class="schema-dialog-title"><h2>{{ t('数据库模型') }}</h2><span v-if="dirty || pending" class="schema-dirty">{{ t('未保存') }}</span></div><span class="toolbar-spacer"/><DesignerWindowControls/><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
        <div class="schema-model-toolbar">
          <button class="btn secondary small" :disabled="busy" @click="left = 'new'">{{ t('新建模型') }}</button>
          <button class="btn secondary small" :disabled="busy || !supportedSession" @click="showReverse">{{ t('数据库逆向工程') }}</button>
          <button class="btn secondary small" :disabled="busy" @click="showLibrary">{{ t('打开模型') }}</button>
          <button class="btn secondary small" :disabled="busy" @click="importModel">{{ t('导入模型') }}</button>
          <span class="toolbar-spacer"/>
          <button class="btn primary small" :disabled="busy || pending || !model.name.trim()" @click="saveModel">{{ t('保存模型') }}</button>
          <select v-model="exportFormat" :aria-label="t('模型导出格式')" :disabled="busy"><option value="json">JSON</option><option value="svg">SVG</option><option value="png">PNG</option></select>
          <button class="btn secondary small" :disabled="busy || pending || !model.name.trim()" @click="exportModel">{{ t('导出模型') }}</button>
        </div>
        <div class="schema-model-namebar"><label>{{ t('模型名称') }}<input v-model="model.name" :aria-label="t('模型名称')" :disabled="busy" maxlength="200"></label><span>{{ model.kind }} / {{ model.database }}</span><span class="toolbar-spacer"/><span>{{ t('{0} 个表 / {1} 条关系', [graph.tables.length, graph.relations.length]) }}</span></div>
        <div class="schema-workspace">
          <aside class="schema-sidebar">
            <nav class="schema-sidebar-tabs" :aria-label="t('模型导航')"><button :class="{ active: left === 'tables' }" :disabled="busy" @click="left = 'tables'">{{ t('模型表') }}</button><button :class="{ active: left === 'reverse' }" :disabled="busy || !supportedSession" @click="showReverse">{{ t('逆向工程') }}</button><button :class="{ active: left === 'library' }" :disabled="busy" @click="showLibrary">{{ t('本地模型') }}</button></nav>
            <div v-if="left === 'new'" class="schema-sidebar-body">
              <h3>{{ t('新建模型') }}</h3><label class="field">{{ t('新模型名称') }}<input v-model="newName" :aria-label="t('新模型名称')" :disabled="busy" maxlength="200"></label>
              <label class="field">{{ t('模型数据库引擎') }}<select v-model="newKind" :aria-label="t('模型数据库引擎')" :disabled="busy"><option v-for="value in schemaModelKinds" :key="value" :value="value">{{ value }}</option></select></label>
              <label class="field">{{ t('模型数据库名称') }}<input v-model="newDatabase" :aria-label="t('模型数据库名称')" :disabled="busy || newKind === 'sqlite'" maxlength="200"></label>
              <p class="helper">{{ t('空模型可离线设计。生成的 SQL 使用此数据库名称。') }}</p><button class="btn primary" :disabled="busy || !newName.trim() || !newDatabase.trim()" @click="newModel">{{ t('创建空模型') }}</button>
            </div>
            <div v-else-if="left === 'tables'" class="schema-sidebar-body schema-table-sidebar">
              <input v-model="tableFilter" :aria-label="t('筛选模型表')" :placeholder="t('筛选模型表')"><button class="btn secondary small" :aria-label="t('添加模型表')" :disabled="busy" @click="addTable">＋ {{ t('添加模型表') }}</button>
              <div class="schema-model-table-list"><button v-for="value in visibleTables" :key="value.id" :class="{ active: selectedId === value.id, removed: value.removed }" :disabled="busy" @click="selectAndFocus(value.id)"><span>{{ value.name }}</span><small>{{ value.removed ? t('待删除') : !value.existing ? t('新建') : value.changed ? t('已修改') : value.columns.length + ' ' + t('字段') }}</small></button><p v-if="!visibleTables.length" class="helper">{{ t('模型中没有表。') }}</p></div>
            </div>
            <div v-else-if="left === 'library'" class="schema-sidebar-body schema-library">
              <input v-model="libraryFilter" :aria-label="t('筛选本地模型')" :placeholder="t('筛选本地模型')"><p class="helper">{{ t('模型保存在此电脑，可通过 JSON 文件交换。') }}</p>
              <article v-for="item in visibleLibrary" :key="item.id" class="schema-library-card" :class="{ active: item.id === model.id }"><strong>{{ item.name }}</strong><small>{{ item.kind }} / {{ item.database }}</small><small>{{ t('{0} 个表', [item.tableCount]) }} · {{ new Date(item.updatedAt).toLocaleString() }}</small><div><button class="btn secondary small" :disabled="busy" :aria-label="t('打开模型') + ' ' + item.name" @click="loadModel(item.id)">{{ t('打开') }}</button><button class="btn danger-text small" :disabled="busy" :aria-label="t('删除模型') + ' ' + item.name" @click="deleteModel(item)">{{ t('删除') }}</button></div></article>
              <p v-if="!visibleLibrary.length && !busy" class="helper">{{ t('还没有保存的模型。') }}</p>
            </div>
            <div v-else class="schema-sidebar-body schema-reverse">
              <template v-if="supportedSession">
                <small>{{ session?.name }} · {{ session?.kind }}</small><p v-if="session?.transaction" role="alert" class="inline-message error">{{ t('请先提交或回滚当前事务，再读取模型结构。') }}</p>
                <label class="field">{{ t('读取数据库') }}<select v-model="database" :aria-label="t('读取数据库')" :disabled="busy || session?.transaction" @change="changeDatabase"><option v-for="value in databases" :key="value" :value="value">{{ value }}</option></select></label>
                <div class="schema-catalog-search"><input v-model="catalogSearch" :aria-label="t('筛选数据库表')" :placeholder="t('筛选数据库表')" :disabled="busy" @keydown.enter.prevent="filterCatalog"><button class="icon-button" :aria-label="t('搜索数据库表')" :disabled="busy || !database || session?.transaction" @click="filterCatalog">⌕</button></div>
                <div class="schema-reverse-tools"><button class="btn secondary small" :disabled="busy || !catalog?.tables.length" @click="selectPage">{{ t('选择本页') }}</button><button class="btn secondary small" :disabled="busy || !selectedEntities.length" @click="selectedEntities = []">{{ t('清空选择') }}</button></div>
                <div class="schema-catalog-list"><label v-for="item in catalog?.tables || []" :key="item.name"><input type="checkbox" :checked="selectedEntities.includes(item.name)" :disabled="busy" @change="toggleEntity(item.name)"><span>{{ item.name }}</span></label><p v-if="catalog && !catalog.tables.length" class="helper">{{ t('没有符合条件的表。') }}</p></div>
                <div v-if="catalog" class="schema-catalog-pages"><button class="btn secondary small" :disabled="busy || catalog.offset === 0" @click="run('catalog', () => readCatalog(Math.max(0, catalog!.offset - catalog!.limit)))">{{ t('上一页') }}</button><span>{{ Math.floor(catalog.offset / catalog.limit) + 1 }}</span><button class="btn secondary small" :disabled="busy || !catalog.hasMore" @click="run('catalog', () => readCatalog(catalog!.offset + catalog!.limit))">{{ t('下一页') }}</button></div>
                <details v-if="selectedEntities.length" class="schema-selected-entities"><summary>{{ t('已选择 {0} 个表', [selectedEntities.length]) }}</summary><button v-for="entity in selectedEntities" :key="entity" :disabled="busy" :aria-label="t('取消选择表') + ' ' + entity" @click="toggleEntity(entity)">{{ entity }} ×</button></details>
                <label class="field">{{ t('读取后的模型名称') }}<input v-model="reverseName" :aria-label="t('读取后的模型名称')" :disabled="busy" maxlength="200"></label>
                <button class="btn primary" :disabled="!canReverse" @click="reverseModel">{{ t('读取所选表结构') }}</button><p class="helper">{{ t('只读取所选表的结构元数据。未选中的引用表显示为外部节点。') }}</p>
              </template><p v-else class="helper">{{ t('连接 MySQL、MariaDB 或 SQLite 后可读取现有数据库结构。') }}</p>
            </div>
          </aside>
          <main class="schema-model-main">
            <div class="object-designer-tabs"><button :class="{ active: mainTab === 'canvas' }" @click="mainTab = 'canvas'">{{ t('关系图') }}</button><button :class="{ active: mainTab === 'preview' }" @click="showPreview">{{ t('结构变更与 SQL 预览') }}</button></div>
            <div v-if="mainTab === 'canvas'" class="schema-canvas-layout">
              <SchemaModelCanvas ref="canvas" :graph="graph" :view="model.view" :selected-id="selectedId" :selected-relation="selectedRelation" :disabled="busy" @update:view="changeView" @select="selectTable" @relation="selectRelation" @move="moveTable" @layout="autoLayout" @open="openTable"/>
              <aside class="schema-property-sidebar">
                <SchemaModelEditor v-if="activeTable" :key="model.id + '/' + selectedId" v-model="model" :selected-id="selectedId" :disabled="busy" :can-open="canUseSession && !session?.transaction" @pending-change="pending = $event" @open="openTable()" @edit="editTable"/>
                <section v-else-if="relation" class="schema-relation-inspector"><h3>{{ t('外键关系') }}</h3><strong>{{ relation.name }}</strong><p>{{ relation.sourceDatabase }}.{{ relation.sourceTable }} → {{ relation.parentDatabase }}.{{ relation.parent }}</p><table><thead><tr><th>{{ t('字段') }}</th><th>{{ t('引用字段') }}</th></tr></thead><tbody><tr v-for="(field, i) in relation.columns" :key="field"><td>{{ field }}</td><td>{{ relation.parentColumns[i] || t('父表主键') }}</td></tr></tbody></table><small>ON DELETE {{ relation.onDelete }}</small><small>ON UPDATE {{ relation.onUpdate }}</small><p v-if="!relation.targetTableId" class="helper">{{ t('引用表未包含在模型中，可在数据库中打开。') }}</p><p v-if="relation.missingColumns" class="inline-message error">{{ t('关系中存在缺失字段，请检查模型结构。') }}</p><button class="btn secondary small" :disabled="busy" @click="selectAndFocus(relation.sourceTableId)">{{ t('定位来源表') }}</button><button v-if="relation.targetTableId" class="btn secondary small" :disabled="busy" @click="selectAndFocus(relation.targetTableId)">{{ t('定位引用表') }}</button><button v-else class="btn secondary small" :disabled="busy || !canUseSession" @click="openTable(schemaModelExternalTables(graph).find(item => item.database === relation!.parentDatabase && item.name === relation!.parent)?.id)">{{ t('打开引用表') }}</button></section>
                <section v-else-if="external" class="schema-relation-inspector"><h3>{{ t('外部引用表') }}</h3><strong>{{ external.database }}.{{ external.name }}</strong><p class="helper">{{ t('引用表未包含在模型中，可在数据库中打开。') }}</p><button class="btn secondary small" :disabled="busy || !canUseSession" @click="openTable()">{{ t('打开引用表') }}</button></section>
                <section v-else class="schema-inspector-empty"><strong>{{ t('选择表或外键关系') }}</strong><p>{{ t('选择模型表后，可在右侧编辑字段、索引和外键。') }}</p><button class="btn secondary small" :aria-label="t('添加模型表')" :disabled="busy" @click="addTable">＋ {{ t('添加模型表') }}</button></section>
              </aside>
            </div>
            <section v-else class="schema-plan" :aria-label="t('结构变更与 SQL 预览')">
              <header><div><strong>{{ t('结构变更预览') }}</strong><p>{{ t('预览基于模型保存的结构快照。执行前需核对当前数据库。') }}</p></div><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy || !plan.sql || !!plan.errors.length" @click="copySql">{{ t('复制 SQL') }}</button><button class="btn secondary small" :disabled="busy || !plan.sql || !!plan.errors.length" @click="exportSql">{{ t('导出 SQL') }}</button><button class="btn primary small" :disabled="!canSendSql" @click="sendSql">{{ t('在查询编辑器中打开') }}</button></header>
              <div class="schema-plan-content"><p v-for="(item, i) in plan.errors" :key="'error-' + i" role="alert" class="inline-message error">{{ localizePlanMessage(item) }}</p><p v-for="(item, i) in plan.warnings" :key="'warning-' + i" class="schema-plan-warning">{{ localizePlanMessage(item) }}</p><p v-if="!canUseSession" class="helper">{{ t('模型可离线导出 SQL；连接相同引擎后可在查询编辑器中打开。') }}</p><p v-if="plan.destructive" class="schema-plan-warning">{{ t('此预览包含删除或覆盖结构的修改，请核对依赖及备份。') }}</p><p v-if="!plan.steps.length && !plan.errors.length" class="helper">{{ t('模型与读取时的结构一致，没有需要执行的 SQL。') }}</p><article v-for="(step, i) in plan.steps" :key="i" class="schema-plan-step"><div><strong>{{ i + 1 }}. {{ step.database }}.{{ step.table }}</strong><small>{{ step.kind.toUpperCase() }}</small><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="revealStep(step.tableId)">{{ t('查看模型表') }}</button></div><p v-if="step.blockedForEditor" class="schema-plan-warning">{{ t('此修改需要数据库表设计器的结构校验和事务保护。选择对应模型表，打开数据库表设计器继续。') }}</p><pre>{{ step.statements.join(';\n\n') + (step.statements.length ? ';' : '') }}</pre></article></div>
            </section>
          </main>
        </div>
        <div v-if="error" role="alert" class="schema-global-message error">{{ localize(error) }}</div>
        <footer class="dialog-footer schema-model-footer"><span v-if="work === 'reverse'" role="status">{{ stopping ? t('正在取消…') : t('正在读取 {0} 个表的结构…', [selectedEntities.length]) }}</span><span v-else-if="busy" role="status">{{ t('正在读取…') }}</span><span v-else-if="message" role="status">{{ message }}</span><span v-else class="helper">{{ t('编辑和保存模型只更新本地设计；结构修改需另行确认执行。') }}</span><span class="toolbar-spacer"/><button v-if="readInFlight" class="btn secondary" :disabled="stopping" @click="cancel">{{ t('取消读取') }}</button><button class="btn secondary" :disabled="busy" @click="close">{{ t('关闭') }}</button></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.schema-model-dialog{width:min(1580px,97vw);max-width:97vw;height:min(940px,94vh);max-height:94vh;display:flex;flex-direction:column;overflow:hidden}.schema-dialog-title{display:flex;align-items:center;gap:12px}.schema-dirty{font-size:11px;color:var(--warning);font-weight:400}.schema-model-toolbar{display:flex;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--border);flex:none}.schema-model-toolbar select{padding:5px 7px;font-size:11px;width:75px}.schema-model-namebar{display:flex;align-items:center;gap:12px;padding:7px 12px;border-bottom:1px solid var(--border);color:var(--muted);font-size:11px;flex:none}.schema-model-namebar label{display:flex;align-items:center;gap:8px;min-width:0}.schema-model-namebar input{padding:5px 8px;min-width:100px;width:260px;font-size:12px}.schema-workspace{display:flex;flex:1;min-height:0}.schema-sidebar{width:226px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--border);background:var(--panel)}.schema-sidebar-tabs{display:flex;gap:1px;border-bottom:1px solid var(--border);flex:none}.schema-sidebar-tabs button{flex:1;padding:10px 2px;font-size:11px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--muted)}.schema-sidebar-tabs button.active{border-color:var(--accent);color:var(--accent);background:var(--bg)}.schema-sidebar-body{padding:10px;overflow:auto;display:flex;flex-direction:column;gap:10px;flex:1;min-height:0}.schema-sidebar-body input,.schema-sidebar-body select{width:100%;padding:6px 8px;font-size:11px}.schema-sidebar-body label.field{font-size:11px}.schema-sidebar-body .helper{margin:0;font-size:10px;line-height:1.6;color:var(--muted)}.schema-model-table-list{display:flex;flex-direction:column;gap:3px}.schema-model-table-list>button{padding:8px;display:flex;justify-content:space-between;gap:6px;align-items:center;border:1px solid transparent;background:none;text-align:start;border-radius:3px;min-width:0;font-size:12px}.schema-model-table-list>button>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.schema-model-table-list>button small{color:var(--muted);flex:none;font-size:9px}.schema-model-table-list>button.active{background:var(--selected);border-color:var(--accent)}.schema-model-table-list>button.removed>span{text-decoration:line-through;opacity:.6}.schema-library-card{display:flex;flex-direction:column;gap:6px;padding:9px;border:1px solid var(--border-soft);border-radius:3px;overflow-wrap:anywhere}.schema-library-card.active{border-color:var(--accent)}.schema-library-card strong{font-size:12px}.schema-library-card small{color:var(--muted);font-size:10px}.schema-library-card>div{display:flex;gap:5px}.schema-library-card .btn{font-size:10px;padding:4px 7px}.schema-reverse>small{font-size:10px;color:var(--muted);overflow-wrap:anywhere}.schema-catalog-search{display:flex;gap:3px}.schema-catalog-search input{flex:1;min-width:0}.schema-catalog-list{min-height:80px;max-height:270px;flex:1;overflow:auto;border:1px solid var(--border-soft);padding:3px 0}.schema-catalog-list label{display:flex;align-items:center;gap:7px;padding:6px;font-size:11px;cursor:pointer}.schema-catalog-list input{width:14px}.schema-catalog-list span{overflow-wrap:anywhere}.schema-catalog-list .helper{padding:7px}.schema-reverse-tools,.schema-catalog-pages{display:flex;align-items:center;justify-content:space-between;gap:5px;font-size:11px}.schema-reverse-tools .btn,.schema-catalog-pages .btn{font-size:10px;padding:5px 7px}.schema-selected-entities{font-size:10px;color:var(--muted)}.schema-selected-entities button{font-size:10px;padding:4px 6px;border:1px solid var(--border);background:var(--panel-raised);margin:5px 3px 0 0;max-width:100%;overflow-wrap:anywhere}.schema-model-main{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}.schema-model-main>.object-designer-tabs{flex:none;padding:0 10px;height:37px}.schema-model-main>.object-designer-tabs button{font-size:12px;padding:8px 12px}.schema-canvas-layout{display:flex;flex:1;min-height:0;min-width:0}.schema-property-sidebar{width:382px;max-width:42%;flex:none;border-left:1px solid var(--border);background:var(--panel);min-height:0;overflow:hidden}.schema-inspector-empty{padding:25px 18px;line-height:1.7;color:var(--muted);font-size:12px}.schema-inspector-empty strong{font-weight:500;color:var(--text)}.schema-relation-inspector{padding:15px;display:flex;flex-direction:column;gap:11px;overflow:auto;max-height:100%;overflow-wrap:anywhere;font-size:12px}.schema-relation-inspector p{margin:0;font-size:11px}.schema-relation-inspector h3{margin:0}.schema-relation-inspector small{color:var(--muted);font-size:10px}.schema-relation-inspector table{font-size:11px;width:100%;border-collapse:collapse}.schema-relation-inspector th,.schema-relation-inspector td{border-bottom:1px solid var(--border-soft);padding:8px;text-align:start}.schema-relation-inspector .helper{font-size:11px;color:var(--muted);line-height:1.6}.schema-plan{display:flex;flex-direction:column;flex:1;min-height:0}.schema-plan>header{display:flex;align-items:center;gap:7px;padding:13px;border-bottom:1px solid var(--border-soft);flex-wrap:wrap}.schema-plan>header p{font-size:11px;color:var(--muted);margin:7px 0 0}.schema-plan>header .btn{font-size:11px}.schema-plan-content{flex:1;min-height:0;overflow:auto;padding:14px}.schema-plan-warning{background:var(--panel-raised);border-left:3px solid var(--warning);color:var(--warning);padding:9px 11px;font-size:11px;line-height:1.6;margin-bottom:10px}.schema-plan-step{border:1px solid var(--border);margin-bottom:14px;background:var(--panel);border-radius:3px;overflow:hidden}.schema-plan-step>div{padding:9px 11px;display:flex;align-items:center;gap:10px;background:var(--panel-raised);font-size:12px}.schema-plan-step small{font-size:10px;color:var(--muted)}.schema-plan-step pre{padding:12px;margin:0;font-size:11px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}.schema-plan-step .schema-plan-warning{margin:0}.schema-global-message{font-size:11px;padding:8px 13px;border-top:1px solid var(--border);max-height:100px;overflow:auto;flex:none;white-space:pre-wrap;overflow-wrap:anywhere}.schema-model-footer{padding:8px 12px;display:flex;align-items:center;gap:10px;min-height:49px;flex:none}.schema-model-footer>span:first-child{font-size:11px;max-width:75%;margin:0}.schema-model-footer .helper{color:var(--muted)}.schema-model-footer .btn{font-size:11px}.schema-model-dialog :deep(.field){gap:5px}.schema-model-dialog :deep(.inline-message){font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere}.schema-model-dialog :deep(.helper){color:var(--muted)}@media(max-width:1250px){.schema-sidebar{width:200px}.schema-property-sidebar{width:335px}.schema-model-toolbar{gap:4px;padding:7px}.schema-model-toolbar .btn{font-size:11px;padding:6px 8px}.schema-model-namebar input{width:200px}}@media(max-height:750px){.schema-catalog-list{max-height:150px}.schema-model-namebar{padding:5px 10px}}
</style>
