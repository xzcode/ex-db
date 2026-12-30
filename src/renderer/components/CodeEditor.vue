<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref,shallowRef} from 'vue'
import {t} from '../i18n'
import type MonacoCodeEditor from './MonacoCodeEditor.vue'
const props = withDefaults(defineProps<{
  modelValue: string
  language?: string
  readonly?: boolean
  suggestions?: string[]
  tableSuggestions?: string[]
  qualifiedSuggestions?:Record<string,string[]>
  serverVersion?:string
  completionKind?: 'mongodb'|'redis'
  sqlDialect?: Exclude<import('../../shared/types').DatabaseKind,'mongodb'|'redis'>
  queryShortcuts?:boolean
}>(), { language: 'sql', readonly: false, suggestions: () => [] })
const emit = defineEmits<{ 'update:modelValue': [value: string]; execute: [];executeCurrent:[];stop:[] }>()
const implementation=shallowRef<typeof MonacoCodeEditor>()
const editor=ref<InstanceType<typeof MonacoCodeEditor>>()
const loading=ref(true),failed=ref(false)
let disposed=false
async function load(){
 if(disposed||implementation.value)return
 loading.value=true;failed.value=false
 try{
  const module=await import('./MonacoCodeEditor.vue')
  if(!disposed)implementation.value=module.default
 }catch{if(!disposed)failed.value=true}
 finally{if(!disposed)loading.value=false}
}
onMounted(()=>void load())
onBeforeUnmount(()=>{disposed=true})
// Preserve the existing API: while the editor is loading, there is no cursor
// or selection; the whole draft remains the fallback, not an empty query.
defineExpose({
 selection:()=>editor.value?.selection()??props.modelValue,
 currentStatement:()=>editor.value?.currentStatement()??props.modelValue,
 selectedText:()=>editor.value?.selectedText(),
 formatSelection:(before:string,after:string)=>editor.value?.formatSelection(before,after)??false,
 focus:()=>editor.value?.focus(),
})
</script>
<template>
 <component v-if="implementation" :is="implementation" ref="editor" v-bind="props" @update:model-value="emit('update:modelValue',$event)" @execute="emit('execute')" @execute-current="emit('executeCurrent')" @stop="emit('stop')"/>
 <div v-else class="code-editor code-editor-loading" :aria-label="t('代码编辑器')" :aria-busy="loading">
  <span v-if="loading" role="status">{{t('正在加载代码编辑器…')}}</span>
  <template v-if="failed"><span role="alert">{{t('代码编辑器加载失败。')}}</span><button class="btn secondary small" type="button" @click="load">{{t('重试')}}</button></template>
 </div>
</template>
<style scoped>
.code-editor-loading{display:flex;align-items:center;justify-content:center;gap:8px;color:var(--muted);font-size:12px;background:var(--editor-bg,var(--input));min-height:48px}
</style>
