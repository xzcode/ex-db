<script setup lang="ts">
import {computed,ref} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import {parseRedisConsole,redisConsoleMode,formatRedisConsoleArgs,redisConsoleSignature,redisConsoleRisk,redisConsoleText,type RedisConsoleMode,type RedisConsoleReply} from '../../shared/redis-console'
import type {OperationResult} from '../../shared/types'
import CodeEditor from './CodeEditor.vue'
const props=defineProps<{modelValue:string;busy:boolean;writable:boolean;run:(args:string[],write:boolean)=>Promise<OperationResult|null>}>()
const emit=defineEmits<{'update:modelValue':[value:string]}>()
const editor=ref<InstanceType<typeof CodeEditor>>(),reply=ref<RedisConsoleReply>(),duration=ref<number>(),lastCommand=ref(''),error=ref(''),running=ref(false),outputMode=ref<'text'|'json'>('text')
const history=ref<{id:number;text:string;command:string;status:'success'|'failed';time:string;duration?:number}[]>([])
let sequence=0
const historyOpen=ref(false)
const mode=computed(()=>redisConsoleMode(props.modelValue))
const prepared=computed(()=>{try{const args=parseRedisConsole(props.modelValue,mode.value);return {args,risk:redisConsoleRisk(args)}}catch{return undefined}})
const signature=computed(()=>redisConsoleSignature(prepared.value?.args[0]||/^\s*([A-Za-z]+)/.exec(props.modelValue)?.[1]?.toUpperCase()||''))
const resultText=computed(()=>reply.value?outputMode.value==='json'?JSON.stringify(reply.value,null,2):redisConsoleText(reply.value.value):'')
const locked=computed(()=>props.busy||running.value)
function changeMode(next:RedisConsoleMode){
 if(locked.value||mode.value===next)return
 try{const args=props.modelValue.trim()?parseRedisConsole(props.modelValue,mode.value):['PING'];emit('update:modelValue',formatRedisConsoleArgs(args,next));error.value=''}catch(e){error.value=displayOperationError(e)}
}
function remember(text:string,args:string[],ok:boolean,ms?:number){
 // In-memory only. Skip oversized commands instead of retaining their payload.
 if(new TextEncoder().encode(text).length>16*1024)return
 history.value=[{id:++sequence,text,command:args[0]!,status:ok?'success' as const:'failed' as const,time:new Date().toLocaleTimeString(),duration:ms},...history.value].slice(0,30)
}
function recall(text:string){if(!locked.value){emit('update:modelValue',text);error.value='';editor.value?.focus()}}
async function execute(){
 if(locked.value)return
 error.value=''
 let args:string[]
 try{args=parseRedisConsole(props.modelValue,mode.value)}catch(e){error.value=displayOperationError(e);return}
 const risk=redisConsoleRisk(args)
 if(risk.write&&!props.writable){error.value='WRITE_CONFIRMATION_REQUIRED: 请先解锁写入并确认本次操作';return}
 const text=props.modelValue
 running.value=true;reply.value=undefined;duration.value=undefined;lastCommand.value=args[0]!
 try{
  const result=await props.run(args,risk.write)
  if(!result){remember(text,args,false);return}
  if(!result.redisConsoleReply)throw Error('REDIS_CONSOLE: 命令结果格式无效')
  reply.value=result.redisConsoleReply;duration.value=result.durationMs
  remember(text,args,true,result.durationMs)
 }catch(e){error.value=displayOperationError(e);remember(text,args,false)}
 finally{running.value=false}
}
async function copy(){try{await window.dbex.copyText(resultText.value)}catch(e){error.value=displayOperationError(e)}}
async function exportResult(){if(!reply.value)return;try{await window.dbex.exportFile('redis-command-result.json',JSON.stringify({command:lastCommand.value,reply:reply.value,durationMs:duration.value},null,2),'json')}catch(e){error.value=displayOperationError(e)}}
</script>
<template>
 <section class="redis-command-console">
 <div class="editor-toolbar"><button class="btn primary" :disabled="locked" @click="execute">{{t('执行命令')}}</button><div class="console-mode"><button class="btn secondary small" :class="{selected:mode==='native'}" :aria-pressed="mode==='native'" :disabled="locked" @click="changeMode('native')">{{t('原生命令')}}</button><button class="btn secondary small" :class="{selected:mode==='json'}" :aria-pressed="mode==='json'" :disabled="locked" @click="changeMode('json')">JSON</button></div><span class="muted-text">Ctrl / ⌘ + Enter</span><span class="toolbar-spacer"/><button class="btn secondary small" :aria-expanded="historyOpen" @click="historyOpen=!historyOpen">{{t('命令历史')}} · {{history.length}}</button></div>
 <p class="compact-help">{{t('每次执行一条受控 Redis 命令；支持引号与转义。任意脚本、全量读取及管理命令不开放。')}}</p>
 <div class="query-editor console-input"><CodeEditor ref="editor" :model-value="modelValue" :readonly="locked" completion-kind="redis" :language="mode==='native'?'dbex-redis-command':'json'" @update:model-value="emit('update:modelValue',$event)" @execute="execute"/></div>
 <div class="console-hint"><span v-if="signature" class="console-signature">{{signature}}</span><span v-if="prepared?.risk.write" class="muted-text">{{t('写入命令 · 需要确认')}}</span><span v-else-if="prepared" class="muted-text">{{t('只读命令')}}</span></div>
 <p v-if="prepared?.risk.clearsTtl" class="inline-message error">{{t('SET 会覆盖原值并移除原 TTL。')}}</p><p v-else-if="prepared?.risk.destructive" class="inline-message error">{{t('此命令可能删除数据，请确认完整参数。')}}</p>
 <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
 <div class="console-main">
 <div class="console-result"><div class="editor-toolbar"><strong>{{t('命令结果')}}<template v-if="lastCommand"> · {{lastCommand}}</template></strong><span v-if="duration!==undefined" class="muted-text">{{duration}} ms</span><span class="toolbar-spacer"/><button class="btn secondary small" :class="{selected:outputMode==='text'}" :disabled="!reply" @click="outputMode='text'">{{t('文本')}}</button><button class="btn secondary small" :class="{selected:outputMode==='json'}" :disabled="!reply" @click="outputMode='json'">JSON</button><button class="btn secondary small" :disabled="!reply" @click="copy">{{t('复制')}}</button><button class="btn secondary small" :disabled="!reply" @click="exportResult">{{t('导出结果')}}</button></div>
 <p v-if="reply?.node" class="compact-help">{{t('节点')}}: {{reply.node}}</p><p v-if="reply?.truncated" class="inline-message error">{{t('命令结果为有限预览；可能包含截断或无法精确表示的值。')}}</p><pre v-if="reply" class="console-reply">{{resultText}}</pre><div v-else class="empty-state"><span>{{t(running?'正在执行':'执行命令后查看结果')}}</span></div></div>
 <aside v-if="historyOpen" class="console-history"><div class="editor-toolbar"><strong>{{t('命令历史')}}</strong><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="locked||!history.length" @click="history=[]">{{t('清空历史')}}</button></div><p class="compact-help">{{t('仅当前会话保留最近 30 条命令，不写入磁盘。')}}</p><button v-for="item in history" :key="item.id" class="history-row" :disabled="locked" @click="recall(item.text)"><span>{{item.command}} · {{item.time}} · {{t(item.status==='success'?'成功':'失败')}}</span><code>{{item.text}}</code></button></aside>
 </div>
 </section>
</template>
<style scoped>
.redis-command-console{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}.console-mode{display:flex;gap:3px}.console-input{height:155px;min-height:90px}.console-hint{padding:4px 12px;display:flex;justify-content:space-between;gap:10px;min-height:26px;font-size:12px}.console-signature{font-family:ui-monospace,monospace;overflow-wrap:anywhere}.console-main{flex:1;min-height:0;display:flex;border-top:1px solid var(--border)}.console-result{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden}.console-reply{flex:1;min-height:0;margin:0;padding:12px;overflow:auto;font:13px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}.console-history{width:32%;min-width:180px;max-width:380px;border-inline-start:1px solid var(--border);overflow:auto}.history-row{display:flex;flex-direction:column;gap:4px;width:100%;background:transparent;color:inherit;text-align:start;border:0;border-bottom:1px solid var(--border);padding:8px;cursor:pointer}.history-row:hover{background:var(--selected)}.history-row span{font-size:11px;color:var(--muted)}.history-row code{white-space:pre-wrap;overflow-wrap:anywhere;max-height:65px;overflow:hidden}
</style>
