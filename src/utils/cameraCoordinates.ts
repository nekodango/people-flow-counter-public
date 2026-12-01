import type { PosePoint } from '@/types/pose'

export interface ContainTransform {
  sourceWidth: number
  sourceHeight: number
  displayWidth: number
  displayHeight: number
  scale: number
  offsetX: number
  offsetY: number
  contentWidth: number
  contentHeight: number
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function createContainTransform(
  sourceWidth: number,
  sourceHeight: number,
  displayWidth: number,
  displayHeight: number,
): ContainTransform | null {
  if (
    !isPositiveFinite(sourceWidth) ||
    !isPositiveFinite(sourceHeight) ||
    !isPositiveFinite(displayWidth) ||
    !isPositiveFinite(displayHeight)
  ) {
    return null
  }

  const scale = Math.min(displayWidth / sourceWidth, displayHeight / sourceHeight)
  const contentWidth = sourceWidth * scale
  const contentHeight = sourceHeight * scale

  return {
    sourceWidth,
    sourceHeight,
    displayWidth,
    displayHeight,
    scale,
    offsetX: (displayWidth - contentWidth) / 2,
    offsetY: (displayHeight - contentHeight) / 2,
    contentWidth,
    contentHeight,
  }
}

export function cameraPixelToDisplay(
  point: PosePoint,
  transform: ContainTransform,
  mirrored: boolean,
): PosePoint {
  const contentX = point.x * transform.scale

  return {
    x: transform.offsetX + (mirrored ? transform.contentWidth - contentX : contentX),
    y: transform.offsetY + point.y * transform.scale,
  }
}

export function cameraNormalizedToDisplay(
  point: PosePoint,
  transform: ContainTransform,
  mirrored: boolean,
): PosePoint {
  return cameraPixelToDisplay(
    {
      x: point.x * transform.sourceWidth,
      y: point.y * transform.sourceHeight,
    },
    transform,
    mirrored,
  )
}

export function isInsideCameraContent(point: PosePoint, transform: ContainTransform): boolean {
  const contentRight = transform.offsetX + transform.contentWidth
  const contentBottom = transform.offsetY + transform.contentHeight

  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= transform.offsetX &&
    point.x <= contentRight &&
    point.y >= transform.offsetY &&
    point.y <= contentBottom
  )
}

export function clampToCameraContent(point: PosePoint, transform: ContainTransform): PosePoint {
  return {
    x: clamp(point.x, transform.offsetX, transform.offsetX + transform.contentWidth),
    y: clamp(point.y, transform.offsetY, transform.offsetY + transform.contentHeight),
  }
}

export function displayToCameraNormalized(
  point: PosePoint,
  transform: ContainTransform,
  mirrored: boolean,
): PosePoint {
  const clampedPoint = clampToCameraContent(point, transform)
  const contentX = clampedPoint.x - transform.offsetX
  const normalizedDisplayX = contentX / transform.contentWidth

  return {
    // Mirrorはdisplay全体ではなく、実映像contentの左右端を基準に反転する。
    x: clamp(mirrored ? 1 - normalizedDisplayX : normalizedDisplayX, 0, 1),
    y: clamp((clampedPoint.y - transform.offsetY) / transform.contentHeight, 0, 1),
  }
}
