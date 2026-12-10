<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { diagnoseMeasurementQr } from '@/presentation/measurementQrDiagnostics'

const props = defineProps<{ video: HTMLVideoElement | null; signal?: AbortSignal }>()
const { t } = useI18n({
  useScope: 'local',
  messages: {
    ja: {
      run: 'QR読取診断',
      running: 'QR読取診断中…',
      retry: '映像を取得できませんでした。プレビューが表示されてからもう一度診断してください。',
      report: 'QR読取診断の結果',
      camera: 'カメラ',
      labelUnavailable: 'ラベル非表示',
      unknown: '取得不可',
      snapshot: '比較に使用したフレーム',
      capped: '安全上限で縮小',
      source: '元映像',
      target: '長辺 {n}px',
      smaller: '元映像が小さいため拡大なし',
      reused: '同一サイズの結果・時間を再利用',
      valid: 'jsQR · 成功 / PFC1 · 適合',
      invalid: 'jsQR · 成功 / PFC1 · 不適合',
      unreadable: 'jsQR · 失敗 / PFC1 · 未判定',
      error: '解析エラー / PFC1 · 未判定',
      time: '解析時間',
    },
    en: {
      run: 'Run QR scan diagnostics',
      running: 'Analyzing QR frame…',
      retry: 'Could not capture a frame. Wait for the preview and try again.',
      report: 'QR scan diagnostics results',
      camera: 'Camera',
      labelUnavailable: 'Label unavailable or withheld',
      unknown: 'Unavailable',
      snapshot: 'Frame used for comparison',
      capped: 'Reduced to safety limit',
      source: 'Source resolution',
      target: 'Long edge {n}px',
      smaller: 'Smaller source, no upscaling',
      reused: 'Result and time reused for identical size',
      valid: 'jsQR · Decoded / PFC1 · Valid',
      invalid: 'jsQR · Decoded / PFC1 · Invalid',
      unreadable: 'jsQR · No QR decoded / PFC1 · Not evaluated',
      error: 'Analysis error / PFC1 · Not evaluated',
      time: 'Analysis time',
    },
  },
})
const busy = ref(false)
const failed = ref(false)
const report = shallowRef<Awaited<ReturnType<typeof diagnoseMeasurementQr>>>()

async function run() {
  const { video, signal } = props
  if (!video || !signal || signal.aborted || busy.value) return
  busy.value = true
  failed.value = false
  report.value = undefined
  try {
    const result = await diagnoseMeasurementQr(video, signal)
    if (!signal.aborted) report.value = result
  } catch {
    if (!signal.aborted) failed.value = true
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button v-if="signal" type="button" :disabled="busy" @click="run">
    {{ t(busy ? 'running' : 'run') }}
  </button>
  <p v-if="failed && signal" role="alert">{{ t('retry') }}</p>
  <section v-if="report" class="diagnostics" :aria-label="t('report')">
    <h3>{{ t('report') }}</h3>
    <dl>
      <dt>{{ t('camera') }}</dt>
      <dd>{{ report.cameraLabel || t('labelUnavailable') }}</dd>
      <dt>getSettings() · width × height · facingMode</dt>
      <dd>
        {{ report.settingsWidth ?? t('unknown') }} × {{ report.settingsHeight ?? t('unknown') }} ·
        {{ report.facingMode || t('unknown') }}
      </dd>
      <dt>videoWidth × videoHeight · video.currentTime</dt>
      <dd>
        {{ report.videoWidth }} × {{ report.videoHeight }} · {{ report.currentTime.toFixed(3) }} s
      </dd>
      <dt>{{ t('snapshot') }}</dt>
      <dd>
        {{ report.snapshotWidth }} × {{ report.snapshotHeight }}
        <span
          v-if="
            report.videoWidth !== report.snapshotWidth ||
            report.videoHeight !== report.snapshotHeight
          "
        >
          ({{ t('capped') }})
        </span>
      </dd>
    </dl>
    <ul>
      <li v-for="row in report.analyses" :key="row.target">
        <strong>{{
          row.target === 'source' ? t('source') : t('target', { n: row.target })
        }}</strong>
        · {{ row.width }} × {{ row.height }}
        <span
          v-if="
            typeof row.target === 'number' &&
            row.target > Math.max(report.videoWidth, report.videoHeight)
          "
        >
          ({{ t('smaller') }})
        </span>
        <div>{{ t(row.outcome) }}</div>
        <div>
          {{ t('time') }} · {{ row.elapsedMs.toFixed(1) }} ms
          <span v-if="row.reused">({{ t('reused') }})</span>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
button {
  min-height: 44px;
  margin: 0.25rem;
}
dd {
  margin-inline-start: 1rem;
}
dt,
li {
  margin-block-start: 0.5rem;
}
</style>
