<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ name: string }>()
// Original, consistent 24 px line icons. No platform fonts or remote assets.
const drawings: Record<string, string[]> = {
  'schema-sync': ['M3 4h7v7H3zM14 13h7v7h-7zM15 4h5v5M20 4l-7 7M4 15v5h5M4 20l7-7'],
  transfer: ['M3 7h16m-4-4 4 4-4 4M21 17H5m4-4-4 4 4 4'],
  compare: ['M3 4h7v16H3zM14 4h7v16h-7zM5.5 8h2M5.5 12h2M16.5 8h2M16.5 16h2'],
  model: ['M3 3h7v6H3zM14 15h7v6h-7zM14 3h7v6h-7zM6.5 9v9H14M10 6h4M17.5 9v6'],
  users: ['M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-3a6 6 0 0 1 12 0v3M16 4a4 4 0 0 1 0 8M17 15a5 5 0 0 1 5 5v1'],
  search: ['M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15M16 16l5 5'],
  activity: ['M3 4h18v13H3zM8 21h8M12 17v4M5 11h3l2-4 3 7 2-4h4'],
  backup: ['M4 5v5h5M4.5 9a8 8 0 1 1-1 7M12 7v5l3 2'],
  command: ['M4 4h16v16H4zM7 8l4 4-4 4M13 16h4'],
  settings: ['M10 3h4l.7 2.4 2.1 1.2 2.4-.6 2 3.5-1.7 1.8v2.4l1.7 1.8-2 3.5-2.4-.6-2.1 1.2L14 22h-4l-.7-2.4-2.1-1.2-2.4.6-2-3.5 1.7-1.8v-2.4L2.8 9.5l2-3.5 2.4.6 2.1-1.2zM15.5 12.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0'],
  'panel-left': ['M3 4h18v16H3zM9 4v16'],
  refresh: ['M20 3v6h-6M20 9a8 8 0 0 0-14-4M4 21v-6h6M4 15a8 8 0 0 0 14 4'],
  locate: ['M12 2v4M12 18v4M2 12h4M18 12h4M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
  link: ['M10 14l4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0'],
  filter: ['M3 4h18l-7 8v7l-4 2v-9z'],
  grid: ['M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18'],
  edit: ['M14 5l5 5M3 21l5-1L21 7a2 2 0 0 0-5-5L3 15z'],
  add: ['M12 4v16M4 12h16'],
  remove: ['M5 12h14'],
  trash: ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'],
  copy: ['M8 8h13v13H8zM16 8V3H3v13h5'],
  paste: ['M9 4H5v17h14V4h-4M9 2h6v5H9zM8 12h8M8 16h6'],
  undo: ['M8 4 3 9l5 5M3 9h11a7 7 0 0 1 0 14'],
  redo: ['M16 4l5 5-5 5M21 9H10a7 7 0 0 0 0 14'],
  columns: ['M3 4h18v16H3zM9 4v16M15 4v16'],
  find: ['M10 16a6 6 0 1 0 0-12 6 6 0 0 0 0 12M14.5 14.5 21 21M7 10h6'],
  import: ['M14 3h6v18H4v-6M2 9h12M10 5l4 4-4 4'],
  export: ['M14 3H4v18h16v-6M10 9h12M18 5l4 4-4 4'],
  more: ['M5 12h.01M12 12h.01M19 12h.01'],
  'chevron-down': ['M6 9l6 6 6-6'],
  'chevron-up': ['M6 15l6-6 6 6'],
  'chevron-left': ['M15 5l-7 7 7 7'],
  'chevron-right': ['M9 5l7 7-7 7'],
  first: ['M5 5v14M18 5l-7 7 7 7'],
  last: ['M19 5v14M6 5l7 7-7 7'],
  save: ['M4 3h13l4 4v14H3V3zM7 3v7h10V3M7 21v-7h10v7'],
  close: ['M6 6l12 12M6 18 18 6'],
  check: ['M4 12l5 5L20 6'],
  image: ['M3 3h18v18H3zM3 16l6-6 6 6 3-3 3 3M17 7h.01'],
  analytics: ['M4 3v18h18M8 16v-5M13 16V7M18 16v-9'],
  generate: ['M12 3v5M9.5 5.5h5M4 12v4M2 14h4M19 15v6M16 18h6M10 18 20 8l-4-4L6 14z'],
  mask: ['M12 3 3 7v6c0 5 9 9 9 9s9-4 9-9V7zM8 12h.01M16 12h.01M8 16h8'],
  history: ['M4 4v5h5M4 9a8 8 0 1 1-1 6M12 7v5l4 2'],
  code: ['M8 5 2 12l6 7M16 5l6 7-6 7M14 3l-4 18'],
  'file-json': ['M14 2H4v20h16V8zM14 2v6h6M9 11H7v3l-1 1 1 1v3h2M15 11h2v3l1 1-1 1v3h-2'],
  'file-csv': ['M14 2H4v20h16V8zM14 2v6h6M7 12h10v7H7zM7 15.5h10M12 12v7'],
  view: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
  pin: ['M8 3h8l-1 6 4 4v2H5v-2l4-4zM12 15v7'],
  lock: ['M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4M12 14v3'],
  unlock: ['M5 10h14v11H5zM8 10V6a4 4 0 0 1 8-1M12 14v3'],
  database: ['M21 6c0 2-4 3-9 3S3 8 3 6s4-3 9-3 9 1 9 3M3 6v12c0 2 4 3 9 3s9-1 9-3V6M3 12c0 2 4 3 9 3s9-1 9-3'],
  table: ['M3 4h18v16H3zM3 9h18M9 9v11M15 9v11M3 15h18'],
  expand: ['M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6'],
  collapse: ['M9 3v6H3M15 3v6h6M21 15h-6v6M3 15h6v6'],
  info: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v6M12 7h.01'],
  stop: ['M5 5h14v14H5z'],
  play: ['M7 3l14 9-14 9z'],
  wizard: ['M4 20 18 6M15 3l6 6M5 3v4M3 5h4M19 14v6M16 17h6'],
  key: ['M12 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0M10 12l10 10M14 16l3-3M17 19l3-3'],
  terminal: ['M3 4h18v16H3zM6 8l4 4-4 4M13 16h5'],
  download: ['M12 3v12M7 10l5 5 5-5M3 16v5h18v-5'],
  upload: ['M12 16V3M7 8l5-5 5 5M3 16v5h18v-5'],
  sort: ['M8 3v18M4 17l4 4 4-4M15 5h6M15 10h4M15 15h2'],
  folder: ['M3 6V4h7l2 3h9v13H3z'],
  document: ['M14 2H4v20h16V8zM14 2v6h6M8 12h8M8 16h8'],
  transaction: ['M3 5h18v14H3zM7 9h10M7 15h10M7 9l2-2M17 15l-2 2'],
  palette: ['M12 3a9 9 0 1 0 0 18h2a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h4a4 4 0 0 0 4-4c0-3-4-6-9-6M7 8h.01M12 6h.01M17 8h.01M6 13h.01'],
  fill: ['M3 12 12 3l8 8-9 9zM3 12h17M18 17s-3 3-3 4a3 3 0 0 0 6 0c0-1-3-4-3-4'],
}
const paths = computed(() => drawings[props.name] || drawings.more)
</script>

<template>
  <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" :data-icon="name"><path v-for="(path,index) in paths" :key="index" :d="path"/></svg>
</template>

<style scoped>
.ui-icon{display:block;width:18px;height:18px;flex:none;pointer-events:none}
</style>
