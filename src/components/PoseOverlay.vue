<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { DetectedPose, PosePoint } from '@/types/pose'
import type { LineCrossingDebugSnapshot } from '@/types/lineCrossing'
import { cameraPixelToDisplay, createContainTransform } from '@/utils/cameraCoordinates'

const props = withDefaults(
  defineProps<{
    poses: readonly DetectedPose[]
    sourceWidth: number
    sourceHeight: number
    mirrored: boolean
    showDetectionOverlay?: boolean
    showDebugOverlay?: boolean
    showSkeleton?: boolean
    lineCrossingDebug?: LineCrossingDebugSnapshot | null
  }>(),
  {
    showDetectionOverlay: true,
    showDebugOverlay: false,
    showSkeleton: false,
    lineCrossingDebug: null,
  },
)

const canvasElement = ref<HTMLCanvasElement | null>(null)
let resizeObserver: ResizeObserver | null = null

const SKELETON_MIN_SCORE = 0.3
const SKELETON_CONNECTIONS = [
  ['nose', 'left_eye'],
  ['nose', 'right_eye'],
  ['left_eye', 'left_ear'],
  ['right_eye', 'right_ear'],
  ['left_shoulder', 'right_shoulder'],
  ['left_shoulder', 'left_elbow'],
  ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'],
  ['right_elbow', 'right_wrist'],
  ['left_shoulder', 'left_hip'],
  ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'],
  ['left_hip', 'left_knee'],
  ['left_knee', 'left_ankle'],
  ['right_hip', 'right_knee'],
  ['right_knee', 'right_ankle'],
] as const

function drawLine(context: CanvasRenderingContext2D, from: PosePoint, to: PosePoint): void {
  context.beginPath()
  context.moveTo(from.x, from.y)
  context.lineTo(to.x, to.y)
  context.stroke()
}

function drawDeadBand(
  context: CanvasRenderingContext2D,
  transform: NonNullable<ReturnType<typeof createContainTransform>>,
): void {
  const debug = props.lineCrossingDebug
  if (!debug?.line) return

  const { p1, p2 } = debug.line
  const dx = p2.x - p1.x
  const dy = p2.y - p1.y
  const length = Math.hypot(dx, dy)
  if (length <= 0) return

  const normal = { x: -dy / length, y: dx / length }
  const toDisplay = (point: PosePoint) => cameraPixelToDisplay(point, transform, props.mirrored)

  context.lineWidth = 2
  context.strokeStyle = '#f59e0b'
  context.setLineDash?.([6, 5])
  for (const sign of [-1, 1]) {
    const offset = debug.deadBandPx * sign
    drawLine(
      context,
      toDisplay({ x: p1.x + normal.x * offset, y: p1.y + normal.y * offset }),
      toDisplay({ x: p2.x + normal.x * offset, y: p2.y + normal.y * offset }),
    )
  }

  context.setLineDash?.([])
}

function drawLineCrossingDebug(
  context: CanvasRenderingContext2D,
  transform: NonNullable<ReturnType<typeof createContainTransform>>,
): void {
  const debug = props.lineCrossingDebug
  if (!debug) return

  const toDisplay = (point: PosePoint) => cameraPixelToDisplay(point, transform, props.mirrored)

  if (debug.latestCrossingPoint) {
    const crossingPoint = toDisplay(debug.latestCrossingPoint)
    context.fillStyle = '#f43f5e'
    context.beginPath()
    context.arc(crossingPoint.x, crossingPoint.y, 7, 0, Math.PI * 2)
    context.fill()
  }

  context.fillStyle = '#fef08a'
  context.font = '600 12px ui-sans-serif, system-ui, sans-serif'
  for (const track of debug.tracks) {
    const point = toDisplay(track.point)
    const stableSide = track.stableSide ?? 'none'
    context.fillText(
      `current: ${track.currentSide} / stable: ${stableSide}`,
      point.x + 8,
      point.y - 8,
    )
  }
}

function renderOverlay(): void {
  const canvas = canvasElement.value
  if (!canvas) return

  const context = canvas.getContext('2d')
  if (!context) return

  const displayWidth = canvas.clientWidth
  const displayHeight = canvas.clientHeight
  const transform = createContainTransform(
    props.sourceWidth,
    props.sourceHeight,
    displayWidth,
    displayHeight,
  )

  context.clearRect(0, 0, displayWidth, displayHeight)
  if (!transform) return
  if (!props.showDetectionOverlay && !props.showDebugOverlay && !props.showSkeleton) return

  if (props.showDetectionOverlay) drawDeadBand(context, transform)
  if (props.showDebugOverlay) drawLineCrossingDebug(context, transform)

  context.lineWidth = 2
  context.strokeStyle = '#22d3ee'
  context.fillStyle = '#22d3ee'
  context.font = '600 14px ui-sans-serif, system-ui, sans-serif'
  context.textBaseline = 'bottom'

  for (const pose of props.poses) {
    const box = pose.boundingBox
    if (props.showDetectionOverlay && box) {
      const firstCorner = cameraPixelToDisplay(
        { x: box.xMin, y: box.yMin },
        transform,
        props.mirrored,
      )
      const secondCorner = cameraPixelToDisplay(
        { x: box.xMax, y: box.yMax },
        transform,
        props.mirrored,
      )
      const x = Math.min(firstCorner.x, secondCorner.x)
      const y = Math.min(firstCorner.y, secondCorner.y)
      const width = Math.abs(secondCorner.x - firstCorner.x)
      const height = Math.abs(secondCorner.y - firstCorner.y)

      context.strokeRect(x, y, width, height)
      context.fillText(pose.trackingId === null ? 'ID —' : `ID ${pose.trackingId}`, x + 4, y - 4)
    }

    if (props.showDetectionOverlay && pose.bottomCenter) {
      const point = cameraPixelToDisplay(pose.bottomCenter, transform, props.mirrored)
      context.beginPath()
      context.arc(point.x, point.y, 5, 0, Math.PI * 2)
      context.fill()
    }

    if (props.showSkeleton) {
      const keypointsByName = new Map(
        pose.keypoints
          .filter(
            (keypoint) =>
              keypoint.name && (keypoint.score === null || keypoint.score >= SKELETON_MIN_SCORE),
          )
          .map((keypoint) => [keypoint.name, keypoint]),
      )

      for (const [fromName, toName] of SKELETON_CONNECTIONS) {
        const from = keypointsByName.get(fromName)
        const to = keypointsByName.get(toName)
        if (!from || !to) continue

        drawLine(
          context,
          cameraPixelToDisplay(from, transform, props.mirrored),
          cameraPixelToDisplay(to, transform, props.mirrored),
        )
      }
    }
  }
}

function resizeCanvas(): void {
  const canvas = canvasElement.value
  if (!canvas) return

  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const pixelRatio = window.devicePixelRatio || 1
  const targetWidth = Math.round(width * pixelRatio)
  const targetHeight = Math.round(height * pixelRatio)

  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth
    canvas.height = targetHeight
    canvas.getContext('2d')?.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  }

  renderOverlay()
}

watch(
  () => [
    props.poses,
    props.sourceWidth,
    props.sourceHeight,
    props.mirrored,
    props.lineCrossingDebug,
  ],
  () => {
    if (!props.showDetectionOverlay && !props.showDebugOverlay && !props.showSkeleton) return
    void nextTick(renderOverlay)
  },
  { deep: true },
)

watch(
  () => [props.showDetectionOverlay, props.showDebugOverlay, props.showSkeleton],
  () => void nextTick(renderOverlay),
)

onMounted(() => {
  if (typeof ResizeObserver === 'function' && canvasElement.value) {
    resizeObserver = new ResizeObserver(resizeCanvas)
    resizeObserver.observe(canvasElement.value)
  } else {
    window.addEventListener('resize', resizeCanvas)
  }

  resizeCanvas()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('resize', resizeCanvas)
})
</script>

<template>
  <canvas ref="canvasElement" class="pose-overlay" aria-hidden="true"></canvas>
</template>

<style scoped>
.pose-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
