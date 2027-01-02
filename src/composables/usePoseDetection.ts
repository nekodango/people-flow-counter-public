import { computed, onScopeDispose, readonly, ref, shallowReadonly, shallowRef } from 'vue'

import {
  createMoveNetDetector,
  type MoveNetInputDimension,
  type PoseDetectorConfig,
  type PoseDetectorFactory,
  type PoseDetectorLike,
} from '@/ml/createMoveNetDetector'
import {
  createPosePerformancePolicyState,
  isPoseInteractionReadyEarly,
  recordPosePerformanceSample,
} from '@/domain/posePerformancePolicy'
import type {
  DetectedPose,
  PoseDetectorError,
  PoseDetectorErrorCode,
  PoseDetectorStatus,
} from '@/types/pose'
import { normalizePoses } from '@/types/pose'
import type {
  PoseDownshiftReason,
  PosePerformancePhase,
  PoseQuality,
  PoseQualityReconfigurationErrorCode,
  PoseQualityReconfigurationState,
} from '@/types/posePerformance'

export const POSE_DETECTION_SETTINGS = Object.freeze({
  multiPoseMaxDimension: 256 as MoveNetInputDimension,
  minPoseScore: 0.25,
  targetInferenceFps: 8,
})

const REDUCED_INPUT_DIMENSION: MoveNetInputDimension = 192

export interface UsePoseDetectionOptions {
  detectorFactory?: PoseDetectorFactory
  now?: () => number
  targetInferenceFps?: number
}

const DETECTOR_CONFIG: PoseDetectorConfig = Object.freeze({
  modelType: 'MultiPose.Lightning',
  enableSmoothing: true,
  enableTracking: true,
  trackerType: 'boundingBox',
  multiPoseMaxDimension: POSE_DETECTION_SETTINGS.multiPoseMaxDimension,
  minPoseScore: POSE_DETECTION_SETTINGS.minPoseScore,
})

function createError(code: PoseDetectorErrorCode): PoseDetectorError {
  return { code }
}

export function usePoseDetection(options: UsePoseDetectionOptions = {}) {
  const poses = shallowRef<DetectedPose[]>([])
  const status = ref<PoseDetectorStatus>('idle')
  const error = ref<PoseDetectorError | null>(null)
  const inferenceFps = ref(0)
  const inferenceTimeMs = ref(0)
  const inferenceTimestamp = ref<number | null>(null)
  const sourceWidth = ref(0)
  const sourceHeight = ref(0)
  const performancePolicyState = shallowRef(createPosePerformancePolicyState())
  const performanceEpoch = ref(0)
  const activeQuality = ref<PoseQuality>('high')
  const reconfigurationState = ref<PoseQualityReconfigurationState>('high')
  const reconfigurationError = ref<PoseQualityReconfigurationErrorCode | null>(null)
  const downshiftReason = ref<PoseDownshiftReason | null>(null)
  const poseContinuityEpoch = ref(0)
  const isDetectionOptimizing = ref(false)
  const isDetectionReadyForInteraction = ref(false)

  const detectorFactory = options.detectorFactory ?? createMoveNetDetector
  const now = options.now ?? (() => performance.now())
  const targetInferenceFps =
    options.targetInferenceFps ?? POSE_DETECTION_SETTINGS.targetInferenceFps
  const minimumInferenceInterval = 1000 / targetInferenceFps

  let detector: PoseDetectorLike | null = null
  let detectorPromise: Promise<PoseDetectorLike | null> | null = null
  let videoElement: HTMLVideoElement | null = null
  let disposed = false
  let generation = 0
  let startedInferenceSequence = 0
  let publishedInferenceSequence = 0
  let inFlight = false
  let resetPending = false
  let disposePending: PoseDetectorLike | null = null
  let frameRequestId: number | null = null
  let frameRequestMode: 'video' | 'animation' | null = null
  let lastInferenceStartedAt = Number.NEGATIVE_INFINITY
  let lastAcceptedInferenceAt: number | null = null
  let lastVideoTime = Number.NEGATIVE_INFINITY
  let performanceSourceWidth = 0
  let performanceSourceHeight = 0
  let reconfigurationRequested = false
  let pendingDownshiftReason: PoseDownshiftReason | null = null
  let interactionReadinessRecoveryPending = false

  const detectedCount = computed(() => poses.value.length)
  const performancePhase = computed<PosePerformancePhase>(() =>
    reconfigurationState.value === 'reconfiguring'
      ? 'reconfiguring'
      : performancePolicyState.value.phase,
  )
  const performanceStatistics = computed(() => performancePolicyState.value.statistics)
  const recommendedQuality = computed<PoseQuality>(() =>
    activeQuality.value === 'reduced' ? 'reduced' : performancePolicyState.value.recommendedQuality,
  )
  const recommendationReason = computed(() =>
    activeQuality.value === 'reduced' && downshiftReason.value
      ? downshiftReason.value
      : performancePolicyState.value.recommendationReason,
  )

  function resetPerformanceSampling(): void {
    performancePolicyState.value = createPosePerformancePolicyState()
    performanceSourceWidth = 0
    performanceSourceHeight = 0
    performanceEpoch.value += 1
  }

  function resetMetrics(): void {
    inferenceFps.value = 0
    inferenceTimeMs.value = 0
    inferenceTimestamp.value = null
    lastInferenceStartedAt = Number.NEGATIVE_INFINITY
    lastAcceptedInferenceAt = null
    lastVideoTime = Number.NEGATIVE_INFINITY
    resetPerformanceSampling()
  }

  function isDownshiftReason(value: string): value is PoseDownshiftReason {
    return value === 'compute-and-gap-slow' || value === 'compute-and-long-gap'
  }

  function requestReducedQuality(reason: PoseDownshiftReason): boolean {
    if (
      disposed ||
      activeQuality.value !== 'high' ||
      reconfigurationState.value !== 'high' ||
      reconfigurationRequested
    ) {
      return false
    }

    reconfigurationRequested = true
    pendingDownshiftReason = reason
    interactionReadinessRecoveryPending = false
    isDetectionOptimizing.value = true
    reconfigurationState.value = 'reconfiguring'
    generation += 1
    cancelFrameRequest()
    poses.value = []
    inferenceTimestamp.value = null
    return true
  }

  function recordSuccessfulInference(
    startedAt: number,
    durationMs: number,
    currentSourceWidth: number,
    currentSourceHeight: number,
  ): boolean {
    const previousSourceWidth = performanceSourceWidth || sourceWidth.value
    const previousSourceHeight = performanceSourceHeight || sourceHeight.value
    if (
      previousSourceWidth > 0 &&
      previousSourceHeight > 0 &&
      (previousSourceWidth !== currentSourceWidth || previousSourceHeight !== currentSourceHeight)
    ) {
      resetPerformanceSampling()
    }

    performanceSourceWidth = currentSourceWidth
    performanceSourceHeight = currentSourceHeight
    performancePolicyState.value = recordPosePerformanceSample(performancePolicyState.value, {
      startedAt,
      durationMs,
    })

    const policy = performancePolicyState.value
    const recommendationReason = policy.recommendationReason
    // A failed dimension switch stays at High. A new source can still finish warming up at High.
    const shouldDownshift =
      reconfigurationState.value === 'high' &&
      policy.recommendedQuality === 'reduced' &&
      isDownshiftReason(recommendationReason)
    if (
      !isDetectionReadyForInteraction.value &&
      !shouldDownshift &&
      (isPoseInteractionReadyEarly(policy.statistics) || policy.phase === 'stable')
    ) {
      isDetectionReadyForInteraction.value = true
    }

    return shouldDownshift ? requestReducedQuality(recommendationReason) : false
  }

  function cancelFrameRequest(): void {
    if (frameRequestId === null) return

    if (frameRequestMode === 'video' && videoElement?.cancelVideoFrameCallback) {
      videoElement.cancelVideoFrameCallback(frameRequestId)
    } else if (frameRequestMode === 'animation') {
      cancelAnimationFrame(frameRequestId)
    }

    frameRequestId = null
    frameRequestMode = null
  }

  function resetTrackerWhenSafe(): void {
    if (!detector) return
    if (inFlight) {
      resetPending = true
      return
    }

    detector.reset()
    resetPending = false
  }

  function invalidateCurrentSource(nextStatus: PoseDetectorStatus): void {
    generation += 1
    cancelFrameRequest()
    isDetectionOptimizing.value = false
    isDetectionReadyForInteraction.value = false
    interactionReadinessRecoveryPending = false
    poses.value = []
    sourceWidth.value = 0
    sourceHeight.value = 0
    resetMetrics()
    resetTrackerWhenSafe()
    status.value = nextStatus
  }

  function isVideoReady(video: HTMLVideoElement): boolean {
    return (
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    )
  }

  async function ensureDetector(): Promise<PoseDetectorLike | null> {
    if (disposed) return null
    if (detector) return detector
    if (detectorPromise) return detectorPromise

    status.value = 'loading'
    error.value = null

    detectorPromise = detectorFactory(DETECTOR_CONFIG)
      .then((createdDetector) => {
        if (disposed) {
          createdDetector.dispose()
          return null
        }

        detector = createdDetector
        status.value = 'ready'
        return createdDetector
      })
      .catch((cause: unknown) => {
        if (disposed) return null

        error.value =
          typeof cause === 'object' &&
          cause !== null &&
          'code' in cause &&
          cause.code === 'backend-unavailable'
            ? createError('backend-unavailable')
            : createError('model-load-failed')
        status.value = 'error'
        return null
      })
      .finally(() => {
        detectorPromise = null
      })

    return detectorPromise
  }

  function scheduleNextFrame(): void {
    if (
      disposed ||
      reconfigurationState.value === 'reconfiguring' ||
      frameRequestId !== null ||
      !detector ||
      !videoElement ||
      document.hidden
    ) {
      return
    }

    const scheduledGeneration = generation
    if (typeof videoElement.requestVideoFrameCallback === 'function') {
      frameRequestMode = 'video'
      frameRequestId = videoElement.requestVideoFrameCallback((frameTime) => {
        if (scheduledGeneration !== generation) return
        frameRequestId = null
        frameRequestMode = null
        scheduleNextFrame()
        considerInference(frameTime, true)
      })
      return
    }

    frameRequestMode = 'animation'
    frameRequestId = requestAnimationFrame((frameTime) => {
      if (scheduledGeneration !== generation) return
      frameRequestId = null
      frameRequestMode = null
      scheduleNextFrame()
      considerInference(frameTime, false)
    })
  }

  function finishDeferredLifecycleWork(): void {
    if (resetPending && detector && !disposed) {
      detector.reset()
      resetPending = false
    }

    if (disposePending) {
      disposePending.dispose()
      disposePending = null
    }
  }

  function finishPendingQualityReconfiguration(): void {
    if (!reconfigurationRequested) return

    const reason = pendingDownshiftReason
    const currentDetector = detector
    reconfigurationRequested = false
    pendingDownshiftReason = null

    if (disposed || !currentDetector || !videoElement || !reason) {
      isDetectionOptimizing.value = false
      reconfigurationState.value = activeQuality.value
      return
    }

    try {
      currentDetector.reconfigureDimension(REDUCED_INPUT_DIMENSION)
      if (currentDetector.currentDimension !== REDUCED_INPUT_DIMENSION) {
        throw new Error('Detector did not apply the Reduced input dimension')
      }

      activeQuality.value = 'reduced'
      downshiftReason.value = reason
      reconfigurationState.value = 'reduced'
      reconfigurationError.value = null
      interactionReadinessRecoveryPending = false
    } catch {
      isDetectionOptimizing.value = false
      reconfigurationState.value = 'failed'
      reconfigurationError.value = 'dimension-reconfiguration-failed'
      interactionReadinessRecoveryPending = true
    }

    poses.value = []
    resetMetrics()
    poseContinuityEpoch.value += 1
    status.value = 'ready'
    scheduleNextFrame()
  }

  async function runInference(
    currentDetector: PoseDetectorLike,
    currentVideo: HTMLVideoElement,
    currentGeneration: number,
    inferenceStartedAt: number,
  ): Promise<void> {
    inFlight = true
    const sequence = ++startedInferenceSequence
    const startedAt = now()

    try {
      const rawPoses = await currentDetector.estimatePoses(
        currentVideo,
        { flipHorizontal: false },
        startedAt,
      )
      const finishedAt = now()

      if (
        disposed ||
        generation !== currentGeneration ||
        detector !== currentDetector ||
        videoElement !== currentVideo
      ) {
        return
      }

      const durationMs = Math.max(0, finishedAt - startedAt)
      const downshiftRequested = recordSuccessfulInference(
        startedAt,
        durationMs,
        currentVideo.videoWidth,
        currentVideo.videoHeight,
      )
      if (downshiftRequested) return

      sourceWidth.value = currentVideo.videoWidth
      sourceHeight.value = currentVideo.videoHeight
      poses.value = normalizePoses(
        rawPoses,
        currentVideo.videoWidth,
        currentVideo.videoHeight,
        startedAt,
      )
      publishedInferenceSequence = sequence
      inferenceTimestamp.value = startedAt
      inferenceTimeMs.value = durationMs
      inferenceFps.value =
        lastAcceptedInferenceAt === null
          ? 0
          : 1000 / Math.max(1, inferenceStartedAt - lastAcceptedInferenceAt)
      lastAcceptedInferenceAt = inferenceStartedAt
      status.value = 'running'
      error.value = null
      if (
        !isDetectionReadyForInteraction.value &&
        (activeQuality.value === 'reduced' || interactionReadinessRecoveryPending)
      ) {
        isDetectionReadyForInteraction.value = true
        interactionReadinessRecoveryPending = false
      }
      if (isDetectionOptimizing.value && activeQuality.value === 'reduced') {
        isDetectionOptimizing.value = false
      }
    } catch {
      if (
        !disposed &&
        generation === currentGeneration &&
        detector === currentDetector &&
        videoElement === currentVideo
      ) {
        invalidateCurrentSource('error')
        error.value = createError('inference-failed')
      }
    } finally {
      inFlight = false
      finishDeferredLifecycleWork()
      finishPendingQualityReconfiguration()
    }
  }

  function considerInference(frameTime: number, isVideoFrame: boolean): void {
    const currentVideo = videoElement
    const currentDetector = detector

    if (
      disposed ||
      inFlight ||
      reconfigurationState.value === 'reconfiguring' ||
      !currentVideo ||
      !currentDetector ||
      document.hidden ||
      !isVideoReady(currentVideo) ||
      frameTime - lastInferenceStartedAt < minimumInferenceInterval
    ) {
      return
    }

    if (!isVideoFrame && currentVideo.currentTime === lastVideoTime) return

    lastVideoTime = currentVideo.currentTime
    lastInferenceStartedAt = frameTime
    void runInference(currentDetector, currentVideo, generation, frameTime)
  }

  async function startForCurrentVideo(): Promise<void> {
    const currentVideo = videoElement
    if (!currentVideo || disposed || document.hidden) return

    const currentDetector = await ensureDetector()
    if (!currentDetector || disposed || videoElement !== currentVideo || document.hidden) {
      return
    }

    error.value = null
    status.value = 'ready'
    scheduleNextFrame()
  }

  function setVideoElement(nextVideo: HTMLVideoElement | null): void {
    if (disposed || nextVideo === videoElement) return

    invalidateCurrentSource(detector ? 'ready' : 'idle')
    videoElement = nextVideo

    if (nextVideo) void startForCurrentVideo()
  }

  function resetPoseContinuity(): void {
    if (disposed || reconfigurationState.value === 'reconfiguring') return

    generation += 1
    cancelFrameRequest()
    poses.value = []
    inferenceFps.value = 0
    inferenceTimeMs.value = 0
    inferenceTimestamp.value = null
    lastInferenceStartedAt = Number.NEGATIVE_INFINITY
    lastAcceptedInferenceAt = null
    lastVideoTime = Number.NEGATIVE_INFINITY
    resetTrackerWhenSafe()
    poseContinuityEpoch.value += 1
    scheduleNextFrame()
  }

  function handleVisibilityChange(): void {
    if (document.hidden) {
      generation += 1
      cancelFrameRequest()
      isDetectionOptimizing.value = false
      poses.value = []
      resetMetrics()
      resetTrackerWhenSafe()
      status.value = detector ? 'paused' : status.value
      return
    }

    resetPerformanceSampling()
    if (videoElement) void startForCurrentVideo()
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)

  onScopeDispose(() => {
    disposed = true
    reconfigurationRequested = false
    pendingDownshiftReason = null
    isDetectionOptimizing.value = false
    isDetectionReadyForInteraction.value = false
    interactionReadinessRecoveryPending = false
    generation += 1
    cancelFrameRequest()
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    poses.value = []
    videoElement = null
    status.value = 'disposed'

    if (detector) {
      if (inFlight) {
        disposePending = detector
      } else {
        detector.dispose()
      }
      detector = null
    }
  })

  return {
    poses: shallowReadonly(poses),
    status: readonly(status),
    error: readonly(error),
    inferenceFps: readonly(inferenceFps),
    inferenceTimeMs: readonly(inferenceTimeMs),
    inferenceTimestamp: readonly(inferenceTimestamp),
    sourceWidth: readonly(sourceWidth),
    sourceHeight: readonly(sourceHeight),
    detectedCount,
    activeQuality: readonly(activeQuality),
    performanceEpoch: readonly(performanceEpoch),
    poseContinuityEpoch: readonly(poseContinuityEpoch),
    isDetectionOptimizing: readonly(isDetectionOptimizing),
    isDetectionReadyForInteraction: readonly(isDetectionReadyForInteraction),
    performancePhase,
    performanceStatistics,
    recommendedQuality,
    recommendationReason,
    downshiftReason: readonly(downshiftReason),
    reconfigurationState: readonly(reconfigurationState),
    reconfigurationError: readonly(reconfigurationError),
    targetInferenceFps,
    // Disambiguate in-flight and queued results when the browser rounds two clock reads to one tick.
    getStartedInferenceSequence: () => startedInferenceSequence,
    getPublishedInferenceSequence: () => publishedInferenceSequence,
    setVideoElement,
    resetPoseContinuity,
  }
}
