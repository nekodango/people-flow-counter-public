<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { encodeMeasurementQr } from '@/domain/measurementQrCodec'
import { drawMeasurementQr } from '@/presentation/measurementQrImage'
import type { MeasurementHistoryDetail } from '@/types/measurementHistory'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'

const props = defineProps<{
  synthetic?: boolean
  detail: MeasurementHistoryDetail
  intervalMinutes: MeasurementIntervalMinutes
}>()
const { t, d } = useI18n({ useScope: 'global' })
const { t: qr } = useI18n({
  useScope: 'local',
  messages: {
    ja: {
      action: 'QRコードで結果を表示',
      sample: '合成データ',
      title: '計測結果のQRコード',
      privacy: '画面を見られる第三者が、QRコードから計測データを読み取れる場合があります。',
      loading: 'QRコードを生成中…',
      error: 'QRコードを生成できませんでした。閉じてもう一度お試しください。',
      count: '全{count}枚',
      image: '計測結果のQRコード {index} / {count}',
      previous: '前へ',
      next: '次へ',
      close: '閉じる',
      zoom: '拡大表示',
      hint: '全体が収まらない場合は端末を横向きにしてください。',
    },
    en: {
      action: 'Show results as QR codes',
      sample: 'Synthetic data',
      title: 'Measurement QR codes',
      privacy: 'Anyone who can see this screen may be able to scan the measurement data.',
      loading: 'Generating QR codes…',
      error: 'Could not generate the QR code. Close and try again.',
      count: 'Total QR codes: {count}',
      image: 'Measurement QR code {index} / {count}',
      previous: 'Previous',
      next: 'Next',
      close: 'Close',
      zoom: 'Enlarge',
      hint: 'Turn your device sideways if the full code does not fit.',
    },
  },
})

const dialog = useTemplateRef('dialog')
const canvas = useTemplateRef('canvas')
const action = useTemplateRef('action')
const frames = shallowRef<readonly string[]>([])
const index = ref(0)
const side = ref(0)
const pixelRatio = ref(1)
const enlarged = ref(false)
const failed = ref(false)
let request = 0

function display(i: number) {
  try {
    side.value = drawMeasurementQr(canvas.value!, frames.value[i]!)
    index.value = i
  } catch {
    failed.value = true
  }
}

async function open() {
  const current = ++request
  failed.value = false
  try {
    pixelRatio.value = window.devicePixelRatio || 1
    dialog.value!.showModal()
    const result = await encodeMeasurementQr(props.detail, props.intervalMinutes)
    if (current !== request) return
    frames.value = result
    display(0)
  } catch {
    if (current === request) failed.value = true
  }
}

function close() {
  ++request
  dialog.value?.close()
  if (canvas.value) canvas.value.width = 0
  frames.value = []
  index.value = 0
  side.value = 0
  enlarged.value = false
  failed.value = false
  action.value?.focus()
}

onBeforeUnmount(() => {
  ++request
})
</script>

<template>
  <div class="qr-export">
    <button ref="action" type="button" @click="open">{{ qr('action') }}</button>
    <p v-if="failed && !dialog?.open" role="alert">{{ qr('error') }}</p>
    <dialog ref="dialog" :class="{ enlarged }" :aria-label="qr('title')" @cancel.prevent="close">
      <header>
        <h3>{{ qr('title') }}</h3>
        <button type="button" autofocus @click="close">{{ qr('close') }}</button>
      </header>
      <p v-if="synthetic">{{ qr('sample') }}</p>
      <p>{{ qr('privacy') }}</p>
      <p>
        {{ t('measurement.result.startedAt') }} ·
        {{
          d(detail.session.startedAt, {
            key: 'measurement',
            timeZone: detail.session.timeZone,
            timeZoneName: 'longOffset',
            second: '2-digit',
          })
        }}
      </p>
      <p>
        {{ t('counter.in') }} {{ detail.session.totalIn }} / {{ t('counter.out') }}
        {{ detail.session.totalOut }} · {{ t('history.interval') }} ·
        {{ t('history.intervalOption', intervalMinutes) }}
      </p>
      <p v-if="failed" role="alert">{{ qr('error') }}</p>
      <p v-else-if="!frames.length" role="status">{{ qr('loading') }}</p>
      <div
        v-show="frames.length && !failed"
        :style="{ '--symbol': side + 'px', '--device-step': side / pixelRatio + 'px' }"
      >
        <div class="qr-actions">
          <span>{{ qr('count', { count: frames.length }) }}</span>
          <button type="button" :aria-pressed="enlarged" @click="enlarged = !enlarged">
            {{ qr('zoom') }}
          </button>
        </div>
        <p v-if="enlarged">{{ qr('hint') }}</p>
        <div class="qr-image">
          <canvas
            ref="canvas"
            role="img"
            :aria-label="qr('image', { index: index + 1, count: frames.length })"
          ></canvas>
        </div>
        <div class="qr-actions">
          <button type="button" :disabled="index === 0" @click="display(index - 1)">
            {{ qr('previous') }}
          </button>
          <span role="status">{{ index + 1 }} / {{ frames.length }}</span>
          <button type="button" :disabled="index + 1 >= frames.length" @click="display(index + 1)">
            {{ qr('next') }}
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.qr-export {
  margin-block: 0.5rem 1rem;
}
button {
  min-height: 44px;
  min-width: 44px;
}
dialog {
  box-sizing: border-box;
  width: min(29rem, calc(100% - 1rem));
  max-width: 100%;
  max-height: 95dvh;
  padding: 1rem;
  border: 1px solid #94a3b8;
  border-radius: 0.875rem;
}
dialog::backdrop {
  background: rgb(15 23 42 / 55%);
}
dialog.enlarged {
  width: min(50rem, 100%);
  max-width: 100%;
  padding-inline: 0.25rem;
}
header,
.qr-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}
h3 {
  margin: 0;
}
.qr-image {
  overflow-x: auto;
  margin-block: 0.75rem;
}
canvas {
  display: block;
  margin-inline: auto;
  width: min(100%, 24rem, 90dvh);
  width: round(down, min(100%, 24rem, 90dvh), var(--symbol));
  min-width: calc(2 * var(--symbol));
  height: auto;
  aspect-ratio: 1;
  image-rendering: pixelated;
}
.enlarged canvas {
  width: min(100%, 90dvh);
  width: round(down, min(100%, 90dvh), var(--device-step));
}
@media (max-width: 30rem) {
  dialog {
    padding-inline: 0.5rem;
  }
}
</style>
