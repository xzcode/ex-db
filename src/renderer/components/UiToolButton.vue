<script setup lang="ts">
import UiIcon from './UiIcon.vue'
defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{ icon?:string; label:string; compact?:boolean; active?:boolean; variant?:'default'|'primary'|'danger'|'quiet' }>(), { compact:false, active:undefined, variant:'default' })
</script>

<template>
  <button v-bind="$attrs" type="button" class="ui-tool-button" :class="[{ 'is-compact':compact, 'is-active':active },'ui-tool-'+variant]" :aria-label="label" :aria-pressed="active" :title="typeof $attrs.title==='string'?$attrs.title:label"><UiIcon v-if="icon" :name="icon"/><span class="ui-tool-label">{{label}}</span><slot/></button>
</template>
