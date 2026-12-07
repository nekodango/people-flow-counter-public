import { flushPromises, mount } from '@vue/test-utils'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { nextTick, type Ref, type ShallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Pose as TensorFlowPose } from '@tensorflow-models/pose-detection'

import App from '@/App.vue'
import CameraControls from '@/components/CameraControls.vue'
import CameraView from '@/components/CameraView.vue'
import CounterPanel from '@/components/CounterPanel.vue'
import CountingLineControls from '@/components/CountingLineControls.vue'
import CountingLineOverlay from '@/components/CountingLineOverlay.vue'
import PoseOverlay from '@/components/PoseOverlay.vue'
import { useMeasurementSession } from '@/composables/useMeasurementSession'
import type { UsePoseDetectionOptions } from '@/composables/usePoseDetection'
import type { PoseDetectorFactory, PoseDetectorLike } from '@/ml/createMoveNetDetector'
import * as history from '@/storage/measurementHistory'
import type { CameraError, CameraStatus } from '@/types/camera'
import type { MeasurementResultV1 } from '@/types/measurement'
import type { DetectedPose, PoseDetectorError } from '@/types/pose'
import type { PosePerformancePhase } from '@/types/posePerformance'
import type { SupportedLocale } from '@/i18n'
import { stubMeasurementLocks } from './testMeasurementLocks'
import { createTestI18nGlobal } from './testI18n'

function mountApp(options: { attachTo?: string | Element } = {}, locale: SupportedLocale = 'ja') {
  return mount(App, { ...options, global: createTestI18nGlobal(locale) })
}

interface MockAppState {
  sourceWidth: Ref<number> | null
  sourceHeight: Ref<number> | null
  poseContinuityEpoch: Ref<number> | null
  isDetectionOptimizing: Ref<boolean> | null
  isDetectionReadyForInteraction: Ref<boolean> | null
  performancePhase: Ref<PosePerformancePhase> | null
  activeQuality: Ref<'high' | 'reduced'> | null
  downshiftReason: Ref<'compute-and-gap-slow' | 'compute-and-long-gap' | null> | null
  poses: ShallowRef<DetectedPose[]> | null
  poseError: Ref<PoseDetectorError | null> | null
  inferenceTimestamp: Ref<number | null> | null
  startCamera: ReturnType<typeof vi.fn<() => Promise<void>>>
  stopCamera: ReturnType<typeof vi.fn<() => void>>
  switchDevice: ReturnType<typeof vi.fn<(deviceId: string) => Promise<void>>>
  switchFacingMode: ReturnType<typeof vi.fn<(mode: 'user' | 'environment') => Promise<void>>>
  setVideoElement: ReturnType<typeof vi.fn<(video: HTMLVideoElement | null) => void>>
  runtimePoseDetectionOptions: UsePoseDetectionOptions | null
  status: Ref<CameraStatus> | null
  cameraError: Ref<CameraError | null> | null
  stream: ShallowRef<MediaStream | null> | null
}

const mockState = vi.hoisted<MockAppState>(() => ({
  sourceWidth: null,
  sourceHeight: null,
  poseContinuityEpoch: null,
  isDetectionOptimizing: null,
  isDetectionReadyForInteraction: null,
  performancePhase: null,
  activeQuality: null,
  downshiftReason: null,
  poses: null,
  poseError: null,
  inferenceTimestamp: null,
  startCamera: vi.fn<() => Promise<void>>().mockResolvedValue(),
  stopCamera: vi.fn<() => void>(),
  switchDevice: vi.fn<(deviceId: string) => Promise<void>>().mockResolvedValue(),
  switchFacingMode: vi.fn<(mode: 'user' | 'environment') => Promise<void>>().mockResolvedValue(),
  setVideoElement: vi.fn<(video: HTMLVideoElement | null) => void>(),
  runtimePoseDetectionOptions: null,
  status: null,
  cameraError: null,
  stream: null,
}))

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
const scrollIntoViewMock = vi.fn<(options?: boolean | ScrollIntoViewOptions) => void>()

function rect(top: number, bottom: number): DOMRect {
  return {
    x: 0,
    y: top,
    width: 640,
    height: bottom - top,
    top,
    right: 640,
    bottom,
    left: 0,
    toJSON: () => ({}),
  }
}

async function dispatchLinePointer(
  element: HTMLElement,
  name: string,
  coordinates: { clientX: number; clientY: number },
): Promise<void> {
  const event = new Event(name, { bubbles: true, cancelable: true })
  const properties = {
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    isPrimary: true,
    ...coordinates,
  }
  for (const [key, value] of Object.entries(properties)) {
    Object.defineProperty(event, key, { configurable: true, value })
  }
  element.dispatchEvent(event)
  await nextTick()
}

function prepareLineInteractionSurface(element: HTMLElement): void {
  Object.defineProperties(element, {
    getBoundingClientRect: { configurable: true, value: () => rect(0, 480) },
    setPointerCapture: { configurable: true, value: vi.fn<(pointerId: number) => void>() },
    hasPointerCapture: {
      configurable: true,
      value: vi.fn<(pointerId: number) => boolean>(() => true),
    },
    releasePointerCapture: { configurable: true, value: vi.fn<(pointerId: number) => void>() },
  })
}

interface AppVideoFrameHarness {
  fireFrame: (timestamp: number) => void
  requestVideoFrameCallback: ReturnType<typeof vi.fn<HTMLVideoElement['requestVideoFrameCallback']>>
}

function prepareAppVideoFrameHarness(video: HTMLVideoElement): AppVideoFrameHarness {
  let nextId = 1
  const callbacks = new Map<number, VideoFrameRequestCallback>()
  const requestVideoFrameCallback = vi.fn<HTMLVideoElement['requestVideoFrameCallback']>(
    (callback) => {
      const id = nextId++
      callbacks.set(id, callback)
      return id
    },
  )
  const cancelVideoFrameCallback = vi.fn<HTMLVideoElement['cancelVideoFrameCallback']>((id) => {
    callbacks.delete(id)
  })

  Object.defineProperties(video, {
    readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 480 },
    currentTime: { configurable: true, writable: true, value: 0 },
    requestVideoFrameCallback: { configurable: true, value: requestVideoFrameCallback },
    cancelVideoFrameCallback: { configurable: true, value: cancelVideoFrameCallback },
  })

  return {
    requestVideoFrameCallback,
    fireFrame(timestamp) {
      const entry = callbacks.entries().next().value as
        [number, VideoFrameRequestCallback] | undefined
      if (!entry) throw new Error('Video frame callback is not scheduled')
      callbacks.delete(entry[0])
      entry[1](timestamp, {} as VideoFrameCallbackMetadata)
    },
  }
}

vi.mock('@/composables/useMeasurementSession', { spy: true })

function currentSession() {
  const results = vi.mocked(useMeasurementSession).mock.results
  return results[results.length - 1]!.value as ReturnType<typeof useMeasurementSession>
}

vi.mock('@/composables/useCamera', async () => {
  const { computed, ref, shallowRef } = await import('vue')
  const stream = shallowRef<MediaStream | null>({} as MediaStream)
  const status = ref<CameraStatus>('active')
  const error = ref<CameraError | null>(null)
  mockState.stream = stream
  mockState.status = status
  mockState.cameraError = error

  return {
    useCamera: () => ({
      stream,
      devices: ref([
        { deviceId: 'camera-1', label: 'Camera 1' },
        { deviceId: 'camera-2', label: 'Camera 2' },
      ]),
      selectedDeviceId: ref('camera-1'),
      facingMode: ref<'user' | 'environment'>('environment'),
      status,
      error,
      isActive: computed(() => stream.value !== null && status.value === 'active'),
      isBusy: computed(() => status.value === 'requesting' || status.value === 'switching'),
      isMirrored: ref(false),
      startCamera: mockState.startCamera,
      stopCamera: mockState.stopCamera,
      switchDevice: mockState.switchDevice,
      switchFacingMode: mockState.switchFacingMode,
    }),
  }
})

vi.mock('@/composables/usePoseDetection', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/usePoseDetection')>()
  const { ref, shallowRef, watch } = await import('vue')
  const sourceWidth = ref(640)
  const sourceHeight = ref(480)
  const poseContinuityEpoch = ref(0)
  const isDetectionOptimizing = ref(false)
  const isDetectionReadyForInteraction = ref(true)
  const performancePhase = ref<PosePerformancePhase>('warming')
  const activeQuality = ref<'high' | 'reduced'>('high')
  const downshiftReason = ref<'compute-and-gap-slow' | 'compute-and-long-gap' | null>(null)
  const poses = shallowRef<DetectedPose[]>([])
  const poseError = ref<PoseDetectorError | null>(null)
  const inferenceTimestamp = ref<number | null>(null)
  let sequence = 0
  watch(
    poses,
    () => {
      sequence++
    },
    { flush: 'sync' },
  )
  mockState.sourceWidth = sourceWidth
  mockState.sourceHeight = sourceHeight
  mockState.poseContinuityEpoch = poseContinuityEpoch
  mockState.isDetectionOptimizing = isDetectionOptimizing
  mockState.isDetectionReadyForInteraction = isDetectionReadyForInteraction
  mockState.performancePhase = performancePhase
  mockState.activeQuality = activeQuality
  mockState.downshiftReason = downshiftReason
  mockState.poses = poses
  mockState.poseError = poseError
  mockState.inferenceTimestamp = inferenceTimestamp

  return {
    ...actual,
    usePoseDetection: () => {
      if (mockState.runtimePoseDetectionOptions) {
        return actual.usePoseDetection(mockState.runtimePoseDetectionOptions)
      }

      return {
        poses,
        status: ref('idle'),
        error: poseError,
        inferenceFps: ref(0),
        inferenceTimeMs: ref(0),
        inferenceTimestamp,
        sourceWidth,
        sourceHeight,
        detectedCount: ref(0),
        activeQuality,
        poseContinuityEpoch,
        isDetectionOptimizing,
        isDetectionReadyForInteraction,
        performancePhase,
        performanceStatistics: ref({
          validSampleCount: 0,
          samplingElapsedMs: 0,
          medianInferenceDurationMs: null,
          medianInferenceGapMs: null,
          p90InferenceGapMs: null,
          gapsOver400Ms: 0,
          gapsOver500Ms: 0,
        }),
        recommendedQuality: ref('high'),
        recommendationReason: ref('warming-up'),
        downshiftReason,
        reconfigurationState: ref('high'),
        reconfigurationError: ref(null),
        getStartedInferenceSequence: () => sequence,
        getPublishedInferenceSequence: () => sequence,
        setVideoElement: mockState.setVideoElement,
      }
    },
  }
})

function settingButton(wrapper: ReturnType<typeof mount>) {
  return wrapper
    .findAll<HTMLButtonElement>('button')
    .find((button) => button.text() === '判定線設定')
}

function measurementSessionButton(wrapper: ReturnType<typeof mount>) {
  return wrapper.get<HTMLButtonElement>('.measurement-session-button')
}

async function startMeasurementSession(wrapper: ReturnType<typeof mount>): Promise<void> {
  const button = measurementSessionButton(wrapper)
  expect(button.text()).toBe('計測を開始')
  expect(button.element.disabled).toBe(false)
  await button.trigger('click')
}

function latestMeasurementResult(wrapper: ReturnType<typeof mount>): MeasurementResultV1 {
  const result = wrapper.getComponent(CounterPanel).props('latestResult')
  if (!result) throw new Error('Expected latest Measurement Result')
  return result as MeasurementResultV1
}

function expectFinalAggregation(result: MeasurementResultV1) {
  const aggregation = currentSession().minuteAggregation.value!
  expect(aggregation.sessionId).toBe(result.sessionId)
  expect(aggregation.checkpointAt).toBe(Date.parse(result.endedAt))
  expect([aggregation.totalIn, aggregation.totalOut]).toEqual([
    result.derivedCounts.in,
    result.derivedCounts.out,
  ])
}

let monotonicMs = 0

async function publishPoseFrame(timestamp: number, y: number): Promise<void> {
  monotonicMs = Math.max(monotonicMs, timestamp)
  mockState.inferenceTimestamp!.value = timestamp
  mockState.poses!.value = [
    {
      trackingId: 1,
      score: 0.9,
      keypoints: [],
      boundingBox: null,
      bottomCenter: { x: 320, y },
      sourceWidth: 640,
      sourceHeight: 480,
      inferenceTimestamp: timestamp,
    },
  ]
  await nextTick()
}

async function publishAToBCrossing(startedAt = 100): Promise<void> {
  await publishPoseFrame(startedAt, 320)
  await publishPoseFrame(startedAt + 250, 320)
  await publishPoseFrame(startedAt + 300, 160)
  await publishPoseFrame(startedAt + 550, 160)
}

async function publishBToACrossing(startedAt = 100): Promise<void> {
  await publishPoseFrame(startedAt, 160)
  await publishPoseFrame(startedAt + 250, 160)
  await publishPoseFrame(startedAt + 300, 320)
  await publishPoseFrame(startedAt + 550, 320)
}

describe('App Line editing integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    monotonicMs = 0
    vi.spyOn(performance, 'now').mockImplementation(
      () => mockState.runtimePoseDetectionOptions?.now?.() ?? monotonicMs,
    )
    mockState.sourceWidth!.value = 640
    mockState.sourceHeight!.value = 480
    mockState.poseContinuityEpoch!.value = 0
    mockState.isDetectionOptimizing!.value = false
    mockState.isDetectionReadyForInteraction!.value = true
    mockState.performancePhase!.value = 'warming'
    mockState.activeQuality!.value = 'high'
    mockState.downshiftReason!.value = null
    mockState.poses!.value = []
    mockState.poseError!.value = null
    mockState.inferenceTimestamp!.value = null
    mockState.runtimePoseDetectionOptions = null
    mockState.status!.value = 'active'
    mockState.cameraError!.value = null
    mockState.stream!.value = {} as MediaStream
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoViewMock,
    })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 1
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  afterEach(() => {
    mockState.runtimePoseDetectionOptions = null
    vi.useRealTimers()
    vi.restoreAllMocks()
    if (originalScrollIntoView) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: originalScrollIntoView,
      })
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    }
  })

  it('pauses Line Crossing synchronously when setting mode begins', async () => {
    const wrapper = mountApp()

    await settingButton(wrapper)?.trigger('click')

    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('awaiting-start')
    expect(wrapper.text()).toContain('判定線設定中')
    expect(wrapper.text()).toContain('カウント一時停止中')
    expect(wrapper.getComponent(CountingLineControls).props('countPaused')).toBe(true)
    expect(wrapper.get('.cancel-line-button').text()).toBe('キャンセル')
  })

  it('preserves an active line draft and interaction DOM while translating its UI', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    await settingButton(wrapper)?.trigger('click')
    const overlay = wrapper.getComponent(CountingLineOverlay)
    const overlayInstance = overlay.vm.$
    const interactionSurface = overlay.get('.line-interaction-surface').element

    overlay.vm.$emit('draft-start', { x: 0.1, y: 0.2 })
    await nextTick()
    overlay.vm.$emit('draft-update', { x: 0.7, y: 0.8 })
    await nextTick()
    const draftBefore = overlay.props('draftLine')

    await wrapper.get<HTMLSelectElement>('.locale-selector select').setValue('en')

    expect(overlay.vm.$).toBe(overlayInstance)
    expect(overlay.get('.line-interaction-surface').element).toBe(interactionSurface)
    expect(overlay.props('editingMode')).toBe('drawing')
    expect(overlay.props('draftLine')).toBe(draftBefore)
    expect(overlay.props('draftLine')).toMatchObject({
      p1: { x: 0.1, y: 0.2 },
      p2: { x: 0.7, y: 0.8 },
    })
    expect(wrapper.get('.counting-line-controls--editing').text()).toContain(
      'Setting counting line',
    )
    expect(wrapper.get('.cancel-line-button').text()).toBe('Cancel')

    await wrapper.get<HTMLSelectElement>('.locale-selector select').setValue('ja')
    expect(overlay.props('editingMode')).toBe('drawing')
    expect(overlay.props('draftLine')).toBe(draftBefore)
    expect(wrapper.get('.counting-line-controls--editing').text()).toContain('判定線設定中')
    expect(wrapper.get('.cancel-line-button').text()).toBe('キャンセル')
    wrapper.unmount()
  })

  it('focuses the editor without scrolling when the Camera and editor are already visible', async () => {
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus')
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('camera-column')) return rect(40, 360)
      if (this.classList.contains('counting-line-controls--editing')) return rect(380, 620)
      return rect(40, 84)
    })
    const wrapper = mountApp({ attachTo: document.body })

    await settingButton(wrapper)?.trigger('click')
    await nextTick()

    const editor = wrapper.get<HTMLElement>('.counting-line-controls--editing')
    expect(document.activeElement).toBe(editor.element)
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
    expect(scrollIntoViewMock).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('scrolls the editor into view once with nearest positioning only when needed', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('camera-column')) return rect(-500, -120)
      if (this.classList.contains('counting-line-controls--editing')) return rect(900, 1080)
      return rect(900, 944)
    })
    const wrapper = mountApp()

    await settingButton(wrapper)?.trigger('click')
    await nextTick()

    expect(scrollIntoViewMock).toHaveBeenCalledExactlyOnceWith({
      block: 'nearest',
      behavior: 'auto',
    })
  })

  it('previews and confirms a valid line before resuming Counting', async () => {
    const wrapper = mountApp()
    await settingButton(wrapper)?.trigger('click')
    const overlay = wrapper.getComponent(CountingLineOverlay)

    overlay.vm.$emit('draft-start', { x: 0.1, y: 0.2 })
    await nextTick()
    overlay.vm.$emit('draft-update', { x: 0.8, y: 0.7 })
    await nextTick()
    overlay.vm.$emit('draft-finish', { x: 0.9, y: 0.8 })
    await nextTick()

    expect(overlay.props('editingMode')).toBe('preview')
    expect(wrapper.get('.confirm-line-button').text()).toBe('この線を使う')

    await wrapper.get('.confirm-line-button').trigger('click')

    expect(overlay.props('editingMode')).toBe('inactive')
    expect(overlay.props('line')).toMatchObject({
      p1: { x: 0.1, y: 0.2 },
      p2: { x: 0.9, y: 0.8 },
    })
    expect(wrapper.getComponent(CountingLineControls).props('countPaused')).toBe(false)
  })

  it('maps initial preparation stages without changing the line-editing gate', async () => {
    mockState.isDetectionReadyForInteraction!.value = false
    const wrapper = mountApp({ attachTo: document.body })
    const activeElementBefore = document.activeElement
    const setting = settingButton(wrapper)!
    const reverse = wrapper.get<HTMLButtonElement>('.reverse-direction-button')

    expect(setting.element.disabled).toBe(true)
    expect(setting.attributes('aria-describedby')).toBe('line-setting-gate-description')
    expect(wrapper.get('#line-setting-gate-description').text()).toBe(
      '準備が完了すると判定線を設定できます',
    )
    expect(reverse.element.disabled).toBe(false)
    expect(wrapper.findComponent(CounterPanel).exists()).toBe(true)
    expect(wrapper.findComponent(CameraControls).exists()).toBe(true)

    const preparingNotice = wrapper.get('.detection-optimization-notice')
    expect(preparingNotice.text()).toBe('カメラを準備しています…')
    expect(preparingNotice.attributes()).toMatchObject({
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    })
    const sharedSpinner = preparingNotice.get('.detection-status-spinner')
    expect(sharedSpinner.attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('[role="status"].detection-optimization-notice')).toHaveLength(1)

    const videoWrapper = wrapper.get<HTMLVideoElement>('video')
    prepareAppVideoFrameHarness(videoWrapper.element)
    await videoWrapper.trigger('canplay')
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe('人物検出を準備しています…')
    expect(wrapper.get('.detection-status-spinner').element).toBe(sharedSpinner.element)

    mockState.performancePhase!.value = 'sampling'
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe(
      '端末に合わせて調整しています…',
    )
    expect(wrapper.get('.detection-status-spinner').element).toBe(sharedSpinner.element)

    mockState.isDetectionOptimizing!.value = true
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe(
      '端末に合わせて調整しています…',
    )
    expect(wrapper.get('.detection-status-spinner').element).toBe(sharedSpinner.element)

    mockState.isDetectionReadyForInteraction!.value = true
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toContain(
      '人物検出を調整しています…',
    )
    expect(wrapper.get('.detection-status-spinner').element).toBe(sharedSpinner.element)
    expect(settingButton(wrapper)!.element.disabled).toBe(true)

    mockState.isDetectionOptimizing!.value = false
    await nextTick()
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
    expect(wrapper.find('.detection-status-spinner').exists()).toBe(false)
    expect(settingButton(wrapper)!.element.disabled).toBe(false)
    expect(document.activeElement).toBe(activeElementBefore)
    wrapper.unmount()
  })

  it('renders preparation and optimization status in English from unchanged runtime state', async () => {
    mockState.isDetectionReadyForInteraction!.value = false
    const wrapper = mountApp()
    const videoWrapper = wrapper.get<HTMLVideoElement>('video')
    const selector = wrapper.get<HTMLSelectElement>('.locale-selector select')

    expect(wrapper.get('.detection-optimization-notice').text()).toBe('カメラを準備しています…')
    prepareAppVideoFrameHarness(videoWrapper.element)
    await videoWrapper.trigger('canplay')
    const spinner = wrapper.get('.detection-status-spinner').element
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const readinessBefore = mockState.isDetectionReadyForInteraction!.value

    await selector.setValue('en')
    expect(wrapper.get('.detection-optimization-notice').text()).toBe('Preparing person detection…')
    expect(wrapper.get('.detection-status-spinner').element).toBe(spinner)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(mockState.isDetectionReadyForInteraction!.value).toBe(readinessBefore)

    mockState.performancePhase!.value = 'sampling'
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe('Optimizing for this device…')

    mockState.isDetectionReadyForInteraction!.value = true
    mockState.isDetectionOptimizing!.value = true
    await nextTick()
    const optimizingPhase = mockState.performancePhase!.value
    const optimizingQuality = mockState.activeQuality!.value
    const optimizingSpinner = wrapper.get('.detection-status-spinner').element
    expect(wrapper.get('.detection-optimization-notice').text()).toContain(
      'Adjusting person detection…',
    )
    expect(wrapper.get('.detection-optimization-notice').text()).toContain('Resuming shortly')

    await selector.setValue('ja')

    expect(mockState.isDetectionOptimizing!.value).toBe(true)
    expect(mockState.performancePhase!.value).toBe(optimizingPhase)
    expect(mockState.activeQuality!.value).toBe(optimizingQuality)
    expect(wrapper.get('.detection-status-spinner').element).toBe(optimizingSpinner)
    expect(wrapper.get('.detection-optimization-notice').text()).toContain(
      '人物検出を調整しています…',
    )
  })

  it('live-translates an active Camera error without replacing its runtime code', async () => {
    const wrapper = mountApp()
    const error = { code: 'permission-denied' } as const
    mockState.cameraError!.value = error
    await nextTick()

    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Cameraの使用が許可されていません。ブラウザのサイト設定を確認してください。',
    )
    const activeError = mockState.cameraError!.value
    await wrapper.get<HTMLSelectElement>('.locale-selector select').setValue('en')

    expect(mockState.cameraError!.value).toBe(activeError)
    expect(mockState.cameraError!.value?.code).toBe('permission-denied')
    expect(wrapper.get('[role="alert"]').text()).toBe(
      "Camera access was not allowed. Check this site's browser settings.",
    )
  })

  it('returns a replacement source to preparation without replaying it for same-source resets', async () => {
    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView)
    const video = wrapper.get<HTMLVideoElement>('video').element
    prepareAppVideoFrameHarness(video)
    cameraView.vm.$emit('video-change', video)
    await nextTick()
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)

    mockState.isDetectionReadyForInteraction!.value = false
    cameraView.vm.$emit('video-change', null)
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe('カメラを準備しています…')

    cameraView.vm.$emit('video-change', video)
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe('人物検出を準備しています…')

    mockState.performancePhase!.value = 'sampling'
    await nextTick()
    expect(wrapper.get('.detection-optimization-notice').text()).toBe(
      '端末に合わせて調整しています…',
    )

    mockState.isDetectionReadyForInteraction!.value = true
    await nextTick()
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)

    mockState.performancePhase!.value = 'warming'
    mockState.sourceWidth!.value = 1280
    mockState.sourceHeight!.value = 720
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
  })

  it('shows a non-interactive accessible optimization notice without disrupting line editing', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const counterBefore = wrapper.getComponent(CounterPanel).props('total')

    await settingButton(wrapper)?.trigger('click')
    const cancelButton = wrapper.get<HTMLButtonElement>('.cancel-line-button')
    cancelButton.element.focus()
    expect(document.activeElement).toBe(cancelButton.element)

    mockState.isDetectionOptimizing!.value = true
    await nextTick()

    const notice = wrapper.get<HTMLElement>('.detection-optimization-notice')
    const stage = wrapper.get('.camera-stage')
    const interactionSurface = wrapper.get<HTMLElement>('.line-interaction-surface')
    expect(stage.element.contains(notice.element)).toBe(true)
    expect(notice.attributes()).toMatchObject({
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    })
    expect(notice.attributes('tabindex')).toBeUndefined()
    expect(notice.get('.detection-status-spinner').attributes('aria-hidden')).toBe('true')
    expect(window.getComputedStyle(notice.element).pointerEvents).toBe('none')
    expect(notice.element.contains(interactionSurface.element)).toBe(false)
    expect(interactionSurface.element.contains(notice.element)).toBe(false)
    expect(document.activeElement).toBe(cancelButton.element)

    prepareLineInteractionSurface(interactionSurface.element)
    await dispatchLinePointer(interactionSurface.element, 'pointerdown', {
      clientX: 64,
      clientY: 96,
    })
    await dispatchLinePointer(interactionSurface.element, 'pointermove', {
      clientX: 512,
      clientY: 336,
    })
    await dispatchLinePointer(interactionSurface.element, 'pointerup', {
      clientX: 576,
      clientY: 384,
    })
    await wrapper.get('.confirm-line-button').trigger('click')

    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(counterBefore)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)

    mockState.isDetectionOptimizing!.value = false
    await nextTick()
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
    wrapper.unmount()
  })

  it('enables line setting only after the first accepted Reduced inference', async () => {
    const clock = { value: 0 }
    let currentDimension: 256 | 192 = 256
    const detector: PoseDetectorLike = {
      get currentDimension() {
        return currentDimension
      },
      estimatePoses: vi.fn<PoseDetectorLike['estimatePoses']>().mockResolvedValue([]),
      reconfigureDimension: vi.fn<PoseDetectorLike['reconfigureDimension']>((dimension) => {
        currentDimension = dimension
      }),
      reset: vi.fn<() => void>(),
      dispose: vi.fn<() => void>(),
    }
    const detectorFactory = vi.fn<PoseDetectorFactory>().mockResolvedValue(detector)
    mockState.runtimePoseDetectionOptions = {
      detectorFactory,
      now: () => clock.value,
      targetInferenceFps: 8,
    }

    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const videoWrapper = wrapper.get<HTMLVideoElement>('video')
    const video = videoWrapper.element
    const stream = mockState.stream!.value
    const lineBefore = wrapper.getComponent(CountingLineOverlay).props('line')
    const counterBefore = wrapper.getComponent(CounterPanel).props('total')
    const frames = prepareAppVideoFrameHarness(video)
    await videoWrapper.trigger('canplay')
    await flushPromises()

    async function fireInference(startedAt: number, durationMs: number): Promise<void> {
      clock.value = startedAt
      frames.fireFrame(startedAt)
      clock.value = startedAt + durationMs
      await flushPromises()
      await nextTick()
    }

    expect(settingButton(wrapper)!.element.disabled).toBe(true)
    expect(wrapper.get('.detection-optimization-notice').text()).toContain(
      '人物検出を準備しています…',
    )

    for (const startedAt of [0, 250, 500, 750, 1000]) {
      await fireInference(startedAt, 160)
    }
    expect(wrapper.get('.detection-optimization-notice').text()).toBe(
      '端末に合わせて調整しています…',
    )
    for (let index = 1; index <= 12; index += 1) {
      await fireInference(1000 + index * 300, 160)
    }

    expect(detector.reconfigureDimension).toHaveBeenCalledExactlyOnceWith(192)
    expect(settingButton(wrapper)!.element.disabled).toBe(true)
    expect(wrapper.get('.detection-optimization-notice').text()).toBe(
      '端末に合わせて調整しています…',
    )

    await fireInference(4900, 160)

    expect(settingButton(wrapper)!.element.disabled).toBe(false)
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(wrapper.getComponent(CameraView).props('source')).toEqual({ kind: 'camera', stream })
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(counterBefore)
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toEqual(lineBefore)
    wrapper.unmount()
  })

  it('keeps a running Session intact through a successful late adaptive downshift', async () => {
    const clock = { value: 0 }
    let currentDimension: 256 | 192 = 256
    const reconfigureDimension = vi.fn<PoseDetectorLike['reconfigureDimension']>((dimension) => {
      currentDimension = dimension
    })
    const detector: PoseDetectorLike = {
      get currentDimension() {
        return currentDimension
      },
      estimatePoses: vi.fn<PoseDetectorLike['estimatePoses']>().mockResolvedValue([]),
      reconfigureDimension,
      reset: vi.fn<() => void>(),
      dispose: vi.fn<() => void>(),
    }
    mockState.runtimePoseDetectionOptions = {
      detectorFactory: vi.fn<PoseDetectorFactory>().mockResolvedValue(detector),
      now: () => clock.value,
      targetInferenceFps: 8,
    }

    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const videoWrapper = wrapper.get<HTMLVideoElement>('video')
    const video = videoWrapper.element
    const stream = mockState.stream!.value
    const confirmedLine = wrapper.getComponent(CountingLineOverlay).props('line')
    const direction = wrapper.getComponent(CounterPanel).props('inDirection')
    const frames = prepareAppVideoFrameHarness(video)
    await videoWrapper.trigger('canplay')
    await flushPromises()

    async function fireInference(startedAt: number, durationMs: number): Promise<void> {
      clock.value = startedAt
      frames.fireFrame(startedAt)
      clock.value = startedAt + durationMs
      await flushPromises()
      await nextTick()
    }

    for (const startedAt of [0, 250, 500, 750, 1_000, 1_140, 1_280, 1_420]) {
      await fireInference(startedAt, 80)
    }
    expect(mockState.isDetectionReadyForInteraction!.value).toBe(true)
    await startMeasurementSession(wrapper)

    let lastStartedAt = 1_420
    for (let index = 1; index <= 12; index += 1) {
      lastStartedAt = 1_420 + index * 300
      await fireInference(lastStartedAt, 160)
      if (reconfigureDimension.mock.calls.length > 0) break
    }
    expect(reconfigureDimension).toHaveBeenCalledExactlyOnceWith(192)
    expect(detector.currentDimension).toBe(192)
    expect(wrapper.get('.detection-optimization-notice').text()).toContain(
      '人物検出を調整しています…',
    )

    await fireInference(lastStartedAt + 300, 160)

    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
    expect(measurementSessionButton(wrapper).text()).toBe('計測を終了')
    expect(wrapper.get('.measurement-session-status').text()).toBe('計測中')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    expect(wrapper.getComponent(CounterPanel).props('inDirection')).toBe(direction)
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toEqual(confirmedLine)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(wrapper.getComponent(CameraView).props('source')).toEqual({ kind: 'camera', stream })
    wrapper.unmount()
  })

  it.each([
    ['Confirm', '.confirm-line-button', 'inactive'],
    ['Cancel', '.cancel-line-button', 'inactive'],
  ] as const)(
    'accepts one %s click immediately after a real Pointer sequence enters Preview',
    async (_label, buttonSelector, expectedMode) => {
      const wrapper = mountApp()
      await settingButton(wrapper)?.trigger('click')
      const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
      prepareLineInteractionSurface(surface.element)

      await dispatchLinePointer(surface.element, 'pointerdown', { clientX: 64, clientY: 96 })
      await dispatchLinePointer(surface.element, 'pointermove', { clientX: 320, clientY: 240 })
      await dispatchLinePointer(surface.element, 'pointerup', { clientX: 576, clientY: 384 })

      expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('preview')
      const button = wrapper.get<HTMLButtonElement>(buttonSelector)
      expect(surface.element.contains(button.element)).toBe(false)
      expect(button.element.disabled).toBe(false)

      await button.trigger('click')

      expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe(expectedMode)
    },
  )

  it('does not force focus to Confirm on preview and restores line-setting focus after Confirm', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    await settingButton(wrapper)?.trigger('click')
    await nextTick()
    const editor = wrapper.get<HTMLElement>('.counting-line-controls--editing').element
    const overlay = wrapper.getComponent(CountingLineOverlay)

    expect(document.activeElement).toBe(editor)
    overlay.vm.$emit('draft-start', { x: 0.1, y: 0.2 })
    await nextTick()
    overlay.vm.$emit('draft-finish', { x: 0.9, y: 0.8 })
    await nextTick()

    expect(wrapper.getComponent(CountingLineControls).props('editingMode')).toBe('preview')
    expect(document.activeElement).toBe(editor)
    expect(document.activeElement).not.toBe(wrapper.get('.confirm-line-button').element)

    await wrapper.get('.confirm-line-button').trigger('click')
    await nextTick()

    expect(document.activeElement).toBe(settingButton(wrapper)?.element)
    wrapper.unmount()
  })

  it('restores line-setting focus after explicit Cancel', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    await settingButton(wrapper)?.trigger('click')

    await wrapper.get('.cancel-line-button').trigger('click')
    await nextTick()

    expect(document.activeElement).toBe(settingButton(wrapper)?.element)
    wrapper.unmount()
  })

  it('shows an accessible validation error and asks for another stroke when a line is too short', async () => {
    const wrapper = mountApp()
    await settingButton(wrapper)?.trigger('click')
    const overlay = wrapper.getComponent(CountingLineOverlay)

    overlay.vm.$emit('draft-start', { x: 0.5, y: 0.5 })
    await nextTick()
    overlay.vm.$emit('draft-finish', { x: 0.51, y: 0.51 })
    await nextTick()

    expect(overlay.props('editingMode')).toBe('awaiting-start')
    expect(wrapper.get('[role="alert"]').text()).toContain('線が短すぎます')
    expect(wrapper.find('.confirm-line-button').exists()).toBe(false)
    expect(wrapper.get('.cancel-line-button').text()).toBe('キャンセル')
  })

  it('cancels editing with Escape, preserves direction, and restores button focus', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    const reverseButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'IN / OUT方向を反転')
    await reverseButton?.trigger('click')
    await settingButton(wrapper)?.trigger('click')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()

    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')
    expect(wrapper.getComponent(CounterPanel).props('inDirection')).toBe('B_TO_A')
    expect(document.activeElement).toBe(settingButton(wrapper)?.element)
    wrapper.unmount()
  })

  it('cancels editing before a Camera device switch without changing Counter state', async () => {
    const wrapper = mountApp()
    await settingButton(wrapper)?.trigger('click')

    await wrapper.get('.camera-settings-panel select').setValue('camera-2')

    expect(mockState.switchDevice).toHaveBeenCalledWith('camera-2')
    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    expect(wrapper.getComponent(CountingLineControls).props('countPaused')).toBe(false)
  })

  it('cancels editing before Camera stop or Front / Rear switching', async () => {
    const wrapper = mountApp()
    await settingButton(wrapper)?.trigger('click')

    const frontButton = wrapper.findAll('button').find((button) => button.text() === 'Front')
    await frontButton?.trigger('click')

    expect(mockState.switchFacingMode).toHaveBeenCalledWith('user')
    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')

    await settingButton(wrapper)?.trigger('click')
    const stopButton = wrapper.findAll('button').find((button) => button.text() === 'Camera停止')
    await stopButton?.trigger('click')

    expect(mockState.stopCamera).toHaveBeenCalledOnce()
    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
  })

  it('cancels editing when the source resolution changes', async () => {
    const wrapper = mountApp()
    await settingButton(wrapper)?.trigger('click')

    mockState.sourceWidth!.value = 1280
    mockState.sourceHeight!.value = 720
    await nextTick()

    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')
    expect(wrapper.getComponent(CountingLineControls).props('countPaused')).toBe(false)
  })

  it('orders active controls by Camera, Camera controls, Counter, line controls, Debug', () => {
    const wrapper = mountApp()
    const camera = wrapper.get('.camera-column').element
    const cameraControls = wrapper.getComponent(CameraControls).element
    const counter = wrapper.getComponent(CounterPanel).element
    const lineControls = wrapper.getComponent(CountingLineControls).element
    const debug = wrapper.get('.debug-details').element

    expect(wrapper.findAllComponents(CameraControls)).toHaveLength(1)
    expect(wrapper.findAllComponents(CountingLineControls)).toHaveLength(1)
    expect(
      camera.compareDocumentPosition(cameraControls) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      cameraControls.compareDocumentPosition(counter) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      counter.compareDocumentPosition(lineControls) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(lineControls.compareDocumentPosition(debug) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    )
  })

  it('gates Counter events to a direct Start/Finish Session and preserves runtime identity', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const stream = mockState.stream!.value
    const initialLine = wrapper.getComponent(CountingLineOverlay).props('line')
    const initialDirection = wrapper.getComponent(CounterPanel).props('inDirection')
    const sessionButtonElement = measurementSessionButton(wrapper).element

    await publishAToBCrossing()

    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toHaveLength(1)

    sessionButtonElement.focus()
    await startMeasurementSession(wrapper)

    expect(measurementSessionButton(wrapper).element).toBe(sessionButtonElement)
    expect(document.activeElement).toBe(sessionButtonElement)
    expect(measurementSessionButton(wrapper).text()).toBe('計測を終了')
    expect(wrapper.get('.measurement-session-status').text()).toBe('計測中')
    expect(wrapper.get('.measurement-session-status').attributes()).toMatchObject({
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    })
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toEqual([])
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toEqual(initialLine)
    expect(wrapper.getComponent(CounterPanel).props('inDirection')).toBe(initialDirection)
    const componentInstance = wrapper.vm.$ as unknown as {
      setupState: Record<string, unknown>
    }
    const runningState = componentInstance.setupState.measurementSessionState as {
      status: 'running'
      session: {
        sourceKind: string
        directionMapping: { inDirection: string }
        countingLine: {
          start: { x: number; y: number }
          end: { x: number; y: number }
        }
        appVersion: string
      }
    }
    expect(runningState).toMatchObject({
      status: 'running',
      session: {
        sourceKind: 'camera',
        directionMapping: { inDirection: initialDirection },
        countingLine: {
          start: initialLine.p1,
          end: initialLine.p2,
        },
        appVersion: '0.1.0',
      },
    })

    const cameraControls = wrapper.getComponent(CameraControls)
    expect(cameraControls.get<HTMLSelectElement>('select').element.disabled).toBe(true)
    expect(cameraControls.get<HTMLFieldSetElement>('fieldset').element.disabled).toBe(true)
    expect(cameraControls.get<HTMLButtonElement>('.camera-stop-button').element.disabled).toBe(true)
    expect(cameraControls.get<HTMLButtonElement>('.camera-settings-toggle').element.disabled).toBe(
      false,
    )
    expect(
      cameraControls.get<HTMLInputElement>('.detection-overlay-toggle input').element.disabled,
    ).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('.line-setting-button').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.reverse-direction-button').element.disabled).toBe(true)
    expect(wrapper.text()).toContain('計測中はカメラ・判定線・IN/OUT方向を変更できません')

    await publishAToBCrossing(1_000)

    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(wrapper.get<HTMLButtonElement>('.reset-button').element.disabled).toBe(true)
    await cameraControls.get<HTMLInputElement>('.detection-overlay-toggle input').setValue(false)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(false)
    const debug = wrapper.get<HTMLDetailsElement>('.debug-details')
    debug.element.open = true
    await debug.trigger('toggle')
    expect(wrapper.get<HTMLInputElement>('.skeleton-toggle input').element.disabled).toBe(false)

    await measurementSessionButton(wrapper).trigger('click')

    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(measurementSessionButton(wrapper).text()).toBe('計測を開始')
    expect(wrapper.find('.measurement-session-status').exists()).toBe(false)
    expect(latestMeasurementResult(wrapper).endReason).toBe('user-finish')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(wrapper.get<HTMLButtonElement>('.line-setting-button').element.disabled).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('.reverse-direction-button').element.disabled).toBe(false)
    expect(
      wrapper.getComponent(CameraControls).get<HTMLSelectElement>('select').element.disabled,
    ).toBe(false)
    expect(
      wrapper.getComponent(CameraControls).get<HTMLFieldSetElement>('fieldset').element.disabled,
    ).toBe(false)
    expect(
      wrapper.getComponent(CameraControls).get<HTMLButtonElement>('.camera-stop-button').element
        .disabled,
    ).toBe(false)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(wrapper.getComponent(CameraView).props('source')).toEqual({ kind: 'camera', stream })
    expect(mockState.startCamera).not.toHaveBeenCalled()

    await publishAToBCrossing(2_000)
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    wrapper.unmount()
  })

  it('preserves a running Session, counts, Camera identity, and disclosures across ja-en-ja', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    const selector = wrapper.get<HTMLSelectElement>('.locale-selector select')
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get<HTMLVideoElement>('video').element
    const source = wrapper.getComponent(CameraView).props('source')
    if (source.kind !== 'camera') throw new Error('Expected the production Camera source')
    const stream = source.stream
    const videoConnections = mockState.setVideoElement.mock.calls.length
    const overlay = wrapper.getComponent(CountingLineOverlay)
    const line = overlay.props('line')
    const direction = wrapper.getComponent(CounterPanel).props('inDirection')
    const debug = wrapper.get<HTMLDetailsElement>('.debug-details')

    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    await publishBToACrossing(1_000)
    debug.element.open = true
    await debug.trigger('toggle')

    const componentInstance = wrapper.vm.$ as unknown as {
      setupState: Record<string, unknown>
    }
    const sessionStateBefore = componentInstance.setupState.measurementSessionState as {
      status: 'running'
      session: {
        sessionId: string
        startedAt: string
        directionMapping: { inDirection: string }
      }
    }
    const sessionSnapshotBefore = sessionStateBefore.session
    const inCount = wrapper.getComponent(CounterPanel).props('inCount')
    const outCount = wrapper.getComponent(CounterPanel).props('outCount')
    expect([inCount, outCount]).toEqual([1, 1])
    selector.element.focus()

    await selector.setValue('en')

    const sessionStateAfter = componentInstance.setupState
      .measurementSessionState as typeof sessionStateBefore
    expect(sessionStateAfter).toBe(sessionStateBefore)
    expect(sessionStateAfter.session).toBe(sessionSnapshotBefore)
    expect(sessionStateAfter.status).toBe('running')
    expect(wrapper.getComponent(CounterPanel).props('inCount')).toBe(inCount)
    expect(wrapper.getComponent(CounterPanel).props('outCount')).toBe(outCount)
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toBe(line)
    expect(wrapper.getComponent(CounterPanel).props('inDirection')).toBe(direction)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get<HTMLVideoElement>('video').element).toBe(video)
    expect(wrapper.getComponent(CameraView).props('source')).toEqual({ kind: 'camera', stream })
    expect(mockState.setVideoElement).toHaveBeenCalledTimes(videoConnections)
    expect(measurementSessionButton(wrapper).text()).toBe('Finish measurement')
    expect(wrapper.get('.measurement-session-status').text()).toBe('Measuring')
    expect(wrapper.find('#camera-settings-panel').exists()).toBe(true)
    expect(debug.element.open).toBe(true)
    expect(document.activeElement).toBe(selector.element)
    expect(mockState.startCamera).not.toHaveBeenCalled()
    expect(mockState.stopCamera).not.toHaveBeenCalled()
    expect(mockState.switchDevice).not.toHaveBeenCalled()
    expect(mockState.switchFacingMode).not.toHaveBeenCalled()

    await selector.setValue('ja')

    expect(componentInstance.setupState.measurementSessionState).toBe(sessionStateBefore)
    expect(wrapper.getComponent(CounterPanel).props('inCount')).toBe(inCount)
    expect(wrapper.getComponent(CounterPanel).props('outCount')).toBe(outCount)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get<HTMLVideoElement>('video').element).toBe(video)
    expect(measurementSessionButton(wrapper).text()).toBe('計測を終了')
    expect(wrapper.get('.measurement-session-status').text()).toBe('計測中')
    expect(document.activeElement).toBe(selector.element)
    wrapper.unmount()
  })

  it('assigns a crossing confirmed in the next minute to that minute and matches the result panel', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-30T23:59:59.500Z'))
    const wrapper = mountApp()
    await wrapper.get('.reverse-direction-button').trigger('click')
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    // Wall-clock corrections during measurement must not affect the result.
    vi.setSystemTime(new Date('2026-09-03T00:00:00Z'))
    await measurementSessionButton(wrapper).trigger('click')
    const result = latestMeasurementResult(wrapper)
    expectFinalAggregation(result)
    expect(result.endedAt).toBe('2026-08-31T00:00:00.151Z')
    const aggregation = currentSession().minuteAggregation.value!
    expect(aggregation.minutes).toMatchObject([
      { in: 0, out: 0, measuredMs: 500, observedMs: 400 },
      { in: 0, out: 1, measuredMs: 151, observedMs: 150 },
    ])
    const counts = wrapper.get('.measurement-result-counts').text()
    expect(counts).toContain(`IN ${aggregation.totalIn}`)
    expect(counts).toContain(`OUT ${aggregation.totalOut}`)
    wrapper.unmount()
  })

  it('closes empty minutes exactly at the boundary without extending the last observation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-30T12:00:00Z'))
    const wrapper = mountApp()
    await startMeasurementSession(wrapper)
    for (const timestamp of [100, 400, 700]) {
      monotonicMs = timestamp
      mockState.inferenceTimestamp!.value = timestamp
      mockState.poses!.value = []
      await nextTick()
    }
    monotonicMs = 900
    mockState.inferenceTimestamp!.value = null
    mockState.poses!.value = []
    await nextTick()
    expect(currentSession().minuteAggregation.value!.lastFrameMs).toBe(700)
    monotonicMs = 120_000
    await measurementSessionButton(wrapper).trigger('click')
    expect(currentSession().minuteAggregation.value!.minutes).toMatchObject([
      { in: 0, out: 0, measuredMs: 60_000, observedMs: 600 },
      { in: 0, out: 0, measuredMs: 60_000, observedMs: 0 },
    ])
    wrapper.unmount()
  })

  it('excludes an in-flight inference started on the same clock tick as Start', async () => {
    const estimatePoses = vi.fn<PoseDetectorLike['estimatePoses']>().mockResolvedValue([])
    mockState.runtimePoseDetectionOptions = {
      detectorFactory: async () => ({
        currentDimension: 256,
        estimatePoses,
        reset: () => {},
        dispose: () => {},
        reconfigureDimension: () => {},
      }),
      now: () => monotonicMs,
    }
    const wrapper = mountApp()
    const video = wrapper.get<HTMLVideoElement>('video')
    const frames = prepareAppVideoFrameHarness(video.element)
    await video.trigger('canplay')
    await flushPromises()
    for (const started of [0, 250, 500, 750, 1000, 1140, 1280, 1420]) {
      monotonicMs = started
      frames.fireFrame(started)
      monotonicMs += 80
      await flushPromises()
    }
    let resolve!: (poses: TensorFlowPose[]) => void
    estimatePoses.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        }),
    )
    monotonicMs = 1600
    frames.fireFrame(monotonicMs)
    await startMeasurementSession(wrapper)
    monotonicMs += 80
    resolve([])
    await flushPromises()
    expect(currentSession().minuteAggregation.value!.lastFrameMs).toBeNull()
    monotonicMs = 1850
    frames.fireFrame(monotonicMs)
    await flushPromises()
    expect(currentSession().minuteAggregation.value!.lastFrameMs).toBe(1850)
    wrapper.unmount()
  })

  it('rejects late frames before tracking, across start, finish and restart', async () => {
    const wrapper = mountApp()
    const tracks = () => wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks
    monotonicMs = 500
    await startMeasurementSession(wrapper)
    await publishPoseFrame(499, 320)
    expect(tracks()).toEqual([])
    expect(currentSession().minuteAggregation.value!.lastFrameMs).toBeNull()
    await publishAToBCrossing(600)
    monotonicMs = 1300
    await measurementSessionButton(wrapper).trigger('click')
    const completed = currentSession().minuteAggregation.value!
    expect(completed.totalIn).toBe(1)
    await publishPoseFrame(1250, 160)
    expect(tracks()).toEqual([])
    expect(currentSession().minuteAggregation.value).toBe(completed)
    monotonicMs = 1500
    await startMeasurementSession(wrapper)
    await publishPoseFrame(1400, 320)
    expect(tracks()).toEqual([])
    expect(currentSession().minuteAggregation.value).toMatchObject({
      minutes: [],
      totalIn: 0,
      totalOut: 0,
      lastFrameMs: null,
    })
    expect(completed.totalIn).toBe(1)
    wrapper.unmount()
  })

  it.each(['quality', 'camera', 'resolution', 'invalid size'] as const)(
    'breaks observation continuity on %s changes and ignores duplicate frames',
    async (change) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-08-30T12:00:00Z'))
      const wrapper = mountApp()
      await startMeasurementSession(wrapper)
      await publishPoseFrame(100, 320)
      await publishPoseFrame(200, 320)
      if (change === 'quality') mockState.poseContinuityEpoch!.value++
      if (change === 'camera') mockState.stream!.value = {} as MediaStream
      if (change === 'resolution') mockState.sourceWidth!.value = 800
      if (change === 'invalid size') {
        mockState.sourceWidth!.value = 0
        await publishPoseFrame(250, 320)
        mockState.sourceWidth!.value = 640
      }
      expect(currentSession().minuteAggregation.value!.lastFrameMs).toBe(200)
      await publishPoseFrame(400, 320)
      await publishPoseFrame(400, 320)
      await publishPoseFrame(350, 320)
      await publishPoseFrame(500, 320)
      monotonicMs = 700
      mockState.poseError!.value = { code: 'inference-failed' }
      await nextTick()
      expect(latestMeasurementResult(wrapper).endReason).toBe('inference-failed')
      expect(currentSession().minuteAggregation.value!.minutes).toMatchObject([
        { measuredMs: 700, observedMs: 200, in: 0, out: 0 },
      ])
      wrapper.unmount()
    },
  )

  it('reviews a complete normal Session from immutable Result data', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-30T05:10:20.123Z'))
    const wrapper = mountApp()

    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    await publishBToACrossing(1_000)
    monotonicMs = 30 * 60_000
    await measurementSessionButton(wrapper).trigger('click')

    const result = latestMeasurementResult(wrapper)
    expect(result).toMatchObject({
      startedAt: '2026-08-30T05:10:20.123Z',
      endedAt: '2026-08-30T05:40:20.123Z',
      endReason: 'user-finish',
      sourceKind: 'camera',
      derivedCounts: { in: 1, out: 1, total: 2 },
      appVersion: '0.1.0',
    })
    const review = wrapper.get('.measurement-result-review')
    expect(review.get('h3').text()).toBe('直前の計測結果')
    expect(review.get('.measurement-result-counts').text()).toContain('IN 1')
    expect(review.get('.measurement-result-counts').text()).toContain('OUT 1')
    expect(review.get('.measurement-result-started-at dd').text()).not.toBe('')
    expect(review.get('.measurement-result-ended-at dd').text()).not.toBe('')
    expect(review.get('.measurement-result-end-reason dd').text()).toBe('操作による終了')
    expect(review.get('.measurement-result-source-kind dd').text()).toBe('カメラ')
    expect(review.attributes('aria-live')).toBeUndefined()
    wrapper.unmount()
  })

  it('re-presents the same latest Result object across ja-en-ja', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-08-30T05:10:20.123Z'))
    const wrapper = mountApp()

    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    monotonicMs = 30 * 60_000
    await measurementSessionButton(wrapper).trigger('click')

    const result = latestMeasurementResult(wrapper)
    const serializedResult = JSON.stringify(result)
    const selector = wrapper.get<HTMLSelectElement>('.locale-selector select')

    expect(wrapper.get('.measurement-result-review h3').text()).toBe('直前の計測結果')
    await selector.setValue('en')

    expect(latestMeasurementResult(wrapper)).toBe(result)
    expect(JSON.stringify(latestMeasurementResult(wrapper))).toBe(serializedResult)
    expect(wrapper.get('.measurement-result-review h3').text()).toBe('Previous measurement result')
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('Ended by user')
    expect(wrapper.get('.measurement-result-source-kind dd').text()).toBe('Camera')
    expect(wrapper.get('.measurement-result-started-at dd').text()).toMatch(/Aug/)

    await selector.setValue('ja')
    expect(latestMeasurementResult(wrapper)).toBe(result)
    expect(wrapper.get('.measurement-result-review h3').text()).toBe('直前の計測結果')
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('操作による終了')
    expect(wrapper.get('.measurement-result-source-kind dd').text()).toBe('カメラ')
    wrapper.unmount()
  })

  it('reviews derived IN and OUT using the direction snapshot taken at Start', async () => {
    const wrapper = mountApp()
    await wrapper.get('.reverse-direction-button').trigger('click')
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    await measurementSessionButton(wrapper).trigger('click')

    const result = latestMeasurementResult(wrapper)
    expect(result.directionMapping.inDirection).toBe('B_TO_A')
    expect(result.rawCounts).toEqual({ aToB: 1, bToA: 0 })
    expect(result.derivedCounts).toEqual({ in: 0, out: 1, total: 1 })
    expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 0')
    expect(wrapper.get('.measurement-result-counts').text()).toContain('OUT 1')
    wrapper.unmount()
  })

  it('does not carry a queued pre-start crossing into the new Session', async () => {
    const wrapper = mountApp()

    await publishPoseFrame(100, 320)
    await publishPoseFrame(350, 320)
    await publishPoseFrame(400, 160)
    monotonicMs = 651
    mockState.inferenceTimestamp!.value = 650
    mockState.poses!.value = [
      {
        trackingId: 1,
        score: 0.9,
        keypoints: [],
        boundingBox: null,
        bottomCenter: { x: 320, y: 160 },
        sourceWidth: 640,
        sourceHeight: 480,
        inferenceTimestamp: 650,
      },
    ]

    await startMeasurementSession(wrapper)
    await nextTick()

    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    await publishPoseFrame(900, 320)
    await publishPoseFrame(1_150, 320)
    await publishPoseFrame(1_200, 160)
    await publishPoseFrame(1_450, 160)
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    wrapper.unmount()
  })

  it('enforces every Start precondition without changing preparation behavior', async () => {
    const wrapper = mountApp()
    const button = () => measurementSessionButton(wrapper)

    expect(button().element.disabled).toBe(false)

    mockState.isDetectionOptimizing!.value = true
    await nextTick()
    expect(button().element.disabled).toBe(true)

    mockState.isDetectionOptimizing!.value = false
    mockState.isDetectionReadyForInteraction!.value = false
    await nextTick()
    expect(button().element.disabled).toBe(true)

    mockState.isDetectionReadyForInteraction!.value = true
    mockState.sourceWidth!.value = 0
    mockState.sourceHeight!.value = 0
    await nextTick()
    expect(button().element.disabled).toBe(true)

    mockState.sourceWidth!.value = 640
    mockState.sourceHeight!.value = 480
    mockState.status!.value = 'switching'
    await nextTick()
    expect(button().element.disabled).toBe(true)

    mockState.status!.value = 'active'
    await nextTick()
    await settingButton(wrapper)?.trigger('click')
    expect(button().element.disabled).toBe(true)
    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('awaiting-start')
    await wrapper.get('.cancel-line-button').trigger('click')
    expect(button().element.disabled).toBe(false)

    mockState.status!.value = 'stopped'
    mockState.stream!.value = null
    await nextTick()
    expect(button().element.disabled).toBe(true)
    wrapper.unmount()
  })

  it.each([
    ['production', 'true'],
    ['autosave-test', 'false'],
  ])('keeps history off throughout a measurement with mode %s and flag %s', async (mode, flag) => {
    vi.stubEnv('MODE', mode)
    vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', flag)
    const locks = stubMeasurementLocks()
    vi.stubGlobal('indexedDB', new IDBFactory())
    const open = vi.spyOn(indexedDB, 'open')
    const wrapper = mountApp()
    try {
      expect(wrapper.find('.measurement-history').exists()).toBe(false)
      await startMeasurementSession(wrapper)
      await publishAToBCrossing()
      await measurementSessionButton(wrapper).trigger('click')
      await wrapper.get('.locale-selector select').setValue('en')
      expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 1')
      expect(wrapper.find('.measurement-history, .measurement-save-status').exists()).toBe(false)
      expect(open).not.toHaveBeenCalled()
      expect(locks.request).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    }
  })

  it('shows memory-only status in both languages during measurement and on its result', async () => {
    vi.stubEnv('MODE', 'autosave-test')
    vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', 'true')
    const locks = stubMeasurementLocks()
    locks.held.add('people-flow-counter:measurement-history')
    const wrapper = mountApp()
    try {
      await startMeasurementSession(wrapper)
      expect(wrapper.get('.measurement-history h2 button').attributes('aria-expanded')).toBe('false')
      const status = () => wrapper.get('.measurement-save-status [role="alert"]').text()
      await vi.waitFor(() => expect(status()).toContain('この計測は端末に保存できません'))
      await publishAToBCrossing()
      await wrapper.get('.locale-selector select').setValue('en')
      expect(status()).toContain('Autosave is unavailable for this measurement')
      await measurementSessionButton(wrapper).trigger('click')
      expect(status()).toContain('page memory only')
      expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 1')
      expect(wrapper.get('.measurement-save-status').text()).not.toContain('Saved on this device')
    } finally {
      wrapper.unmount()
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    }
  })

  it('shows the result before a final commit, reports failure, and updates only after retry', async () => {
    vi.stubEnv('MODE', 'autosave-test')
    vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', 'true')
    stubMeasurementLocks()
    vi.stubGlobal('indexedDB', new IDBFactory())
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const wrapper = mountApp()
    try {
      await startMeasurementSession(wrapper)
      const status = () => wrapper.get('.measurement-save-status').text()
      await vi.waitFor(() => expect(status()).toContain('端末に保存済み'))
      let failWrite!: (reason: Error) => void
      const update = vi.spyOn(history, 'updateSession').mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            failWrite = reject
          }),
      )
      await publishAToBCrossing()
      await measurementSessionButton(wrapper).trigger('click')
      expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 1')
      expect(status()).toContain('端末に保存中')
      expect(status()).not.toContain('端末に保存済み')

      await vi.waitFor(() => expect(update).toHaveBeenCalledOnce())
      failWrite(new Error('Cannot save final checkpoint'))
      await vi.waitFor(() => expect(status()).toContain('端末への保存に失敗'))
      expect(status()).toContain('保存できた範囲')
      await wrapper.get('.locale-selector select').setValue('en')
      expect(status()).toContain('Could not save on this device')
      expect(status()).toContain('Saved through')
      vi.advanceTimersByTime(5000)
      await vi.waitFor(() => expect(status()).toContain('Saved on this device'))
      expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 1')
    } finally {
      wrapper.unmount()
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    }
  })

  it('auto-finishes once on page hidden and keeps the first reason in a source-loss race', async () => {
    const wrapper = mountApp()
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)

    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()

    expect(measurementSessionButton(wrapper).text()).toBe('計測を開始')
    expectFinalAggregation(latestMeasurementResult(wrapper))
    expect(latestMeasurementResult(wrapper).endReason).toBe('page-hidden')
    expect(wrapper.get('.measurement-session-status').text()).toBe(
      '画面が非表示になったため計測を終了しました',
    )
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toEqual([])
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('画面非表示')
    expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 1')

    document.dispatchEvent(new Event('visibilitychange'))
    mockState.stream!.value = null
    await nextTick()
    expect(latestMeasurementResult(wrapper).endReason).toBe('page-hidden')
    expect(wrapper.get('.measurement-session-status').text()).toContain('画面が非表示')

    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(measurementSessionButton(wrapper).text()).toBe('計測を開始')
    wrapper.unmount()
  })

  it('uses the existing Camera stream loss signal to auto-finish a running Session', async () => {
    const wrapper = mountApp()
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()

    mockState.stream!.value = null
    await nextTick()

    expect(measurementSessionButton(wrapper).text()).toBe('計測を開始')
    expectFinalAggregation(latestMeasurementResult(wrapper))
    expect(latestMeasurementResult(wrapper).endReason).toBe('source-lost')
    expect(wrapper.get('.measurement-session-status').text()).toBe(
      'カメラ入力が停止したため計測を終了しました',
    )
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toEqual([])
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('カメラ入力停止')
    expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 1')
    wrapper.unmount()
  })

  it('keeps measuring empty frames and preserves both counts once on inference failure', async () => {
    const wrapper = mountApp()
    const panel = wrapper.getComponent(CounterPanel)
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    await publishBToACrossing(1_000)
    mockState.poses!.value = []
    monotonicMs = 1_700
    mockState.inferenceTimestamp!.value = 1_700
    await nextTick()
    expect(panel.props('sessionRunning')).toBe(true)
    expect(panel.props('latestResult')).toBeNull()

    mockState.poseError!.value = { code: 'inference-failed' }
    // A queued user finish must not supersede the interruption, even before Vue renders.
    panel.vm.$emit('finish-session')
    await nextTick()
    const result = latestMeasurementResult(wrapper)
    expectFinalAggregation(result)
    expect(result).toMatchObject({
      endReason: 'inference-failed',
      rawCounts: { aToB: 1, bToA: 1 },
      derivedCounts: { in: 1, out: 1, total: 2 },
    })
    expect(panel.props('sessionRunning')).toBe(false)
    expect(measurementSessionButton(wrapper).element.disabled).toBe(true)
    expect(wrapper.get('.measurement-session-status').text()).toContain('計測を中断')
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('推論エラーによる中断')
    expect(wrapper.get('.measurement-result-review').text()).toContain('通過人数に漏れがある可能性')

    await wrapper.get('.locale-selector select').setValue('en')
    expect(wrapper.get('.measurement-session-status').text()).toContain('Measurement interrupted')
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('Inference error')
    expect(wrapper.get('.measurement-result-review').text()).toContain('may be incomplete')

    mockState.poseError!.value = { code: 'inference-failed' }
    panel.vm.$emit('start-session')
    mockState.stream!.value = null
    await publishAToBCrossing(2_000)
    expect(panel.props('total')).toBe(2)
    expect(latestMeasurementResult(wrapper)).toBe(result)
    wrapper.unmount()
  })

  it('requires detection readiness after failure and starts a fresh count with a reused tracking ID', async () => {
    const wrapper = mountApp()
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    mockState.isDetectionReadyForInteraction!.value = false
    mockState.poseError!.value = { code: 'inference-failed' }
    await nextTick()
    const interrupted = latestMeasurementResult(wrapper)

    mockState.poseError!.value = null
    await nextTick()
    expect(measurementSessionButton(wrapper).element.disabled).toBe(true)
    mockState.isDetectionReadyForInteraction!.value = true
    await nextTick()
    await startMeasurementSession(wrapper)
    // ID 1 reappears on the opposite side, with no observed crossing in this session.
    await publishPoseFrame(800, 320)
    await publishPoseFrame(1_050, 320)
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    await publishPoseFrame(1_200, 160)
    await publishPoseFrame(1_450, 160)
    await measurementSessionButton(wrapper).trigger('click')
    const next = latestMeasurementResult(wrapper)
    expect(next.sessionId).not.toBe(interrupted.sessionId)
    expect(next.endReason).toBe('user-finish')
    expect(next.derivedCounts).toEqual({ in: 1, out: 0, total: 1 })
    wrapper.unmount()
  })

  it('starts a next Session with a reset Counter while preserving Camera and latest Result', async () => {
    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const stream = mockState.stream!.value

    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    await measurementSessionButton(wrapper).trigger('click')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(latestMeasurementResult(wrapper).endReason).toBe('user-finish')
    const resultA = latestMeasurementResult(wrapper)
    const reviewA = wrapper.get('.measurement-result-review').text()

    await wrapper.get('.reverse-direction-button').trigger('click')
    await wrapper.get('.camera-settings-panel select').setValue('camera-2')
    expect(mockState.switchDevice).toHaveBeenCalledWith('camera-2')
    await settingButton(wrapper)?.trigger('click')
    const lineOverlay = wrapper.getComponent(CountingLineOverlay)
    lineOverlay.vm.$emit('draft-start', { x: 0.1, y: 0.25 })
    await nextTick()
    lineOverlay.vm.$emit('draft-finish', { x: 0.9, y: 0.75 })
    await nextTick()
    await wrapper.get('.confirm-line-button').trigger('click')
    expect(wrapper.get('.measurement-result-review').text()).toBe(reviewA)
    expect(latestMeasurementResult(wrapper)).toBe(resultA)

    await startMeasurementSession(wrapper)

    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    expect(latestMeasurementResult(wrapper)).toBe(resultA)
    expect(wrapper.find('.measurement-result-review').exists()).toBe(false)
    expect(wrapper.getComponent(CounterPanel).props('inDirection')).toBe('B_TO_A')
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toMatchObject({
      p1: { x: 0.1, y: 0.25 },
      p2: { x: 0.9, y: 0.75 },
    })
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(wrapper.getComponent(CameraView).props('source')).toEqual({ kind: 'camera', stream })

    await measurementSessionButton(wrapper).trigger('click')
    const resultB = latestMeasurementResult(wrapper)
    expect(resultB).not.toBe(resultA)
    expect(resultB.sessionId).not.toBe(resultA.sessionId)
    expect(resultB.derivedCounts).toEqual({ in: 0, out: 0, total: 0 })
    expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 0')
    expect(wrapper.get('.measurement-result-counts').text()).toContain('OUT 0')
    wrapper.unmount()
  })

  it('keeps latest Result immutable when the finished Counter is reset while idle', async () => {
    const wrapper = mountApp()
    await startMeasurementSession(wrapper)
    await publishAToBCrossing()
    await measurementSessionButton(wrapper).trigger('click')

    const result = latestMeasurementResult(wrapper)
    const review = wrapper.get('.measurement-result-review').text()
    expect(result.endReason).toBe('user-finish')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    await wrapper.get('.reset-button').trigger('click')
    const dialogButtons = wrapper.findAll('dialog button')
    await dialogButtons[1]!.trigger('click')
    await flushPromises()
    await nextTick()

    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(0)
    expect(latestMeasurementResult(wrapper)).toBe(result)
    expect(wrapper.get('.measurement-result-review').text()).toBe(review)
    expect(measurementSessionButton(wrapper).text()).toBe('計測を開始')
    wrapper.unmount()
  })

  it('resets only Line Crossing continuity when Pose quality changes', async () => {
    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const lineOverlay = wrapper.getComponent(CountingLineOverlay)
    const confirmedLine = lineOverlay.props('line')
    const inDirection = lineOverlay.props('inDirection')

    await startMeasurementSession(wrapper)

    await publishPoseFrame(100, 320)
    await publishPoseFrame(350, 320)
    await publishPoseFrame(400, 160)
    await publishPoseFrame(650, 160)

    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toHaveLength(1)

    mockState.poseContinuityEpoch!.value += 1
    await nextTick()

    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toEqual([])
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(1)
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toEqual(confirmedLine)
    expect(wrapper.getComponent(CountingLineOverlay).props('inDirection')).toBe(inDirection)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    wrapper.unmount()
  })

  it('preserves App state and resumes High inference after adaptive reconfiguration fails', async () => {
    const clock = { value: 0 }
    let currentPoseY: number | null = null
    const estimatePoses = vi.fn<PoseDetectorLike['estimatePoses']>(() => {
      const poses: TensorFlowPose[] =
        currentPoseY === null
          ? []
          : [
              {
                id: 1,
                score: 0.9,
                keypoints: [],
                box: {
                  xMin: 280,
                  yMin: currentPoseY - 100,
                  xMax: 360,
                  yMax: currentPoseY,
                  width: 80,
                  height: 100,
                },
              },
            ]
      return Promise.resolve(poses)
    })
    const reconfigureDimension = vi.fn<PoseDetectorLike['reconfigureDimension']>(() => {
      throw new Error('dimension reconfiguration failed')
    })
    const detector: PoseDetectorLike = {
      currentDimension: 256,
      estimatePoses,
      reconfigureDimension,
      reset: vi.fn<() => void>(),
      dispose: vi.fn<() => void>(),
    }
    const detectorFactory = vi.fn<PoseDetectorFactory>().mockResolvedValue(detector)
    mockState.runtimePoseDetectionOptions = {
      detectorFactory,
      now: () => clock.value,
      targetInferenceFps: 8,
    }

    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const videoWrapper = wrapper.get<HTMLVideoElement>('video')
    const video = videoWrapper.element
    const stream = mockState.stream!.value
    const videoFrames = prepareAppVideoFrameHarness(video)
    await videoWrapper.trigger('canplay')
    await flushPromises()

    async function fireInference(
      startedAt: number,
      durationMs: number,
      poseY: number | null,
    ): Promise<void> {
      currentPoseY = poseY
      clock.value = startedAt
      videoFrames.fireFrame(startedAt)
      clock.value = startedAt + durationMs
      await flushPromises()
      await nextTick()
    }

    // Reach the UI-only early-ready threshold, then confirm a non-default horizontal line.
    for (const startedAt of [0, 250, 500, 750, 1000, 1140, 1280, 1420]) {
      await fireInference(startedAt, 80, null)
    }
    expect(settingButton(wrapper)!.element.disabled).toBe(false)
    await settingButton(wrapper)?.trigger('click')
    const lineOverlay = wrapper.getComponent(CountingLineOverlay)
    lineOverlay.vm.$emit('draft-start', { x: 0.1, y: 0.5 })
    await nextTick()
    lineOverlay.vm.$emit('draft-finish', { x: 0.9, y: 0.5 })
    await nextTick()
    await wrapper.get('.confirm-line-button').trigger('click')
    const reverseButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'IN / OUT方向を反転')
    await reverseButton?.trigger('click')

    await startMeasurementSession(wrapper)

    // Build one count and live per-track Line Crossing continuity before failure.
    await fireInference(1600, 80, 320)
    await fireInference(1850, 80, 320)
    await fireInference(2000, 80, 160)
    await fireInference(2250, 80, 160)

    const details = wrapper.get<HTMLDetailsElement>('details')
    details.element.open = true
    await details.trigger('toggle')
    const counterBefore = {
      inCount: wrapper.getComponent(CounterPanel).props('inCount'),
      outCount: wrapper.getComponent(CounterPanel).props('outCount'),
      total: wrapper.getComponent(CounterPanel).props('total'),
      inDirection: wrapper.getComponent(CounterPanel).props('inDirection'),
    }
    const rawCountsBefore = wrapper.get('.raw-counter-values').text()
    const confirmedLine = wrapper.getComponent(CountingLineOverlay).props('line')
    const confirmedLineBefore = {
      id: confirmedLine.id,
      p1: { ...confirmedLine.p1 },
      p2: { ...confirmedLine.p2 },
    }

    expect(counterBefore.total).toBe(1)
    expect(counterBefore.inDirection).toBe('B_TO_A')
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toHaveLength(1)
    expect(confirmedLineBefore).toMatchObject({
      p1: { x: 0.1, y: 0.5 },
      p2: { x: 0.9, y: 0.5 },
    })

    // Complete the real slow-profile policy window and fail its single 192 request.
    let failureStartedAt = 0
    for (let index = 1; index <= 12; index += 1) {
      failureStartedAt = 2250 + index * 300
      await fireInference(failureStartedAt, 160, 160)
      if (reconfigureDimension.mock.calls.length > 0) break
    }

    const diagnosticsAfterFailure = wrapper.get('.performance-diagnostics').text()
    expect(reconfigureDimension).toHaveBeenCalledExactlyOnceWith(192)
    expect(diagnosticsAfterFailure).toContain('Active QualityHigh (256)')
    expect(diagnosticsAfterFailure).toContain('Performance Phasewarming')
    expect(diagnosticsAfterFailure).toContain('Reconfiguration Statefailed')
    expect(diagnosticsAfterFailure).toContain(
      'Reconfiguration Errordimension-reconfiguration-failed',
    )
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toEqual([])
    expect(wrapper.getComponent(CounterPanel).props()).toMatchObject(counterBefore)
    expect(wrapper.get('.raw-counter-values').text()).toBe(rawCountsBefore)
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toEqual(confirmedLineBefore)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(wrapper.getComponent(CameraView).props('source')).toEqual({ kind: 'camera', stream })
    expect(mockState.startCamera).not.toHaveBeenCalled()
    expect(detectorFactory).toHaveBeenCalledOnce()

    // High inference resumes and creates fresh Line Crossing continuity.
    const callsAfterFailure = estimatePoses.mock.calls.length
    const recoveryStartedAt = failureStartedAt + 300
    await fireInference(recoveryStartedAt, 80, 160)
    expect(estimatePoses).toHaveBeenCalledTimes(callsAfterFailure + 1)
    expect(wrapper.getComponent(PoseOverlay).props('lineCrossingDebug')!.tracks).toHaveLength(1)
    expect(wrapper.find('.detection-optimization-notice').exists()).toBe(false)
    expect(settingButton(wrapper)!.element.disabled).toBe(true)

    // A second slow window may recommend Reduced, but failed state prevents retry loops.
    for (let index = 1; index <= 4; index += 1) {
      await fireInference(recoveryStartedAt + index * 250, 160, 160)
    }
    for (let index = 1; index <= 12; index += 1) {
      await fireInference(recoveryStartedAt + 1000 + index * 300, 160, 160)
    }

    expect(reconfigureDimension).toHaveBeenCalledOnce()
    expect(wrapper.get('.performance-diagnostics').text()).toContain('Active QualityHigh (256)')
    expect(wrapper.getComponent(CounterPanel).props()).toMatchObject(counterBefore)
    expect(wrapper.getComponent(CountingLineOverlay).props('line')).toEqual(confirmedLineBefore)
    wrapper.unmount()
  })

  it('shows downshift facts without duplicate recommendation fields after Reduced', async () => {
    const wrapper = mountApp()
    mockState.activeQuality!.value = 'reduced'
    mockState.downshiftReason!.value = 'compute-and-gap-slow'

    const details = wrapper.get<HTMLDetailsElement>('.debug-details')
    details.element.open = true
    await details.trigger('toggle')

    expect(wrapper.get('.performance-summary').text()).toContain('Active QualityReduced (192)')
    expect(wrapper.get('.performance-summary').text()).toContain(
      'Downshift Reasoncompute-and-gap-slow',
    )
    expect(wrapper.get('.performance-diagnostic-details').text()).not.toContain(
      'Recommended Quality',
    )
    expect(wrapper.get('.performance-diagnostic-details').text()).not.toContain(
      'Recommendation Reason',
    )
  })

  it('keeps Camera settings closed and detection state unchanged through line editing', async () => {
    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const stream = mockState.stream!.value
    const initialVideoConnections = mockState.setVideoElement.mock.calls.length
    const initialCounterTotal = wrapper.getComponent(CounterPanel).props('total')

    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('#camera-settings-panel').exists()).toBe(true)
    await wrapper.get('.detection-overlay-toggle input').setValue(false)
    await wrapper.get('.camera-settings-toggle').trigger('click')

    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('#camera-settings-panel').exists()).toBe(false)
    expect(wrapper.find('.detection-overlay-toggle').exists()).toBe(true)

    await settingButton(wrapper)?.trigger('click')
    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('#camera-settings-panel').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('.detection-overlay-toggle input').element.checked).toBe(
      false,
    )

    await wrapper.get('.cancel-line-button').trigger('click')
    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(initialCounterTotal)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(mockState.stream!.value).toBe(stream)
    expect(mockState.setVideoElement).toHaveBeenCalledTimes(initialVideoConnections)
    expect(mockState.startCamera).not.toHaveBeenCalled()
    expect(mockState.switchDevice).not.toHaveBeenCalled()
    expect(mockState.switchFacingMode).not.toHaveBeenCalled()
  })

  it('keeps Camera controls visible and disables switching controls while stream is null', async () => {
    const wrapper = mountApp()

    mockState.status!.value = 'switching'
    mockState.stream!.value = null
    await nextTick()

    const cameraControls = wrapper.getComponent(CameraControls)
    expect(wrapper.findAllComponents(CameraControls)).toHaveLength(1)
    expect(cameraControls.get<HTMLSelectElement>('select').element.disabled).toBe(true)
    expect(cameraControls.get<HTMLFieldSetElement>('fieldset').element.disabled).toBe(true)
    expect(cameraControls.get<HTMLButtonElement>('.camera-stop-button').element.disabled).toBe(
      false,
    )
  })

  it('keeps a disabled Camera start action in the stage while permission is being requested', async () => {
    const wrapper = mountApp()

    mockState.status!.value = 'requesting'
    mockState.stream!.value = null
    await nextTick()

    const startButton = wrapper.get<HTMLButtonElement>('.camera-start-button')
    expect(wrapper.get('.camera-empty-state').text()).toContain('Cameraの使用許可を確認しています')
    expect(startButton.text()).toBe('Camera開始')
    expect(startButton.element.disabled).toBe(true)
    expect(wrapper.findComponent(CameraControls).exists()).toBe(false)
  })

  it('orders editing controls by Camera, line controls, Counter, Camera controls, Debug', async () => {
    const wrapper = mountApp()
    await settingButton(wrapper)?.trigger('click')

    const camera = wrapper.get('.camera-column').element
    const lineControls = wrapper.getComponent(CountingLineControls).element
    const counter = wrapper.getComponent(CounterPanel).element
    const cameraControls = wrapper.getComponent(CameraControls).element
    const debug = wrapper.get('.debug-details').element

    expect(wrapper.findAllComponents(CameraControls)).toHaveLength(1)
    expect(wrapper.findAllComponents(CountingLineControls)).toHaveLength(1)
    expect(lineControls.textContent).toContain('判定線設定中')
    expect(lineControls.textContent).not.toContain('IN / OUT方向を反転')
    expect(
      camera.compareDocumentPosition(lineControls) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      lineControls.compareDocumentPosition(counter) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      counter.compareDocumentPosition(cameraControls) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      cameraControls.compareDocumentPosition(debug) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
  })

  it('preserves CameraView and video identity through editing, preview, confirm, and cancel', async () => {
    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const initialVideoConnections = mockState.setVideoElement.mock.calls.length

    await settingButton(wrapper)?.trigger('click')
    let overlay = wrapper.getComponent(CountingLineOverlay)
    overlay.vm.$emit('draft-start', { x: 0.1, y: 0.2 })
    await nextTick()
    overlay.vm.$emit('draft-finish', { x: 0.9, y: 0.8 })
    await nextTick()

    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)

    await wrapper.get('.confirm-line-button').trigger('click')
    await settingButton(wrapper)?.trigger('click')
    await wrapper.get('.cancel-line-button').trigger('click')
    overlay = wrapper.getComponent(CountingLineOverlay)

    expect(overlay.props('editingMode')).toBe('inactive')
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(mockState.setVideoElement).toHaveBeenCalledTimes(initialVideoConnections)
    expect(mockState.startCamera).not.toHaveBeenCalled()
    expect(mockState.switchDevice).not.toHaveBeenCalled()
    expect(mockState.switchFacingMode).not.toHaveBeenCalled()
  })

  it('gives Reset dialog Escape priority over line editing', async () => {
    const wrapper = mountApp({ attachTo: document.body })
    await settingButton(wrapper)?.trigger('click')
    const resetButton = wrapper.get<HTMLButtonElement>('.reset-button')
    resetButton.element.disabled = false
    await resetButton.trigger('click')

    expect(wrapper.find('dialog').exists()).toBe(true)
    await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
    await nextTick()

    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('awaiting-start')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await nextTick()

    expect(wrapper.getComponent(CountingLineOverlay).props('editingMode')).toBe('inactive')
    expect(document.activeElement).toBe(settingButton(wrapper)?.element)
    wrapper.unmount()
  })

  it('toggles detection rendering without reconnecting Camera or Pose Detection', async () => {
    const wrapper = mountApp()
    const cameraView = wrapper.getComponent(CameraView).vm.$
    const video = wrapper.get('video').element
    const stream = mockState.stream!.value
    const initialVideoConnections = mockState.setVideoElement.mock.calls.length
    const initialCounterTotal = wrapper.getComponent(CounterPanel).props('total')
    const toggle = wrapper.get<HTMLInputElement>('.detection-overlay-toggle input')

    expect(toggle.element.checked).toBe(true)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(true)

    await toggle.setValue(false)

    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(false)
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(initialCounterTotal)
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.get('video').element).toBe(video)
    expect(mockState.stream!.value).toBe(stream)
    expect(mockState.setVideoElement).toHaveBeenCalledTimes(initialVideoConnections)
    expect(mockState.startCamera).not.toHaveBeenCalled()
    expect(mockState.switchDevice).not.toHaveBeenCalled()
    expect(mockState.switchFacingMode).not.toHaveBeenCalled()
  })

  it('keeps detection, Skeleton, and Debug rendering independent', async () => {
    const wrapper = mountApp()
    const details = wrapper.get<HTMLDetailsElement>('.debug-details')
    const detectionToggle = wrapper.get<HTMLInputElement>('.detection-overlay-toggle input')

    await wrapper.get('.camera-settings-toggle').trigger('click')
    await detectionToggle.setValue(false)
    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(false)

    details.element.open = true
    await details.trigger('toggle')
    expect(wrapper.getComponent(PoseOverlay).props('showDebugOverlay')).toBe(true)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(false)
    expect(wrapper.find('.event-log').exists()).toBe(true)

    const skeletonToggle = wrapper.get<HTMLInputElement>('.skeleton-toggle input')
    expect(skeletonToggle.element.checked).toBe(false)
    await skeletonToggle.setValue(true)
    expect(wrapper.getComponent(PoseOverlay).props('showSkeleton')).toBe(true)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(false)

    details.element.open = false
    await details.trigger('toggle')
    expect(wrapper.getComponent(PoseOverlay).props('showDebugOverlay')).toBe(false)
    expect(wrapper.getComponent(PoseOverlay).props('showSkeleton')).toBe(true)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(false)
    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.event-log').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('.detection-overlay-toggle input').element.checked).toBe(
      false,
    )
  })
})
