<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { qrHistory } from '@/presentation/measurementQrFixture'

import MeasurementQrImportHistory from './MeasurementQrImportHistory.vue'
import { qrWriteBusy } from '@/presentation/measurementQrImportUi'

defineProps<{ blocked: boolean }>()
const emit = defineEmits<{ cameraUse: [busy: boolean]; writing: [busy: boolean] }>()
watch(qrWriteBusy, (busy) => emit('writing', busy), { flush: 'sync' })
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
const detail = computed(() => qrHistory(4))
const { t } = useI18n({
  useScope: 'local',
  messages: {
    ja: {
      history: '保存したQR受信結果',
      read: 'QRコードを読み取る',
      close: '読取画面を閉じる',
      sample: '実機検証用の合成データ',
      blocked:
        '計測を終了し、計測用カメラを停止してください。履歴の保存・削除が終わると操作できます。',
    },
    en: {
      history: 'Saved QR results',
      read: 'Scan QR codes',
      close: 'Close scanner',
      sample: 'Synthetic data for device testing',
      blocked: 'Finish the measurement, stop its camera and wait for history changes to finish.',
    },
  },
})
</script>
<template>
  <section class="qr-tools">
    <button
      type="button"
      :disabled="blocked && !receiving"
      :aria-expanded="receiving"
      @click="receiving = !receiving"
    >
      {{ t(receiving ? 'close' : 'read') }}
    </button>
    <p v-if="blocked">{{ t('blocked') }}</p>
    <Receiver
      @detail="openDetail"
      v-if="receiving"
      :blocked="blocked"
      @camera-use="emit('cameraUse', $event)"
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
      :blocked="blocked"
    />
    <details @toggle="sample = ($event.currentTarget as HTMLDetailsElement).open">
      <summary>{{ t('sample') }}</summary>
      <Export v-if="sample" :detail="detail" :interval-minutes="1" synthetic />
    </details>
  </section>
</template>
<style scoped>
.qr-tools {
  margin-block: 1rem;
}
summary,
button {
  padding: 0.65rem;
}
</style>
