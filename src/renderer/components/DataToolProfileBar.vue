<script setup lang="ts">
import {onMounted,ref,computed} from 'vue'
import {t,localize} from '../i18n'
import {displayOperationError} from '../../shared/confirmation-cancel'
import type {DataTool,DataToolDraft,DataToolProfile} from '../../shared/data-tool-profile'
const props=defineProps<{sessionId:string;database:string;entity:string;tool:DataTool;disabled:boolean;draft:(name:string)=>DataToolDraft;load:(profile:DataToolProfile)=>void}>()
const profiles=ref<DataToolProfile[]>([]),selected=ref(''),name=ref(''),busy=ref(false),error=ref('')
const current=computed(()=>profiles.value.find(p=>p.id===selected.value))
async function refresh(){profiles.value=await window.dbex.listDataToolProfiles(props.sessionId,props.database,props.entity,props.tool)}
async function perform(action:()=>Promise<void>|void){if(busy.value||props.disabled)return;busy.value=true;error.value='';try{await action()}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
onMounted(()=>void perform(refresh))
function load(){void perform(()=>{if(current.value){props.load(current.value);name.value=current.value.name}})}
function save(update=false){void perform(async()=>{
 if(!name.value.trim()||update&&!current.value)return
 const saved=await window.dbex.saveDataToolProfile(props.sessionId,props.database,props.entity,props.tool,props.draft(name.value),update?current.value!.id:undefined)
 await refresh();selected.value=saved.id;name.value=saved.name
})}
function remove(){void perform(async()=>{if(!current.value)return;await window.dbex.deleteDataToolProfile(props.sessionId,props.database,props.entity,props.tool,current.value.id);selected.value='';name.value='';await refresh()})}
</script>
<template>
 <div class="data-tool-profile-bar"><div class="editor-toolbar"><select v-model="selected" :aria-label="t('规则配置')" :disabled="disabled||busy" @change="name=current?.name||''"><option value="">{{t('选择配置')}}</option><option v-for="p in profiles" :key="p.id" :value="p.id">{{p.name}}</option></select><button class="btn secondary small" :disabled="disabled||busy||!current" @click="load">{{t('加载配置')}}</button><input v-model="name" :aria-label="t('配置名称')" :placeholder="t('配置名称')" maxlength="200" :disabled="disabled||busy"/><button class="btn secondary small" :disabled="disabled||busy||!name.trim()" @click="save()">{{t('另存配置')}}</button><button class="btn secondary small" :disabled="disabled||busy||!name.trim()||!current" @click="save(true)">{{t('更新配置')}}</button><button class="btn secondary small danger-text" :disabled="disabled||busy||!current" @click="remove">{{t('删除配置')}}</button><span class="muted-text">{{t('仅保存规则，不保存预览或源数据。')}}</span></div><p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p></div>
</template>
<style scoped>.data-tool-profile-bar{flex:none;border-bottom:1px solid var(--border)}.data-tool-profile-bar .editor-toolbar{flex-wrap:wrap}.data-tool-profile-bar input{max-width:200px}.data-tool-profile-bar select{max-width:230px}</style>
