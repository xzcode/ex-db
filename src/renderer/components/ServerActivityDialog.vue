<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t, localize } from '../i18n'
import { displayOperationError } from '../../shared/confirmation-cancel'
import { useDialogFocus } from '../dialog-focus'
import UiIcon from './UiIcon.vue'
import { ACTIVITY_PAGE_SIZE, activityEngine, normalizeServerActivity, serverActivityPreview, type ServerActivityMode, type ServerActivityOperation, type ServerActivityRow, type ServerActivitySnapshot } from '../../shared/server-activity'
import type { SessionInfo } from '../../shared/types'

const props = defineProps<{ session: SessionInfo }>()
const emit = defineEmits<{ close: []; session: [session: SessionInfo]; busyChange: [value: boolean]; disconnect: [] }>()
const engine = computed(() => activityEngine(props.session.kind))
const page = ref<ServerActivitySnapshot>(), selected = ref<ServerActivityRow>()
const nodes = ref<string[]>([]), node = ref(''), search = ref(''), busy = ref(false), stale = ref(false), error = ref(''), notice = ref('')
const mode = ref<ServerActivityMode | ''>(''), typed = ref(''), reviewed = ref(false)
const dialogRoot = ref<HTMLElement>()
useDialogFocus(dialogRoot, () => dialogRoot.value)
const sessionId=props.session.id
const current=()=>!disposed&&props.session.id===sessionId
let disposed=false
const requestedOffset=ref(0),sort=ref<'native'|'elapsed'|'id'>('native'),capability=ref<'all'|'actionable'|'protected'>('all'),nodesReady=ref(false)
const visible = computed(() => {
  const q = search.value.trim().toLocaleLowerCase()
  const rows=(page.value?.rows||[]).filter(row=>(capability.value==='all'||capability.value==='actionable'&&(row.canQuery||row.canConnection)&&!row.protection||capability.value==='protected'&&!!row.protection)&&(!q||[row.id,row.user,row.host,row.database,row.command,row.state,row.statement].some(value=>value.toLocaleLowerCase().includes(q))))
  if(sort.value==='elapsed')rows.sort((a,b)=>(b.elapsedSeconds??-1)-(a.elapsedSeconds??-1))
  if(sort.value==='id')rows.sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}))
  return rows
})
const selectedSupportsMode = computed(() => !!selected.value && visible.value.some(r=>r.id===selected.value!.id&&r.revision===selected.value!.revision) && !selected.value.protection && (mode.value === 'query' ? selected.value.canQuery : mode.value === 'connection' && selected.value.canConnection))
const editable = computed(() => !busy.value && !stale.value && !!page.value && props.session.writable && !props.session.transaction)
const previewOperation = computed<ServerActivityOperation | undefined>(() => {
  const snapshot = page.value, target = selected.value
  if (!snapshot || !target || !mode.value || !selectedSupportsMode.value || stale.value) return
  return normalizeServerActivity({ action: 'server.activityTerminate', engine: engine.value, ...(snapshot.node ? { node: snapshot.node } : {}), scope: snapshot.scope, target: { id: target.id, revision: target.revision }, mode: mode.value, typedId: target.id, confirmed: true })
})
const preview = computed(() => previewOperation.value ? serverActivityPreview(previewOperation.value) : '')
const canSubmit = computed(() => editable.value && !!previewOperation.value && selected.value?.id === typed.value && reviewed.value)
const protections = { current: '当前检查连接受到保护', system: '系统或内部任务受到保护', unsupported: '此目标不支持终止操作' }
const effects = computed(() => mode.value === 'connection'
  ? '断开此客户端连接；进行中的命令和事务可能中断，客户端可能自动重连。'
  : engine.value === 'mysql' || engine.value === 'mariadb'
    ? '仅中断该连接正在执行的语句，连接保持打开；事务不会自动完整回滚。'
    : '请求中断所选活动查询；已提交的变更不会撤销，取消可能延迟生效。')

function clearSelection() { selected.value = undefined; mode.value = ''; typed.value = ''; reviewed.value = false }
watch(visible,rows=>{if(selected.value&&!rows.some(r=>r.id===selected.value!.id&&r.revision===selected.value!.revision))clearSelection()},{flush:'sync'})
function select(row: ServerActivityRow) { if (busy.value || stale.value || !visible.value.some(r=>r.id===row.id&&r.revision===row.revision)) return; clearSelection(); selected.value = row; notice.value = '' }
function resetReview() { typed.value = ''; reviewed.value = false }
async function task(fn: () => Promise<void>) {
  if (busy.value || !current()) return
  busy.value = true; error.value = ''; emit('busyChange', true)
  try { await fn() } catch (e) { if (current()) error.value = displayOperationError(e) }
  finally { if (current()) { busy.value = false; emit('busyChange', false) } }
}
async function load(offset = 0) {
  await task(async () => {
    requestedOffset.value=offset;clearSelection();page.value=undefined;stale.value=true;notice.value=''
    if(engine.value==='redis'&&!nodesReady.value)throw Error('SERVER_ACTIVITY: Native activity snapshot is unavailable')
    const requestedNode=node.value
    const result = await window.dbex.execute(sessionId, { action: 'server.activityList', engine: engine.value, ...(node.value ? { node: node.value } : {}), offset, limit: ACTIVITY_PAGE_SIZE })
    if (!current()) return
    if (result.disconnected) { emit('disconnect'); return }
    if (!result.serverActivity || result.serverActivity.engine !== engine.value || result.serverActivity.offset!==offset || requestedNode&&result.serverActivity.node!==requestedNode) throw Error('SERVER_ACTIVITY: Native activity snapshot is unavailable')
    page.value = result.serverActivity; node.value = result.serverActivity.node || ''; stale.value = false
  })
}
async function initialize() {
  if (engine.value === 'redis') {
    nodesReady.value=false;nodes.value=[];node.value='';clearSelection();page.value=undefined;stale.value=true
    await task(async () => {
      const result = await window.dbex.execute(sessionId, { action: 'redis.nodes' })
      if (!current()) return
      if(result.disconnected){emit('disconnect');return}
      nodes.value = result.rows.map(row => row.id).filter((value): value is string => !!value)
      node.value = nodes.value[0] || '';nodesReady.value=true
    })
  }
  if (current()&&(engine.value!=='redis'||nodesReady.value)) await load()
}
function refresh(){if(engine.value==='redis'&&!nodesReady.value)void initialize();else void load(requestedOffset.value)}
async function unlock() {
  if(props.session.transaction)return
  await task(async () => {
    const info = await window.dbex.setWriteAccess(sessionId, true)
    if (current()) { emit('session', info); resetReview() }
  })
}
async function terminate() {
  const operation = previewOperation.value
  if (!canSubmit.value || !operation) return
  await task(async () => {
    try {
      const result = await window.dbex.execute(sessionId, JSON.parse(JSON.stringify(operation)))
      if (!current()) return
      if (result.disconnected) { emit('disconnect'); return }
      if (!result.serverActivityOutcome||operation.action!=='server.activityTerminate'||result.serverActivityOutcome.id!==operation.target.id||result.serverActivityOutcome.mode!==operation.mode) throw Error('SERVER_ACTIVITY_UNCERTAIN: Native termination outcome is unavailable; refresh before taking further action')
      notice.value = t(result.serverActivityOutcome.state === 'gone' ? '目标已结束，未发送终止命令。' : result.serverActivityOutcome.state === 'not-matched' ? '服务端未终止任何匹配目标，请刷新确认当前状态。' : '终止请求已提交，请刷新确认目标状态。')
      stale.value = true; resetReview()
    } catch (e) {
      if (displayOperationError(e)) { stale.value = true; resetReview(); throw e }
    }
  })
}
function close() { if (!busy.value) emit('close') }
onMounted(() => void initialize())
onBeforeUnmount(() => { disposed = true; page.value = undefined; clearSelection(); emit('busyChange', false) })
</script>

<template>
<Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!$event.isComposing&&close()"><section ref="dialogRoot" class="dialog activity-dialog" role="dialog" aria-modal="true" tabindex="-1" :aria-label="t('活动会话与查询')">
  <header class="dialog-header"><UiIcon name="activity"/><div class="activity-title"><span class="eyebrow">{{ session.name }} · {{ session.displayHost }}</span><h2>{{ t('活动会话与查询') }}</h2></div><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
  <div class="editor-toolbar activity-toolbar">
    <label v-if="engine==='redis'" class="inline-field">{{ t('节点') }}<select v-model="node" :aria-label="t('节点')" :disabled="busy" @change="notice='';load()"><option v-for="value in [...new Set([...nodes,node].filter(Boolean))]" :key="value" :value="value">{{ value }}</option></select></label>
    <input v-model="search" :aria-label="t('筛选本页活动')" :placeholder="t('筛选本页活动')" :disabled="busy"/>
    <select v-model="capability" :aria-label="t('活动能力筛选')" :disabled="busy"><option value="all">{{t('全部活动')}}</option><option value="actionable">{{t('可终止活动')}}</option><option value="protected">{{t('受保护活动')}}</option></select>
    <select v-model="sort" :aria-label="t('本页活动排序')" :disabled="busy"><option value="native">{{t('服务端顺序')}}</option><option value="elapsed">{{t('耗时降序')}}</option><option value="id">ID</option></select>
    <span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy" @click="refresh">{{ t('刷新') }}</button>
    <button v-if="!session.writable" class="btn secondary small" :disabled="busy||session.transaction" @click="unlock">{{ t('启用写入') }}</button>
  </div>
  <p class="compact-help">{{ t('原生活动快照；每页最多 100 项，仅显示当前账户可见的活动。') }}</p>
  <p class="compact-help">{{ t('SQL 仅显示脱敏结构；MongoDB 命令正文和 Redis 参数不读取，快照不保存。') }}</p>
  <p v-if="engine==='redis'" class="compact-help">{{ t('Redis 仅管理所选节点的普通客户端；不包含复制、Pub/Sub 或集群内部连接。') }}</p>
  <p v-if="engine==='mongodb'" class="compact-help">{{ t('MongoDB 仅管理当前服务进程中的活动客户端操作。') }}</p>
  <p v-if="engine==='mongodb'" class="compact-help">{{ t('副本集需要直连固定节点才能终止操作；自动路由连接仅供查看。') }}</p>
  <p v-if="page?.visibility==='currentUser'" class="inline-message notice">{{ t('服务端仅允许查看当前登录用户的操作。') }}</p>
  <p v-if="session.transaction" class="inline-message notice">{{ t('请结束当前事务后再终止活动。') }}</p>
  <p v-if="error" class="inline-message error" role="alert">{{ localize(error) }}</p>
  <p v-if="notice" class="inline-message notice" role="status">{{ notice }}</p>
  <p v-if="stale&&page" class="inline-message notice">{{ t('此快照已失效，请刷新后继续。') }}</p>
  <div v-if="page" class="activity-summary"><span>{{t('本页活动')}} <strong>{{page.rows.length}}</strong></span><span>{{t('当前筛选')}} <strong>{{visible.length}}</strong></span><span>{{t('可终止活动')}} <strong>{{page.rows.filter(r=>!r.protection&&(r.canQuery||r.canConnection)).length}}</strong></span><span>{{t('快照时间')}}: {{new Date(page.observedAt).toLocaleTimeString()}}</span></div>
  <div class="activity-body">
    <section class="activity-list" :aria-label="t('活动列表')">
      <div class="activity-table-wrap"><table class="activity-table"><thead><tr><th>ID</th><th>{{ t('用户') }}</th><th>{{ t('数据库') }}</th><th>{{ t('命令') }}</th><th>{{ t('耗时（秒）') }}</th></tr></thead><tbody>
        <tr v-for="row in visible" :key="row.id" :class="{selected:selected?.id===row.id}" :aria-selected="selected?.id===row.id" @click="select(row)"><td><button class="activity-target" :disabled="busy||stale" :aria-label="t('查看活动')+' '+row.id" :aria-pressed="selected?.id===row.id" @click.stop="select(row)">{{ row.id }}</button></td><td>{{ row.user||'—' }}</td><td>{{ row.database||'—' }}</td><td>{{ row.command }}<span v-if="row.protection" class="protected-tag"> · {{ t('受保护') }}</span></td><td>{{ row.elapsedSeconds??'—' }}</td></tr>
      </tbody></table><p v-if="!busy&&!visible.length" class="empty-state">{{ t(search?'本页没有匹配的活动':'当前没有可见活动') }}</p></div>
      <div class="editor-toolbar activity-pagination"><span>{{ page?.rows.length?(page.offset+1):0 }}–{{ (page?.offset||0)+(page?.rows.length||0) }}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="busy||!page||page.offset===0" @click="load(Math.max(0,(page?.offset||0)-ACTIVITY_PAGE_SIZE))">{{ t('上一页') }}</button><button class="btn secondary small" :disabled="busy||page?.nextOffset===undefined" @click="load(page?.nextOffset)">{{ t('下一页') }}</button></div>
      <p v-if="page?.truncated" class="compact-help">{{ t('仍有更多活动；翻页期间列表可能变化。') }}</p>
    </section>
    <section class="activity-details" :aria-label="t('活动详情')">
      <template v-if="selected">
        <h3>{{ t('活动详情') }} · {{ selected.id }}</h3>
        <dl><dt>{{ t('用户') }}</dt><dd>{{ selected.user||'—' }}</dd><dt>{{ t('客户端地址') }}</dt><dd>{{ selected.host||'—' }}</dd><dt>{{ t('数据库') }}</dt><dd>{{ selected.database||'—' }}</dd><dt>{{ t('命令') }}</dt><dd>{{ selected.command||'—' }}</dd><dt>{{ t('状态') }}</dt><dd>{{ selected.state||'—' }}</dd><dt>{{ t('耗时（秒）') }}</dt><dd>{{ selected.elapsedSeconds??'—' }}</dd><template v-if="selected.memoryBytes!==undefined"><dt>{{ t('内存（字节）') }}</dt><dd>{{ selected.memoryBytes }}</dd></template></dl>
        <h3>{{ t('脱敏语句结构') }}</h3><pre v-if="selected.statement">{{ selected.statement }}</pre><p v-else class="compact-help">{{ t('此活动不提供语句正文。') }}</p>
        <p v-if="selected.protection" class="inline-message notice">{{ t(protections[selected.protection]) }}</p>
        <template v-if="!selected.protection&&(selected.canQuery||selected.canConnection)">
          <label class="field">{{ t('终止方式') }}<select v-model="mode" :aria-label="t('终止方式')" :disabled="!editable" @change="resetReview"><option value="">{{ t('选择终止方式') }}</option><option v-if="selected.canQuery" value="query">{{ t('仅终止当前查询') }}</option><option v-if="selected.canConnection" value="connection">{{ t('断开客户端连接') }}</option></select></label>
          <template v-if="mode"><p class="inline-message notice">{{ t(effects) }}</p><p v-if="engine==='mysql'||engine==='mariadb'" class="compact-help">{{ t('服务端按连接 ID 终止；重新核验与提交之间，当前语句仍可能改变。') }}</p><h3>{{ t('原生操作预览') }}</h3><pre>{{ preview }}</pre><label class="field">{{ t('输入目标 ID 以确认') }}<input v-model="typed" :aria-label="t('输入目标 ID 以确认')" :placeholder="selected.id" autocomplete="off" :disabled="!editable" @input="reviewed=false"/></label><label class="activity-review"><input v-model="reviewed" type="checkbox" :disabled="!editable||typed!==selected.id"/>{{ t('我已核对目标、终止方式和影响') }}</label></template>
          <p v-if="!session.writable" class="compact-help">{{ t('启用写入后可选择终止操作。') }}</p>
        </template>
      </template>
      <p v-else class="empty-state">{{ t('选择活动查看详情') }}</p>
    </section>
  </div>
  <footer class="dialog-footer"><span class="muted-text">{{ t('不自动重试失败或结果不确定的操作。') }}</span><span class="toolbar-spacer"/><button class="btn secondary" :disabled="busy" @click="close">{{ t('关闭') }}</button><button class="btn primary" :disabled="!canSubmit" @click="terminate">{{ t('确认终止') }}</button></footer>
</section></div></Teleport>
</template>

<style scoped>
.activity-dialog .dialog-header{padding:12px 16px;gap:8px;background:var(--panel-raised)}.activity-title{flex:1;min-width:0}.activity-title h2{font-size:16px}.activity-toolbar{flex-wrap:wrap;gap:6px}.activity-summary{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:8px 12px;margin:4px 8px;background:var(--panel-raised);border:1px solid var(--border);font-size:12px;color:var(--muted)}.activity-summary strong{color:var(--text);font-variant-numeric:tabular-nums}.activity-table tbody tr{cursor:pointer}.activity-dialog{width:min(1200px,96vw);height:min(880px,94vh);display:flex;flex-direction:column;overflow:hidden}.activity-toolbar input{min-width:140px;width:220px}.activity-body{display:grid;grid-template-columns:minmax(0,55%) minmax(0,45%);flex:1;min-height:0;overflow:hidden}.activity-list{display:flex;flex-direction:column;min-width:0;border-inline-end:1px solid var(--border)}.activity-table-wrap{overflow:auto;flex:1;min-height:0}.activity-table{width:100%;border-collapse:collapse;font-size:12px;text-align:start}.activity-table th{text-align:start;position:sticky;top:0;background:var(--input);font-weight:500}.activity-table td,.activity-table th{padding:8px;border-bottom:1px solid var(--border);max-width:200px;overflow-wrap:anywhere}.activity-table tr.selected{background:var(--selected)}.activity-target{border:0;background:transparent;color:inherit;text-align:start;cursor:pointer;font-family:var(--font-mono,monospace);font-size:12px;overflow-wrap:anywhere}.activity-target:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.protected-tag{font-size:11px;opacity:.65}.activity-details{overflow:auto;padding:8px 14px;font-size:12px;min-width:0}.activity-details h3{font-size:13px;margin:10px 0}.activity-details dl{display:grid;grid-template-columns:100px minmax(0,1fr);gap:7px 12px}.activity-details dt{opacity:.7}.activity-details dd{margin:0;overflow-wrap:anywhere;user-select:text}.activity-details pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:10px;background:var(--input);max-height:180px;overflow:auto;user-select:text;font-size:12px}.activity-review{display:flex;gap:8px;align-items:flex-start;margin:12px 0}.activity-pagination{font-size:12px;flex-wrap:wrap}.activity-dialog>.compact-help{margin:3px 12px}.activity-list>.compact-help{margin:3px 8px 8px}@media(max-width:760px){.activity-body{grid-template-columns:1fr;grid-template-rows:minmax(120px,40%) minmax(0,60%)}.activity-list{border-inline-end:0;border-bottom:1px solid var(--border)}}
</style>
