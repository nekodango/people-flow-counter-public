<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MeasurementSaveState } from '@/storage/measurementAutosave'
import type { SupportedLocale } from '@/i18n'
import { presentMeasurementResult } from '@/presentation/measurementResultPresentation'
import type { LineCrossingDirection } from '@/types/lineCrossing'
import type { MeasurementResultV1 } from '@/types/measurement'

const { t, locale } = useI18n({ useScope: 'global' })

const props = withDefaults(
  defineProps<{
    inCount: number
    outCount: number
    total: number
    inDirection: LineCrossingDirection
    sessionRunning?: boolean
    sessionStartDisabled?: boolean
    counterResetDisabled?: boolean
    runningSaveState?: MeasurementSaveState | null
    resultSaveState?: MeasurementSaveState | null
    latestResult?: Readonly<MeasurementResultV1> | null
  }>(),
  {
    sessionRunning: false,
    sessionStartDisabled: true,
    counterResetDisabled: false,
    latestResult: null,
  },
)

const emit = defineEmits<{
  reset: []
  'start-session': []
  'finish-session': []
  'reset-dialog-open-change': [open: boolean]
}>()

const resetButton = ref<HTMLButtonElement | null>(null)
const resetDialog = ref<HTMLDialogElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const isResetConfirmationOpen = ref(false)
const latestResultPresentation = computed(() =>
  props.latestResult
    ? presentMeasurementResult(props.latestResult, { locale: locale.value as SupportedLocale })
    : null,
)
const sessionStatusMessage = computed(() => {
  if (props.sessionRunning) return t('measurement.running')
  if (props.latestResult?.endReason === 'page-hidden') {
    return t('measurement.autoFinish.pageHidden')
  }
  if (props.latestResult?.endReason === 'source-lost') {
    return t('measurement.autoFinish.sourceLost')
  }
  if (props.latestResult?.endReason === 'inference-failed') {
    return t('measurement.autoFinish.inferenceFailed')
  }
  return null
})

const saveState = computed(() => props.runningSaveState ?? props.resultSaveState)
const savedThrough = computed(() => {
  const state = saveState.value
  if (!state || state.savedThrough === null) return null
  return new Date(state.savedThrough).toLocaleString(locale.value, { timeZone: state.timeZone })
})

function handleSessionAction(): void {
  if (props.sessionRunning) {
    emit('finish-session')
  } else {
    emit('start-session')
  }
}

async function openResetConfirmation(): Promise<void> {
  isResetConfirmationOpen.value = true
  emit('reset-dialog-open-change', true)
  await nextTick()
  const dialog = resetDialog.value
  if (dialog && !dialog.open) {
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal()
      } catch {
        dialog.setAttribute('open', '')
      }
    } else {
      dialog.setAttribute('open', '')
    }
  }
  cancelButton.value?.focus({ preventScroll: true })
}

async function closeResetConfirmation(): Promise<void> {
  const dialog = resetDialog.value
  if (dialog?.open) {
    if (typeof dialog.close === 'function') {
      try {
        dialog.close()
      } catch {
        dialog.removeAttribute('open')
      }
    } else {
      dialog.removeAttribute('open')
    }
  }
  isResetConfirmationOpen.value = false
  emit('reset-dialog-open-change', false)
  await nextTick()
  resetButton.value?.focus({ preventScroll: true })
}

async function confirmReset(): Promise<void> {
  await closeResetConfirmation()
  emit('reset')
}
</script>

<template>
  <section class="counter-panel" aria-labelledby="counter-heading">
    <div class="counter-heading-row">
      <h2 id="counter-heading">{{ t('counter.heading') }}</h2>
      <div class="counter-heading-meta">
        <p class="direction-summary">
          {{ t('counter.direction') }}: {{ inDirection === 'A_TO_B' ? 'A → B' : 'B → A' }}
        </p>
        <p
          v-if="sessionStatusMessage"
          class="measurement-session-status"
          :class="{ 'measurement-session-status--running': sessionRunning }"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {{ sessionStatusMessage }}
        </p>
      </div>
    </div>

    <div class="counter-values">
      <div class="counter-card counter-card--in">
        <span>{{ t('counter.in') }}</span>
        <strong :style="{ '--digits': String(inCount).length }">{{ inCount }}</strong>
      </div>
      <div class="counter-card counter-card--out">
        <span>{{ t('counter.out') }}</span>
        <strong :style="{ '--digits': String(outCount).length }">{{ outCount }}</strong>
      </div>
    </div>

    <p class="counter-total">
      <span>{{ t('counter.total') }}</span>
      <strong :style="{ '--digits': String(total).length }">{{ total }}</strong>
    </p>

    <div class="counter-actions">
      <button
        type="button"
        class="measurement-session-button"
        :class="{ 'measurement-session-button--finish': sessionRunning }"
        :disabled="!sessionRunning && sessionStartDisabled"
        @click="handleSessionAction"
      >
        {{ sessionRunning ? t('measurement.finish') : t('measurement.start') }}
      </button>
      <button
        ref="resetButton"
        type="button"
        class="reset-button"
        :disabled="total === 0 || counterResetDisabled"
        @click="openResetConfirmation"
      >
        {{ t('counter.reset.title') }}
      </button>
      <p v-if="sessionRunning" class="measurement-lock-helper">
        {{ t('measurement.runningLock') }}
      </p>
    </div>

    <div v-if="saveState" class="measurement-save-status">
      <p
        :role="
          saveState.phase === 'failed' || saveState.phase === 'unavailable' ? 'alert' : undefined
        "
      >
        {{ t(`measurement.save.${saveState.phase}`) }}
        <span v-if="savedThrough">{{ t('measurement.save.through', { time: savedThrough }) }}</span>
        <span v-else-if="saveState.phase === 'failed'">{{ t('measurement.save.none') }}</span>
      </p>
      <p v-if="runningSaveState && resultSaveState && resultSaveState.phase !== 'saved'">
        {{
          t('measurement.save.previous', { status: t(`measurement.save.${resultSaveState.phase}`) })
        }}
      </p>
    </div>

    <section
      v-if="latestResultPresentation && !sessionRunning"
      class="measurement-result-review"
      aria-labelledby="latest-result-heading"
    >
      <h3 id="latest-result-heading">{{ t('measurement.result.latest') }}</h3>
      <p v-if="latestResult?.endReason === 'inference-failed'">
        {{ t('measurement.result.incompleteCounts') }}
      </p>
      <p class="measurement-result-counts">
        <span
          >{{ t('counter.in') }} <strong>{{ latestResultPresentation.inCount }}</strong></span
        >
        <span aria-hidden="true">/</span>
        <span
          >{{ t('counter.out') }} <strong>{{ latestResultPresentation.outCount }}</strong></span
        >
      </p>
      <dl class="measurement-result-details">
        <div class="measurement-result-started-at">
          <dt>{{ t('measurement.result.startedAt') }}</dt>
          <dd>{{ latestResultPresentation.startedAt }}</dd>
        </div>
        <div class="measurement-result-ended-at">
          <dt>{{ t('measurement.result.endedAt') }}</dt>
          <dd>{{ latestResultPresentation.endedAt }}</dd>
        </div>
        <div class="measurement-result-end-reason">
          <dt>{{ t('measurement.result.endReason') }}</dt>
          <dd>{{ t(latestResultPresentation.endReasonKey) }}</dd>
        </div>
        <div class="measurement-result-source-kind">
          <dt>{{ t('measurement.result.source') }}</dt>
          <dd>{{ t(latestResultPresentation.sourceKindKey) }}</dd>
        </div>
      </dl>
    </section>

    <dialog
      v-if="isResetConfirmationOpen"
      ref="resetDialog"
      aria-labelledby="reset-dialog-title"
      aria-describedby="reset-dialog-description"
      @cancel.prevent="closeResetConfirmation"
      @keydown.esc.stop.prevent="closeResetConfirmation"
    >
      <h3 id="reset-dialog-title">{{ t('counter.reset.title') }}</h3>
      <p id="reset-dialog-description">{{ t('counter.reset.description') }}</p>
      <div class="dialog-actions">
        <button ref="cancelButton" type="button" @click="closeResetConfirmation">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="confirm-reset-button" @click="confirmReset">
          {{ t('counter.reset.confirm') }}
        </button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.counter-panel {
  display: grid;
  gap: 1rem;
  padding: 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.75rem;
  background: #f8fafc;
}

.counter-heading-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.counter-heading-row h2,
.counter-heading-row p,
.counter-total {
  margin: 0;
}

.counter-heading-row h2 {
  font-size: 1.1rem;
}

.counter-heading-meta {
  display: grid;
  justify-items: end;
  gap: 0.35rem;
}

.direction-summary {
  color: #475569;
  font-size: 0.8rem;
  font-weight: 600;
}

.measurement-session-status {
  max-width: 24rem;
  color: #9a3412;
  font-size: 0.8rem;
  font-weight: 700;
  line-height: 1.4;
  text-align: right;
}

.measurement-session-status--running {
  padding: 0.2rem 0.55rem;
  border-radius: 999px;
  background: #dcfce7;
  color: #166534;
}

.counter-values {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
}

.counter-card {
  container-type: inline-size;
  display: grid;
  min-width: 0;
  padding: 0.875rem;
  border: 2px solid;
  border-radius: 0.75rem;
  background: #ffffff;
  text-align: center;
}

.counter-card--in {
  border-color: #16a34a;
}

.counter-card--out {
  border-color: #ea580c;
}

.counter-card span {
  font-size: 0.875rem;
  font-weight: 800;
  letter-spacing: 0.08em;
}

.counter-card strong {
  --preferred-size: clamp(2.5rem, 10vw, 4rem);
  /* Budget two thirds of an em per digit. Wrap very long counts at the size floor. */
  font-size: var(--preferred-size);
  font-size: clamp(1rem, 150cqi / var(--digits), var(--preferred-size));
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  line-height: 1.05;
}

.counter-total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  padding: 0 0.25rem;
  color: #334155;
  font-weight: 600;
}

.counter-total strong {
  color: #0f172a;
  font-size: 1.5rem;
}

.counter-actions,
.dialog-actions {
  display: grid;
  gap: 0.75rem;
}

.dialog-actions {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.counter-actions button {
  min-width: 0;
}

.measurement-session-button {
  border-color: #2563eb;
  background: #2563eb;
  color: #ffffff;
  font-weight: 700;
}

.measurement-session-button--finish {
  border-color: #b45309;
  background: #b45309;
}

.measurement-lock-helper {
  margin: 0;
  color: #475569;
  font-size: 0.8rem;
  line-height: 1.4;
}

.measurement-result-review {
  display: grid;
  gap: 0.6rem;
  padding-top: 0.875rem;
  border-top: 1px solid #cbd5e1;
}

.measurement-result-review h3,
.measurement-result-counts,
.measurement-result-details,
.measurement-result-details dd {
  margin: 0;
}

.measurement-result-review h3 {
  color: #334155;
  font-size: 0.95rem;
}

.measurement-result-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  color: #334155;
}

.measurement-result-counts strong {
  color: #0f172a;
}

.measurement-result-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem 1rem;
  font-size: 0.8rem;
}

.measurement-result-details div {
  display: flex;
  min-width: 0;
  justify-content: space-between;
  gap: 0.5rem;
}

.measurement-result-details dt {
  flex: none;
  color: #64748b;
  font-weight: 600;
}

.measurement-result-details dd {
  overflow-wrap: anywhere;
  color: #334155;
  text-align: right;
}

.reset-button,
.confirm-reset-button {
  color: #b91c1c;
}

dialog {
  width: min(100%, 25rem);
  margin: auto;
  padding: 1.25rem;
  border: 0;
  border-radius: 0.75rem;
  box-shadow: 0 1.25rem 3rem rgb(15 23 42 / 30%);
}

dialog::backdrop {
  background: rgb(15 23 42 / 65%);
}

dialog h3 {
  margin-bottom: 0.5rem;
}

dialog p {
  margin-bottom: 1.25rem;
}

@media (max-width: 420px) {
  .counter-heading-row {
    align-items: flex-start;
    flex-direction: column;
  }

  .counter-heading-meta {
    justify-items: start;
  }

  .measurement-session-status {
    text-align: left;
  }

  .counter-actions {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 959px) {
  .counter-panel {
    gap: 0.75rem;
    padding: 0.875rem;
  }
}

@media (max-width: 640px) {
  .counter-panel {
    padding: 0.75rem;
  }

  .counter-card {
    padding: 0.75rem;
  }
}

@media (orientation: landscape) and (max-height: 600px) and (max-width: 959px) {
  .counter-panel {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5rem;
    padding: 0.625rem;
  }

  .counter-heading-row,
  .counter-actions,
  .measurement-result-review {
    grid-column: 1 / -1;
  }

  .counter-values {
    display: contents;
  }

  .counter-card {
    padding: 0.5rem 0.25rem;
  }

  .counter-card strong {
    --preferred-size: clamp(1.75rem, 7vw, 2.5rem);
  }

  .counter-total {
    container-type: inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    place-content: center;
    justify-items: center;
    gap: 0.125rem;
    padding: 0.5rem 0.25rem;
    border-radius: 0.75rem;
    background: #ffffff;
    text-align: center;
  }

  .counter-total strong {
    font-size: clamp(1rem, 150cqi / var(--digits), 1.5rem);
    overflow-wrap: anywhere;
  }

  .counter-actions {
    justify-items: end;
  }

  .reset-button {
    min-width: 7rem;
  }
}
</style>
