<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  deviceFixtureHours,
  deviceQrHistory,
  type DeviceFixtureHours,
} from '@/presentation/measurementQrFixture'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'

import MeasurementQrImportHistory from './MeasurementQrImportHistory.vue'
import { qrCsvBusy } from '@/presentation/measurementQrCsv'
import { qrWriteBusy } from '@/presentation/measurementQrImportUi'

defineProps<{ blocked: boolean; historyReading?: boolean }>()
const emit = defineEmits<{
  cameraUse: [busy: boolean]
  writing: [busy: boolean]
  preparing: [busy: boolean]
}>()
watch(qrWriteBusy, (busy) => emit('writing', busy), { flush: 'sync' })
watch(qrCsvBusy, (busy) => emit('preparing', busy), { flush: 'sync' })
const readerBusy = ref(false)
function readerActivity(busy: boolean) {
  readerBusy.value = busy
  emit('cameraUse', busy)
}
const historyOpen = ref(false)
const selectedId = ref<string>()
const historyKey = ref(0)
function toggleHistory() {
  historyOpen.value = !historyOpen.value
  selectedId.value = undefined
}
function openDetail(id: string) {
  selectedId.value = id
  historyKey.value++
  historyOpen.value = true
}
const Receiver = defineAsyncComponent(() => import('./MeasurementQrReceive.vue'))
const Export = defineAsyncComponent(() => import('./MeasurementQrExport.vue'))
const receiving = ref(false)
const sample = ref(false)
const hours = ref<DeviceFixtureHours>(4)
const intervalMinutes = ref<MeasurementIntervalMinutes>(1)
const intervalOptions = [1, 5, 15, 60] as const
const detail = computed(() => deviceQrHistory(hours.value))
const { t: globalText } = useI18n({ useScope: 'global' })
const { t } = useI18n({
  useScope: 'local',
  messages: {
    ja: {
      history: '保存したQR受信結果',
      read: 'QRコードを読み取る',
      close: '読取画面を閉じる',
      sample: '実機検証用の合成データ',
      duration: '計測時間',
      hours: '{count}時間',
      blocked:
        '計測を終了し、計測用カメラを停止してください。履歴の保存・削除が終わると操作できます。',
    },
    en: {
      history: 'Saved QR results',
      read: 'Scan QR codes',
      close: 'Close scanner',
      sample: 'Synthetic data for device testing',
      duration: 'Measurement duration',
      hours: '{count} hour | {count} hours',
      blocked: 'Finish the measurement, stop its camera and wait for history changes to finish.',
    },
  },
})
</script>
<template>
  <section class="qr-tools">
    <button
      type="button"
      :disabled="(blocked || qrCsvBusy) && !receiving"
      :aria-expanded="receiving"
      @click="(receiving || (!blocked && !qrCsvBusy)) && (receiving = !receiving)"
    >
      {{ t(receiving ? 'close' : 'read') }}
    </button>
    <p v-if="blocked">{{ t('blocked') }}</p>
    <Receiver
      @detail="openDetail"
      v-if="receiving"
      :blocked="blocked || qrCsvBusy"
      @camera-use="readerActivity"
    />
    <h2>
      <button :aria-expanded="historyOpen" @click="toggleHistory">
        {{ t('history') }}
      </button>
    </h2>
    <MeasurementQrImportHistory
      v-if="historyOpen"
      :key="historyKey"
      :initial-id="selectedId"
      :csv-blocked="readerBusy || historyReading"
      :blocked="blocked"
    />
    <details @toggle="sample = ($event.currentTarget as HTMLDetailsElement).open">
      <summary>{{ t('sample') }}</summary>
      <template v-if="sample">
        <div class="sample-options">
          <label>
            {{ t('duration') }}
            <select v-model="hours">
              <option v-for="size in deviceFixtureHours" :key="size" :value="size">
                {{ t('hours', size) }}
              </option>
            </select>
          </label>
          <label>
            {{ globalText('history.interval') }}
            <select v-model="intervalMinutes">
              <option v-for="size in intervalOptions" :key="size" :value="size">
                {{ globalText('history.intervalOption', size) }}
              </option>
            </select>
          </label>
        </div>
        <Export
          :key="`${hours}-${intervalMinutes}`"
          :detail="detail"
          :interval-minutes="intervalMinutes"
          synthetic
        />
      </template>
    </details>
  </section>
</template>
<style scoped>
.qr-tools {
  margin-block: 1rem;
}
.sample-options {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
}
.sample-options select {
  min-height: 44px;
}
summary,
button {
  padding: 0.65rem;
}
</style>
