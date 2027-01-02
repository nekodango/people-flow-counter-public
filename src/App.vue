<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'

import privacyNotice from '../PRIVACY.md'
import CameraControls from '@/components/CameraControls.vue'
import CameraView from '@/components/CameraView.vue'
import CounterPanel from '@/components/CounterPanel.vue'
import CountingLineControls from '@/components/CountingLineControls.vue'
import CountingLineOverlay from '@/components/CountingLineOverlay.vue'
import MeasurementHistory from '@/components/MeasurementHistory.vue'
import PoseOverlay from '@/components/PoseOverlay.vue'
import { useCameraZoom } from '@/composables/useCameraZoom'
import { useCamera } from '@/composables/useCamera'
import { useCountingLine, type CountingLineMessageCode } from '@/composables/useCountingLine'
import { useLineCrossing } from '@/composables/useLineCrossing'
import { useMeasurementSession } from '@/composables/useMeasurementSession'
import { usePeopleCounter } from '@/composables/usePeopleCounter'
import { usePoseDetection } from '@/composables/usePoseDetection'
import {
  getCameraErrorTranslationKey,
  getCountingLineMessageTranslationKey,
  getPoseErrorTranslationKey,
} from '@/presentation/runtimeMessagePresentation'
import { isSupportedLocale, syncDocumentLanguage } from '@/i18n'
import type { CameraFacingMode, CameraStatus } from '@/types/camera'
import type { PoseDetectorStatus } from '@/types/pose'
import type { PosePoint } from '@/types/pose'
import type { PoseQuality } from '@/types/posePerformance'
import type { MeasurementEndReason } from '@/types/measurement'
import type { VideoSource } from '@/types/videoSource'

const { t, locale } = useI18n({ useScope: 'global' })
const MeasurementQrTools =
  import.meta.env.MODE === 'autosave-test' && import.meta.env.VITE_MEASUREMENT_AUTOSAVE === 'true'
    ? defineAsyncComponent(() => import('@/components/MeasurementQrTools.vue'))
    : null
const preparingExport = ref(false)
const historyReading = ref(false)
const qrWriting = ref(false)
const qrCameraInUse = ref(false)
const privacyLanguages = computed(() =>
  locale.value === 'ja' ? (['ja', 'en'] as const) : (['en', 'ja'] as const),
)

const {
  stream,
  devices,
  selectedDeviceId,
  facingMode,
  status,
  error,
  isActive,
  isBusy,
  isMirrored,
  startCamera,
  stopCamera,
  switchDevice,
  switchFacingMode,
} = useCamera()

const {
  poses,
  status: poseStatus,
  error: poseError,
  inferenceFps,
  inferenceTimeMs,
  inferenceTimestamp,
  sourceWidth,
  sourceHeight,
  detectedCount,
  activeQuality,
  poseContinuityEpoch,
  isDetectionOptimizing,
  isDetectionReadyForInteraction,
  performancePhase,
  performanceStatistics,
  recommendedQuality,
  recommendationReason,
  downshiftReason,
  reconfigurationState,
  reconfigurationError,
  getStartedInferenceSequence,
  getPublishedInferenceSequence,
  setVideoElement,
} = usePoseDetection()

const {
  line,
  draftLine,
  editingMode,
  messageCode: lineMessageCode,
  beginEditing,
  beginDraft,
  updateDraft,
  finishDraft,
  confirmDraft,
  cancelDraft,
  cancelEditing,
} = useCountingLine()

const {
  debug: lineCrossingDebug,
  eventLog: lineCrossingEventLog,
  latestEvent: latestLineCrossingEvent,
  isPaused: isLineCrossingPaused,
  processPoses,
  pause: pauseLineCrossing,
  reset: resetLineCrossing,
  resume: resumeLineCrossing,
  setLine: setLineCrossingLine,
} = useLineCrossing({
  line: line.value,
  onAcceptedFrame: (events, timestamp) => recordCrossingEvents(events, timestamp),
  onReset: () => resetObservation(),
})

const {
  aToBCount,
  bToACount,
  inDirection,
  inCount,
  outCount,
  total,
  addEvents,
  reverseDirection,
  resetCounts,
} = usePeopleCounter()

const {
  historyEnabled,
  historyDeletionBlocked,
  state: measurementSessionState,
  isRunning: isMeasurementRunning,
  latestResult,
  runningSaveState,
  resultSaveState,
  start: startMeasurementSession,
  acceptsFrameTimestamp,
  resetObservation,
  recordCrossingEvents,
  finish: finishMeasurementSession,
} = useMeasurementSession({
  counter: {
    reset: resetCounts,
    addEvents,
    getRawCounts: () => ({ aToB: aToBCount.value, bToA: bToACount.value }),
  },
  resetLineCrossing,
})

const showSkeleton = ref(false)
const showDetectionOverlay = ref(true)
const debugEnabled = ref(false)
const cameraSettingsOpen = ref(true)
const deletingHistory = ref(false)
const resetDialogOpen = ref(false)
const cameraVideoWidth = ref(0)
const cameraVideoHeight = ref(0)
const cameraColumn = ref<HTMLElement | null>(null)
const countingLineControls = ref<InstanceType<typeof CountingLineControls> | null>(null)
let appUnmounting = false
let inferenceSequenceAtBoundary = -1

const cameraVideoSource = computed<VideoSource>(() => ({
  kind: 'camera',
  stream: stream.value,
}))

watch(
  locale,
  (nextLocale) => {
    if (isSupportedLocale(nextLocale)) syncDocumentLanguage(nextLocale)
  },
  { immediate: true },
)

const CAMERA_STATUS_KEYS: Record<CameraStatus, string> = {
  idle: 'camera.status.idle',
  requesting: 'camera.status.requesting',
  active: 'camera.status.active',
  switching: 'camera.status.switching',
  stopped: 'camera.status.stopped',
  error: 'camera.status.unavailable',
}

const statusLabel = computed(() => t(CAMERA_STATUS_KEYS[status.value]))

const POSE_STATUS_KEYS: Record<PoseDetectorStatus, string> = {
  idle: 'detection.status.waitingForCamera',
  loading: 'detection.status.loading',
  ready: 'detection.status.ready',
  running: 'detection.status.running',
  paused: 'detection.status.paused',
  error: 'detection.status.unavailable',
  disposed: 'detection.status.disposed',
}

const poseStatusLabel = computed(() => t(POSE_STATUS_KEYS[poseStatus.value]))
const cameraErrorMessage = computed(() =>
  error.value ? t(getCameraErrorTranslationKey(error.value.code)) : null,
)
const poseErrorMessage = computed(() =>
  poseError.value ? t(getPoseErrorTranslationKey(poseError.value.code)) : null,
)
const lineValidationError = computed(() =>
  lineMessageCode.value ? t(getCountingLineMessageTranslationKey(lineMessageCode.value)) : null,
)
const displayedInferenceFps = computed(() => inferenceFps.value.toFixed(1))
const displayedInferenceTime = computed(() => inferenceTimeMs.value.toFixed(1))
const QUALITY_LABELS: Record<PoseQuality, string> = {
  high: 'High (256)',
  reduced: 'Reduced (192)',
}
const displayedActiveQuality = computed(() => QUALITY_LABELS[activeQuality.value])
const displayedRecommendedQuality = computed(() => QUALITY_LABELS[recommendedQuality.value])
const formatPerformanceTime = (value: number | null): string =>
  value === null ? '—' : `${Math.round(value)} ms`
const overlaySourceWidth = computed(() => sourceWidth.value || cameraVideoWidth.value)
const overlaySourceHeight = computed(() => sourceHeight.value || cameraVideoHeight.value)
const isLineEditing = computed(() => editingMode.value !== 'inactive')
const showCameraControls = computed(() => status.value === 'active' || status.value === 'switching')
const cameraLocked = computed(
  () =>
    isBusy.value ||
    !isActive.value ||
    isMeasurementRunning.value ||
    qrCameraInUse.value ||
    reconfigurationState.value === 'reconfiguring' ||
    isDetectionOptimizing.value,
)
const zoomLocked = computed(
  () =>
    cameraLocked.value ||
    isLineEditing.value ||
    !isDetectionReadyForInteraction.value ||
    !!poseError.value,
)
const zoom = useCameraZoom({
  locked: () => zoomLocked.value,
  invalidate() {
    finishMeasurement('source-lost')
    if (isLineEditing.value) cancelLineEditing(false)
    // Detach the detector only. Keep the preview and its live track during the switch.
    setVideoElement(null)
    resetLineCrossing()
  },
  resume: setVideoElement,
})
const zoomDisplay = zoom.display
const viewUsable = zoom.usable
const confirmedLineEpoch = ref(0)
const directionEpoch = ref(0)
const needsLine = computed(() => confirmedLineEpoch.value !== zoom.epoch.value)
const needsDirection = computed(() => directionEpoch.value !== zoom.epoch.value)
const viewPrepared = computed(
  () =>
    viewUsable.value &&
    (zoom.epoch.value === 0 || (inferenceTimestamp.value !== null && poseError.value === null)),
)
function confirmDirection() {
  if (needsLine.value || zoomLocked.value || !viewPrepared.value || !zoom.check()) return
  directionEpoch.value = zoom.epoch.value
}

type DetectionPreparationStage = 'camera' | 'detection' | 'adjusting' | 'ready'
type DetectionNoticeKind = Exclude<DetectionPreparationStage, 'ready'> | 'optimization'
const DETECTION_NOTICE_KEYS: Record<
  DetectionNoticeKind,
  { primary: string; secondary: string | null }
> = {
  camera: { primary: 'detection.preparation.camera', secondary: null },
  detection: { primary: 'detection.preparation.detection', secondary: null },
  adjusting: { primary: 'detection.preparation.adjusting', secondary: null },
  optimization: {
    primary: 'detection.optimization.inProgress',
    secondary: 'detection.optimization.resuming',
  },
}
const hasUsableCameraVideo = computed(
  () => cameraVideoWidth.value > 0 && cameraVideoHeight.value > 0,
)
const detectionPreparationStage = computed<DetectionPreparationStage>(() => {
  if (poseError.value !== null || isDetectionReadyForInteraction.value) return 'ready'
  if ((!isActive.value && !isBusy.value) || status.value === 'error') return 'ready'
  if (!isActive.value || !hasUsableCameraVideo.value) return 'camera'
  if (
    isDetectionOptimizing.value ||
    reconfigurationState.value === 'failed' ||
    performancePhase.value !== 'warming'
  )
    return 'adjusting'
  return 'detection'
})
const detectionNoticeKind = computed<DetectionNoticeKind | null>(() => {
  if (!viewUsable.value) return null
  if (detectionPreparationStage.value !== 'ready') return detectionPreparationStage.value
  if (isDetectionReadyForInteraction.value && isDetectionOptimizing.value) return 'optimization'
  return null
})
const detectionNoticeMessage = computed(() => {
  if (!detectionNoticeKind.value) return null
  const keys = DETECTION_NOTICE_KEYS[detectionNoticeKind.value]
  return {
    primary: t(keys.primary),
    secondary: keys.secondary ? t(keys.secondary) : null,
  }
})
const isDetectionPreparing = computed(() => detectionPreparationStage.value !== 'ready')
const lineEditingGateReason = computed<'preparing' | 'optimizing' | null>(() => {
  if (isDetectionPreparing.value) return 'preparing'
  if (isDetectionReadyForInteraction.value && isDetectionOptimizing.value) return 'optimizing'
  return null
})
const canEditLine = computed(
  () =>
    !isMeasurementRunning.value &&
    !qrCameraInUse.value &&
    viewPrepared.value &&
    isActive.value &&
    !isBusy.value &&
    isDetectionReadyForInteraction.value &&
    !isDetectionOptimizing.value &&
    overlaySourceWidth.value > 0 &&
    overlaySourceHeight.value > 0,
)
const hasValidConfirmedLine = computed(() => {
  const points = [line.value.p1, line.value.p2]
  const coordinatesAreNormalized = points.every(
    (point) =>
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      point.x >= 0 &&
      point.x <= 1 &&
      point.y >= 0 &&
      point.y <= 1,
  )
  return (
    coordinatesAreNormalized &&
    (line.value.p1.x !== line.value.p2.x || line.value.p1.y !== line.value.p2.y)
  )
})
const canStartMeasurement = computed(
  () =>
    viewPrepared.value &&
    !needsLine.value &&
    !needsDirection.value &&
    !deletingHistory.value &&
    !qrCameraInUse.value &&
    !qrWriting.value &&
    !preparingExport.value &&
    measurementSessionState.value.status === 'idle' &&
    isActive.value &&
    !isBusy.value &&
    overlaySourceWidth.value > 0 &&
    overlaySourceHeight.value > 0 &&
    poseError.value === null &&
    isDetectionReadyForInteraction.value &&
    !isDetectionOptimizing.value &&
    !isLineEditing.value &&
    hasValidConfirmedLine.value,
)

watch(
  poseError,
  (failure) => {
    if (failure?.code === 'inference-failed') finishMeasurement('inference-failed')
  },
  { flush: 'sync' },
)

// Stream変更ではCamera／Pose／Line Crossingだけをresetし、利用者のCounterは維持する。
watch(
  stream,
  (nextStream, previousStream) => {
    const finishedForSourceLoss =
      !appUnmounting && previousStream !== null && nextStream === null && isMeasurementRunning.value
    if (finishedForSourceLoss) finishMeasurement('source-lost')
    if (isLineEditing.value) cancelLineEditing(false)
    zoom.detach()
    setVideoElement(null)
    if (!finishedForSourceLoss) resetLineCrossing()
  },
  { flush: 'sync' },
)

// Quality変更後は新しいTracking IDを旧Side stateへ接続せず、Counterと確定線は維持する。
watch(poseContinuityEpoch, () => resetLineCrossing(), { flush: 'sync' })

watch(
  [poses, sourceWidth, sourceHeight, inferenceTimestamp],
  ([nextPoses, nextSourceWidth, nextSourceHeight, nextInferenceTimestamp]) => {
    if (nextInferenceTimestamp === null) {
      if (nextSourceWidth <= 0 || nextSourceHeight <= 0) resetLineCrossing()
      return
    }
    if (!zoom.check() || needsLine.value || needsDirection.value) return
    if (!acceptsFrameTimestamp(nextInferenceTimestamp)) return
    if (getPublishedInferenceSequence() <= inferenceSequenceAtBoundary) return
    processPoses(nextPoses, nextSourceWidth, nextSourceHeight, nextInferenceTimestamp)
  },
  { flush: 'post' },
)

let previousSourceWidth = 0
let previousSourceHeight = 0
watch(
  [overlaySourceWidth, overlaySourceHeight],
  ([nextWidth, nextHeight]) => {
    const sourceChanged =
      previousSourceWidth > 0 &&
      previousSourceHeight > 0 &&
      nextWidth > 0 &&
      nextHeight > 0 &&
      (nextWidth !== previousSourceWidth || nextHeight !== previousSourceHeight)

    previousSourceWidth = nextWidth
    previousSourceHeight = nextHeight
    if (sourceChanged && isLineEditing.value) cancelLineEditing(false)
  },
  { flush: 'sync' },
)

function handleCounterReset(): void {
  if (isMeasurementRunning.value) return
  resetCounts()
  // Reset前から進行中のTransitionを新しい集計へ持ち越さない。
  resetLineCrossing()
}

function handleLocaleChange(event: Event): void {
  const target = event.currentTarget
  if (!(target instanceof HTMLSelectElement) || !isSupportedLocale(target.value)) return
  locale.value = target.value
}

function startMeasurement(): void {
  if (!canStartMeasurement.value || !zoom.check()) return
  startMeasurementSession({
    sourceKind: 'camera',
    directionMapping: { inDirection: inDirection.value },
    countingLine: {
      start: { x: line.value.p1.x, y: line.value.p1.y },
      end: { x: line.value.p2.x, y: line.value.p2.y },
    },
  })
  inferenceSequenceAtBoundary = getStartedInferenceSequence()
}

function finishMeasurement(reason: MeasurementEndReason): void {
  if (!isMeasurementRunning.value) return
  finishMeasurementSession(reason)
  inferenceSequenceAtBoundary = getStartedInferenceSequence()
}

function handleDirectionReverse(): void {
  if (isMeasurementRunning.value) return
  reverseDirection()
  if (zoom.epoch.value) directionEpoch.value = -1
}

function beginLineEditing(): void {
  if (!canEditLine.value || isLineEditing.value || !zoom.check()) return
  // pauseを先に同期実行し、すでにqueueされたPose watcherもdomainへ到達させない。
  pauseLineCrossing()
  beginEditing()
  void focusAndRevealLineEditor()
}

function waitForLayoutFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve())
    } else {
      resolve()
    }
  })
}

function getVisibleViewport(): { top: number; bottom: number } {
  const visualViewport = window.visualViewport
  const top = visualViewport?.offsetTop ?? 0
  const height = visualViewport?.height ?? window.innerHeight
  return { top, bottom: top + height }
}

function isWithinViewport(element: HTMLElement, margin = 12): boolean {
  const rect = element.getBoundingClientRect()
  const viewport = getVisibleViewport()
  return rect.top >= viewport.top + margin && rect.bottom <= viewport.bottom - margin
}

function revealNearest(element: HTMLElement | null): void {
  if (!element || isWithinViewport(element)) return
  element.scrollIntoView?.({ block: 'nearest', behavior: 'auto' })
}

async function focusAndRevealLineEditor(): Promise<void> {
  await nextTick()
  await waitForLayoutFrame()

  const editor = countingLineControls.value?.focusEditor() ?? null
  const camera = cameraColumn.value
  if (!editor || !camera) return

  const cameraRect = camera.getBoundingClientRect()
  const editorRect = editor.getBoundingClientRect()
  const viewport = getVisibleViewport()
  const margin = 12
  const groupTop = Math.min(cameraRect.top, editorRect.top)
  const groupBottom = Math.max(cameraRect.bottom, editorRect.bottom)

  if (groupTop >= viewport.top + margin && groupBottom <= viewport.bottom - margin) return

  const groupHeight = groupBottom - groupTop
  const viewportHeight = viewport.bottom - viewport.top - margin * 2
  const scrollTarget =
    groupHeight <= viewportHeight && groupTop < viewport.top + margin ? camera : editor
  scrollTarget.scrollIntoView?.({ block: 'nearest', behavior: 'auto' })
}

async function restoreLineSettingFocus(): Promise<void> {
  await nextTick()
  const settingButton = countingLineControls.value?.focusSettingButton() ?? null
  revealNearest(settingButton)
}

function handleDraftStart(point: PosePoint): void {
  beginDraft(point)
}

function handleDraftUpdate(point: PosePoint): void {
  updateDraft(point)
}

function handleDraftFinish(point: PosePoint): void {
  finishDraft(point, overlaySourceWidth.value, overlaySourceHeight.value)
}

function handleDraftCancel(messageCode?: CountingLineMessageCode): void {
  cancelDraft(messageCode ?? null)
}

function confirmLineEditing(): void {
  if (!isLineEditing.value || !zoom.check()) return
  const confirmedLine = confirmDraft(overlaySourceWidth.value, overlaySourceHeight.value)
  if (!confirmedLine) return

  confirmedLineEpoch.value = zoom.epoch.value
  if (zoom.epoch.value) directionEpoch.value = -1
  setLineCrossingLine(confirmedLine)
  resumeLineCrossing()
  void restoreLineSettingFocus()
}

function cancelLineEditing(restoreFocus = true): void {
  if (!isLineEditing.value) return
  cancelEditing()
  resumeLineCrossing()

  if (restoreFocus) void restoreLineSettingFocus()
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (
    event.key !== 'Escape' ||
    event.defaultPrevented ||
    resetDialogOpen.value ||
    !isLineEditing.value
  )
    return
  event.preventDefault()
  cancelLineEditing()
}

function handleDebugToggle(event: Event): void {
  const target = event.currentTarget
  if (target instanceof HTMLDetailsElement) debugEnabled.value = target.open
}

function handleVideoChange(video: HTMLVideoElement | null): void {
  cameraVideoWidth.value = video?.videoWidth ?? 0
  cameraVideoHeight.value = video?.videoHeight ?? 0
  if (!video || !stream.value) {
    zoom.detach()
    setVideoElement(null)
    return
  }
  zoom.attach(stream.value, video)
}

function handleStartCamera(): void {
  if (qrCameraInUse.value || qrWriting.value || preparingExport.value) return
  cameraSettingsOpen.value = true
  void startCamera()
}

function handleDeviceChange(deviceId: string): void {
  if (cameraLocked.value || !viewUsable.value) return
  cancelLineEditing(false)
  void switchDevice(deviceId)
}

function handleFacingModeChange(nextFacingMode: CameraFacingMode): void {
  if (cameraLocked.value || !viewUsable.value) return
  cancelLineEditing(false)
  void switchFacingMode(nextFacingMode)
}

function handleStopCamera(): void {
  if (isMeasurementRunning.value) return
  cancelLineEditing(false)
  stopCamera()
}

function handleVisibilityChange(): void {
  zoom.handleVisibilityChange()
  if (!document.hidden) return
  finishMeasurement('page-hidden')
  if (isBusy.value) stopCamera()
}

function handlePageHide(): void {
  finishMeasurement('page-hidden')
  if (isActive.value || isBusy.value) stopCamera()
}

function handlePointerUpCompatibility(): void {
  // iPad Safari / WebKitでtouch drag後の次tapが失われる問題を避けるための意図的なno-op。
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown)
  window.addEventListener('pagehide', handlePageHide)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  document.addEventListener('pointerup', handlePointerUpCompatibility, {
    capture: true,
    passive: true,
  })
})

onBeforeUnmount(() => {
  appUnmounting = true
  window.removeEventListener('keydown', handleGlobalKeydown)
  window.removeEventListener('pagehide', handlePageHide)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  document.removeEventListener('pointerup', handlePointerUpCompatibility, true)
})
</script>

<template>
  <main class="app-shell">
    <header class="app-header">
      <div class="app-title-block">
        <p class="release-label">
          Online Beta
          <a id="privacy-link" href="#privacy">{{ t('privacy.label') }}</a>
        </p>
        <h1>People Flow Counter</h1>
      </div>
      <label class="locale-selector">
        <span>{{ t('locale.label') }}</span>
        <select :value="locale" @change="handleLocaleChange">
          <option value="ja">{{ t('locale.names.ja') }}</option>
          <option value="en">{{ t('locale.names.en') }}</option>
        </select>
      </label>
    </header>

    <section id="privacy" tabindex="-1" :aria-label="t('privacy.label')">
      <a href="#privacy-link">{{ t('privacy.close') }}</a>
      <article
        v-for="language in privacyLanguages"
        :id="language === 'ja' ? '日本語' : undefined"
        :key="language"
        :lang="language"
        :tabindex="language === 'ja' ? -1 : undefined"
        v-html="privacyNotice[language]"
      ></article>
    </section>

    <section class="camera-panel" aria-labelledby="camera-heading">
      <div class="section-heading">
        <h2 id="camera-heading">{{ t('camera.heading') }}</h2>
        <p class="camera-status" :class="{ 'camera-status--active': isActive }" role="status">
          <span class="status-indicator" aria-hidden="true"></span>
          {{ statusLabel }}
        </p>
      </div>

      <div
        class="workspace-grid"
        :class="{
          'workspace-grid--without-primary': !showCameraControls && !isLineEditing,
        }"
      >
        <div ref="cameraColumn" class="camera-column">
          <CameraView
            :source="cameraVideoSource"
            :mirrored="isMirrored"
            @video-change="handleVideoChange"
          >
            <template #empty>
              <div class="camera-empty-state">
                <p>{{ statusLabel }}</p>
                <button
                  v-if="status !== 'switching'"
                  type="button"
                  class="camera-start-button"
                  :disabled="isBusy || isActive || qrCameraInUse || qrWriting || preparingExport"
                  @click="handleStartCamera"
                >
                  {{ t('camera.start') }}
                </button>
              </div>
            </template>
            <template #overlay>
              <CountingLineOverlay
                :line="line"
                :hide-confirmed="needsLine"
                :draft-line="draftLine"
                :editing-mode="editingMode"
                :source-width="overlaySourceWidth"
                :source-height="overlaySourceHeight"
                :mirrored="isMirrored"
                :in-direction="inDirection"
                @draft-start="handleDraftStart"
                @draft-update="handleDraftUpdate"
                @draft-finish="handleDraftFinish"
                @draft-cancel="handleDraftCancel"
              />
              <PoseOverlay
                :poses="poses"
                :source-width="sourceWidth"
                :source-height="sourceHeight"
                :mirrored="isMirrored"
                :show-detection-overlay="showDetectionOverlay"
                :show-debug-overlay="debugEnabled"
                :show-skeleton="showSkeleton"
                :line-crossing-debug="lineCrossingDebug"
              />
              <div
                v-if="detectionNoticeMessage"
                class="detection-optimization-notice"
                role="status"
                aria-live="polite"
                aria-atomic="true"
                style="pointer-events: none"
              >
                <span class="detection-status-spinner" aria-hidden="true"></span>
                <span class="detection-status-message">
                  <strong>{{ detectionNoticeMessage.primary }}</strong>
                  <span v-if="detectionNoticeMessage.secondary">
                    {{ detectionNoticeMessage.secondary }}
                  </span>
                </span>
              </div>
            </template>
          </CameraView>

          <p v-if="error" class="error-message" role="alert">
            {{ cameraErrorMessage }}
          </p>
        </div>

        <div v-if="showCameraControls || poseError" class="model-notice">
          <span class="model-notice-size" aria-hidden="true">
            {{ t('detection.error.modelLoadFailed') }}
          </span>
          <span class="model-notice-size" aria-hidden="true">
            {{ t('detection.error.backendUnavailable') }}
          </span>
          <span class="model-notice-size" aria-hidden="true">
            {{ t('detection.error.inferenceFailed') }}
          </span>
          <p v-if="poseError" class="error-message pose-error" role="alert">
            {{ poseErrorMessage }}
          </p>
        </div>

        <CameraControls
          v-if="showCameraControls && !isLineEditing"
          class="primary-operation"
          :detection-error="!!poseError"
          :devices="devices"
          :selected-device-id="selectedDeviceId"
          :facing-mode="facingMode"
          :show-detection-overlay="showDetectionOverlay"
          :camera-settings-open="cameraSettingsOpen"
          :controls-disabled="cameraLocked || !viewUsable"
          :zoom="zoomDisplay"
          :zoom-disabled="zoomLocked"
          :needs-line="needsLine"
          :needs-direction="needsDirection && !needsLine && !isLineEditing"
          @zoom-change="zoom.change"
          @verify-normal="zoom.verifyNormal"
          @confirm-direction="confirmDirection"
          :stop-disabled="isMeasurementRunning || (!isActive && !isBusy)"
          @device-change="handleDeviceChange"
          @facing-mode-change="handleFacingModeChange"
          @detection-overlay-change="showDetectionOverlay = $event"
          @settings-open-change="cameraSettingsOpen = $event"
          @stop="handleStopCamera"
        />

        <CountingLineControls
          v-else-if="isLineEditing"
          ref="countingLineControls"
          class="primary-operation"
          :editing-mode="editingMode"
          :can-edit-line="canEditLine"
          :line-editing-gate-reason="lineEditingGateReason"
          :configuration-locked="isMeasurementRunning"
          :count-paused="isLineCrossingPaused"
          :validation-error="lineValidationError"
          @begin="beginLineEditing"
          @reverse="handleDirectionReverse"
          @confirm="confirmLineEditing"
          @cancel="cancelLineEditing()"
        />

        <CounterPanel
          class="counter-region"
          :in-count="inCount"
          :out-count="outCount"
          :total="total"
          :in-direction="inDirection"
          :session-running="isMeasurementRunning"
          :session-start-disabled="!canStartMeasurement"
          :counter-reset-disabled="isMeasurementRunning"
          :latest-result="latestResult"
          :running-save-state="runningSaveState"
          :result-save-state="resultSaveState"
          @start-session="startMeasurement"
          @finish-session="finishMeasurement('user-finish')"
          @reset="handleCounterReset"
          @reset-dialog-open-change="resetDialogOpen = $event"
        />

        <CountingLineControls
          v-if="!isLineEditing"
          ref="countingLineControls"
          class="secondary-operation"
          :editing-mode="editingMode"
          :can-edit-line="canEditLine"
          :line-editing-gate-reason="lineEditingGateReason"
          :configuration-locked="isMeasurementRunning"
          :count-paused="isLineCrossingPaused"
          :validation-error="lineValidationError"
          @begin="beginLineEditing"
          @reverse="handleDirectionReverse"
          @confirm="confirmLineEditing"
          @cancel="cancelLineEditing()"
        />

        <CameraControls
          v-if="showCameraControls && isLineEditing"
          class="secondary-operation"
          :detection-error="!!poseError"
          :devices="devices"
          :selected-device-id="selectedDeviceId"
          :facing-mode="facingMode"
          :show-detection-overlay="showDetectionOverlay"
          :camera-settings-open="cameraSettingsOpen"
          :controls-disabled="cameraLocked || !viewUsable"
          :zoom="zoomDisplay"
          :zoom-disabled="zoomLocked"
          :needs-line="needsLine"
          :needs-direction="needsDirection && !needsLine && !isLineEditing"
          @zoom-change="zoom.change"
          @verify-normal="zoom.verifyNormal"
          @confirm-direction="confirmDirection"
          :stop-disabled="isMeasurementRunning || (!isActive && !isBusy)"
          @device-change="handleDeviceChange"
          @facing-mode-change="handleFacingModeChange"
          @detection-overlay-change="showDetectionOverlay = $event"
          @settings-open-change="cameraSettingsOpen = $event"
          @stop="handleStopCamera"
        />
      </div>

      <details class="debug-details" @toggle="handleDebugToggle">
        <summary>{{ t('debug.disclosure') }}</summary>

        <section v-if="debugEnabled" class="pose-status-panel" aria-labelledby="pose-heading">
          <div class="pose-status-heading">
            <h3 id="pose-heading">Pose Detector</h3>
            <div class="detector-status">
              <span v-for="key in POSE_STATUS_KEYS" :key="key" aria-hidden="true">{{
                t(key)
              }}</span>
              <p role="status">{{ poseStatusLabel }}</p>
            </div>
          </div>

          <dl class="pose-metrics">
            <div>
              <dt>{{ t('debug.detectedPeople') }}</dt>
              <dd>{{ detectedCount }}</dd>
            </div>
          </dl>

          <section class="performance-diagnostics" aria-labelledby="performance-heading">
            <h3 id="performance-heading">Adaptive Performance</h3>
            <dl class="pose-metrics performance-summary">
              <div>
                <dt>Active Quality</dt>
                <dd>{{ displayedActiveQuality }}</dd>
              </div>
              <div>
                <dt>Performance Phase</dt>
                <dd>{{ performancePhase }}</dd>
              </div>
              <div>
                <dt>Inference FPS</dt>
                <dd>{{ displayedInferenceFps }}</dd>
              </div>
              <div>
                <dt>Rolling Median Inference Time</dt>
                <dd>
                  {{ formatPerformanceTime(performanceStatistics.medianInferenceDurationMs) }}
                </dd>
              </div>
              <div>
                <dt>Rolling Median Inference Gap</dt>
                <dd>{{ formatPerformanceTime(performanceStatistics.medianInferenceGapMs) }}</dd>
              </div>
              <div>
                <dt>P90 Inference Gap</dt>
                <dd>{{ formatPerformanceTime(performanceStatistics.p90InferenceGapMs) }}</dd>
              </div>
              <div v-if="downshiftReason">
                <dt>Downshift Reason</dt>
                <dd>{{ downshiftReason }}</dd>
              </div>
              <div>
                <dt>Reconfiguration State</dt>
                <dd>{{ reconfigurationState }}</dd>
              </div>
              <div v-if="reconfigurationError">
                <dt>Reconfiguration Error</dt>
                <dd>{{ reconfigurationError }}</dd>
              </div>
            </dl>

            <details class="performance-diagnostic-details">
              <summary>Detailed performance diagnostics</summary>
              <dl class="pose-metrics">
                <div>
                  <dt>Inference Time</dt>
                  <dd>{{ displayedInferenceTime }} ms</dd>
                </div>
                <div>
                  <dt>Valid Samples</dt>
                  <dd>{{ performanceStatistics.validSampleCount }}</dd>
                </div>
                <div>
                  <dt>Detection Ready</dt>
                  <dd>{{ isDetectionReadyForInteraction ? 'yes' : 'no' }}</dd>
                </div>
                <div>
                  <dt>Gap &gt;400ms Count</dt>
                  <dd>{{ performanceStatistics.gapsOver400Ms }}</dd>
                </div>
                <div>
                  <dt>Gap &gt;500ms Count</dt>
                  <dd>{{ performanceStatistics.gapsOver500Ms }}</dd>
                </div>
                <template v-if="activeQuality === 'high'">
                  <div>
                    <dt>Recommended Quality</dt>
                    <dd>{{ displayedRecommendedQuality }}</dd>
                  </div>
                  <div>
                    <dt>Recommendation Reason</dt>
                    <dd>{{ recommendationReason }}</dd>
                  </div>
                </template>
              </dl>
            </details>
          </section>

          <label class="skeleton-toggle">
            <input v-model="showSkeleton" type="checkbox" />
            <span>{{ t('debug.skeleton') }}</span>
          </label>

          <div class="raw-counter-values">
            <span>A_TO_B: {{ aToBCount }}</span>
            <span>B_TO_A: {{ bToACount }}</span>
            <span>
              Line Crossing:
              {{ isLineCrossingPaused ? t('debug.stopped') : t('debug.running') }}
            </span>
          </div>

          <section class="event-log" aria-labelledby="event-log-heading">
            <div class="pose-status-heading">
              <h3 id="event-log-heading">Line Crossing Event Log</h3>
              <p v-if="latestLineCrossingEvent">
                {{ t('debug.latest') }}: {{ latestLineCrossingEvent.direction }} / ID
                {{ latestLineCrossingEvent.trackingId }}
              </p>
            </div>
            <p v-if="lineCrossingEventLog.length === 0">{{ t('debug.noEvents') }}</p>
            <ol v-else class="crossing-event-log">
              <li
                v-for="event in lineCrossingEventLog"
                :key="`${event.trackingId}-${event.timestamp}`"
              >
                {{ event.direction }} / ID {{ event.trackingId }} /
                {{ event.timestamp.toFixed(0) }} ms
              </li>
            </ol>
          </section>
        </section>
      </details>
    </section>

    <MeasurementQrTools
      v-if="MeasurementQrTools"
      @writing="qrWriting = $event"
      @preparing="preparingExport = $event"
      :history-reading="historyReading"
      :blocked="historyDeletionBlocked || isBusy || isActive || deletingHistory"
      @camera-use="qrCameraInUse = $event"
    />
    <MeasurementHistory
      v-if="historyEnabled"
      :deletion-blocked="historyDeletionBlocked || qrWriting || preparingExport"
      :read-blocked="preparingExport"
      @reading="historyReading = $event"
      @deleting="deletingHistory = $event"
    />
  </main>
</template>

<style>
:root {
  color: #1f2937;
  background: #f1f5f9;
  font-family:
    Inter,
    ui-sans-serif,
    system-ui,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    sans-serif;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
}

* {
  box-sizing: border-box;
}

body {
  min-width: 320px;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0;
}

button,
select,
summary,
input {
  font: inherit;
}

button,
select {
  min-height: 44px;
}

button {
  min-width: 8rem;
  padding: 0.65rem 1rem;
  border: 1px solid #94a3b8;
  border-radius: 0.5rem;
  background: #ffffff;
  color: #1f2937;
  cursor: pointer;
}

button:hover:not(:disabled) {
  border-color: #2563eb;
}

button:focus-visible,
select:focus-visible,
summary:focus-visible,
input:focus-visible {
  outline: 3px solid #60a5fa;
  outline-offset: 2px;
}

button:disabled,
select:disabled,
fieldset:disabled button {
  cursor: not-allowed;
  opacity: 0.55;
}

button.selected {
  border-color: #2563eb;
  background: #dbeafe;
  color: #1d4ed8;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    scroll-behavior: auto !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

.app-shell {
  width: min(100%, 92rem);
  margin: 0 auto;
  padding-top: max(2rem, env(safe-area-inset-top));
  padding-right: max(2rem, env(safe-area-inset-right));
  padding-bottom: max(2rem, env(safe-area-inset-bottom));
  padding-left: max(2rem, env(safe-area-inset-left));
}

.app-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.5rem;
  flex-wrap: wrap;
}

.app-title-block {
  min-width: 0;
}

.locale-selector {
  display: grid;
  min-width: 8.5rem;
  gap: 0.25rem;
  font-size: 0.8rem;
  font-weight: 700;
}

.locale-selector select {
  max-width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid #94a3b8;
  border-radius: 0.5rem;
  background: #ffffff;
  color: #1f2937;
}

.release-label {
  margin: 0 0 0.5rem;
  color: #2563eb;
  font-size: 0.875rem;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.release-label a,
#privacy a {
  color: #1d4ed8;
}

.release-label a {
  margin-inline-start: 0.5rem;
  font-weight: 500;
  letter-spacing: normal;
}

#privacy:not(:target):not(:has(:target)) {
  display: none;
}

#privacy {
  margin-bottom: 1rem;
  padding: 1rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.875rem;
  background: #ffffff;
}

#privacy article {
  max-width: 72ch;
  margin-block-start: 1.25rem;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

#privacy article + article {
  margin-block-start: 2rem;
  padding-block-start: 1.5rem;
  border-top: 1px solid #cbd5e1;
}

#privacy h2,
#privacy h3 {
  margin-block: 1.5rem 0.5rem;
  line-height: 1.35;
}

#privacy article > :first-child {
  margin-block-start: 0;
}

#privacy p,
#privacy ul {
  margin-block: 0.75rem;
}

#privacy ul {
  padding-inline-start: 1.5rem;
}

h1,
h2,
h3,
p {
  margin-top: 0;
}

h1 {
  margin-bottom: 0;
  font-size: clamp(1.8rem, 5vw, 3rem);
  line-height: 1.2;
}

.camera-panel {
  container: camera-panel / inline-size;
  padding: 1.25rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.875rem;
  background: #ffffff;
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1rem;
}

.section-heading h2,
.camera-status {
  margin-bottom: 0;
}

.camera-status {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  color: #475569;
  font-size: 0.9rem;
}

.status-indicator {
  width: 0.75rem;
  height: 0.75rem;
  border-radius: 50%;
  background: #94a3b8;
}

.camera-status--active {
  color: #047857;
  font-weight: 700;
}

.camera-status--active .status-indicator {
  background: #10b981;
}

.workspace-grid {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(18rem, 0.8fr);
  grid-template-areas:
    'camera primary'
    'camera counter'
    'camera secondary';
  gap: 1.25rem;
  align-items: start;
}

.workspace-grid--without-primary {
  grid-template-areas:
    'camera counter'
    'camera secondary';
}

.camera-column,
.primary-operation,
.counter-region,
.secondary-operation {
  min-width: 0;
}

.camera-column {
  grid-area: camera;
}

.primary-operation {
  grid-area: primary;
}

.counter-region {
  grid-area: counter;
}

.secondary-operation {
  grid-area: secondary;
}

.camera-empty-state {
  grid-area: 1 / 1;
  z-index: 3;
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
  justify-items: center;
  gap: 1rem;
  padding: 1rem;
  color: #d1d5db;
  text-align: center;
}

.camera-empty-state p {
  margin: 0;
}

.camera-start-button {
  min-width: min(8rem, 100%);
  max-width: 100%;
  scroll-margin-block: 0.75rem;
  border-color: #60a5fa;
  background: #2563eb;
  color: #ffffff;
}

.detection-optimization-notice {
  position: absolute;
  z-index: 3;
  right: 0.75rem;
  bottom: 0.75rem;
  display: flex;
  align-items: flex-start;
  max-width: min(22rem, calc(100% - 1.5rem));
  gap: 0.5rem;
  padding: 0.625rem 0.75rem;
  border: 1px solid rgb(147 197 253 / 70%);
  border-radius: 0.625rem;
  background: rgb(15 23 42 / 88%);
  color: #f8fafc;
  font-size: 0.8rem;
  line-height: 1.35;
  pointer-events: none;
}

.detection-status-spinner {
  box-sizing: border-box;
  flex: 0 0 auto;
  width: 1.05rem;
  height: 1.05rem;
  margin-top: 0.05rem;
  border: 2px solid rgb(203 213 225 / 45%);
  border-top-color: #bfdbfe;
  border-radius: 50%;
  animation: detection-status-spin 0.9s linear infinite;
}

.detection-status-message {
  display: grid;
  min-width: 0;
  gap: 0.125rem;
  overflow-wrap: anywhere;
}

.detection-optimization-notice::before,
.detection-optimization-notice::after {
  pointer-events: none;
}

.detection-status-message > span {
  color: #cbd5e1;
}

@keyframes detection-status-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .detection-status-spinner {
    animation: none;
  }
}

.error-message {
  margin: 1rem 0 0;
  padding: 0.75rem 1rem;
  border: 1px solid #fca5a5;
  border-radius: 0.5rem;
  background: #fef2f2;
  color: #b91c1c;
}

/* Keep the alert before the controls in reading order, but never insert a row
   above a button while the user is pressing it. */
.workspace-grid > .model-notice {
  order: 1;
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}

/* Keep downstream targets still through load, warm-up and failure. The tallest
   localized message sets the row height at the current width and text size. */
.model-notice,
.detector-status {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.model-notice > *,
.detector-status > * {
  grid-area: 1 / 1;
}

.model-notice > * {
  margin: 0;
  padding: 0.25rem 0.5rem;
  border: 1px solid transparent;
}

.model-notice .pose-error {
  border-color: #fca5a5;
}

.model-notice-size,
.detector-status > span {
  visibility: hidden;
}

.detector-status {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
  font-size: 0.875rem;
}

/* Use the reserved row for the existing preparation hint. Keep its DOM
   association with the line button and replace it in place on failure. */
.workspace-grid .line-setting-gate-description {
  order: 1;
}

.workspace-grid:has(.model-notice) .line-setting-gate-description {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  padding: 0.25rem 0.5rem;
  text-align: center;
}

.debug-details {
  margin-top: 1.25rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.75rem;
  background: #f8fafc;
}

.debug-details summary {
  min-height: 44px;
  padding: 0.75rem 1rem;
  font-weight: 700;
  cursor: pointer;
}

.pose-status-panel {
  display: grid;
  gap: 1rem;
  padding: 0 1rem 1rem;
}

.pose-status-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}

.pose-status-heading h3,
.pose-status-heading p,
.pose-metrics,
.pose-metrics dd {
  margin: 0;
}

.pose-status-heading p {
  color: #475569;
  font-size: 0.875rem;
}

.performance-diagnostics {
  display: grid;
  gap: 0.75rem;
}

.performance-diagnostics h3 {
  margin: 0;
  font-size: 1rem;
}

.performance-diagnostic-details {
  border: 1px solid #cbd5e1;
  border-radius: 0.5rem;
  background: #f8fafc;
}

.performance-diagnostic-details summary {
  min-height: 44px;
  padding: 0.625rem 0.75rem;
  font-size: 0.875rem;
  font-weight: 700;
  cursor: pointer;
}

.performance-diagnostic-details .pose-metrics {
  padding: 0 0.75rem 0.75rem;
}

.pose-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.75rem;
}

.pose-metrics div {
  min-width: 0;
  padding: 0.75rem;
  border-radius: 0.5rem;
  background: #ffffff;
}

.pose-metrics dt {
  color: #64748b;
  font-size: 0.75rem;
}

.pose-metrics dd {
  margin-top: 0.25rem;
  font-size: 1.1rem;
  font-weight: 700;
}

.skeleton-toggle {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  min-height: 44px;
  gap: 0.625rem;
  font-weight: 600;
  cursor: pointer;
}

.skeleton-toggle input {
  width: 1.25rem;
  height: 1.25rem;
}

.raw-counter-values {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  color: #475569;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.85rem;
}

.event-log {
  display: grid;
  gap: 0.75rem;
  padding-top: 1rem;
  border-top: 1px solid #cbd5e1;
}

.event-log > p,
.crossing-event-log {
  margin: 0;
}

.crossing-event-log {
  display: grid;
  gap: 0.25rem;
  padding-left: 1.5rem;
  color: #475569;
  font-size: 0.875rem;
}

@media (max-width: 959px) {
  .app-shell {
    padding-top: max(1rem, env(safe-area-inset-top));
    padding-right: max(1rem, env(safe-area-inset-right));
    padding-bottom: max(1rem, env(safe-area-inset-bottom));
    padding-left: max(1rem, env(safe-area-inset-left));
  }

  .app-header {
    margin-bottom: 1rem;
  }

  .camera-panel {
    padding: 1rem;
  }

  .workspace-grid {
    grid-template-columns: 1fr;
    grid-template-areas: none;
    gap: 1rem;
  }

  .camera-column,
  .primary-operation,
  .counter-region,
  .secondary-operation {
    grid-area: auto;
  }
}

@media (min-width: 641px) and (max-width: 959px) and (orientation: portrait) {
  .workspace-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-areas:
      'camera camera'
      'primary primary'
      'counter secondary';
  }

  .workspace-grid--without-primary {
    grid-template-areas:
      'camera camera'
      'counter secondary';
  }

  .camera-column {
    grid-area: camera;
  }

  .primary-operation {
    grid-area: primary;
  }

  .counter-region {
    grid-area: counter;
  }

  .secondary-operation {
    grid-area: secondary;
  }
}

@media (min-width: 641px) and (max-width: 959px) and (orientation: landscape) {
  .workspace-grid {
    grid-template-columns: minmax(0, 1.45fr) minmax(17rem, 0.9fr);
    grid-template-areas:
      'camera primary'
      'camera counter'
      'camera secondary';
  }

  .workspace-grid--without-primary {
    grid-template-areas:
      'camera counter'
      'camera secondary';
  }

  .camera-column {
    grid-area: camera;
  }

  .primary-operation {
    grid-area: primary;
  }

  .counter-region {
    grid-area: counter;
  }

  .secondary-operation {
    grid-area: secondary;
  }
}

@media (max-width: 640px) {
  .app-shell {
    padding: 0 0 max(0.75rem, env(safe-area-inset-bottom));
  }

  .app-header {
    align-items: center;
    margin: 0;
    padding-top: max(0.625rem, env(safe-area-inset-top));
    padding-right: max(0.75rem, env(safe-area-inset-right));
    padding-bottom: 0.625rem;
    padding-left: max(0.75rem, env(safe-area-inset-left));
  }

  .release-label {
    margin-bottom: 0.125rem;
    font-size: 0.7rem;
  }

  .locale-selector {
    min-width: 7.5rem;
  }

  h1 {
    font-size: clamp(1.4rem, 7vw, 1.8rem);
  }

  .camera-panel {
    padding: 0;
    border: 0;
    border-radius: 0;
  }

  .section-heading {
    align-items: flex-start;
    flex-direction: column;
    gap: 0.375rem;
    margin-bottom: 0;
    padding-top: 0.625rem;
    padding-right: max(0.75rem, env(safe-area-inset-right));
    padding-bottom: 0.625rem;
    padding-left: max(0.75rem, env(safe-area-inset-left));
  }

  .section-heading h2 {
    font-size: 1.15rem;
  }

  .camera-column .camera-stage {
    max-height: 60vh;
    max-height: 60dvh;
    border-radius: 0;
  }

  .camera-column .error-message {
    margin-top: 0.625rem;
    margin-right: max(0.75rem, env(safe-area-inset-right));
    margin-left: max(0.75rem, env(safe-area-inset-left));
  }

  .workspace-grid {
    gap: 0.75rem;
  }

  .workspace-grid > :not(.camera-column) {
    margin-right: max(0.75rem, env(safe-area-inset-right));
    margin-left: max(0.75rem, env(safe-area-inset-left));
  }

  .debug-details {
    margin-top: 0.75rem;
    margin-right: max(0.75rem, env(safe-area-inset-right));
    margin-left: max(0.75rem, env(safe-area-inset-left));
  }

  .debug-details summary {
    padding: 0.625rem 0.75rem;
  }

  .pose-status-panel {
    gap: 0.75rem;
    padding: 0 0.75rem 0.75rem;
  }

  .pose-status-heading {
    align-items: flex-start;
    flex-direction: column;
  }

  .pose-metrics {
    grid-template-columns: 1fr;
  }
}

@media (orientation: landscape) and (max-height: 600px) and (max-width: 959px) {
  .app-shell {
    padding-top: max(0.375rem, env(safe-area-inset-top));
    padding-right: max(0.5rem, env(safe-area-inset-right));
    padding-bottom: max(0.5rem, env(safe-area-inset-bottom));
    padding-left: max(0.5rem, env(safe-area-inset-left));
  }

  .app-header {
    align-items: center;
    margin: 0;
    padding: 0 0.25rem 0.375rem;
  }

  .release-label {
    display: inline;
    margin-right: 0.5rem;
    font-size: 0.65rem;
  }

  h1 {
    display: inline;
    font-size: 1.25rem;
  }

  .locale-selector {
    min-width: 7.5rem;
  }

  .camera-panel {
    padding: 0.5rem;
    border: 1px solid #cbd5e1;
  }

  .section-heading {
    align-items: center;
    flex-direction: row;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
    padding: 0;
  }

  .section-heading h2 {
    font-size: 1rem;
  }

  .camera-status {
    font-size: 0.8rem;
  }

  .workspace-grid,
  .workspace-grid--without-primary {
    grid-template-columns: minmax(0, 1.35fr) minmax(15rem, 0.9fr);
    gap: 0.625rem;
  }

  .workspace-grid {
    grid-template-areas:
      'camera primary'
      'camera counter'
      'camera secondary';
  }

  .workspace-grid--without-primary {
    grid-template-areas:
      'camera counter'
      'camera secondary';
  }

  .camera-column {
    grid-area: camera;
  }

  .primary-operation {
    grid-area: primary;
  }

  .counter-region {
    grid-area: counter;
  }

  .secondary-operation {
    grid-area: secondary;
  }

  .camera-column .camera-stage {
    max-height: 68vh;
    max-height: 68dvh;
    border-radius: 0.5rem;
  }

  .workspace-grid > :not(.camera-column) {
    margin: 0;
  }

  .debug-details {
    margin: 0.625rem 0 0;
  }

  .debug-details summary {
    padding: 0.5rem 0.75rem;
  }
}

/* The controls column alone needs 15–18rem, before the gap and camera. */
@container camera-panel (width < 27rem) {
  .workspace-grid {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: none;
  }

  .workspace-grid > * {
    grid-area: auto;
  }
}
</style>
