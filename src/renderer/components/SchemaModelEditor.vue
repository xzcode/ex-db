<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { displayOperationError } from '../../shared/confirmation-cancel'
import { compileDesignChanges, createDesignStatements, type DesignForeignKey, type DesignIndex, type ExistingColumn, type TableChange } from '../../shared/object-design'
import { modelTableName, projectSchemaModel, renameSchemaModelTable, type SchemaModelDocument, type SchemaModelForeignKey, type SchemaModelTable } from '../../shared/schema-model'
import { designIdentifier, newTableColumn, typeParameters, type TableColumnDraft } from '../../shared/table-designer'
import { t, localize } from '../i18n'
import DesignColumnFields from './DesignColumnFields.vue'
import DesignIndexFields from './DesignIndexFields.vue'
import DesignForeignFields from './DesignForeignFields.vue'
import DesignPrimaryFields from './DesignPrimaryFields.vue'

const props = defineProps<{ selectedId: string; disabled?: boolean; canOpen?: boolean }>()
const model = defineModel<SchemaModelDocument>({ required: true })
const emit = defineEmits<{ 'pending-change': [value: boolean]; open: []; edit: [] }>()
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const table = computed(() => model.value.tables.find(item => item.id === props.selectedId))
const projected = computed(() => projectSchemaModel(model.value).tables.find(item => item.id === props.selectedId))
const kind = computed(() => model.value.kind)
const editable = computed(() => !props.disabled && !!table.value && !table.value.removed && (!table.value.source || table.value.source.writable))
const tab = ref<'fields' | 'indexes' | 'foreign' | 'primary' | 'changes'>('fields')
const mode = ref<'none' | 'add-column' | 'edit-column' | 'rename-column' | 'index' | 'foreign' | 'primary' | 'name'>('none')
const fieldName = ref(''), tableName = ref(''), nextName = ref(''), error = ref('')
const column = ref<TableColumnDraft>(newTableColumn(kind.value))
const index = ref<DesignIndex>({ name: '', columns: [], unique: false })
const foreign = ref<DesignForeignKey>({ name: '', columns: [], parent: '', parentColumns: [], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
const primary = ref<string[]>([]), parentChoice = ref('')
const editingIndex = ref(''), editingForeign = ref('')
const fields = computed(() => projected.value?.columns.map(value => value.name) || [])
const primarySupported = computed(() => !table.value?.source || kind.value !== 'sqlite' || table.value.source.sqliteRebuild?.available)
const changes = computed(() => table.value?.changes || [])
const indexes = computed(() => {
  const value = table.value
  if (!value) return []
  if (value.definition) return (value.definition.indexes || []).map(item => ({ name: item.name, definition: (item.unique ? 'UNIQUE ' : '') + item.columns.map(field => field.name + ' ' + field.direction).join(', '), droppable: true, added: true, draft: item }))
  const dropped = new Set(value.changes.filter(item => item.kind === 'drop-index').map(item => item.name))
  return [...(value.source?.indexes || []).filter(item => !dropped.has(item.name)).map(item => ({ name: item.name, definition: item.definition, droppable: item.droppable && !item.primary, added: false, draft: undefined as DesignIndex | undefined })), ...value.changes.filter(item => item.kind === 'add-index').map(item => ({ name: item.index.name, definition: (item.index.unique ? 'UNIQUE ' : '') + item.index.columns.map(field => field.name).join(', '), droppable: true, added: true, draft: item.index }))]
})
const relationships = computed(() => projected.value?.foreignKeys || [])
const parents = computed(() => projectSchemaModel(model.value).tables.filter(item => !item.removed))
watch(mode, value => emit('pending-change', value !== 'none'), { flush: 'sync' })
watch(() => props.selectedId, () => { reset(); tab.value = 'fields' })
watch(() => model.value.id, () => { reset(); tab.value = 'fields' })
function reset() { mode.value = 'none'; error.value = ''; editingIndex.value = ''; editingForeign.value = ''; parentChoice.value = '' }
function discardForm() { if (mode.value !== 'none' && !window.confirm(t('放弃尚未加入模型的编辑？'))) return false; reset(); return true }
function changeTab(next: typeof tab.value) { if (next === tab.value || discardForm()) tab.value = next }
function commit(next: SchemaModelDocument) { model.value = next; error.value = ''; reset() }
function withTable(work: (next: SchemaModelDocument, value: SchemaModelTable) => void) {
  if (!editable.value) return false
  try {
    const next = clone(model.value), value = next.tables.find(item => item.id === props.selectedId)!
    work(next, value)
    if (value.source && value.changes.length) compileDesignChanges(value.source, value.changes)
    if (value.definition) createDesignStatements(next.kind, next.database, value.definition)
    commit(next); return true
  } catch (reason) { error.value = displayOperationError(reason); return false }
}
function beginColumn(name?: string) {
  if (!editable.value || !discardForm()) return
  if (name) {
    const field = projected.value?.columns.find(item => item.name === name)
    if (!field?.draft || field.protected) return
    column.value = clone(field.draft); fieldName.value = name; mode.value = 'edit-column'
  } else {
    column.value = newTableColumn(kind.value)
    column.value.type = kind.value === 'sqlite' ? 'TEXT' : 'VARCHAR'; column.value.parameters = typeParameters(kind.value, column.value.type)?.defaultValue || ''
    fieldName.value = ''; mode.value = 'add-column'
  }
}
function canEditColumn(field: ExistingColumn) {
  if (!editable.value || field.protected || !field.draft) return false
  if (!table.value?.source) return true
  return !changes.value.some(change => ['rename-column', 'modify-column', 'drop-column'].includes(change.kind) && 'name' in change && (change.name === field.name || change.kind === 'rename-column' && change.next === field.name)) && (kind.value !== 'sqlite' || !!table.value.source.sqliteRebuild?.available)
}
function canRenameColumn(field: ExistingColumn) {
  return editable.value && !field.protected && !changes.value.some(change => ['rename-column', 'modify-column', 'drop-column'].includes(change.kind) && 'name' in change && (change.name === field.name || change.kind === 'rename-column' && change.next === field.name))
}
function beginRename(field: ExistingColumn) { if (canRenameColumn(field) && discardForm()) { fieldName.value = field.name; nextName.value = field.name; mode.value = 'rename-column' } }
function renameReferences(next: SchemaModelDocument, entity: string, old: string, value: string) {
  const fold = (text: string) => text.replace(/[A-Z]/g, char => char.toLowerCase())
  const same = (a: string, b: string) => next.kind === 'sqlite' ? fold(a) === fold(b) : a === b
  for (const item of next.tables) {
    if (item.definition) {
      if (same(item.definition.name, entity)) {
        for (const key of item.definition.indexes || []) key.columns = key.columns.map(field => ({ ...field, name: same(field.name, old) ? value : field.name }))
        for (const key of item.definition.foreignKeys || []) key.columns = key.columns.map(field => same(field, old) ? value : field)
      }
      for (const key of item.definition.foreignKeys || []) if (same(key.parent, entity) && (!key.parentDatabase || key.parentDatabase === next.database)) key.parentColumns = key.parentColumns.map(field => same(field, old) ? value : field)
    }
    for (const change of item.changes) if (change.kind === 'add-foreign' && same(change.foreign.parent, entity) && (!change.foreign.parentDatabase || change.foreign.parentDatabase === next.database)) change.foreign.parentColumns = change.foreign.parentColumns.map(field => same(field, old) ? value : field)
  }
}
function saveColumn() {
  const currentMode = mode.value, original = fieldName.value
  withTable((next, value) => {
    if (currentMode === 'rename-column') {
      designIdentifier(next.kind, nextName.value)
      if (value.definition) {
        value.definition.columns.find(item => item.name === original)!.name = nextName.value
        renameReferences(next, value.definition.name, original, nextName.value)
      } else {
        const added = value.changes.find(item => item.kind === 'add-column' && item.column.name === original)
        if (added?.kind === 'add-column') added.column.name = nextName.value
        else value.changes.push({ kind: 'rename-column', name: original, next: nextName.value })
      }
      return
    }
    const draft = clone(column.value)
    if (value.definition) {
      if (currentMode === 'add-column') value.definition.columns.push(draft)
      else {
        const at = value.definition.columns.findIndex(item => item.name === original)
        if (at < 0) throw Error('SCHEMA_MODEL: 字段不存在')
        value.definition.columns[at] = draft
        if (draft.name !== original) renameReferences(next, value.definition.name, original, draft.name)
      }
    } else if (currentMode === 'add-column') value.changes.push({ kind: 'add-column', column: draft })
    else {
      const added = value.changes.find(item => item.kind === 'add-column' && item.column.name === original)
      if (added?.kind === 'add-column') added.column = draft
      else value.changes.push({ kind: 'modify-column', name: original, column: draft })
    }
  })
}
function dropColumn(field: ExistingColumn) {
  if (!discardForm() || !window.confirm(t('从模型中删除字段 {0}？数据库将在另行执行 SQL 后才会改变。', [field.name]))) return
  withTable((_next, value) => {
    if (value.definition) value.definition.columns = value.definition.columns.filter(item => item.name !== field.name)
    else {
      const added = value.changes.findIndex(item => item.kind === 'add-column' && item.column.name === field.name)
      if (added >= 0) value.changes.splice(added, 1)
      else value.changes.push({ kind: 'drop-column', name: field.name })
    }
  })
}
function beginIndex(name?: string) {
  if (!editable.value || !discardForm()) return
  const existing = indexes.value.find(item => item.name === name)
  index.value = existing?.draft ? clone(existing.draft) : { name: '', columns: fields.value[0] ? [{ name: fields.value[0], direction: 'ASC' }] : [], unique: false }
  editingIndex.value = existing?.draft ? existing.name : ''; mode.value = 'index'
}
function saveIndex() {
  const name = editingIndex.value, draft = clone(index.value)
  withTable((_next, value) => {
    if (value.definition) { value.definition.indexes = (value.definition.indexes || []).filter(item => item.name !== name); value.definition.indexes.push(draft) }
    else {
      const added = value.changes.findIndex(item => item.kind === 'add-index' && item.index.name === name)
      if (added >= 0) value.changes[added] = { kind: 'add-index', index: draft }
      else value.changes.push({ kind: 'add-index', index: draft })
    }
  })
}
function dropIndex(name: string) {
  if (!discardForm() || !window.confirm(t('从模型中删除索引 {0}？', [name]))) return
  withTable((_next, value) => {
    if (value.definition) value.definition.indexes = (value.definition.indexes || []).filter(item => item.name !== name)
    else { const at = value.changes.findIndex(item => item.kind === 'add-index' && item.index.name === name); if (at >= 0) value.changes.splice(at, 1); else value.changes.push({ kind: 'drop-index', name }) }
  })
}
function foreignEditable(item: SchemaModelForeignKey) {
  if (!editable.value || item.editable === false || item.implicitParent || item.onDelete === 'SET DEFAULT' || item.onUpdate === 'SET DEFAULT') return false
  if (!table.value?.source) return true
  return changes.value.some(change => change.kind === 'add-foreign' && change.foreign.name === item.name) || table.value.source.constraints.some(constraint => constraint.kind === 'foreign' && constraint.name === item.name && constraint.droppable)
}
function beginForeign(item?: SchemaModelForeignKey) {
  if (!editable.value || item && !foreignEditable(item) || !discardForm()) return
  foreign.value = item ? { name: item.name, columns: [...item.columns], parent: item.parent, parentDatabase: item.parentDatabase, parentColumns: [...item.parentColumns], onDelete: item.onDelete as DesignForeignKey['onDelete'], onUpdate: item.onUpdate as DesignForeignKey['onUpdate'] } : { name: '', columns: fields.value[0] ? [fields.value[0]] : [], parent: '', parentColumns: fields.value[0] ? [''] : [], onDelete: 'RESTRICT', onUpdate: 'RESTRICT' }
  editingForeign.value = item?.name || ''; mode.value = 'foreign'
}
function chooseParent() {
  const parent = parents.value.find(item => item.id === parentChoice.value)
  if (!parent) return
  foreign.value.parent = parent.name
  if (parent.database !== model.value.database) foreign.value.parentDatabase = parent.database
  else delete foreign.value.parentDatabase
  if (parent.primaryKeys.length === foreign.value.columns.length) foreign.value.parentColumns = [...parent.primaryKeys]
}
function saveForeign() {
  const name = editingForeign.value, draft = clone(foreign.value)
  withTable((_next, value) => {
    if (value.definition) { value.definition.foreignKeys = (value.definition.foreignKeys || []).filter(item => item.name !== name); value.definition.foreignKeys.push(draft) }
    else {
      const at = value.changes.findIndex(item => item.kind === 'add-foreign' && item.foreign.name === name)
      if (at >= 0) value.changes[at] = { kind: 'add-foreign', foreign: draft }
      else {
        if (name) value.changes.push({ kind: 'drop-foreign', name })
        value.changes.push({ kind: 'add-foreign', foreign: draft })
      }
    }
  })
}
function dropForeign(name: string) {
  if (!discardForm() || !window.confirm(t('从模型中删除外键 {0}？', [name]))) return
  withTable((_next, value) => {
    if (value.definition) value.definition.foreignKeys = (value.definition.foreignKeys || []).filter(item => item.name !== name)
    else { const at = value.changes.findIndex(item => item.kind === 'add-foreign' && item.foreign.name === name); if (at >= 0) value.changes.splice(at, 1); else value.changes.push({ kind: 'drop-foreign', name }) }
  })
}
function beginPrimary() { if (editable.value && primarySupported.value && discardForm()) { primary.value = [...(projected.value?.primaryKeys || [])]; mode.value = 'primary' } }
function savePrimary() {
  withTable((_next, value) => {
    if (value.definition) {
      for (const field of value.definition.columns) { field.key = primary.value.includes(field.name); if (field.key) field.nullable = false; else field.autoIncrement = false }
      value.definition.columns = [...primary.value.map(name => value.definition!.columns.find(field => field.name === name)!), ...value.definition.columns.filter(field => !primary.value.includes(field.name))]
    } else {
      const at = value.changes.findIndex(item => item.kind === 'set-primary')
      const change: TableChange = { kind: 'set-primary', columns: [...primary.value] }
      if (at >= 0) value.changes[at] = change; else value.changes.push(change)
    }
  })
}
function beginName() { if (table.value?.definition && discardForm()) { tableName.value = table.value.definition.name; mode.value = 'name' } }
function renameTable() {
  if (!editable.value || !table.value?.definition) return
  try {
    const next = renameSchemaModelTable(model.value, props.selectedId, tableName.value)
    createDesignStatements(next.kind, next.database, next.tables.find(value => value.id === props.selectedId)!.definition!)
    commit(next)
  } catch (reason) { error.value = displayOperationError(reason) }
}
function removeTable() {
  if (!table.value || props.disabled || !discardForm()) return
  if (table.value.removed) { const next = clone(model.value); delete next.tables.find(item => item.id === props.selectedId)!.removed; commit(next); return }
  if (!window.confirm(t('从模型中删除表 {0}？已有表会生成 DROP TABLE 预览，数据库不会立即改变。', [modelTableName(table.value)]))) return
  const next = clone(model.value), at = next.tables.findIndex(item => item.id === props.selectedId)
  if (next.tables[at]?.source) next.tables[at]!.removed = true
  else next.tables.splice(at, 1)
  commit(next)
}
function undoChange(position: number) {
  if (!table.value || props.disabled || !discardForm()) return
  const next = clone(model.value); next.tables.find(item => item.id === props.selectedId)!.changes.splice(position, 1); model.value = next
}
function resetChanges() {
  if (!table.value?.changes.length || !discardForm() || !window.confirm(t('清除此表的全部模型修改？'))) return
  const next = clone(model.value), value = next.tables.find(item => item.id === props.selectedId)!; value.changes = []; delete value.removed; commit(next)
}
function summary(change: TableChange) {
  const names: Record<TableChange['kind'], string> = { 'add-column': '添加字段', 'rename-column': '重命名字段', 'modify-column': '修改字段', 'drop-column': '删除字段', 'add-index': '新建索引', 'drop-index': '删除索引', 'rename-index': '重命名索引', 'index-optimizer': '修改索引优化器状态', 'add-foreign': '新建外键', 'drop-foreign': '删除外键', 'set-primary': '修改主键', 'move-column': '调整字段顺序', 'add-check': '新建 CHECK', 'drop-check': '删除 CHECK', 'sqlite-options': '修改表选项', 'clickhouse-options': '修改表选项', 'materialize-column': '物化字段', 'materialize-index': '物化索引', options: '修改表选项' }
  return t(names[change.kind]) + ('name' in change ? ' · ' + change.name + (change.kind === 'rename-column' || change.kind === 'rename-index' ? ' → ' + change.next : '') : change.kind === 'add-column' ? ' · ' + change.column.name : change.kind === 'add-index' ? ' · ' + change.index.name : change.kind === 'add-foreign' ? ' · ' + change.foreign.name : change.kind === 'set-primary' ? ' · ' + change.columns.join(', ') : '')
}
</script>

<template>
  <section v-if="table && projected" class="schema-model-editor" :aria-label="t('模型表编辑器')">
    <header class="schema-editor-heading"><div><strong>{{ projected.name }}</strong><small>{{ projected.database }} · {{ table.source ? t('数据库快照') : t('新建表') }}</small></div><span v-if="table.removed" class="schema-warning">{{ t('待删除') }}</span></header>
    <div class="schema-editor-actions">
      <button v-if="table.source" class="btn secondary small" :disabled="disabled || !canOpen" @click="emit('open')">{{ t('打开对象') }}</button>
      <button v-if="table.source" class="btn secondary small" :disabled="disabled || !canOpen" @click="emit('edit')">{{ t('打开数据库表设计器') }}</button>
      <button v-else class="btn secondary small" :disabled="!editable" @click="beginName">{{ t('重命名模型表') }}</button>
      <button class="btn danger-text small" :disabled="disabled || !!table.source && !table.source.writable" @click="removeTable">{{ t(table.removed ? '撤销删除表' : '删除模型表') }}</button>
    </div>
    <p v-if="table.source && !table.source.writable" class="helper">{{ t('当前对象仅支持查看原始结构。') }}</p>
    <p v-if="table.removed" class="schema-warning">{{ t('此表将在 SQL 预览中标记为删除。') }}</p>
    <div v-if="mode === 'name'" class="schema-editor-form">
      <label class="field">{{ t('模型表名称') }}<input v-model="tableName" :aria-label="t('模型表名称')" :disabled="disabled" maxlength="200"></label>
      <div class="schema-form-actions"><button class="btn primary small" :disabled="disabled" @click="renameTable">{{ t('加入模型') }}</button><button class="btn secondary small" @click="reset">{{ t('取消编辑') }}</button></div>
    </div>
    <nav class="schema-editor-tabs" :aria-label="t('模型表属性')">
      <button v-for="item in [{ key: 'fields', label: '字段' }, { key: 'indexes', label: '索引' }, { key: 'foreign', label: '外键' }, { key: 'primary', label: '主键' }, { key: 'changes', label: '待执行修改' }]" :key="item.key" :class="{ active: tab === item.key }" :aria-pressed="tab === item.key" @click="changeTab(item.key as typeof tab)">{{ t(item.label) }}<small v-if="item.key === 'changes' && changes.length">{{ changes.length }}</small></button>
    </nav>
    <p v-if="error" role="alert" class="inline-message error">{{ localize(error) }}</p>
    <div class="schema-editor-content">
      <template v-if="tab === 'fields'">
        <div class="schema-section-tools"><span>{{ t('{0} 个字段', [projected.columns.length]) }}</span><button class="btn secondary small" :aria-label="t('添加字段')" :disabled="!editable" @click="beginColumn()">＋ {{ t('添加字段') }}</button></div>
        <div class="schema-field-list">
          <article v-for="field in projected.columns" :key="field.name" class="schema-editor-field">
            <div><strong><b v-if="projected.primaryKeys.includes(field.name)" class="schema-key-label">PK</b>{{ field.name }}</strong><small>{{ field.type }} · {{ field.nullable ? 'NULL' : 'NOT NULL' }}</small><small v-if="field.defaultExpression !== undefined">{{ t('默认值') }}: {{ field.defaultExpression }}</small></div>
            <div class="schema-field-actions"><button class="icon-button" :aria-label="t('修改字段') + ' ' + field.name" :title="t('修改字段')" :disabled="!canEditColumn(field)" @click="beginColumn(field.name)">✎</button><button class="icon-button" :aria-label="t('重命名字段') + ' ' + field.name" :title="t('重命名字段')" :disabled="!canRenameColumn(field)" @click="beginRename(field)">Aa</button><button class="icon-button" :aria-label="t('删除字段') + ' ' + field.name" :title="t('删除字段')" :disabled="!editable || !!table.source && (field.key || field.protected)" @click="dropColumn(field)">×</button></div>
          </article>
        </div>
        <div v-if="['add-column', 'edit-column', 'rename-column'].includes(mode)" class="schema-editor-form">
          <strong>{{ t(mode === 'add-column' ? '添加字段' : mode === 'rename-column' ? '重命名字段' : '修改字段') }}</strong>
          <label v-if="mode === 'rename-column'" class="field">{{ t('新字段名称') }}<input v-model="nextName" :aria-label="t('新字段名称')" :disabled="disabled" maxlength="200"></label>
          <DesignColumnFields v-else v-model="column" :kind="kind" :disabled="disabled" :fixed-name="!!table.source && mode === 'edit-column'" :fixed-key="!!table.source"/>
          <div class="schema-form-actions"><button class="btn primary small" :disabled="disabled" @click="saveColumn">{{ t('加入模型') }}</button><button class="btn secondary small" @click="reset">{{ t('取消编辑') }}</button></div>
        </div>
      </template>
      <template v-else-if="tab === 'indexes'">
        <div class="schema-section-tools"><span>{{ indexes.length }} {{ t('索引') }}</span><button class="btn secondary small" :aria-label="t('新建索引')" :disabled="!editable" @click="beginIndex()">＋ {{ t('新建索引') }}</button></div>
        <article v-for="item in indexes" :key="item.name" class="schema-editor-definition"><strong>{{ item.name }}</strong><code>{{ item.definition }}</code><div><button v-if="item.draft" class="btn secondary small" :disabled="!editable" @click="beginIndex(item.name)">{{ t('编辑') }}</button><button class="btn danger-text small" :disabled="!editable || !item.droppable" @click="dropIndex(item.name)">{{ t('删除索引') }}</button></div></article>
        <div v-if="mode === 'index'" class="schema-editor-form"><DesignIndexFields v-model="index" :kind="kind" :fields="fields" :engine="table.source?.engine || table.definition?.engine || 'InnoDB'" :version="table.source?.options.serverVersion" :disabled="disabled"/><div class="schema-form-actions"><button class="btn primary small" :disabled="disabled" @click="saveIndex">{{ t('加入模型') }}</button><button class="btn secondary small" @click="reset">{{ t('取消编辑') }}</button></div></div>
      </template>
      <template v-else-if="tab === 'foreign'">
        <div class="schema-section-tools"><span>{{ relationships.length }} {{ t('外键') }}</span><button class="btn secondary small" :aria-label="t('新建外键')" :disabled="!editable" @click="beginForeign()">＋ {{ t('新建外键') }}</button></div>
        <article v-for="item in relationships" :key="item.name" class="schema-editor-definition"><strong>{{ item.name }}</strong><code>{{ item.columns.join(', ') }} → {{ item.parentDatabase || model.database }}.{{ item.parent }} ({{ item.parentColumns.join(', ') || t('父表主键') }})</code><small>ON DELETE {{ item.onDelete }} · ON UPDATE {{ item.onUpdate }}</small><div><button class="btn secondary small" :disabled="!foreignEditable(item)" @click="beginForeign(item)">{{ t('编辑') }}</button><button class="btn danger-text small" :disabled="!foreignEditable(item)" @click="dropForeign(item.name)">{{ t('删除外键') }}</button></div></article>
        <div v-if="mode === 'foreign'" class="schema-editor-form"><label class="field">{{ t('引用模型表') }}<select v-model="parentChoice" :aria-label="t('引用模型表')" :disabled="disabled" @change="chooseParent"><option value="">{{ t('选择模型表或输入表名') }}</option><option v-for="item in parents" :key="item.id" :value="item.id">{{ item.database }}.{{ item.name }}</option></select></label><DesignForeignFields v-model="foreign" :kind="kind" :database="model.database" :fields="fields" :disabled="disabled"/><div class="schema-form-actions"><button class="btn primary small" :disabled="disabled" @click="saveForeign">{{ t('加入模型') }}</button><button class="btn secondary small" @click="reset">{{ t('取消编辑') }}</button></div></div>
      </template>
      <template v-else-if="tab === 'primary'">
        <p class="helper">{{ projected.primaryKeys.join(', ') || t('无主键') }}</p><button v-if="mode !== 'primary'" class="btn secondary small" :disabled="!editable || !primarySupported" @click="beginPrimary">{{ t('修改主键') }}</button>
        <div v-if="mode === 'primary'" class="schema-editor-form"><DesignPrimaryFields v-model="primary" :fields="fields" :disabled="disabled"/><div class="schema-form-actions"><button class="btn primary small" :disabled="disabled" @click="savePrimary">{{ t('加入模型') }}</button><button class="btn secondary small" @click="reset">{{ t('取消编辑') }}</button></div></div>
      </template>
      <template v-else>
        <p v-if="!table.source" class="helper">{{ t('新建表将在结构预览中生成 CREATE TABLE。') }}</p>
        <p v-else-if="!changes.length" class="helper">{{ t('此表没有待执行的结构修改。') }}</p>
        <article v-for="(change, i) in changes" :key="i" class="schema-staged-change"><span>{{ i + 1 }}. {{ summary(change) }}</span><button class="icon-button" :aria-label="t('撤销模型修改') + ' ' + (i + 1)" :disabled="disabled" @click="undoChange(i)">×</button></article>
        <button v-if="changes.length" class="btn danger-text small" :disabled="disabled" @click="resetChanges">{{ t('清除此表修改') }}</button>
        <details v-if="table.source" class="schema-original"><summary>{{ t('原始 DDL') }}</summary><pre>{{ table.source.definition }}</pre></details>
      </template>
    </div>
  </section>
</template>

<style scoped>
.schema-model-editor{display:flex;flex-direction:column;min-height:0;height:100%;font-size:12px}.schema-editor-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px;border-bottom:1px solid var(--border-soft)}.schema-editor-heading>div{display:flex;flex-direction:column;gap:5px;min-width:0}.schema-editor-heading strong{overflow-wrap:anywhere;font-size:14px}.schema-editor-heading small,.schema-section-tools>span{color:var(--muted)}.schema-editor-actions{padding:7px 9px;display:flex;gap:4px;flex-wrap:wrap;border-bottom:1px solid var(--border-soft)}.schema-editor-actions .btn{font-size:11px;padding:5px 7px}.schema-editor-tabs{display:flex;flex-wrap:wrap;padding:0 6px;border-bottom:1px solid var(--border);gap:2px}.schema-editor-tabs button{font-size:11px;border:0;border-bottom:2px solid transparent;border-radius:0;padding:9px 8px;background:none;color:var(--muted)}.schema-editor-tabs button.active{border-color:var(--accent);color:var(--accent)}.schema-editor-tabs small{padding-left:5px}.schema-editor-content{overflow:auto;flex:1;min-height:0;padding:10px}.schema-section-tools{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:9px}.schema-field-list{display:flex;flex-direction:column;gap:1px}.schema-editor-field{display:flex;justify-content:space-between;align-items:center;gap:5px;padding:7px 3px;border-bottom:1px solid var(--border-soft)}.schema-editor-field>div:first-child{display:flex;flex-direction:column;gap:4px;min-width:0}.schema-editor-field strong{font-weight:500;overflow-wrap:anywhere}.schema-editor-field small{color:var(--muted);font-size:10px;overflow-wrap:anywhere}.schema-field-actions{display:flex;flex:none;align-items:center}.schema-field-actions .icon-button{width:25px;height:26px;font-size:11px}.schema-key-label{font-size:8px;color:var(--accent);margin-right:5px}.schema-editor-form{border:1px solid var(--border);padding:10px;margin:10px 0;background:var(--bg);display:flex;flex-direction:column;gap:12px}.schema-editor-form>strong{font-size:12px}.schema-form-actions{display:flex;gap:7px;flex-wrap:wrap}.schema-editor-definition{border-bottom:1px solid var(--border-soft);display:flex;flex-direction:column;gap:7px;padding:9px 0}.schema-editor-definition code,.schema-editor-definition small{font-size:10px;color:var(--muted);overflow-wrap:anywhere;white-space:pre-wrap}.schema-editor-definition>div{display:flex;gap:5px}.schema-warning{color:var(--warning);font-size:11px}.schema-model-editor>p{padding:8px 12px;margin:0}.schema-staged-change{display:flex;align-items:center;gap:8px;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border-soft)}.schema-staged-change span{overflow-wrap:anywhere}.schema-original{margin-top:15px}.schema-original pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px;max-height:350px;overflow:auto;background:var(--bg);padding:8px}.schema-model-editor :deep(.design-property-grid){grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.schema-model-editor :deep(.design-property-grid input),.schema-model-editor :deep(.design-property-grid select){max-width:100%;padding:6px 7px;font-size:11px}.schema-model-editor :deep(.design-checks){display:flex;flex-wrap:wrap;gap:8px;grid-column:1/-1}.schema-model-editor :deep(.design-index-row),.schema-model-editor :deep(.fk-mapping-row){grid-template-columns:minmax(54px,1fr) minmax(48px,1fr) repeat(3,23px)}.schema-model-editor :deep(.native-index-row:has(input)){grid-template-columns:minmax(54px,1fr) 54px 55px repeat(3,23px)}.schema-model-editor :deep(.fk-mapping-row){grid-template-columns:minmax(55px,1fr) 14px minmax(55px,1fr) repeat(3,23px)}.schema-model-editor :deep(.helper){font-size:10px;line-height:1.5}.schema-model-editor :deep(.design-toolbar){flex-wrap:wrap;gap:5px}.schema-model-editor :deep(.design-toolbar .btn){font-size:10px;padding:5px 7px}
</style>
