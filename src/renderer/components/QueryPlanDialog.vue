<script setup lang="ts">
import {computed,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {orderedPlanNodes,type QueryPlan} from '../../shared/query-plan'
const props=defineProps<{plan:QueryPlan;sql:string;source:string;durationMs?:number}>()
const emit=defineEmits<{close:[]}>()
const tab=ref<'visual'|'native'>('visual'),error=ref('')
const nodes=computed(()=>orderedPlanNodes(props.plan.nodes))
async function action(exporting:boolean){try{error.value='';if(exporting)await window.dbex.exportFile(props.plan.kind==='sqlite'?'query-plan.txt':'query-plan.json',props.plan.native,'text');else await window.dbex.copyText(props.plan.native)}catch(e){error.value=displayOperationError(e)}}
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="emit('close')"><section class="dialog query-plan-dialog" role="dialog" aria-modal="true" :aria-label="t('执行计划')">
  <header class="dialog-header"><div><span class="eyebrow">{{source}}</span><h2>{{t('执行计划')}}</h2></div><button class="icon-button" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
  <p class="compact-help">{{t(plan.kind==='mongodb'?'仅显示 MongoDB queryPlanner，不运行 executionStats；计划包含查询的预览行数限制。':'仅显示优化器估算计划，不运行 EXPLAIN ANALYZE；行数与成本并非实际执行耗时。')}}<template v-if="durationMs!==undefined"> · {{t('耗时')}} {{durationMs}} ms</template></p>
  <div class="editor-toolbar"><button class="btn secondary small" :class="{selected:tab==='visual'}" @click="tab='visual'">{{t('可视化计划')}}</button><button class="btn secondary small" :class="{selected:tab==='native'}" @click="tab='native'">{{t('原始执行计划')}}</button><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="!plan.native" @click="action(false)">{{t('复制')}}</button><button class="btn secondary small" :disabled="!plan.native" @click="action(true)">{{t('导出执行计划')}}</button></div>
  <p v-if="plan.truncated" class="inline-message error">{{t('计划过大或格式不受支持；可查看已返回的原始计划。')}}</p><p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p>
  <div v-if="tab==='visual'" class="plan-body"><div v-for="item in nodes" :key="item.node.id" class="plan-node" :style="{marginInlineStart:Math.min(item.depth,12)*18+'px'}"><header><strong>{{item.node.label}}</strong><span v-if="item.node.warning" class="plan-warning">{{t(item.node.warning==='scan'?'扫描':'排序 / 临时结构')}}</span></header><dl v-if="item.node.details.length"><template v-for="detail in item.node.details" :key="detail.name"><dt>{{detail.name}}</dt><dd>{{detail.value}}</dd></template></dl></div><p v-if="!nodes.length" class="muted-text">{{t('无法解析执行计划，请查看原始计划。')}}</p></div>
  <pre v-else class="plan-native">{{plan.native}}</pre>
  <details class="plan-source"><summary>{{plan.kind==='mongodb'?'MongoDB':'SQL'}}</summary><pre>{{sql}}</pre></details>
  <footer class="dialog-footer"><button class="btn primary" @click="emit('close')">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>.query-plan-dialog{width:min(960px,94vw);height:min(760px,90vh);display:flex;flex-direction:column}.plan-body,.plan-native{flex:1;min-height:0;overflow:auto;padding:12px}.plan-native,.plan-source pre{white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font:12px ui-monospace,monospace}.plan-node{padding:8px 10px;border:1px solid var(--border);border-inline-start:3px solid var(--accent);margin-bottom:6px}.plan-node header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.plan-node dl{display:grid;grid-template-columns:minmax(100px,auto) 1fr;gap:3px 12px;margin:6px 0 0;font-size:12px}.plan-node dt{color:var(--muted)}.plan-node dd{margin:0;overflow-wrap:anywhere;user-select:text}.plan-warning{color:var(--warning);font-size:11px}.plan-source{padding:6px 12px;max-height:120px;overflow:auto}</style>
