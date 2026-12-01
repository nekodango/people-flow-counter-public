import { describe, expect, it, vi } from 'vitest'

import type { Pose as TensorFlowPose } from '@tensorflow-models/pose-detection'

import {
  adaptMoveNetDetector,
  convertMoveNetBoundingBoxToPixels,
  type MoveNetDetectorInternal,
  type PoseDetectorConfig,
} from '@/ml/createMoveNetDetector'
import { normalizePoses } from '@/types/pose'

const DETECTOR_CONFIG: PoseDetectorConfig = {
  modelType: 'MultiPose.Lightning',
  enableSmoothing: true,
  enableTracking: true,
  trackerType: 'boundingBox',
  multiPoseMaxDimension: 256,
  minPoseScore: 0.25,
}

function createRawBox(
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
): NonNullable<TensorFlowPose['box']> {
  return {
    xMin,
    yMin,
    xMax,
    yMax,
    width: xMax - xMin,
    height: yMax - yMin,
  }
}

function createVideo(width: number, height: number): HTMLVideoElement {
  const video = document.createElement('video')
  Object.defineProperties(video, {
    videoWidth: { configurable: true, value: width },
    videoHeight: { configurable: true, value: height },
  })
  return video
}

function createInternalDetector(poses: TensorFlowPose[]): {
  detector: MoveNetDetectorInternal
  estimatePoses: ReturnType<typeof vi.fn<MoveNetDetectorInternal['estimatePoses']>>
  detectorReset: ReturnType<typeof vi.fn<() => void>>
  trackerReset: ReturnType<typeof vi.fn<() => void>>
  dispose: ReturnType<typeof vi.fn<() => void>>
  keypointFilterMap: Map<number, unknown>
} {
  const estimatePoses = vi.fn<MoveNetDetectorInternal['estimatePoses']>().mockResolvedValue(poses)
  const detectorReset = vi.fn<() => void>()
  const trackerReset = vi.fn<() => void>()
  const dispose = vi.fn<() => void>()
  const keypointFilterMap = new Map<number, unknown>([[1, {}]])

  return {
    detector: {
      multiPoseMaxDimension: 256,
      estimatePoses,
      reset: detectorReset,
      dispose,
      tracker: { reset: trackerReset },
      keypointFilterMap,
    },
    estimatePoses,
    detectorReset,
    trackerReset,
    dispose,
    keypointFilterMap,
  }
}

describe('MoveNet 2.1.3 Bounding Box adapter', () => {
  it('exposes the configured initial dimension', () => {
    const internal = createInternalDetector([])
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)

    expect(detector.currentDimension).toBe(256)
    expect(internal.detector.multiPoseMaxDimension).toBe(256)
  })

  it('converts a mixed pixel-Keypoint/normalized-Box Pose after tracking', async () => {
    const rawPose: TensorFlowPose = {
      id: 42,
      score: 0.9,
      keypoints: [{ x: 960, y: 540, score: 0.8, name: 'nose' }],
      box: createRawBox(0.25, 0.1, 0.75, 0.8),
    }
    const internal = createInternalDetector([rawPose])
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)

    const poses = await detector.estimatePoses(
      createVideo(1920, 1080),
      { flipHorizontal: false },
      1000,
    )

    expect(poses[0]).toMatchObject({
      id: 42,
      keypoints: [{ x: 960, y: 540 }],
      box: {
        xMin: 480,
        yMin: 120,
        xMax: 1440,
        yMax: 960,
        width: 960,
        height: 840,
      },
    })

    const [normalizedPose] = normalizePoses(poses, 1920, 1080, 1000)
    expect(normalizedPose?.trackingId).toBe(42)
    expect(normalizedPose?.bottomCenter).toEqual({ x: 960, y: 960 })
  })

  it('accounts for right padding in a portrait video', () => {
    const box = convertMoveNetBoundingBoxToPixels(
      createRawBox(0.1, 0.25, 0.8, 0.75),
      1080,
      1920,
      256,
    )

    expect(box).toEqual({
      xMin: 120,
      yMin: 480,
      xMax: 960,
      yMax: 1440,
      width: 840,
      height: 960,
    })
  })

  it('converts normalized coordinates when no padding is needed', () => {
    const box = convertMoveNetBoundingBoxToPixels(createRawBox(0.25, 0.2, 0.75, 0.8), 640, 480, 256)

    expect(box).toEqual({
      xMin: 160,
      yMin: 96,
      xMax: 480,
      yMax: 384,
      width: 320,
      height: 288,
    })
  })

  it('clamps a Box that extends into padding and recalculates its size', () => {
    const box = convertMoveNetBoundingBoxToPixels(
      createRawBox(0.2, 0.5, 0.8, 0.95),
      1920,
      1080,
      256,
    )

    expect(box).toEqual({
      xMin: 384,
      yMin: 600,
      xMax: 1536,
      yMax: 1080,
      width: 1152,
      height: 480,
    })
  })

  it('rejects a Box that has no area after conversion and clamp', () => {
    const box = convertMoveNetBoundingBoxToPixels(createRawBox(1.1, 0.2, 1.2, 0.8), 1920, 1080, 256)

    expect(box).toBeUndefined()
  })

  it('resets the internal Tracker and smoothing history without calling the broken reset', () => {
    const internal = createInternalDetector([])
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)

    detector.reset()

    expect(internal.trackerReset).toHaveBeenCalledOnce()
    expect(internal.keypointFilterMap.size).toBe(0)
    expect(internal.detectorReset).not.toHaveBeenCalled()
  })

  it('atomically reconfigures the internal and Bounding Box dimensions without recreating', async () => {
    const internal = createInternalDetector([
      {
        id: 4,
        keypoints: [],
        score: 0.9,
        box: createRawBox(0.1, 0.25, 0.8, 0.75),
      },
    ])
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)

    detector.reconfigureDimension(192)
    const poses = await detector.estimatePoses(
      createVideo(1080, 1920),
      { flipHorizontal: false },
      1000,
    )

    expect(detector.currentDimension).toBe(192)
    expect(internal.detector.multiPoseMaxDimension).toBe(192)
    expect(poses[0]?.box).toEqual({
      xMin: 128,
      yMin: 480,
      xMax: 1024,
      yMax: 1440,
      width: 896,
      height: 960,
    })
    expect(internal.trackerReset).toHaveBeenCalledOnce()
    expect(internal.keypointFilterMap.size).toBe(0)
    expect(internal.detectorReset).not.toHaveBeenCalled()
    expect(internal.dispose).not.toHaveBeenCalled()
  })

  it('keeps an in-flight Bounding Box conversion on its starting dimension', async () => {
    let resolvePoses!: (poses: TensorFlowPose[]) => void
    const internal = createInternalDetector([])
    internal.estimatePoses.mockReturnValueOnce(
      new Promise<TensorFlowPose[]>((resolve) => {
        resolvePoses = resolve
      }),
    )
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)
    const inference = detector.estimatePoses(
      createVideo(1080, 1920),
      { flipHorizontal: false },
      1000,
    )

    detector.reconfigureDimension(192)
    resolvePoses([{ keypoints: [], box: createRawBox(0.1, 0.25, 0.8, 0.75) }])
    const poses = await inference

    expect(poses[0]?.box).toMatchObject({ xMin: 120, xMax: 960 })
    expect(detector.currentDimension).toBe(192)
  })

  it('rejects unsupported dimensions before changing detector state', () => {
    const internal = createInternalDetector([])
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)

    expect(() => detector.reconfigureDimension(128 as 192)).toThrow(RangeError)
    expect(detector.currentDimension).toBe(256)
    expect(internal.detector.multiPoseMaxDimension).toBe(256)
    expect(internal.trackerReset).not.toHaveBeenCalled()
  })

  it('keeps the adapter and internal dimension at High when private mutation fails', () => {
    const internal = createInternalDetector([])
    let internalDimension = 256
    Object.defineProperty(internal.detector, 'multiPoseMaxDimension', {
      configurable: true,
      get: () => internalDimension,
      set: (dimension: number) => {
        if (dimension === 192) throw new Error('private field is not writable')
        internalDimension = dimension
      },
    })
    const detector = adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)

    expect(() => detector.reconfigureDimension(192)).toThrow('private field is not writable')
    expect(detector.currentDimension).toBe(256)
    expect(internal.detector.multiPoseMaxDimension).toBe(256)
    expect(internal.trackerReset).toHaveBeenCalledOnce()
    expect(internal.keypointFilterMap.size).toBe(0)
  })

  it('rejects a detector whose version-specific dimension contract is missing', () => {
    const internal = createInternalDetector([])
    internal.detector.multiPoseMaxDimension = undefined

    expect(() => adaptMoveNetDetector(internal.detector, DETECTOR_CONFIG)).toThrow(
      expect.objectContaining({ code: 'model-load-failed' }),
    )
  })
})
