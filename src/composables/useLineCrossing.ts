import { onScopeDispose, readonly, ref, shallowReadonly, shallowRef } from 'vue'

import { FIXED_PHASE_3_LINE, LineCrossingEngine } from '@/domain/lineCrossing'
import type { DetectedPose } from '@/types/pose'
import type {
  LineCrossingDebugSnapshot,
  LineCrossingEvent,
  LineCrossingFrame,
  LineCrossingFrameResult,
  NormalizedLineSegment,
} from '@/types/lineCrossing'

export interface LineCrossingEngineLike {
  processFrame(frame: LineCrossingFrame): LineCrossingFrameResult
  reset(): void
}

export interface UseLineCrossingOptions {
  engine?: LineCrossingEngineLike
  line?: NormalizedLineSegment
  onAcceptedFrame?: (events: readonly LineCrossingEvent[], timestamp: number) => void
  onReset?: () => void
  maximumEventLogLength?: number
}

const EMPTY_DEBUG: LineCrossingDebugSnapshot = {
  line: null,
  deadBandPx: 0,
  tracks: [],
  latestCrossingPoint: null,
}

function sameLine(first: NormalizedLineSegment, second: NormalizedLineSegment): boolean {
  return (
    first.id === second.id &&
    first.p1.x === second.p1.x &&
    first.p1.y === second.p1.y &&
    first.p2.x === second.p2.x &&
    first.p2.y === second.p2.y
  )
}

export function useLineCrossing(options: UseLineCrossingOptions = {}) {
  const engine = options.engine ?? new LineCrossingEngine()
  const maximumEventLogLength = options.maximumEventLogLength ?? 10
  const line = shallowRef<NormalizedLineSegment>(options.line ?? FIXED_PHASE_3_LINE)
  const events = shallowRef<LineCrossingEvent[]>([])
  const eventLog = shallowRef<LineCrossingEvent[]>([])
  const latestEvent = shallowRef<LineCrossingEvent | null>(null)
  const debug = shallowRef<LineCrossingDebugSnapshot>(EMPTY_DEBUG)
  const isPaused = ref(false)

  let lastProcessedTimestamp: number | null = null
  let lastSourceWidth: number | null = null
  let lastSourceHeight: number | null = null

  function reset(): void {
    options.onReset?.()
    engine.reset()
    events.value = []
    eventLog.value = []
    latestEvent.value = null
    debug.value = EMPTY_DEBUG
    lastProcessedTimestamp = null
    lastSourceWidth = null
    lastSourceHeight = null
  }

  function setLine(nextLine: NormalizedLineSegment): void {
    if (sameLine(line.value, nextLine)) return
    line.value = nextLine
    reset()
  }

  function pause(): void {
    if (isPaused.value) return
    isPaused.value = true
    reset()
  }

  function resume(): void {
    if (!isPaused.value) return
    // pause中の映像位置は引き継がず、新しいSide安定化から再開する。
    reset()
    isPaused.value = false
  }

  function processPoses(
    poses: readonly DetectedPose[],
    sourceWidth: number,
    sourceHeight: number,
    frameTimestamp?: number | null,
  ): LineCrossingEvent[] {
    if (isPaused.value) return []
    if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)) return []
    if (sourceWidth <= 0 || sourceHeight <= 0) {
      reset()
      return []
    }

    if (
      lastSourceWidth !== null &&
      (lastSourceWidth !== sourceWidth || lastSourceHeight !== sourceHeight)
    ) {
      reset()
    }
    lastSourceWidth = sourceWidth
    lastSourceHeight = sourceHeight

    const inferenceTimestamp = Number.isFinite(frameTimestamp)
      ? (frameTimestamp ?? null)
      : poses.reduce<number | null>((latest, pose) => {
          if (!Number.isFinite(pose.inferenceTimestamp)) return latest
          return latest === null
            ? pose.inferenceTimestamp
            : Math.max(latest, pose.inferenceTimestamp)
        }, null)

    if (
      inferenceTimestamp === null ||
      inferenceTimestamp <= (lastProcessedTimestamp ?? -Infinity)
    ) {
      return []
    }
    lastProcessedTimestamp = inferenceTimestamp

    const result = engine.processFrame({
      line: line.value,
      sourceWidth,
      sourceHeight,
      timestamp: inferenceTimestamp,
      observations: poses.flatMap((pose) => {
        if (pose.trackingId === null || !pose.bottomCenter) return []
        return [
          {
            trackingId: pose.trackingId,
            representativePoint: pose.bottomCenter,
            timestamp: pose.inferenceTimestamp,
          },
        ]
      }),
    })

    events.value = result.events
    debug.value = result.debug
    if (result.events.length > 0) {
      latestEvent.value = result.events[result.events.length - 1] ?? null
      eventLog.value = [...eventLog.value, ...result.events].slice(-maximumEventLogLength)
    }

    if (result.accepted) options.onAcceptedFrame?.(result.events, inferenceTimestamp)
    return result.events
  }

  onScopeDispose(reset)

  return {
    line: shallowReadonly(line),
    events: shallowReadonly(events),
    eventLog: shallowReadonly(eventLog),
    latestEvent: shallowReadonly(latestEvent),
    debug: shallowReadonly(debug),
    isPaused: readonly(isPaused),
    processPoses,
    pause,
    reset,
    resume,
    setLine,
  }
}
