<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'
import MeasurementHistorySummary from './MeasurementHistorySummary.vue'
const props = defineProps<{ result: MeasurementQrTransferV1; saved?: boolean }>()
const { t, locale } = useI18n({ useScope: 'global' })
const page = ref(0)
const pageSize = 60
const rows = computed(() =>
  props.result.intervals.slice(page.value * pageSize, (page.value + 1) * pageSize),
)
const seconds = computed(
  () =>
    new Intl.NumberFormat(locale.value, {
      style: 'unit',
      unit: 'second',
      unitDisplay: 'long',
      maximumFractionDigits: 3,
    }),
)
const observed = computed(() => props.result.intervals.reduce((ms, row) => ms + row.observedMs, 0))
</script>
<template>
  <MeasurementHistorySummary :session="result" detailed />
  <p>{{ t('history.interval') }} · {{ t('history.intervalOption', result.intervalMinutes) }}</p>
  <p>
    {{ t('history.measured') }} ·
    {{ seconds.format((result.checkpointAt - result.startedAt) / 1000) }} /
    {{ t('history.observed') }} · {{ seconds.format(observed / 1000) }}
  </p>
  <slot />
  <p v-if="!result.intervals.length">{{ t('history.noMinutes') }}</p>
  <div v-else class="table-wrap">
    <table>
      <caption>
        {{
          t('history.intervalCounts')
        }}
      </caption>
      <thead>
        <tr>
          <th>{{ t('history.intervalStart') }}</th>
          <th v-if="saved">{{ t('history.measuredStart') }} (UTC)</th>
          <th v-if="saved">{{ t('history.measuredEnd') }} (UTC)</th>
          <th>{{ t('counter.in') }}</th>
          <th>{{ t('counter.out') }}</th>
          <th>{{ t('history.measured') }}</th>
          <th>{{ t('history.observed') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.startUtcMs">
          <th scope="row">{{ row.localStart.replace('T', ' ') }} UTC{{ row.utcOffset }}</th>
          <td v-if="saved">{{ new Date(row.startUtcMs).toISOString() }}</td>
          <td v-if="saved">{{ new Date(row.endUtcMs).toISOString() }}</td>
          <td>{{ row.in }}</td>
          <td>{{ row.out }}</td>
          <td>{{ seconds.format(row.measuredMs / 1000) }}</td>
          <td>{{ seconds.format(row.observedMs / 1000) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-if="result.intervals.length > pageSize">
    <button :disabled="page === 0" @click="page--">{{ t('history.previous') }}</button>
    {{ page + 1 }} / {{ Math.ceil(result.intervals.length / pageSize) }}
    <button :disabled="(page + 1) * pageSize >= result.intervals.length" @click="page++">
      {{ t('history.next') }}
    </button>
  </div>
</template>
<style scoped>
.table-wrap {
  overflow-x: auto;
}
td,
th {
  padding: 0.4rem;
  text-align: start;
}
</style>
