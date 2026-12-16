<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  SCHEMA_MODEL_HEADER_HEIGHT, SCHEMA_MODEL_ROW_HEIGHT, SCHEMA_MODEL_TABLE_WIDTH,
  SCHEMA_MODEL_VISIBLE_COLUMNS, schemaModelExternalTables, schemaModelBounds, type SchemaModelDocument, type SchemaModelGraph,
  type SchemaModelRelation, type SchemaModelTableView,
} from '../../shared/schema-model'
import { t } from '../i18n'

const props = defineProps<{
  graph: SchemaModelGraph; view: SchemaModelDocument['view']; selectedId?: string;
  selectedRelation?: string; disabled?: boolean;
}>()
const emit = defineEmits<{
  select: [id: string]; relation: [id: string]; move: [id: string, x: number, y: number];
  'update:view': [view: SchemaModelDocument['view']]; open: [id: string]; layout: [];
}>()
interface CanvasNode extends SchemaModelTableView { external?: boolean }
const canvas = ref<SVGSVGElement>(), minimap = ref<SVGSVGElement>()
const size = ref({ width: 800, height: 600 })
const marker = 'schema-arrow-' + Math.random().toString(36).slice(2)
const grid = 'schema-grid-' + Math.random().toString(36).slice(2)
const moving = ref(false)
let resize: ResizeObserver | undefined
let gesture: { pointer: number; clientX: number; clientY: number; x: number; y: number; table?: string; target: SVGSVGElement } | undefined
const externalNodes = computed(() => schemaModelExternalTables(props.graph))
const externalId = (database: string, name: string) => externalNodes.value.find(node => node.database === database && node.name === name)?.id || ''
const nodes = computed<CanvasNode[]>(() => [
  ...props.graph.tables.map(node => ({ ...node })),
  ...externalNodes.value.map(node => ({ ...node, columns: node.columns.map(name => ({ name, type: '', nullable: false, key: false })), primaryKeys: [], foreignKeys: [], removed: false, existing: true, writable: false, changed: false, external: true })),
])
const nodeMap = computed(() => new Map(nodes.value.map(node => [node.id, node])))
const activeEdge = computed(() => props.graph.relations.find(edge => edge.id === props.selectedRelation))
const highlighted = computed(() => new Set(activeEdge.value ? [activeEdge.value.sourceTableId, activeEdge.value.targetTableId || externalId(activeEdge.value.parentDatabase, activeEdge.value.parent)] : props.selectedId ? [props.selectedId] : []))
const bounds = computed(() => schemaModelBounds(props.graph))
const viewport = computed(() => ({ x: -props.view.x / props.view.zoom, y: -props.view.y / props.view.zoom, width: size.value.width / props.view.zoom, height: size.value.height / props.view.zoom }))
const clampZoom = (value: number) => Math.max(.1, Math.min(3, value))
function setView(x: number, y: number, zoom = props.view.zoom) {
  if (!props.disabled && [x, y, zoom].every(Number.isFinite)) emit('update:view', { x: Math.max(-1000000, Math.min(1000000, x)), y: Math.max(-1000000, Math.min(1000000, y)), zoom: clampZoom(zoom) })
}
function zoomAt(zoom: number, x = size.value.width / 2, y = size.value.height / 2) {
  zoom = clampZoom(zoom)
  const scale = zoom / props.view.zoom
  setView(x - (x - props.view.x) * scale, y - (y - props.view.y) * scale, zoom)
}
function fit() {
  const box = bounds.value, zoom = clampZoom(Math.min((size.value.width - 56) / box.width, (size.value.height - 56) / box.height, 1))
  setView(size.value.width / 2 - (box.x + box.width / 2) * zoom, size.value.height / 2 - (box.y + box.height / 2) * zoom, zoom)
}
function focusNode(id: string) {
  const node = nodeMap.value.get(id)
  if (node) setView(size.value.width / 2 - (node.x + node.width / 2) * props.view.zoom, size.value.height / 2 - (node.y + node.height / 2) * props.view.zoom)
}
function wheel(event: WheelEvent) {
  if (props.disabled || !canvas.value) return
  const rect = canvas.value.getBoundingClientRect()
  if (event.shiftKey) setView(props.view.x - event.deltaY, props.view.y - event.deltaX)
  else zoomAt(props.view.zoom * Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * .0025), event.clientX - rect.left, event.clientY - rect.top)
}
function begin(event: PointerEvent, node?: CanvasNode) {
  if (props.disabled || event.button !== 0 || !canvas.value) return
  if (node) emit('select', node.id)
  if (node?.external) return
  event.preventDefault()
  const target = canvas.value
  target.setPointerCapture(event.pointerId)
  gesture = { pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: node?.x ?? props.view.x, y: node?.y ?? props.view.y, table: node?.id, target }
  moving.value = true
}
function move(event: PointerEvent) {
  if (!gesture || gesture.pointer !== event.pointerId || props.disabled) return
  const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY
  if (gesture.table) emit('move', gesture.table, Math.max(-1000000, Math.min(1000000, Math.round(gesture.x + dx / props.view.zoom))), Math.max(-1000000, Math.min(1000000, Math.round(gesture.y + dy / props.view.zoom))))
  else setView(gesture.x + dx, gesture.y + dy)
}
function end(event?: PointerEvent) {
  if (!gesture || event && gesture.pointer !== event.pointerId) return
  if (gesture.target.hasPointerCapture(gesture.pointer)) gesture.target.releasePointerCapture(gesture.pointer)
  gesture = undefined; moving.value = false
}
function nodeKey(event: KeyboardEvent, node: CanvasNode) {
  if (props.disabled) return
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && !node.external) {
    event.preventDefault(); event.stopPropagation()
    const delta = event.shiftKey ? 40 : 10
    emit('select', node.id)
    emit('move', node.id, Math.max(-1000000, Math.min(1000000, node.x + (event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0))), Math.max(-1000000, Math.min(1000000, node.y + (event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0))))
  }
}
function canvasKey(event: KeyboardEvent) {
  if (event.target !== canvas.value || props.disabled) return
  if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomAt(props.view.zoom * 1.2) }
  else if (event.key === '-') { event.preventDefault(); zoomAt(props.view.zoom / 1.2) }
  else if (event.key === '0') { event.preventDefault(); fit() }
}
function foreignField(node: CanvasNode, name: string) { return node.foreignKeys.some(foreign => foreign.columns.includes(name)) }
function columnY(node: CanvasNode, fields: string[]) {
  if (node.external) return node.y + 57
  const indexes = fields.map(name => node.columns.findIndex(column => column.name === name)).filter(index => index >= 0)
  const max = node.external ? 4 : SCHEMA_MODEL_VISIBLE_COLUMNS
  const index = indexes.length ? Math.min(max - 1, indexes.reduce((sum, value) => sum + value, 0) / indexes.length) : -1
  return node.y + SCHEMA_MODEL_HEADER_HEIGHT + (index < 0 ? -12 : (index + .5) * SCHEMA_MODEL_ROW_HEIGHT)
}
function route(edge: SchemaModelRelation) {
  const source = nodeMap.value.get(edge.sourceTableId), target = nodeMap.value.get(edge.targetTableId || externalId(edge.parentDatabase, edge.parent))
  if (!source || !target) return { path: '', x: 0, y: 0 }
  const sy = columnY(source, edge.columns), ty = columnY(target, edge.parentColumns)
  if (source.id === target.id) {
    const x = source.x + source.width, reach = 70 + Math.min(3, props.graph.relations.filter(item => item.sourceTableId === edge.sourceTableId).findIndex(item => item.id === edge.id)) * 16
    const endY = Math.abs(ty - sy) < 15 ? ty + 20 : ty
    return { path: `M ${x} ${sy} C ${x + reach} ${sy} ${x + reach} ${endY} ${x} ${endY}`, x: x + reach * .65, y: (sy + endY) / 2 - 8 }
  }
  const right = target.x + target.width / 2 >= source.x + source.width / 2
  const sx = source.x + (right ? source.width : 0), tx = target.x + (right ? 0 : target.width)
  const bend = Math.max(50, Math.min(260, Math.abs(tx - sx) / 2)), sign = right ? 1 : -1
  return { path: `M ${sx} ${sy} C ${sx + bend * sign} ${sy} ${tx - bend * sign} ${ty} ${tx} ${ty}`, x: (sx + tx) / 2, y: (sy + ty) / 2 - 7 }
}
function navigateMap(event: PointerEvent) {
  if (props.disabled || !minimap.value || event.button !== 0) return
  event.preventDefault(); event.stopPropagation()
  const inverse = minimap.value.getScreenCTM()?.inverse()
  if (!inverse) return
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(inverse)
  setView(size.value.width / 2 - point.x * props.view.zoom, size.value.height / 2 - point.y * props.view.zoom)
}
function mapKey(event: KeyboardEvent) {
  const amount = 100
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault(); event.stopPropagation()
    setView(props.view.x + (event.key === 'ArrowLeft' ? amount : event.key === 'ArrowRight' ? -amount : 0), props.view.y + (event.key === 'ArrowUp' ? amount : event.key === 'ArrowDown' ? -amount : 0))
  }
}
onMounted(() => {
  resize = new ResizeObserver(entries => { const entry = entries[0]; if (entry) size.value = { width: entry.contentRect.width, height: entry.contentRect.height } })
  if (canvas.value) resize.observe(canvas.value)
  void nextTick(() => { if (props.graph.tables.length && props.view.x === 0 && props.view.y === 0 && props.view.zoom === 1) fit() })
})
onBeforeUnmount(() => { resize?.disconnect(); end() })
defineExpose({ fit, focusNode })
</script>

<template>
  <section class="schema-canvas-shell" :aria-label="t('关系画布')">
    <div class="schema-canvas-tools">
      <button class="btn secondary small" :disabled="disabled || !graph.tables.length" @click="emit('layout')">{{ t('自动布局') }}</button>
      <button class="btn secondary small" :disabled="disabled || !graph.tables.length" @click="fit">{{ t('适应画布') }}</button>
      <span class="toolbar-spacer"/>
      <button class="icon-button" :aria-label="t('缩小模型')" :disabled="disabled || view.zoom <= .1" @click="zoomAt(view.zoom / 1.2)">−</button>
      <output class="schema-zoom" :aria-label="t('模型缩放')">{{ Math.round(view.zoom * 100) }}%</output>
      <button class="icon-button" :aria-label="t('放大模型')" :disabled="disabled || view.zoom >= 3" @click="zoomAt(view.zoom * 1.2)">＋</button>
    </div>
    <div class="schema-canvas-viewport">
      <svg ref="canvas" class="schema-canvas" :class="{ moving }" tabindex="0" :aria-label="t('关系画布：拖动表或空白区域，滚轮缩放')" @pointerdown.self="begin($event)" @pointermove="move" @pointerup="end" @pointercancel="end" @lostpointercapture="end" @wheel.prevent="wheel" @keydown="canvasKey">
        <defs>
          <pattern :id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" class="schema-dot"/></pattern>
          <marker :id="marker" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9" fill="none" class="schema-arrow"/></marker>
        </defs>
        <rect width="100%" height="100%" :fill="`url(#${grid})`" @pointerdown="begin($event)"/>
        <g :transform="`translate(${view.x} ${view.y}) scale(${view.zoom})`">
          <g v-for="edge in graph.relations" :key="edge.id" class="schema-relation" :class="{ active: selectedRelation === edge.id, muted: edge.removed, invalid: edge.missingColumns }" :data-relation-id="edge.id">
            <path :d="route(edge).path" class="schema-edge-line" :marker-end="`url(#${marker})`"/>
            <path :d="route(edge).path" class="schema-edge-hit" tabindex="0" role="button" :aria-label="t('外键关系') + ' ' + edge.name + ': ' + edge.sourceTable + ' → ' + edge.parentDatabase + '.' + edge.parent" @pointerdown.stop @click.stop="emit('relation', edge.id)" @keydown.enter.space.stop.prevent="emit('relation', edge.id)"/>
            <text :x="route(edge).x" :y="route(edge).y" text-anchor="middle" class="schema-edge-label">{{ edge.name.length > 24 ? edge.name.slice(0, 22) + '…' : edge.name }}<title>{{ edge.name }}</title></text>
          </g>
          <g v-for="node in nodes" :key="node.id" :transform="`translate(${node.x} ${node.y})`" class="schema-table-card" :class="{ active: highlighted.has(node.id), external: node.external, removed: node.removed, changed: node.changed }" tabindex="0" role="button" :aria-label="(node.external ? t('外部引用表') : t('模型表')) + ' ' + node.database + '.' + node.name" :data-table-id="node.id" @pointerdown.stop="begin($event, node)" @click.stop="emit('select', node.id)" @dblclick.stop="emit('open', node.id)" @keydown.enter.space.stop.prevent="emit('select', node.id)" @keydown="nodeKey($event, node)">
            <rect :width="node.width" :height="Math.max(node.height, 72)" rx="3" class="schema-card-body"/>
            <path :d="`M 3 0 H ${node.width - 3} Q ${node.width} 0 ${node.width} 3 V 48 H 0 V 3 Q 0 0 3 0`" class="schema-card-header"/>
            <text x="12" y="19" class="schema-table-title">{{ node.name.length > 31 ? node.name.slice(0, 29) + '…' : node.name }}<title>{{ node.name }}</title></text>
            <text x="12" y="36" class="schema-table-database">{{ node.database.length > 34 ? node.database.slice(0, 32) + '…' : node.database }}<title>{{ node.database }}</title></text>
            <text :x="node.width - 12" y="36" text-anchor="end" class="schema-table-status">{{ node.external ? t('外部') : node.removed ? t('待删除') : !node.existing ? t('新建') : node.changed ? t('已修改') : '' }}</text>
            <g v-for="(column, i) in node.columns.slice(0, node.external ? 0 : SCHEMA_MODEL_VISIBLE_COLUMNS)" :key="column.name" :transform="`translate(0 ${SCHEMA_MODEL_HEADER_HEIGHT + i * SCHEMA_MODEL_ROW_HEIGHT})`">
              <line x1="0" :x2="node.width" y1="24" y2="24" class="schema-field-divider"/>
              <text x="10" y="16" :class="column.key || node.primaryKeys.includes(column.name) ? 'schema-key-primary' : 'schema-key-foreign'" class="schema-key">{{ column.key || node.primaryKeys.includes(column.name) ? foreignField(node, column.name) ? 'P/F' : 'PK' : foreignField(node, column.name) ? 'FK' : '' }}</text>
              <text x="39" y="16" class="schema-column-name">{{ column.name.length > 18 ? column.name.slice(0, 16) + '…' : column.name }}<title>{{ column.name }}</title></text>
              <text :x="node.width - 10" y="16" text-anchor="end" class="schema-column-type">{{ column.type.length > 15 ? column.type.slice(0, 13) + '…' : column.type }}<title>{{ column.type }} · {{ column.nullable ? 'NULL' : 'NOT NULL' }}</title></text>
            </g>
            <text v-if="node.external" x="12" y="58" class="schema-overflow">{{ node.columns.map(field => field.name).join(', ').slice(0, 37) }}<title>{{ node.columns.map(field => field.name).join(', ') }}</title></text>
            <text v-if="node.external" x="12" :y="node.height - 7" class="schema-overflow">{{ t('未包含在模型中') }}</text>
            <text v-else-if="node.columns.length > SCHEMA_MODEL_VISIBLE_COLUMNS" x="12" :y="node.height - 8" class="schema-overflow">{{ t('另有 {0} 个字段', [node.columns.length - SCHEMA_MODEL_VISIBLE_COLUMNS]) }}</text>
          </g>
        </g>
      </svg>
      <div v-if="!graph.tables.length" class="schema-canvas-empty"><strong>{{ t('从数据库读取，或创建第一张模型表') }}</strong><span>{{ t('选择模型表后，可在右侧编辑字段、索引和外键。') }}</span></div>
      <div v-if="nodes.length" class="schema-minimap">
        <span>{{ t('缩略图') }}</span>
        <svg ref="minimap" :viewBox="`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`" tabindex="0" :aria-label="t('模型缩略图：点击定位')" @pointerdown="navigateMap" @keydown="mapKey">
          <rect v-for="node in nodes" :key="node.id" :x="node.x" :y="node.y" :width="node.width" :height="node.height" class="schema-mini-node" :class="{ active: highlighted.has(node.id), external: node.external }"/>
          <rect :x="viewport.x" :y="viewport.y" :width="viewport.width" :height="viewport.height" class="schema-mini-view" vector-effect="non-scaling-stroke"/>
        </svg>
      </div>
      <span v-if="graph.tables.length" class="schema-canvas-hint">{{ t('拖动表 / 空白平移 · 滚轮缩放 · Shift + 滚轮平移') }}</span>
    </div>
  </section>
</template>

<style scoped>
.schema-canvas-shell{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--bg);flex:1}.schema-canvas-tools{display:flex;align-items:center;gap:5px;padding:6px 9px;border-bottom:1px solid var(--border-soft);background:var(--panel)}.schema-zoom{min-width:47px;text-align:center;color:var(--muted);font-variant-numeric:tabular-nums}.schema-canvas-viewport{position:relative;flex:1;min-height:300px;overflow:hidden}.schema-canvas{width:100%;height:100%;display:block;touch-action:none;user-select:none;cursor:grab;outline-offset:-3px}.schema-canvas.moving,.schema-canvas.moving .schema-table-card{cursor:grabbing}.schema-dot{fill:var(--border)}.schema-arrow{stroke:var(--accent);stroke-width:1.5}.schema-edge-line{stroke:var(--muted);stroke-width:1.5;fill:none;pointer-events:none}.schema-edge-hit{stroke:transparent;stroke-width:16;fill:none;cursor:pointer;outline:none}.schema-relation.active .schema-edge-line,.schema-relation:focus-within .schema-edge-line{stroke:var(--accent);stroke-width:3}.schema-relation.invalid .schema-edge-line{stroke:var(--danger);stroke-dasharray:5 4}.schema-relation.muted .schema-edge-line{stroke-dasharray:5 4;opacity:.4}.schema-edge-label{font-size:10px;fill:var(--muted);paint-order:stroke;stroke:var(--bg);stroke-width:4px;pointer-events:none}.schema-relation.active .schema-edge-label{fill:var(--accent);font-weight:600}.schema-table-card{cursor:grab;outline:none}.schema-table-card.external{cursor:pointer}.schema-card-body{fill:var(--panel);stroke:var(--border);stroke-width:1.4}.schema-card-header{fill:var(--panel-raised)}.schema-table-card.active .schema-card-body,.schema-table-card:focus-visible .schema-card-body{stroke:var(--accent);stroke-width:2.5}.schema-table-card.active .schema-card-header{fill:var(--selected)}.schema-table-card.external .schema-card-body{stroke-dasharray:5 4}.schema-table-card.removed{opacity:.5}.schema-table-card.removed .schema-table-title{text-decoration:line-through}.schema-table-title{font-weight:600;font-size:12px;fill:var(--text)}.schema-table-database{font-size:10px;fill:var(--muted)}.schema-table-status{font-size:9px;fill:var(--accent)}.schema-column-name{font-size:11px;fill:var(--text)}.schema-column-type{font-size:9px;fill:var(--muted)}.schema-key{font-size:8px;font-weight:700}.schema-key-primary{fill:var(--accent)}.schema-key-foreign{fill:var(--warning)}.schema-field-divider{stroke:var(--border-soft);stroke-width:.6}.schema-overflow{font-size:10px;fill:var(--muted)}.schema-canvas-empty{position:absolute;left:0;right:0;top:40%;display:flex;flex-direction:column;gap:12px;text-align:center;color:var(--muted);pointer-events:none}.schema-canvas-empty strong{font-weight:500;color:var(--text)}.schema-minimap{position:absolute;right:12px;bottom:32px;width:180px;background:var(--panel);border:1px solid var(--border);box-shadow:0 2px 8px #0002;border-radius:3px;overflow:hidden}.schema-minimap>span{display:block;font-size:10px;color:var(--muted);padding:5px 7px;border-bottom:1px solid var(--border-soft)}.schema-minimap svg{width:180px;height:112px;display:block;cursor:crosshair;outline-offset:-2px;touch-action:none}.schema-mini-node{fill:var(--border);stroke:var(--muted);stroke-width:2}.schema-mini-node.active{fill:var(--accent)}.schema-mini-node.external{opacity:.45}.schema-mini-view{fill:var(--accent);fill-opacity:.09;stroke:var(--accent);stroke-width:1.2}.schema-canvas-hint{position:absolute;left:10px;bottom:7px;font-size:10px;color:var(--muted);pointer-events:none;background:var(--bg);padding:2px 4px}
</style>
