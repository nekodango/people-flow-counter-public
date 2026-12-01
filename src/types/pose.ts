import type { Keypoint, Pose as TensorFlowPose } from '@tensorflow-models/pose-detection'

export type PoseDetectorStatus =
  'idle' | 'loading' | 'ready' | 'running' | 'paused' | 'error' | 'disposed'

export type PoseDetectorErrorCode = 'backend-unavailable' | 'model-load-failed' | 'inference-failed'

export interface PoseDetectorError {
  readonly code: PoseDetectorErrorCode
}

export interface PosePoint {
  x: number
  y: number
}

export interface PoseKeypoint extends PosePoint {
  name: string | null
  score: number | null
}

export interface PoseBoundingBox {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
  width: number
  height: number
}

export interface DetectedPose {
  trackingId: number | null
  score: number | null
  keypoints: PoseKeypoint[]
  boundingBox: PoseBoundingBox | null
  bottomCenter: PosePoint | null
  sourceWidth: number
  sourceHeight: number
  inferenceTimestamp: number
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

function normalizeKeypoint(keypoint: Keypoint): PoseKeypoint | null {
  if (!isFiniteNumber(keypoint.x) || !isFiniteNumber(keypoint.y)) return null

  return {
    x: keypoint.x,
    y: keypoint.y,
    name: typeof keypoint.name === 'string' ? keypoint.name : null,
    score: isFiniteNumber(keypoint.score) ? keypoint.score : null,
  }
}

export function normalizeBoundingBox(
  pose: TensorFlowPose,
  sourceWidth: number,
  sourceHeight: number,
): PoseBoundingBox | null {
  const box = pose.box
  if (
    !box ||
    !isFiniteNumber(box.xMin) ||
    !isFiniteNumber(box.yMin) ||
    !isFiniteNumber(box.xMax) ||
    !isFiniteNumber(box.yMax) ||
    !isFiniteNumber(box.width) ||
    !isFiniteNumber(box.height) ||
    box.width <= 0 ||
    box.height <= 0 ||
    box.xMax <= box.xMin ||
    box.yMax <= box.yMin ||
    !isFiniteNumber(sourceWidth) ||
    !isFiniteNumber(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return null
  }

  const xMin = clamp(box.xMin, 0, sourceWidth)
  const yMin = clamp(box.yMin, 0, sourceHeight)
  const xMax = clamp(box.xMax, 0, sourceWidth)
  const yMax = clamp(box.yMax, 0, sourceHeight)

  if (xMax <= xMin || yMax <= yMin) return null

  return {
    xMin,
    yMin,
    xMax,
    yMax,
    width: xMax - xMin,
    height: yMax - yMin,
  }
}

export function normalizePoses(
  poses: TensorFlowPose[],
  sourceWidth: number,
  sourceHeight: number,
  inferenceTimestamp: number,
): DetectedPose[] {
  if (
    !isFiniteNumber(sourceWidth) ||
    !isFiniteNumber(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return []
  }

  return poses.map((pose) => {
    const boundingBox = normalizeBoundingBox(pose, sourceWidth, sourceHeight)

    return {
      trackingId: isFiniteNumber(pose.id) ? pose.id : null,
      score: isFiniteNumber(pose.score) ? pose.score : null,
      keypoints: pose.keypoints.flatMap((keypoint) => {
        const normalized = normalizeKeypoint(keypoint)
        return normalized ? [normalized] : []
      }),
      boundingBox,
      bottomCenter: boundingBox
        ? {
            x: (boundingBox.xMin + boundingBox.xMax) / 2,
            y: boundingBox.yMax,
          }
        : null,
      sourceWidth,
      sourceHeight,
      inferenceTimestamp,
    }
  })
}
