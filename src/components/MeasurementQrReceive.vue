<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { decodeMeasurementQr } from '@/domain/measurementQrCodec'
import { MeasurementQrCollection } from '@/domain/measurementQrCollection'
import type { QrCameraMode } from '@/presentation/measurementQrCamera'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'
import MeasurementQrDiagnostics from './MeasurementQrDiagnostics.vue'
import MeasurementHistorySummary from './MeasurementHistorySummary.vue'

const props = defineProps<{ blocked: boolean }>()
const emit = defineEmits<{ cameraUse: [busy: boolean] }>()
const { t, locale } = useI18n({ useScope: 'global' })
const { t: qr } = useI18n({
  useScope: 'local',
  messages: {
    ja: {
      mode: 'カメラ取得モード',
      normal: '通常モード',
      highResolution: '高解像度検証モード（1280 × 720 希望）',
      fallback: '高解像度の取得に失敗したため、通常モードの取得条件に切り替えました。',
      start: 'カメラで読取開始',
      stop: '読取を中断',
      reset: '最初からやり直す',
      retention:
        '中断後は続きから読み取れます。読取画面を閉じるかページを再読み込みすると、受信内容は消去されます。',
      preview: 'QR読取用カメラの映像',
      progress: '受信済み {count} / {total} 枚',
      missing: '未受信の番号',
      complete: '読取・復元完了',
      restoring: '復元中…',
      limit: '読取回数の上限に達しました。最初からやり直してください。',
      mixed: '別の転送データです。収集中の転送のQRコードを表示してください。',
      conflict: '同じ番号で内容が異なります。転送元を確認してください。',
      invalid: '対応するPFC1形式のQRコードとして読み取れません。',
      denied: 'カメラの使用が許可されていません。サイトのカメラ権限を確認してください。',
      camera:
        '映像を取得できません。カメラの接続と他のアプリの使用状況を確認して再試行してください。',
      unsupported: 'カメラを利用できません。HTTPSでカメラ対応ブラウザから開いてください。',
      restore: '復元に失敗しました。最初からやり直してください。',
      hash: 'SHA-256が一致しません。',
      size: '展開サイズが上限を超えています。',
      payload: '計測データの形式または内容が不正です。',
      version: '未対応の転送形式です。',
      gzip: '圧縮データまたは文字コードを読み取れません。',
      api: '復元にはWeb Cryptoとgzip展開に対応するブラウザが必要です。',
      note: 'SHA-256はデータの整合性を確認します。送信者の身元は認証されません。',
    },
    en: {
      mode: 'Camera capture mode',
      normal: 'Normal mode',
      highResolution: 'High-resolution test mode (request 1280 × 720)',
      fallback: 'The high-resolution request failed. Using normal camera constraints.',
      start: 'Start camera scanner',
      stop: 'Pause scanning',
      reset: 'Start over',
      retention:
        'Pause to keep your progress. Closing the scanner or reloading the page clears the received data.',
      preview: 'QR scanner camera preview',
      progress: 'Received {count} of {total} QR codes',
      missing: 'Missing numbers',
      complete: 'Scan and restore complete',
      restoring: 'Restoring…',
      limit: 'Scan limit reached. Start over to retry.',
      mixed: 'Different transfer. Show a QR code from the current transfer.',
      conflict: 'This number has conflicting content. Check the source.',
      invalid: 'This QR code is not a valid PFC1 frame.',
      denied: 'Camera permission was denied. Check the camera permission for this site.',
      camera:
        'Could not get video. Check the camera connection and other apps using it, then retry.',
      unsupported: 'Camera unavailable. Open this page over HTTPS in a camera-enabled browser.',
      restore: 'Restore failed. Start over to retry.',
      hash: 'SHA-256 mismatch.',
      size: 'Expanded data exceeds the size limit.',
      payload: 'Invalid measurement format or values.',
      version: 'Unsupported transfer version.',
      gzip: 'Invalid compressed data or text encoding.',
      api: 'Restoring requires a browser with Web Crypto and gzip decompression support.',
      note: 'SHA-256 checks data integrity. The sender’s identity is unauthenticated.',
    },
  },
})
const video = useTemplateRef('video')
const collection = shallowRef(new MeasurementQrCollection())
const count = ref(0)
const showMissing = ref(false)
const missing = computed(() => (count.value ? collection.value.missing.join(', ') : ''))
const result = shallowRef<MeasurementQrTransferV1 | null>(null)
const scanning = ref(false)
const cameraMode = ref<QrCameraMode>('normal')
const usedFallback = ref(false)
const scanNumber = ref(0)
const restoring = ref(false)
const error = ref('')
const page = ref(0)
const pageSize = 60
const rows = computed(() =>
  result.value?.intervals.slice(page.value * pageSize, (page.value + 1) * pageSize),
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
const observed = computed(
  () => result.value?.intervals.reduce((ms, row) => ms + row.observedMs, 0) ?? 0,
)
let controller: AbortController | undefined

function stop() {
  controller?.abort()
  controller = undefined
  scanning.value = false
  emit('cameraUse', false)
}
function reset() {
  stop()
  collection.value = new MeasurementQrCollection()
  count.value = 0
  result.value = null
  restoring.value = false
  error.value = ''
  page.value = 0
  showMissing.value = false
}
async function restore(batch: MeasurementQrCollection) {
  stop()
  restoring.value = true
  try {
    const decoded = await decodeMeasurementQr(batch.values())
    if (batch === collection.value) result.value = decoded
  } catch (e) {
    if (batch !== collection.value) return
    const reason = e instanceof Error ? e.message : ''
    if (reason.includes('SHA-256')) error.value = 'hash'
    else if (reason.includes('size limit')) error.value = 'size'
    else if (reason.includes('formatVersion')) error.value = 'version'
    else if (e instanceof TypeError) error.value = 'gzip'
    else error.value = 'payload'
  } finally {
    if (batch === collection.value) restoring.value = false
  }
}
function receive(raw: string) {
  const batch = collection.value
  try {
    const status = batch.add(raw)
    if (status === 'limit') {
      stop()
      error.value = 'limit'
      return
    }
    if (status === 'mixed' || status === 'conflict') {
      error.value = status
      return
    }
    error.value = ''
    if (status === 'duplicate') return
    count.value = batch.count
    if (batch.count === batch.total) void restore(batch)
  } catch {
    error.value = 'invalid'
  }
}
async function start() {
  if (props.blocked || scanning.value || document.hidden) return
  if (!navigator.mediaDevices?.getUserMedia) {
    error.value = 'unsupported'
    return
  }
  if (!globalThis.crypto?.subtle || typeof DecompressionStream === 'undefined') {
    error.value = 'api'
    return
  }
  const request = new AbortController()
  controller = request
  scanNumber.value++
  usedFallback.value = false
  scanning.value = true
  emit('cameraUse', true)
  error.value = ''
  function fail(key: string) {
    if (request.signal.aborted) return
    stop()
    error.value = key
  }
  try {
    const { scanMeasurementQr } = await import('@/presentation/measurementQrCamera')
    if (!request.signal.aborted)
      await scanMeasurementQr(video.value!, request.signal, receive, () => fail('camera'), {
        mode: cameraMode.value,
        onFallback: () => {
          usedFallback.value = true
        },
      })
  } catch (e) {
    const denied = e && typeof e === 'object' && 'name' in e && e.name === 'NotAllowedError'
    fail(denied ? 'denied' : 'camera')
  }
}
function visibility() {
  if (document.hidden) stop()
}
watch(
  () => props.blocked,
  (blocked) => {
    if (blocked) stop()
  },
)
onMounted(() => {
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', stop)
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', visibility)
  window.removeEventListener('pagehide', stop)
  reset()
})
</script>
<template>
  <div class="reader">
    <p>{{ qr('retention') }}</p>
    <label>
      {{ qr('mode') }}
      <select v-model="cameraMode" :disabled="scanning || blocked">
        <option value="normal">{{ qr('normal') }}</option>
        <option value="high-resolution">{{ qr('highResolution') }}</option>
      </select>
    </label>
    <video ref="video" v-show="scanning" playsinline muted :aria-label="qr('preview')"></video>
    <p v-if="scanning && usedFallback" role="status">{{ qr('fallback') }}</p>
    <button v-if="scanning" type="button" @click="stop">{{ qr('stop') }}</button>
    <button
      v-else-if="error !== 'limit' && (!count || count < collection.total)"
      type="button"
      :disabled="blocked"
      @click="start"
    >
      {{ qr('start') }}
    </button>
    <button v-if="count || error" type="button" @click="reset">{{ qr('reset') }}</button>
    <MeasurementQrDiagnostics
      :key="scanNumber"
      :video="video"
      :signal="scanning ? controller?.signal : undefined"
    />
    <p role="status">
      {{ qr('progress', { count, total: collection.total || '—' }) }}
      <strong v-if="result">{{ qr('complete') }}</strong
      ><span v-if="restoring">{{ qr('restoring') }}</span>
    </p>
    <details
      v-if="count && count < collection.total"
      @toggle="showMissing = ($event.currentTarget as HTMLDetailsElement).open"
    >
      <summary>{{ qr('missing') }}</summary>
      <p v-if="showMissing">{{ missing }}</p>
    </details>
    <p v-if="error" role="alert">
      {{ qr(error) }} {{ count && count === collection.total ? qr('restore') : '' }}
    </p>
    <template v-if="result">
      <MeasurementHistorySummary :session="result" detailed />
      <p>{{ t('history.interval') }} · {{ t('history.intervalOption', result.intervalMinutes) }}</p>
      <p>
        {{ t('history.measured') }} ·
        {{ seconds.format((result.checkpointAt - result.startedAt) / 1000) }} /
        {{ t('history.observed') }} · {{ seconds.format(observed / 1000) }}
      </p>
      <p>{{ qr('note') }}</p>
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
              <th>{{ t('counter.in') }}</th>
              <th>{{ t('counter.out') }}</th>
              <th>{{ t('history.measured') }}</th>
              <th>{{ t('history.observed') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.startUtcMs">
              <th scope="row">{{ row.localStart.replace('T', ' ') }} UTC{{ row.utcOffset }}</th>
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
  </div>
</template>
<style scoped>
.reader {
  background: white;
  padding: 1rem;
  border-radius: 0.75rem;
  overflow-wrap: anywhere;
}
video {
  display: block;
  width: min(100%, 30rem);
  max-height: 55dvh;
  background: #111;
}
button {
  min-height: 44px;
  margin: 0.25rem;
}
.table-wrap {
  overflow-x: auto;
}
td,
th {
  padding: 0.4rem;
  text-align: start;
}
</style>
