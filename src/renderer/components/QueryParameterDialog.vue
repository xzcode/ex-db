<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { displayOperationError } from '../../shared/confirmation-cancel'
import { useDialogFocus } from '../dialog-focus'
import { t, localize } from '../i18n'
import UiIcon from './UiIcon.vue'
import UiToolButton from './UiToolButton.vue'

type Parameter = { id: number; name: string; type: 'string' | 'number' | 'boolean' | 'null'; value: string }
type ParameterField = 'name' | 'value' | 'type'
const props = defineProps<{ modelValue: string; named: boolean }>()
const emit = defineEmits<{ close: []; apply: [value: string] }>()
const root = ref<HTMLElement>(), rows = ref<Parameter[]>([]), error = ref(''), sourceError = ref('')
const invalid = ref<{ id: number; field: ParameterField }>()
const originalSource = props.modelValue || (props.named ? '{}' : '[]')
const limit = computed(() => props.named ? 100 : 1000)
let sequence = 0
const precisionError = '数值无法无损表示，请将精确数字作为字符串参数'

// Compare decimal values without converting their coefficient to a Number.
// Equivalent spellings such as 1e3 and 1000 stay valid; rounded digits do not.
function decimalKey(text: string): string | undefined {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text)
  if (!match || !match[2] && !match[3]) return
  const coefficient = match[2]! + (match[3] || ''), significant = coefficient.replace(/^0+/, '').replace(/0+$/, '')
  const sign = match[1] === '-' ? '-' : ''
  if (!significant) return sign + '0'
  const trailing = coefficient.length - coefficient.replace(/0+$/, '').length
  return sign + significant + 'e' + (Number(match[4] || 0) - (match[3]?.length || 0) + trailing)
}
function roundTrips(text: string, value: number): boolean {
  const source = decimalKey(text.trim())
  // Number also accepts safe hexadecimal/binary/octal integers. Their existing
  // finite/safe-integer checks below retain those explicit input forms.
  return source === undefined || source === decimalKey(String(value))
}
function fingerprint() { return JSON.stringify(rows.value.map(({ name, type, value }) => ({ name, type, value }))) }

try {
  const value: unknown = JSON.parse(originalSource)
  if (props.named ? (!value || typeof value !== 'object' || Array.isArray(value)) : !Array.isArray(value)) throw Error('参数格式无效')
  const count = Array.isArray(value) ? value.length : Object.keys(value as object).length
  if (count > limit.value) throw Error(t('参数数量不能超过 {0}', [limit.value]))
  // JSON.parse establishes valid JSON first; the scanner skips complete string
  // tokens so digits in parameter names/strings never participate in this check.
  for (const token of originalSource.matchAll(/"(?:\\[\s\S]|[^"\\])*"|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/g)) {
    if (token[1] === undefined) continue
    const number = Number(token[1])
    if (!Number.isFinite(number) || Number.isInteger(number) && !Number.isSafeInteger(number) || !roundTrips(token[1], number)) throw Error(precisionError)
  }
  rows.value = Object.entries(value as object).map(([name, item]) => {
    if (item !== null && !['string', 'number', 'boolean'].includes(typeof item)) throw Error('参数格式无效')
    return { id: ++sequence, name, type: item === null ? 'null' : typeof item as Parameter['type'], value: item === null ? '' : String(item) }
  })
} catch (reason) { sourceError.value = displayOperationError(reason instanceof SyntaxError ? Error('参数格式无效') : reason) }
const initialRows = fingerprint()

useDialogFocus(root, () => root.value?.querySelector<HTMLInputElement>('.parameter-row input:not(:disabled)') || root.value?.querySelector<HTMLButtonElement>('[data-add-parameter]:not(:disabled)') || undefined)
watch(rows, () => { error.value = ''; invalid.value = undefined }, { deep: true })

async function focusRow(id: number, field: ParameterField = props.named ? 'name' : 'value', selectText = false) {
  await nextTick()
  const row = root.value?.querySelector<HTMLElement>('[data-parameter-id="' + id + '"]')
  const target = row?.querySelector<HTMLInputElement | HTMLSelectElement>('[data-parameter-field="' + field + '"]:not(:disabled)') || row?.querySelector<HTMLInputElement | HTMLSelectElement>('input:not(:disabled),select:not(:disabled)')
  target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' })
  if (selectText && target instanceof HTMLInputElement) target.select()
}
async function add() {
  if (sourceError.value || rows.value.length >= limit.value) return
  let suffix = 1
  const used = new Set(rows.value.map(row => row.name))
  while (used.has('param' + suffix)) suffix++
  const item: Parameter = { id: ++sequence, name: props.named ? 'param' + suffix : String(rows.value.length), type: 'string', value: '' }
  rows.value.push(item)
  await focusRow(item.id, props.named ? 'name' : 'value', props.named)
}
async function move(index: number, direction: number) {
  const next = index + direction
  if (sourceError.value || next < 0 || next >= rows.value.length) return
  const [item] = rows.value.splice(index, 1)
  rows.value.splice(next, 0, item!)
  await focusRow(item!.id, 'value')
}
async function remove(index: number) {
  if (sourceError.value) return
  rows.value.splice(index, 1)
  const next = rows.value[Math.min(index, rows.value.length - 1)]
  if (next) await focusRow(next.id)
  else { await nextTick(); root.value?.querySelector<HTMLButtonElement>('[data-add-parameter]')?.focus() }
}
function reject(row: Parameter, field: ParameterField, message: string): never {
  invalid.value = { id: row.id, field }; void focusRow(row.id, field)
  throw Error(message)
}
function apply() {
  if (sourceError.value) return
  error.value = ''; invalid.value = undefined
  try {
    if (rows.value.length > limit.value) throw Error(t('参数数量不能超过 {0}', [limit.value]))
    const names = new Set<string>()
    const values = rows.value.map(row => {
      if (props.named) {
        if (!/^[A-Za-z_][A-Za-z_0-9]{0,63}$/.test(row.name) || ['__proto__', 'constructor', 'prototype'].includes(row.name) || names.has(row.name)) reject(row, 'name', '参数名称无效或重复')
        names.add(row.name)
      }
      if (row.type === 'null') {
        if (props.named) reject(row, 'type', 'ClickHouse 参数不支持 NULL，请选择字符串、数字或布尔值。')
        return null
      }
      if (row.type === 'string') return row.value
      if (row.type === 'boolean') {
        if (!['true', 'false'].includes(row.value)) reject(row, 'value', '布尔参数必须为 true 或 false')
        return row.value === 'true'
      }
      const value = Number(row.value)
      if (!row.value.trim() || !Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value) || !roundTrips(row.value, value)) reject(row, 'value', precisionError)
      return value
    })
    emit('apply', fingerprint() === initialRows ? originalSource : JSON.stringify(props.named ? Object.fromEntries(rows.value.map((row, index) => [row.name, values[index]])) : values))
  } catch (reason) { error.value = displayOperationError(reason) }
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.defaultPrevented) return
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); emit('close') }
  else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); apply() }
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @keydown="keydown">
      <section ref="root" class="dialog parameter-dialog" role="dialog" aria-modal="true" :aria-label="t('参数编辑器')">
        <header class="dialog-header">
          <span class="parameter-heading-icon"><UiIcon name="settings"/></span><div class="parameter-heading"><h2>{{ t('参数编辑器') }}</h2><span>{{ t(named ? 'ClickHouse 参数 JSON 对象' : 'SQL 参数 JSON 数组') }}</span></div>
          <UiToolButton icon="close" :label="t('关闭')" compact variant="quiet" @click="emit('close')"/>
        </header>
        <div class="parameter-toolbar"><UiToolButton icon="add" :label="t('添加参数')" data-add-parameter :disabled="!!sourceError || rows.length >= limit" @click="add"/><span class="toolbar-spacer"/><span class="parameter-count">{{ t('共 {0} 个参数', [rows.length]) }}</span></div>
        <div class="parameter-body">
          <template v-if="sourceError">
            <p class="inline-message error parameter-error" role="alert">{{ localize(sourceError) }}</p>
            <p class="parameter-source-help">{{ t('原始参数已保留，请取消并修正 JSON 后重试。') }}</p><pre class="parameter-source">{{ originalSource }}</pre>
          </template>
          <template v-else>
            <div v-if="rows.length" class="parameter-table" :class="{ named }">
              <div class="parameter-columns" aria-hidden="true"><span>{{ named ? t('参数名称') : '#' }}</span><span>{{ t('类型') }}</span><span>{{ t('参数值') }}</span><span/></div>
              <div v-for="(row, index) in rows" :key="row.id" class="parameter-row" :data-parameter-id="row.id">
                <input v-if="named" v-model="row.name" data-parameter-field="name" :aria-label="t('参数名称')" :aria-invalid="invalid?.id === row.id && invalid.field === 'name' || undefined" spellcheck="false"/>
                <span v-else class="parameter-order">#{{ index + 1 }}</span>
                <select v-model="row.type" data-parameter-field="type" :aria-label="t('类型')" :aria-invalid="invalid?.id === row.id && invalid.field === 'type' || undefined"><option v-for="kind in ['string', 'number', 'boolean', 'null']" :key="kind" :disabled="named && kind === 'null'">{{ kind }}</option></select>
                <input v-if="row.type === 'null'" value="NULL" class="parameter-null" :aria-label="t('参数值')" disabled/>
                <input v-else v-model="row.value" data-parameter-field="value" :aria-label="t('参数值')" :aria-invalid="invalid?.id === row.id && invalid.field === 'value' || undefined" :inputmode="row.type === 'number' ? 'decimal' : 'text'" :placeholder="row.type === 'boolean' ? 'true / false' : row.type === 'number' ? '0' : t('空字符串')" spellcheck="false"/>
                <div class="parameter-row-actions"><UiToolButton icon="chevron-up" :label="t('上移参数')" compact :disabled="index === 0" @click="move(index, -1)"/><UiToolButton icon="chevron-down" :label="t('下移参数')" compact :disabled="index === rows.length - 1" @click="move(index, 1)"/><UiToolButton icon="trash" :label="t('移除参数')" compact variant="quiet" @click="remove(index)"/></div>
              </div>
            </div>
            <div v-else class="parameter-empty"><UiIcon name="settings"/><span>{{ t('暂无参数') }}</span></div>
            <p v-if="error" class="inline-message error parameter-error" role="alert">{{ localize(error) }}</p>
          </template>
        </div>
        <div class="parameter-help"><UiIcon name="info"/><div><p>{{ t('精确大整数与 DECIMAL 请使用字符串类型，避免 JavaScript 数值精度损失。') }}</p><p>{{ t(named ? 'ClickHouse 参数不支持 NULL，请选择字符串、数字或布尔值。' : 'NULL 与空字符串不同。') }}</p></div></div>
        <footer class="dialog-footer"><kbd>Ctrl / ⌘ + Enter</kbd><span class="toolbar-spacer"/><UiToolButton :label="t('取消')" @click="emit('close')"/><UiToolButton icon="check" :label="t('应用')" variant="primary" :disabled="!!sourceError" @click="apply"/></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.parameter-dialog{width:min(820px,94vw);max-height:88vh;display:flex;flex-direction:column;overflow:hidden;border-radius:5px}
.dialog-header{flex:none;gap:10px;padding:12px 14px;background:var(--panel-raised);border-bottom:1px solid var(--border)}.parameter-heading-icon{display:grid;place-items:center;width:32px;height:32px;background:var(--input);border:1px solid var(--border);border-radius:3px;color:var(--accent);flex:none}.parameter-heading{flex:1;min-width:0}.parameter-heading h2{font-size:15px}.parameter-heading>span{display:block;font-size:11px;color:var(--muted);margin-top:3px}
.parameter-toolbar{flex:none;display:flex;align-items:center;gap:8px;padding:9px 14px;border-bottom:1px solid var(--border-soft);background:var(--panel)}.parameter-count{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
.parameter-body{padding:12px 14px;overflow:auto;min-height:0;background:var(--panel)}.parameter-table{border:1px solid var(--border);border-radius:3px;overflow:hidden;background:var(--input)}.parameter-columns,.parameter-row{display:grid;grid-template-columns:42px 112px minmax(100px,1fr) 91px;align-items:center;gap:8px;padding:7px 9px}.named .parameter-columns,.named .parameter-row{grid-template-columns:minmax(100px,160px) 100px minmax(100px,1fr) 91px}.parameter-columns{background:var(--panel-raised);border-bottom:1px solid var(--border);color:var(--muted);font-size:11px;padding-top:8px;padding-bottom:8px;position:sticky;top:0;z-index:1}.parameter-row+.parameter-row{border-top:1px solid var(--border-soft)}.parameter-row:focus-within{background:var(--selected)}.parameter-row input,.parameter-row select{width:100%;padding:6px 8px;font-size:12px;border-radius:3px;min-height:31px}.parameter-row input[data-parameter-field="value"]{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}.parameter-row [aria-invalid="true"]{border-color:var(--danger);background:var(--danger-bg)}.parameter-order{color:var(--muted);font-size:11px;text-align:center;font-variant-numeric:tabular-nums}.parameter-null{font-style:italic;color:var(--muted);background:var(--panel-raised);opacity:1}.parameter-row-actions{display:flex;align-items:center;gap:3px}.parameter-row-actions .ui-tool-button{min-width:27px;width:27px;height:28px;padding:4px}
.parameter-empty{display:flex;align-items:center;justify-content:center;gap:8px;min-height:90px;color:var(--muted);font-size:12px;border:1px dashed var(--border);border-radius:3px;background:var(--input)}.parameter-source{padding:10px;border:1px solid var(--border);background:var(--input);border-radius:3px;font-size:12px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;margin:0;max-height:220px;overflow:auto}.parameter-source-help{color:var(--muted);font-size:12px;line-height:1.6;margin:8px 0}.parameter-error{margin:10px 0 0;font-size:12px}.parameter-error:first-child{margin-top:0}
.parameter-help{flex:none;display:flex;gap:8px;padding:10px 14px;background:var(--panel-raised);border-top:1px solid var(--border-soft);color:var(--muted);font-size:11px;line-height:1.6}.parameter-help>.ui-icon{width:15px;height:15px;margin-top:2px}.parameter-help p{margin:0}.dialog-footer{flex:none;display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid var(--border);background:var(--panel)}.dialog-footer kbd{color:var(--muted);font-size:10px}
@media(max-width:760px){.named .parameter-columns,.named .parameter-row{grid-template-columns:minmax(85px,120px) 88px minmax(80px,1fr) 91px}.parameter-columns,.parameter-row{gap:6px;padding-inline:7px}.parameter-body{padding:10px}.parameter-columns,.parameter-row{grid-template-columns:32px 90px minmax(80px,1fr) 91px}}
</style>
