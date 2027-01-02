<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { CountingLineMessageCode, LineEditingMode } from '@/composables/useCountingLine'
import type { LineCrossingDirection, NormalizedLineSegment } from '@/types/lineCrossing'
import type { PosePoint } from '@/types/pose'
import {
  cameraNormalizedToDisplay,
  cameraPixelToDisplay,
  createContainTransform,
  displayToCameraNormalized,
  isInsideCameraContent,
} from '@/utils/cameraCoordinates'

const { t } = useI18n({ useScope: 'global' })

const props = withDefaults(
  defineProps<{
    hideConfirmed?: boolean
    line: NormalizedLineSegment
    draftLine?: NormalizedLineSegment | null
    editingMode?: LineEditingMode
    sourceWidth: number
    sourceHeight: number
    mirrored: boolean
    inDirection: LineCrossingDirection
  }>(),
  {
    draftLine: null,
    editingMode: 'inactive',
  },
)

const emit = defineEmits<{
  'draft-start': [point: PosePoint]
  'draft-update': [point: PosePoint]
  'draft-finish': [point: PosePoint]
  'draft-cancel': [messageCode?: CountingLineMessageCode]
}>()

const interactionSurface = ref<HTMLDivElement | null>(null)
const displayWidth = ref(0)
const displayHeight = ref(0)
let resizeObserver: ResizeObserver | null = null
let activePointerId: number | null = null
let hasMeasuredSize = false
let lastMeasuredWidth = 0
let lastMeasuredHeight = 0

interface LabelGeometry extends PosePoint {
  text: 'IN' | 'OUT'
}

interface OverlayGeometry {
  p1: PosePoint
  p2: PosePoint
  sideALabel: LabelGeometry
  sideBLabel: LabelGeometry
}

interface DisplayLineGeometry {
  p1: PosePoint
  p2: PosePoint
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

const transform = computed(() =>
  createContainTransform(
    props.sourceWidth,
    props.sourceHeight,
    displayWidth.value,
    displayHeight.value,
  ),
)

const geometry = computed<OverlayGeometry | null>(() => {
  const currentTransform = transform.value
  if (!currentTransform) return null

  const cameraP1 = {
    x: props.line.p1.x * props.sourceWidth,
    y: props.line.p1.y * props.sourceHeight,
  }
  const cameraP2 = {
    x: props.line.p2.x * props.sourceWidth,
    y: props.line.p2.y * props.sourceHeight,
  }
  const dx = cameraP2.x - cameraP1.x
  const dy = cameraP2.y - cameraP1.y
  const length = Math.hypot(dx, dy)
  if (!Number.isFinite(length) || length <= 0) return null

  const midpoint = {
    x: (cameraP1.x + cameraP2.x) / 2,
    y: (cameraP1.y + cameraP2.y) / 2,
  }
  const labelOffset = Math.min(props.sourceWidth, props.sourceHeight) * 0.09
  const normal = { x: -dy / length, y: dx / length }
  const labelPoint = (sign: -1 | 1): PosePoint => ({
    x: clamp(midpoint.x + normal.x * labelOffset * sign, 0, props.sourceWidth),
    y: clamp(midpoint.y + normal.y * labelOffset * sign, 0, props.sourceHeight),
  })
  const sideAText = props.inDirection === 'B_TO_A' ? 'IN' : 'OUT'
  const sideBText = props.inDirection === 'A_TO_B' ? 'IN' : 'OUT'

  return {
    p1: cameraNormalizedToDisplay(props.line.p1, currentTransform, props.mirrored),
    p2: cameraNormalizedToDisplay(props.line.p2, currentTransform, props.mirrored),
    sideALabel: {
      ...cameraPixelToDisplay(labelPoint(1), currentTransform, props.mirrored),
      text: sideAText,
    },
    sideBLabel: {
      ...cameraPixelToDisplay(labelPoint(-1), currentTransform, props.mirrored),
      text: sideBText,
    },
  }
})

const draftGeometry = computed<DisplayLineGeometry | null>(() => {
  const currentTransform = transform.value
  if (!currentTransform || !props.draftLine) return null

  return {
    p1: cameraNormalizedToDisplay(props.draftLine.p1, currentTransform, props.mirrored),
    p2: cameraNormalizedToDisplay(props.draftLine.p2, currentTransform, props.mirrored),
  }
})

const isEditing = computed(() => props.editingMode !== 'inactive')
const guideText = computed(() => {
  if (props.editingMode === 'preview') return t('line.guide.overlayPreview')
  if (props.editingMode === 'drawing') return t('line.guide.continue')
  if (props.editingMode === 'awaiting-start') return t('line.guide.overlayDraw')
  return ''
})
const guidePosition = computed(() => ({
  x: displayWidth.value / 2,
  y: (transform.value?.offsetY ?? 0) + 24,
}))

const accessibleLabel = computed(() => {
  if (props.editingMode === 'awaiting-start') return t('line.accessibility.editingAwaiting')
  if (props.editingMode === 'drawing') return t('line.accessibility.editingDrawing')
  if (props.editingMode === 'preview') return t('line.accessibility.editingPreview')
  if (props.hideConfirmed) return t('line.accessibility.needsLine')
  return props.inDirection === 'A_TO_B'
    ? t('line.accessibility.aToBIn')
    : t('line.accessibility.bToAIn')
})

function pointerDisplayPoint(event: PointerEvent, bounds: DOMRect): PosePoint {
  return {
    x: event.clientX - bounds.left,
    y: event.clientY - bounds.top,
  }
}

function eventTransform() {
  const surface = interactionSurface.value
  if (!surface) return null
  const bounds = surface.getBoundingClientRect()
  const currentTransform = createContainTransform(
    props.sourceWidth,
    props.sourceHeight,
    bounds.width,
    bounds.height,
  )
  if (!currentTransform) return null
  return { bounds, transform: currentTransform }
}

function isAcceptedPointer(event: PointerEvent): boolean {
  if (!event.isPrimary) return false
  return event.pointerType !== 'mouse' || event.button === 0
}

function handlePointerDown(event: PointerEvent): void {
  if (!isAcceptedPointer(event)) return
  if (props.editingMode === 'inactive') return

  // touch-actionが主制御だが、editing surface上のprimary pointerは
  // letterbox判定より前に既定gestureも抑止する。
  event.preventDefault()
  if (props.editingMode !== 'awaiting-start' || activePointerId !== null) return

  const context = eventTransform()
  if (!context) return
  const displayPoint = pointerDisplayPoint(event, context.bounds)
  if (!isInsideCameraContent(displayPoint, context.transform)) return

  activePointerId = event.pointerId
  interactionSurface.value?.setPointerCapture?.(event.pointerId)
  emit('draft-start', displayToCameraNormalized(displayPoint, context.transform, props.mirrored))
}

function handlePointerMove(event: PointerEvent): void {
  if (activePointerId !== event.pointerId || props.editingMode !== 'drawing') return
  event.preventDefault()
  const context = eventTransform()
  if (!context) return

  emit(
    'draft-update',
    displayToCameraNormalized(
      pointerDisplayPoint(event, context.bounds),
      context.transform,
      props.mirrored,
    ),
  )
}

function releasePointer(pointerId: number): void {
  const surface = interactionSurface.value
  if (!surface?.hasPointerCapture?.(pointerId)) return
  surface.releasePointerCapture(pointerId)
}

function handlePointerUp(event: PointerEvent): void {
  if (activePointerId !== event.pointerId || props.editingMode !== 'drawing') return
  event.preventDefault()
  const context = eventTransform()
  if (!context) return

  activePointerId = null
  emit(
    'draft-finish',
    displayToCameraNormalized(
      pointerDisplayPoint(event, context.bounds),
      context.transform,
      props.mirrored,
    ),
  )
}

function cancelActiveDraft(event: PointerEvent): void {
  if (activePointerId !== event.pointerId) return
  activePointerId = null
  emit('draft-cancel')
}

function cancelDraftForResize(): void {
  const pointerId = activePointerId
  activePointerId = null
  if (pointerId !== null) releasePointer(pointerId)
  emit('draft-cancel', 'display-size-changed')
}

function updateSize(): void {
  const surface = interactionSurface.value
  if (!surface) return
  const bounds = surface.getBoundingClientRect()
  const nextWidth = bounds.width || surface.clientWidth
  const nextHeight = bounds.height || surface.clientHeight
  const sizeChanged =
    hasMeasuredSize &&
    (Math.abs(nextWidth - lastMeasuredWidth) > 0.5 ||
      Math.abs(nextHeight - lastMeasuredHeight) > 0.5)

  displayWidth.value = nextWidth
  displayHeight.value = nextHeight
  lastMeasuredWidth = nextWidth
  lastMeasuredHeight = nextHeight
  hasMeasuredSize = true

  if (sizeChanged && (props.editingMode === 'drawing' || props.editingMode === 'preview')) {
    cancelDraftForResize()
  }
}

watch(
  () => [props.sourceWidth, props.sourceHeight],
  () => void nextTick(updateSize),
)

watch(
  () => props.editingMode,
  (mode) => {
    if (mode !== 'inactive' || activePointerId === null) return
    const pointerId = activePointerId
    activePointerId = null
    releasePointer(pointerId)
  },
)

onMounted(() => {
  const surface = interactionSurface.value
  if (typeof ResizeObserver === 'function' && surface) {
    resizeObserver = new ResizeObserver(updateSize)
    resizeObserver.observe(surface)
  } else {
    window.addEventListener('resize', updateSize)
  }
  updateSize()
})

onBeforeUnmount(() => {
  const pointerId = activePointerId
  activePointerId = null
  if (pointerId !== null) releasePointer(pointerId)
  resizeObserver?.disconnect()
  window.removeEventListener('resize', updateSize)
})
</script>

<template>
  <div
    ref="interactionSurface"
    class="line-interaction-surface"
    :class="{ 'line-interaction-surface--editing': isEditing }"
    :style="{
      pointerEvents: isEditing ? 'auto' : 'none',
      touchAction: isEditing ? 'none' : 'auto',
    }"
    @pointerdown="handlePointerDown"
    @pointermove="handlePointerMove"
    @pointerup="handlePointerUp"
    @pointercancel="cancelActiveDraft"
    @lostpointercapture="cancelActiveDraft"
  >
    <svg
      class="counting-line-overlay"
      :viewBox="`0 0 ${displayWidth || 1} ${displayHeight || 1}`"
      role="img"
      :aria-label="accessibleLabel"
    >
      <template v-if="geometry && !hideConfirmed">
        <line
          class="counting-line"
          :class="{ 'counting-line--editing': isEditing }"
          :x1="geometry.p1.x"
          :y1="geometry.p1.y"
          :x2="geometry.p2.x"
          :y2="geometry.p2.y"
        />
        <circle class="line-endpoint" :cx="geometry.p1.x" :cy="geometry.p1.y" r="4" />
        <circle class="line-endpoint" :cx="geometry.p2.x" :cy="geometry.p2.y" r="4" />

        <g
          class="direction-label"
          :class="`direction-label--${geometry.sideALabel.text.toLowerCase()}`"
          :transform="`translate(${geometry.sideALabel.x} ${geometry.sideALabel.y})`"
        >
          <rect x="-24" y="-15" width="48" height="30" rx="8" />
          <text text-anchor="middle" dominant-baseline="central">
            {{ geometry.sideALabel.text }}
          </text>
        </g>
        <g
          class="direction-label"
          :class="`direction-label--${geometry.sideBLabel.text.toLowerCase()}`"
          :transform="`translate(${geometry.sideBLabel.x} ${geometry.sideBLabel.y})`"
        >
          <rect x="-24" y="-15" width="48" height="30" rx="8" />
          <text text-anchor="middle" dominant-baseline="central">
            {{ geometry.sideBLabel.text }}
          </text>
        </g>
      </template>

      <template v-if="draftGeometry">
        <line
          class="draft-line"
          :x1="draftGeometry.p1.x"
          :y1="draftGeometry.p1.y"
          :x2="draftGeometry.p2.x"
          :y2="draftGeometry.p2.y"
        />
        <circle class="draft-endpoint" :cx="draftGeometry.p1.x" :cy="draftGeometry.p1.y" r="7" />
        <circle class="draft-endpoint" :cx="draftGeometry.p2.x" :cy="draftGeometry.p2.y" r="7" />
      </template>

      <g v-if="isEditing" class="editing-guide">
        <text :x="guidePosition.x" :y="guidePosition.y" text-anchor="middle">
          {{ guideText }}
        </text>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.line-interaction-surface {
  position: absolute;
  z-index: 2;
  inset: 0;
  pointer-events: none;
  touch-action: auto;
}

.line-interaction-surface--editing {
  cursor: crosshair;
  pointer-events: auto;
  touch-action: none;
}

.counting-line-overlay {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.counting-line,
.draft-line {
  stroke-linecap: round;
  stroke-width: 4;
  vector-effect: non-scaling-stroke;
}

.counting-line {
  stroke: #fde047;
}

.counting-line--editing {
  opacity: 0.55;
}

.draft-line {
  stroke: #38bdf8;
  stroke-dasharray: 8 5;
}

.line-endpoint,
.draft-endpoint {
  stroke: #111827;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}

.line-endpoint {
  fill: #fde047;
}

.draft-endpoint {
  fill: #38bdf8;
}

.direction-label rect {
  stroke: #ffffff;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}

.direction-label text {
  fill: #ffffff;
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0.06em;
}

.direction-label--in rect {
  fill: #15803d;
}

.direction-label--out rect {
  fill: #c2410c;
}

.editing-guide text {
  fill: #ffffff;
  font-size: 14px;
  font-weight: 700;
  paint-order: stroke;
  stroke: #0f172a;
  stroke-linejoin: round;
  stroke-width: 4px;
}
</style>
