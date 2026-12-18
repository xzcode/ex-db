<script setup lang="ts">
import type {DatabaseKind} from '../../shared/types'
import mysql from '../assets/database-icons/mysql.svg'
import mariadb from '../assets/database-icons/mariadb.svg'
import mongodb from '../assets/database-icons/mongodb.svg'
import redis from '../assets/database-icons/redis.svg'
import sqlite from '../assets/database-icons/sqlite.svg'
import clickhouse from '../assets/database-icons/clickhouse.svg'
defineProps<{kind:DatabaseKind;size?:'small'|'normal'|'large'}>()
const icons:Partial<Record<DatabaseKind,string>>={mysql,mariadb,mongodb,redis,sqlite,clickhouse}
const monograms:Partial<Record<DatabaseKind,string>>={postgresql:'PG',oracle:'O',sqlserver:'SQL',dm:'DM',gaussdb:'G',yashandb:'Y'}
</script>
<template>
 <span :class="['database-brand-icon',kind,size||'normal']" :data-database-icon="kind" aria-hidden="true"><img v-if="icons[kind]" :src="icons[kind]" alt="" draggable="false" /><span v-else class="database-monogram">{{monograms[kind]}}</span></span>
</template>
<style scoped>
.database-brand-icon{display:inline-flex;justify-content:center;align-items:center;width:24px;height:24px;flex:0 0 auto;border-radius:4px;overflow:hidden;vertical-align:middle}
.database-brand-icon img{display:block;width:78%;height:78%;object-fit:contain;filter:invert(1);pointer-events:none;user-select:none}
.database-brand-icon.small{width:18px;height:18px;border-radius:3px}
.database-brand-icon.large{width:34px;height:34px;border-radius:5px}
.database-brand-icon.mysql{background:#176c8c}
.database-brand-icon.mariadb{background:#805640}
.database-brand-icon.mongodb{background:#13764b}
.database-brand-icon.redis{background:#bd3440}
.database-brand-icon.sqlite{background:#267ba9}
.database-brand-icon.clickhouse{background:#f5cc3c}
.database-brand-icon.clickhouse img{filter:none}
.database-monogram{font-size:10px;font-weight:750;letter-spacing:-.3px;color:#fff;line-height:1;user-select:none}
.large .database-monogram{font-size:14px}.small .database-monogram{font-size:8px}
.database-brand-icon.postgresql{background:#32668f}.database-brand-icon.oracle{background:#c74634}.database-brand-icon.sqlserver{background:#91354d}.database-brand-icon.dm{background:#3866ae}.database-brand-icon.gaussdb{background:#a13c62}.database-brand-icon.yashandb{background:#16796c}
</style>
