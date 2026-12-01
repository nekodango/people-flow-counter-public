import { flushPromises } from '@vue/test-utils'
import { effectScope } from 'vue'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import type { Pose as TensorFlowPose } from '@tensorflow-models/pose-detection'

import {
  type MoveNetInputDimension,
  type PoseDetectorConfig,
  type PoseDetectorFactory,
  type PoseDetectorLike,
} from '@/ml/createMoveNetDetector'
import { usePoseDetection } from '@/composables/usePoseDetection'

interface MockDetector extends PoseDetectorLike {
  currentDimension: MoveNetInputDimension
  estimatePoses: Mock<PoseDetectorLike['estimatePoses']>
  reconfigureDimension: Mock<PoseDetectorLike['reconfigureDimension']>
  reset: Mock<() => void>
  dispose: Mock<() => void>
}

interface VideoFrameHarness {
  video: HTMLVideoElement
  fireFrame: (timestamp: number) => void
  requestVideoFrameCallback: Mock<HTMLVideoElement['requestVideoFrameCallback']>
  cancelVideoFrameCallback: Mock<HTMLVideoElement['cancelVideoFrameCallback']>
}

interface MutableClock {
  value: number
}

function createDetector(poses: TensorFlowPose[] = []): MockDetector {
  const detector: MockDetector = {
    currentDimension: 256,
    estimatePoses: vi.fn<PoseDetectorLike['estimatePoses']>().mockResolvedValue(poses),
    reconfigureDimension: vi.fn<PoseDetectorLike['reconfigureDimension']>((dimension) => {
      detector.currentDimension = dimension
    }),
    reset: vi.fn<() => void>(),
    dispose: vi.fn<() => void>(),
  }
  return detector
}

function createVideoFrameHarness(ready = true): VideoFrameHarness {
  const video = document.createElement('video')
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
    readyState: { configurable: true, value: ready ? HTMLMediaElement.HAVE_CURRENT_DATA : 0 },
    videoWidth: { configurable: true, value: ready ? 640 : 0 },
    videoHeight: { configurable: true, value: ready ? 480 : 0 },
    currentTime: { configurable: true, writable: true, value: 0 },
    requestVideoFrameCallback: { configurable: true, value: requestVideoFrameCallback },
    cancelVideoFrameCallback: { configurable: true, value: cancelVideoFrameCallback },
  })

  return {
    video,
    requestVideoFrameCallback,
    cancelVideoFrameCallback,
    fireFrame(timestamp) {
      const entry = callbacks.entries().next().value as
        [number, VideoFrameRequestCallback] | undefined
      if (!entry) throw new Error('Video frame callback is not scheduled')
      callbacks.delete(entry[0])
      entry[1](timestamp, {} as VideoFrameCallbackMetadata)
    },
  }
}

function createPoseScope(
  detector: MockDetector,
  targetInferenceFps = 8,
  now: () => number = vi.fn<() => number>().mockReturnValue(1000),
) {
  const factory = vi.fn<PoseDetectorFactory>().mockResolvedValue(detector)
  const scope = effectScope()
  let poseDetection!: ReturnType<typeof usePoseDetection>

  scope.run(() => {
    poseDetection = usePoseDetection({
      detectorFactory: factory,
      targetInferenceFps,
      now,
    })
  })

  return { factory, poseDetection, scope }
}

async function fireTimedVideoFrame(
  harness: VideoFrameHarness,
  clock: MutableClock,
  startedAt: number,
  durationMs: number,
): Promise<void> {
  clock.value = startedAt
  harness.fireFrame(startedAt)
  clock.value = startedAt + durationMs
  await flushPromises()
}

async function reachSlowStablePerformance(
  harness: VideoFrameHarness,
  clock: MutableClock,
  baseStartedAt = 0,
): Promise<void> {
  for (const offset of [0, 250, 500, 750, 1000]) {
    const startedAt = baseStartedAt + offset
    await fireTimedVideoFrame(harness, clock, startedAt, 160)
  }

  for (let index = 1; index <= 12; index += 1) {
    await fireTimedVideoFrame(harness, clock, baseStartedAt + 1000 + index * 300, 160)
  }
}

async function reachFastStablePerformance(
  harness: VideoFrameHarness,
  clock: MutableClock,
): Promise<void> {
  for (const startedAt of [0, 250, 500, 750, 1000]) {
    await fireTimedVideoFrame(harness, clock, startedAt, 70)
  }

  for (let index = 1; index <= 22; index += 1) {
    await fireTimedVideoFrame(harness, clock, 1000 + index * 140, 70)
  }
}

describe('usePoseDetection', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    })
  })

  it.each([
    [{ code: 'backend-unavailable' }, 'backend-unavailable'],
    [new Error('model contract failed'), 'model-load-failed'],
  ] as const)('represents detector initialization failure as %s', async (cause, expectedCode) => {
    const factory = vi.fn<PoseDetectorFactory>().mockRejectedValue(cause)
    const scope = effectScope()
    let poseDetection!: ReturnType<typeof usePoseDetection>

    scope.run(() => {
      poseDetection = usePoseDetection({ detectorFactory: factory })
    })

    poseDetection.setVideoElement(createVideoFrameHarness().video)
    await flushPromises()

    expect(poseDetection.error.value).toEqual({ code: expectedCode })
    expect(poseDetection.error.value).not.toHaveProperty('message')
    expect(poseDetection.status.value).toBe('error')
    scope.stop()
  })

  it('creates MoveNet MultiPose with smoothing and Bounding Box tracking', async () => {
    const detector = createDetector([{ keypoints: [], id: 1, score: 0.9 }])
    const { factory, poseDetection, scope } = createPoseScope(detector)
    const { video } = createVideoFrameHarness()

    poseDetection.setVideoElement(video)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    await flushPromises()

    expect(factory).toHaveBeenCalledWith({
      modelType: 'MultiPose.Lightning',
      enableSmoothing: true,
      enableTracking: true,
      trackerType: 'boundingBox',
      multiPoseMaxDimension: 256,
      minPoseScore: 0.25,
    } satisfies PoseDetectorConfig)
    expect(poseDetection.targetInferenceFps).toBe(8)
    scope.stop()
  })

  it('does not infer before the video has a usable frame', async () => {
    const detector = createDetector()
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness(false)

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    await flushPromises()

    expect(detector.estimatePoses).not.toHaveBeenCalled()
    scope.stop()
  })

  it('uses raw non-mirrored camera coordinates for inference', async () => {
    const detector = createDetector()
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    await flushPromises()

    expect(detector.estimatePoses).toHaveBeenCalledWith(
      harness.video,
      { flipHorizontal: false },
      1000,
    )
    scope.stop()
  })

  it('prevents overlapping inference requests', async () => {
    let resolveFirst!: (poses: TensorFlowPose[]) => void
    const firstInference = new Promise<TensorFlowPose[]>((resolve) => {
      resolveFirst = resolve
    })
    const detector = createDetector()
    detector.estimatePoses.mockReturnValueOnce(firstInference).mockResolvedValueOnce([])
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    harness.fireFrame(200)

    expect(detector.estimatePoses).toHaveBeenCalledTimes(1)

    resolveFirst([])
    await flushPromises()
    harness.fireFrame(400)
    await flushPromises()

    expect(detector.estimatePoses).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('throttles video frame callbacks to the target inference FPS', async () => {
    const detector = createDetector()
    const { poseDetection, scope } = createPoseScope(detector, 8)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    await flushPromises()
    harness.fireFrame(100)
    await flushPromises()
    harness.fireFrame(125)
    await flushPromises()

    expect(detector.estimatePoses).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('downshifts a slow rVFC profile once without recreating the detector', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { factory, poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)

    expect(poseDetection.isDetectionOptimizing.value).toBe(true)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(0)
    expect(poseDetection.recommendedQuality.value).toBe('reduced')
    expect(poseDetection.recommendationReason.value).toBe('compute-and-gap-slow')
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.downshiftReason.value).toBe('compute-and-gap-slow')
    expect(poseDetection.reconfigurationState.value).toBe('reduced')
    expect(poseDetection.poseContinuityEpoch.value).toBe(1)
    expect(poseDetection.poses.value).toEqual([])
    expect(detector.reconfigureDimension).toHaveBeenCalledExactlyOnceWith(192)
    expect(factory).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ multiPoseMaxDimension: 256 }),
    )
    expect(detector.reset).not.toHaveBeenCalled()

    await fireTimedVideoFrame(harness, clock, 4900, 160)
    expect(poseDetection.poses.value).toEqual([])
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)

    await reachSlowStablePerformance(harness, clock, 5200)

    expect(detector.reconfigureDimension).toHaveBeenCalledOnce()
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.performancePhase.value).toBe('stable')

    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(poseDetection.activeQuality.value).toBe('reduced')
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })

  it('keeps a fast profile at High without reconfiguration', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { factory, poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachFastStablePerformance(harness, clock)

    expect(poseDetection.performancePhase.value).toBe('stable')
    expect(poseDetection.activeQuality.value).toBe('high')
    expect(poseDetection.recommendedQuality.value).toBe('high')
    expect(poseDetection.reconfigurationState.value).toBe('high')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    expect(detector.reconfigureDimension).not.toHaveBeenCalled()
    expect(factory).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('becomes interaction-ready after three post-warm-up fast gaps before stable', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    for (const startedAt of [0, 250, 500, 750, 1000]) {
      await fireTimedVideoFrame(harness, clock, startedAt, 70)
    }

    await fireTimedVideoFrame(harness, clock, 1140, 70)
    await fireTimedVideoFrame(harness, clock, 1280, 70)
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(2)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    await fireTimedVideoFrame(harness, clock, 1420, 70)
    expect(poseDetection.performancePhase.value).toBe('sampling')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(3)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })

  it('becomes interaction-ready when a non-early High profile reaches stable', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    for (const startedAt of [0, 250, 500, 750, 1000]) {
      await fireTimedVideoFrame(harness, clock, startedAt, 80)
    }
    for (let index = 1; index <= 12; index += 1) {
      await fireTimedVideoFrame(harness, clock, 1000 + index * 250, 80)
    }

    expect(poseDetection.performancePhase.value).toBe('stable')
    expect(poseDetection.recommendedQuality.value).toBe('high')
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    expect(detector.reconfigureDimension).not.toHaveBeenCalled()
    scope.stop()
  })

  it('keeps interaction readiness through a late downshift for the same source', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    for (const startedAt of [0, 250, 500, 750, 1000, 1140, 1280, 1420]) {
      await fireTimedVideoFrame(harness, clock, startedAt, 70)
    }
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)

    for (let index = 1; index <= 13; index += 1) {
      await fireTimedVideoFrame(harness, clock, 1420 + index * 300, 160)
      if (detector.reconfigureDimension.mock.calls.length > 0) break
    }

    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.isDetectionOptimizing.value).toBe(true)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })

  it('keeps High and resumes scheduling when dimension reconfiguration fails', async () => {
    const detector = createDetector()
    detector.reconfigureDimension.mockImplementationOnce(() => {
      throw new Error('unsupported internal detector shape')
    })
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)

    expect(poseDetection.activeQuality.value).toBe('high')
    expect(poseDetection.reconfigurationState.value).toBe('failed')
    expect(poseDetection.reconfigurationError.value).toBe('dimension-reconfiguration-failed')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.poseContinuityEpoch.value).toBe(1)
    expect(poseDetection.performancePhase.value).toBe('warming')
    await fireTimedVideoFrame(harness, clock, 4900, 80)
    expect(detector.estimatePoses).toHaveBeenCalledTimes(18)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)

    await reachSlowStablePerformance(harness, clock, 5000)
    expect(detector.reconfigureDimension).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('does not carry failure-recovery readiness into a replacement source', async () => {
    const detector = createDetector()
    detector.reconfigureDimension.mockImplementationOnce(() => {
      throw new Error('unsupported internal detector shape')
    })
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const firstHarness = createVideoFrameHarness()

    poseDetection.setVideoElement(firstHarness.video)
    await flushPromises()
    await reachSlowStablePerformance(firstHarness, clock)
    expect(poseDetection.reconfigurationState.value).toBe('failed')
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    const secondHarness = createVideoFrameHarness()
    poseDetection.setVideoElement(secondHarness.video)
    await flushPromises()
    await fireTimedVideoFrame(secondHarness, clock, 5000, 80)

    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    scope.stop()
  })

  it('does not downshift from a triggering inference made stale by Camera stop', async () => {
    let resolveFinalInference!: (poses: TensorFlowPose[]) => void
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    for (const startedAt of [0, 250, 500, 750, 1000]) {
      await fireTimedVideoFrame(harness, clock, startedAt, 160)
    }
    for (let index = 1; index <= 11; index += 1) {
      await fireTimedVideoFrame(harness, clock, 1000 + index * 300, 160)
    }
    detector.estimatePoses.mockReturnValueOnce(
      new Promise<TensorFlowPose[]>((resolve) => {
        resolveFinalInference = resolve
      }),
    )

    clock.value = 4600
    harness.fireFrame(4600)
    poseDetection.setVideoElement(null)
    clock.value = 4760
    resolveFinalInference([])
    await flushPromises()

    expect(detector.reconfigureDimension).not.toHaveBeenCalled()
    expect(poseDetection.activeQuality.value).toBe('high')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.performancePhase.value).toBe('warming')
    scope.stop()
  })

  it('resets shadow sampling when the Camera stops or source changes', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const firstHarness = createVideoFrameHarness()

    poseDetection.setVideoElement(firstHarness.video)
    await flushPromises()
    await reachSlowStablePerformance(firstHarness, clock)
    const stableEpoch = poseDetection.performanceEpoch.value
    expect(poseDetection.isDetectionOptimizing.value).toBe(true)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    poseDetection.setVideoElement(null)

    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.performanceEpoch.value).toBe(stableEpoch + 1)
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(0)
    expect(poseDetection.recommendedQuality.value).toBe('reduced')
    expect(poseDetection.activeQuality.value).toBe('reduced')

    const secondHarness = createVideoFrameHarness()
    poseDetection.setVideoElement(secondHarness.video)
    await flushPromises()

    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    scope.stop()
  })

  it('restarts warm-up when actual source dimensions change', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)
    const stableEpoch = poseDetection.performanceEpoch.value

    Object.defineProperties(harness.video, {
      videoWidth: { configurable: true, value: 1280 },
      videoHeight: { configurable: true, value: 720 },
    })
    await fireTimedVideoFrame(harness, clock, 4900, 160)

    expect(poseDetection.performanceEpoch.value).toBe(stableEpoch + 1)
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(0)
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    scope.stop()
  })

  it('clears poses and resets tracking when the Camera stops', async () => {
    const detector = createDetector([{ keypoints: [], id: 3, score: 0.9 }])
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    await flushPromises()
    expect(poseDetection.poses.value).toHaveLength(1)

    poseDetection.setVideoElement(null)

    expect(poseDetection.poses.value).toEqual([])
    expect(detector.reset).toHaveBeenCalledOnce()
    expect(detector.dispose).not.toHaveBeenCalled()
    scope.stop()
  })

  it('resets tracking when the Camera source changes', async () => {
    const detector = createDetector()
    const { poseDetection, scope } = createPoseScope(detector)
    const firstVideo = createVideoFrameHarness().video
    const secondVideo = createVideoFrameHarness().video

    poseDetection.setVideoElement(firstVideo)
    await flushPromises()
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    poseDetection.setVideoElement(null)
    poseDetection.setVideoElement(secondVideo)
    await flushPromises()

    expect(detector.reset).toHaveBeenCalledTimes(2)
    expect(detector.dispose).not.toHaveBeenCalled()
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    scope.stop()
  })

  it('resets same-source pose continuity without resetting Adaptive state', async () => {
    const detector = createDetector([{ keypoints: [], id: 7, score: 0.9 }])
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)
    await fireTimedVideoFrame(harness, clock, 4900, 160)

    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    expect(poseDetection.poses.value).toHaveLength(1)
    const phaseBefore = poseDetection.performancePhase.value
    const statisticsBefore = poseDetection.performanceStatistics.value
    const readinessBefore = poseDetection.isDetectionReadyForInteraction.value
    const epochBefore = poseDetection.poseContinuityEpoch.value

    poseDetection.resetPoseContinuity()

    expect(poseDetection.poses.value).toEqual([])
    expect(poseDetection.inferenceTimestamp.value).toBeNull()
    expect(detector.reset).toHaveBeenCalledOnce()
    expect(poseDetection.poseContinuityEpoch.value).toBe(epochBefore + 1)
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.performancePhase.value).toBe(phaseBefore)
    expect(poseDetection.performanceStatistics.value).toBe(statisticsBefore)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(readinessBefore)
    scope.stop()
  })

  it('prevents an obsolete in-flight inference from publishing after a continuity reset', async () => {
    let resolveInference!: (poses: TensorFlowPose[]) => void
    const detector = createDetector([{ keypoints: [], id: 1, score: 0.9 }])
    detector.estimatePoses
      .mockResolvedValueOnce([{ keypoints: [], id: 1, score: 0.9 }])
      .mockReturnValueOnce(
        new Promise<TensorFlowPose[]>((resolve) => {
          resolveInference = resolve
        }),
      )
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    await flushPromises()
    expect(poseDetection.poses.value).toHaveLength(1)

    harness.fireFrame(200)
    poseDetection.resetPoseContinuity()
    resolveInference([{ keypoints: [], id: 2, score: 0.9 }])
    await flushPromises()

    expect(poseDetection.poses.value).toEqual([])
    expect(detector.reset).toHaveBeenCalledOnce()
    expect(poseDetection.poseContinuityEpoch.value).toBe(1)
    scope.stop()
  })

  it('discards a result from an obsolete inference request', async () => {
    let resolveInference!: (poses: TensorFlowPose[]) => void
    const detector = createDetector()
    detector.estimatePoses.mockReturnValueOnce(
      new Promise<TensorFlowPose[]>((resolve) => {
        resolveInference = resolve
      }),
    )
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    poseDetection.setVideoElement(null)
    resolveInference([{ keypoints: [], id: 9 }])
    await flushPromises()

    expect(poseDetection.poses.value).toEqual([])
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(0)
    scope.stop()
  })

  it('waits for in-flight inference before disposing the detector', async () => {
    let resolveInference!: (poses: TensorFlowPose[]) => void
    const detector = createDetector()
    detector.estimatePoses.mockReturnValueOnce(
      new Promise<TensorFlowPose[]>((resolve) => {
        resolveInference = resolve
      }),
    )
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    scope.stop()

    expect(detector.dispose).not.toHaveBeenCalled()

    resolveInference([])
    await flushPromises()

    expect(detector.dispose).toHaveBeenCalledOnce()
    expect(poseDetection.poses.value).toEqual([])
  })

  it('disposes a detector that finishes loading after scope disposal', async () => {
    let resolveDetector!: (detector: PoseDetectorLike) => void
    const factory = vi.fn<PoseDetectorFactory>().mockReturnValue(
      new Promise<PoseDetectorLike>((resolve) => {
        resolveDetector = resolve
      }),
    )
    const detector = createDetector()
    const scope = effectScope()
    let poseDetection!: ReturnType<typeof usePoseDetection>
    scope.run(() => {
      poseDetection = usePoseDetection({ detectorFactory: factory })
    })

    poseDetection.setVideoElement(createVideoFrameHarness().video)
    scope.stop()
    resolveDetector(detector)
    await flushPromises()

    expect(detector.dispose).toHaveBeenCalledOnce()
    expect(poseDetection.status.value).toBe('disposed')
  })

  it('falls back to requestAnimationFrame and skips a duplicate video frame', async () => {
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 1
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        const id = nextId++
        callbacks.set(id, callback)
        return id
      }),
    )
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((id: number) => {
        callbacks.delete(id)
      }),
    )
    const detector = createDetector()
    const { poseDetection, scope } = createPoseScope(detector)
    const video = document.createElement('video')
    Object.defineProperties(video, {
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
      currentTime: { configurable: true, writable: true, value: 1 },
      requestVideoFrameCallback: { configurable: true, value: undefined },
    })

    poseDetection.setVideoElement(video)
    await flushPromises()

    const fireAnimationFrame = (timestamp: number): void => {
      const entry = callbacks.entries().next().value as [number, FrameRequestCallback] | undefined
      if (!entry) throw new Error('Animation frame callback is not scheduled')
      callbacks.delete(entry[0])
      entry[1](timestamp)
    }

    fireAnimationFrame(0)
    await flushPromises()
    fireAnimationFrame(200)
    await flushPromises()

    expect(detector.estimatePoses).toHaveBeenCalledOnce()

    video.currentTime = 2
    fireAnimationFrame(400)
    await flushPromises()

    expect(detector.estimatePoses).toHaveBeenCalledTimes(2)

    poseDetection.resetPoseContinuity()
    fireAnimationFrame(600)
    await flushPromises()

    expect(detector.estimatePoses).toHaveBeenCalledTimes(3)
    expect(detector.reset).toHaveBeenCalledOnce()
    scope.stop()
    vi.unstubAllGlobals()
  })

  it('collects successful performance samples through the requestAnimationFrame fallback', async () => {
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 1
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        const id = nextId++
        callbacks.set(id, callback)
        return id
      }),
    )
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((id: number) => {
        callbacks.delete(id)
      }),
    )
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const video = document.createElement('video')
    Object.defineProperties(video, {
      readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 480 },
      currentTime: { configurable: true, writable: true, value: 1 },
      requestVideoFrameCallback: { configurable: true, value: undefined },
    })

    poseDetection.setVideoElement(video)
    await flushPromises()

    const fireAnimationFrame = async (timestamp: number, currentTime: number): Promise<void> => {
      video.currentTime = currentTime
      clock.value = timestamp
      const entry = callbacks.entries().next().value as [number, FrameRequestCallback] | undefined
      if (!entry) throw new Error('Animation frame callback is not scheduled')
      callbacks.delete(entry[0])
      entry[1](timestamp)
      clock.value = timestamp + 80
      await flushPromises()
    }

    await fireAnimationFrame(0, 1)
    await fireAnimationFrame(400, 2)
    await fireAnimationFrame(600, 3)
    await fireAnimationFrame(800, 4)
    await fireAnimationFrame(1000, 5)

    expect(poseDetection.performancePhase.value).toBe('sampling')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(0)
    expect(detector.estimatePoses).toHaveBeenCalledTimes(5)
    scope.stop()
    vi.unstubAllGlobals()
  })

  it('resets performance sampling after an inference error', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)
    const stableEpoch = poseDetection.performanceEpoch.value
    detector.estimatePoses.mockRejectedValueOnce(new Error('inference failed'))

    await fireTimedVideoFrame(harness, clock, 4900, 160)

    expect(poseDetection.status.value).toBe('error')
    expect(poseDetection.error.value).toEqual({ code: 'inference-failed' })
    expect(poseDetection.error.value).not.toHaveProperty('message')
    expect(poseDetection.performanceEpoch.value).toBe(stableEpoch + 1)
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.performanceStatistics.value.validSampleCount).toBe(0)
    expect(poseDetection.activeQuality.value).toBe('reduced')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    scope.stop()
  })

  it('revokes readiness and resets tracking on fatal inference failure until a new source warms up', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const first = createVideoFrameHarness()
    poseDetection.setVideoElement(first.video)
    await flushPromises()
    await reachFastStablePerformance(first, clock)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)

    detector.reset.mockClear()
    detector.estimatePoses.mockRejectedValueOnce(new Error('inference stopped'))
    await fireTimedVideoFrame(first, clock, 4300, 70)
    expect(poseDetection.error.value?.code).toBe('inference-failed')
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.inferenceTimestamp.value).toBeNull()
    expect(detector.reset).toHaveBeenCalledOnce()
    expect(() => first.fireFrame(4500)).toThrow('Video frame callback is not scheduled')

    poseDetection.setVideoElement(null)
    const next = createVideoFrameHarness()
    poseDetection.setVideoElement(next.video)
    await flushPromises()
    await fireTimedVideoFrame(next, clock, 5000, 70)
    expect(poseDetection.status.value).toBe('running')
    expect(poseDetection.error.value).toBeNull()
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    for (const offset of [250, 500, 750, 1000, 1140, 1280, 1420]) {
      await fireTimedVideoFrame(next, clock, 5000 + offset, 70)
    }
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })

  it('recovers from inference failure on a slow device already using the High fallback', async () => {
    const detector = createDetector()
    detector.reconfigureDimension.mockImplementationOnce(() => {
      throw new Error('cannot switch dimension')
    })
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const first = createVideoFrameHarness()
    poseDetection.setVideoElement(first.video)
    await flushPromises()
    await reachSlowStablePerformance(first, clock)
    await fireTimedVideoFrame(first, clock, 4900, 160)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    detector.estimatePoses.mockRejectedValueOnce(new Error('inference stopped'))
    await fireTimedVideoFrame(first, clock, 5200, 160)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    const next = createVideoFrameHarness()
    poseDetection.setVideoElement(next.video)
    await flushPromises()
    await fireTimedVideoFrame(next, clock, 5500, 160)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    await reachSlowStablePerformance(next, clock, 5800)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    expect(detector.reconfigureDimension).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('pauses in a hidden tab and resets tracking before resuming', async () => {
    const detector = createDetector([{ keypoints: [], id: 1 }])
    const { poseDetection, scope } = createPoseScope(detector)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    harness.fireFrame(0)
    await flushPromises()
    const epochBeforeHidden = poseDetection.performanceEpoch.value

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))

    expect(poseDetection.status.value).toBe('paused')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.poses.value).toEqual([])
    expect(detector.reset).toHaveBeenCalledOnce()
    expect(poseDetection.performanceEpoch.value).toBe(epochBeforeHidden + 1)
    const frameRequestsBeforeResume = harness.requestVideoFrameCallback.mock.calls.length

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()

    expect(harness.requestVideoFrameCallback).toHaveBeenCalledTimes(frameRequestsBeforeResume + 1)
    expect(poseDetection.performanceEpoch.value).toBe(epochBeforeHidden + 2)
    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    scope.stop()
  })

  it('ends optimization after the first accepted Reduced inference publishes poses', async () => {
    const detector = createDetector([{ keypoints: [], id: 4, score: 0.9 }])
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)

    expect(poseDetection.isDetectionOptimizing.value).toBe(true)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.poses.value).toEqual([])

    await fireTimedVideoFrame(harness, clock, 4900, 160)

    expect(poseDetection.poses.value).toHaveLength(1)
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })

  it('treats an accepted empty Reduced result as interaction-ready', async () => {
    const detector = createDetector([])
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    await fireTimedVideoFrame(harness, clock, 4900, 160)

    expect(poseDetection.poses.value).toEqual([])
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })

  it('keeps optimization active for an in-flight Reduced result and clears it on source replacement', async () => {
    let resolveReducedInference!: (poses: TensorFlowPose[]) => void
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const firstHarness = createVideoFrameHarness()

    poseDetection.setVideoElement(firstHarness.video)
    await flushPromises()
    await reachSlowStablePerformance(firstHarness, clock)
    detector.estimatePoses.mockReturnValueOnce(
      new Promise<TensorFlowPose[]>((resolve) => {
        resolveReducedInference = resolve
      }),
    )

    clock.value = 4900
    firstHarness.fireFrame(4900)
    await Promise.resolve()
    expect(poseDetection.isDetectionOptimizing.value).toBe(true)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    poseDetection.setVideoElement(createVideoFrameHarness().video)
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)

    clock.value = 5060
    resolveReducedInference([])
    await flushPromises()

    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
    expect(poseDetection.poses.value).toEqual([])
    scope.stop()
  })

  it('clears an active optimization transition when its scope is disposed', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)
    expect(poseDetection.isDetectionOptimizing.value).toBe(true)

    scope.stop()

    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(false)
  })

  it('clears an active optimization transition when the document becomes hidden', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachSlowStablePerformance(harness, clock)
    expect(poseDetection.isDetectionOptimizing.value).toBe(true)

    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))

    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    scope.stop()
  })

  it('does not start optimization for a High source dimension change', async () => {
    const detector = createDetector()
    const clock: MutableClock = { value: 0 }
    const { poseDetection, scope } = createPoseScope(detector, 8, () => clock.value)
    const harness = createVideoFrameHarness()

    poseDetection.setVideoElement(harness.video)
    await flushPromises()
    await reachFastStablePerformance(harness, clock)
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)

    Object.defineProperties(harness.video, {
      videoWidth: { configurable: true, value: 1280 },
      videoHeight: { configurable: true, value: 720 },
    })
    await fireTimedVideoFrame(harness, clock, 4300, 70)

    expect(poseDetection.performancePhase.value).toBe('warming')
    expect(poseDetection.isDetectionOptimizing.value).toBe(false)
    expect(poseDetection.isDetectionReadyForInteraction.value).toBe(true)
    scope.stop()
  })
})
