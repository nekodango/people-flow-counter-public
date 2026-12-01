import type { MoveNetModelConfig, Pose as TensorFlowPose } from '@tensorflow-models/pose-detection'

type MoveNetBoundingBox = NonNullable<TensorFlowPose['box']>

export type MoveNetInputDimension = 256 | 192

export interface PoseDetectorConfig {
  modelType: 'MultiPose.Lightning'
  enableSmoothing: true
  enableTracking: true
  trackerType: 'boundingBox'
  multiPoseMaxDimension: MoveNetInputDimension
  minPoseScore: number
}

export interface PoseDetectorLike {
  readonly currentDimension: MoveNetInputDimension
  estimatePoses(
    image: HTMLVideoElement,
    config: { flipHorizontal: false },
    timestamp: number,
  ): Promise<TensorFlowPose[]>
  reconfigureDimension(dimension: MoveNetInputDimension): void
  reset(): void
  dispose(): void
}

export type PoseDetectorFactory = (config: PoseDetectorConfig) => Promise<PoseDetectorLike>

type DetectorInitializationErrorCode = 'backend-unavailable' | 'model-load-failed'

export interface MoveNetDetectorInternal {
  multiPoseMaxDimension?: number
  estimatePoses: PoseDetectorLike['estimatePoses']
  reset(): void
  dispose(): void
  tracker?: {
    reset(): void
  }
  keypointFilterMap?: Map<number, unknown>
}

function createInitializationError(code: DetectorInitializationErrorCode): Error & {
  code: DetectorInitializationErrorCode
} {
  return Object.assign(new Error(code), { code })
}

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value)
}

function isMoveNetInputDimension(value: unknown): value is MoveNetInputDimension {
  return value === 256 || value === 192
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function convertMoveNetBoundingBoxToPixels(
  rawBox: MoveNetBoundingBox,
  sourceWidth: number,
  sourceHeight: number,
  multiPoseMaxDimension: number,
): MoveNetBoundingBox | undefined {
  if (
    !isFiniteNumber(rawBox.xMin) ||
    !isFiniteNumber(rawBox.yMin) ||
    !isFiniteNumber(rawBox.xMax) ||
    !isFiniteNumber(rawBox.yMax) ||
    !isFiniteNumber(rawBox.width) ||
    !isFiniteNumber(rawBox.height) ||
    rawBox.width <= 0 ||
    rawBox.height <= 0 ||
    rawBox.xMax <= rawBox.xMin ||
    rawBox.yMax <= rawBox.yMin ||
    !isFiniteNumber(sourceWidth) ||
    !isFiniteNumber(sourceHeight) ||
    !isFiniteNumber(multiPoseMaxDimension) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    multiPoseMaxDimension <= 0
  ) {
    return undefined
  }

  let resizedWidth: number
  let resizedHeight: number
  let paddedWidth: number
  let paddedHeight: number
  const dimensionDivisor = 32

  if (sourceWidth > sourceHeight) {
    resizedWidth = multiPoseMaxDimension
    resizedHeight = Math.round((multiPoseMaxDimension * sourceHeight) / sourceWidth)
    paddedWidth = resizedWidth
    paddedHeight = Math.ceil(resizedHeight / dimensionDivisor) * dimensionDivisor
  } else {
    resizedWidth = Math.round((multiPoseMaxDimension * sourceWidth) / sourceHeight)
    resizedHeight = multiPoseMaxDimension
    paddedWidth = Math.ceil(resizedWidth / dimensionDivisor) * dimensionDivisor
    paddedHeight = resizedHeight
  }

  if (resizedWidth <= 0 || resizedHeight <= 0) return undefined

  // pose-detection@2.1.3はpaddingをbottomまたはrightにだけ追加するため、
  // このversionではtop/left offsetの減算は不要。
  const xScale = (paddedWidth / resizedWidth) * sourceWidth
  const yScale = (paddedHeight / resizedHeight) * sourceHeight
  const xMin = clamp(rawBox.xMin * xScale, 0, sourceWidth)
  const yMin = clamp(rawBox.yMin * yScale, 0, sourceHeight)
  const xMax = clamp(rawBox.xMax * xScale, 0, sourceWidth)
  const yMax = clamp(rawBox.yMax * yScale, 0, sourceHeight)
  const width = xMax - xMin
  const height = yMax - yMin

  if (width <= 0 || height <= 0) return undefined

  return { xMin, yMin, xMax, yMax, width, height }
}

export function adaptMoveNetDetector(
  detector: MoveNetDetectorInternal,
  config: PoseDetectorConfig,
): PoseDetectorLike {
  const tracker = detector.tracker
  const smoothingHistory = detector.keypointFilterMap
  if (
    !tracker ||
    typeof tracker.reset !== 'function' ||
    !(smoothingHistory instanceof Map) ||
    detector.multiPoseMaxDimension !== config.multiPoseMaxDimension
  ) {
    throw createInitializationError('model-load-failed')
  }

  const validatedTracker = tracker as { reset(): void }
  const validatedSmoothingHistory = smoothingHistory as Map<number, unknown>
  let currentDimension = config.multiPoseMaxDimension

  function resetTrackingState(): void {
    validatedTracker.reset()
    validatedSmoothingHistory.clear()
  }

  return {
    get currentDimension() {
      return currentDimension
    },
    async estimatePoses(image, estimationConfig, timestamp) {
      if (detector.multiPoseMaxDimension !== currentDimension) {
        throw new Error('MoveNet input dimension is out of sync with the adapter')
      }

      const inferenceDimension = currentDimension
      // 内部Trackerがnormalized BoxへPose.idを付与し終えたあと、返却境界でBoxだけをpixel化する。
      const poses = await detector.estimatePoses(image, estimationConfig, timestamp)

      return poses.map((pose) => ({
        ...pose,
        box: pose.box
          ? convertMoveNetBoundingBoxToPixels(
              pose.box,
              image.videoWidth,
              image.videoHeight,
              inferenceDimension,
            )
          : undefined,
      }))
    },
    reconfigureDimension(nextDimension) {
      if (!isMoveNetInputDimension(nextDimension)) {
        throw new RangeError('Unsupported MoveNet input dimension')
      }
      if (nextDimension === currentDimension) return

      // pose-detection@2.1.3はこのfieldを各MultiPose推論のpreprocessing時に参照する。
      // Trackerとsmoothingを先に安全にresetし、内部fieldとBBox変換dimensionを同期して切り替える。
      resetTrackingState()
      const previousDimension = detector.multiPoseMaxDimension
      try {
        detector.multiPoseMaxDimension = nextDimension
        if (detector.multiPoseMaxDimension !== nextDimension) {
          throw new Error('MoveNet input dimension could not be updated')
        }
      } catch (cause) {
        try {
          detector.multiPoseMaxDimension = previousDimension
        } catch {
          // currentDimension is intentionally not advanced when the private field rejects mutation.
        }
        throw cause
      }
      currentDimension = nextDimension
    },
    reset() {
      // pose-detection@2.1.3のMoveNetDetector.reset()はTrackerをresetせず、
      // MultiPoseでは未初期化のSinglePose用filterへ触れるため、内部Trackerだけを安全にresetする。
      resetTrackingState()
    },
    dispose() {
      detector.dispose()
    },
  }
}

export const createMoveNetDetector: PoseDetectorFactory = async (config) => {
  // @tensorflow-models/pose-detection@2.1.3の公開entryは未使用のMediaPipeも解決するため、
  // 不要な@mediapipe/poseを追加しないworkaroundとして内部loaderを使う。package更新時は再確認する。
  const [tf, moveNet] = await Promise.all([
    import('@tensorflow/tfjs-core'),
    import('@tensorflow-models/pose-detection/dist/movenet/detector.js'),
    import('@tensorflow/tfjs-backend-webgl'),
  ])

  try {
    const backendReady = await tf.setBackend('webgl')
    if (!backendReady) throw createInitializationError('backend-unavailable')
    await tf.ready()
  } catch {
    throw createInitializationError('backend-unavailable')
  }

  const modelConfig: MoveNetModelConfig = {
    modelType: config.modelType,
    enableSmoothing: config.enableSmoothing,
    enableTracking: config.enableTracking,
    trackerType: config.trackerType as NonNullable<MoveNetModelConfig['trackerType']>,
    multiPoseMaxDimension: config.multiPoseMaxDimension,
    minPoseScore: config.minPoseScore,
  }

  try {
    const detector = (await moveNet.load(modelConfig)) as MoveNetDetectorInternal
    return adaptMoveNetDetector(detector, config)
  } catch {
    throw createInitializationError('model-load-failed')
  }
}
