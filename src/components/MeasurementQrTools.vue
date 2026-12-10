<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { qrHistory } from '@/presentation/measurementQrFixture'

defineProps<{ blocked: boolean }>()
const emit = defineEmits<{ cameraUse: [busy: boolean] }>()
const Receiver = defineAsyncComponent(() => import('./MeasurementQrReceive.vue'))
const Export = defineAsyncComponent(() => import('./MeasurementQrExport.vue'))
const receiving = ref(false)
const sample = ref(false)
const detail = computed(() => qrHistory(4))
const { t } = useI18n({
  useScope: 'local',
  messages: {
    ja: {
      read: 'QRコードを読み取る',
      close: '読取画面を閉じる',
      sample: '実機検証用の合成データ',
      blocked: '計測を終了し、計測用カメラを停止すると読み取れます。',
    },
    en: {
      read: 'Scan QR codes',
      close: 'Close scanner',
      sample: 'Synthetic data for device testing',
      blocked: 'Finish the measurement and stop its camera to scan QR codes.',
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
    <Receiver v-if="receiving" :blocked="blocked" @camera-use="emit('cameraUse', $event)" />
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
