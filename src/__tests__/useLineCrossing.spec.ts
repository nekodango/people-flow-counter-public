import { effectScope } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { type LineCrossingEngineLike, useLineCrossing } from '@/composables/useLineCrossing'
import { FIXED_PHASE_3_LINE } from '@/domain/lineCrossing'
import type { DetectedPose } from '@/types/pose'
import type { LineCrossingDebugSnapshot, LineCrossingEvent } from '@/types/lineCrossing'

const EMPTY_DEBUG: LineCrossingDebugSnapshot = {
  line: null,
  deadBandPx: 0,
  tracks: [],
  latestCrossingPoint: null,
}

function pose(
  trackingId: number | null,
  x: number,
  y: number,
  inferenceTimestamp: number,
): DetectedPose {
  return {
    trackingId,
    score: 0.9,
    keypoints: [],
    boundingBox: null,
    bottomCenter: { x, y },
    sourceWidth: 640,
    sourceHeight: 480,
    inferenceTimestamp,
  }
}

function createMockEngine(events: LineCrossingEvent[] = []) {
  return {
    processFrame: vi.fn<LineCrossingEngineLike['processFrame']>().mockReturnValue({
      accepted: true,
      events,
      debug: EMPTY_DEBUG,
    }),
    reset: vi.fn<LineCrossingEngineLike['reset']>(),
  }
}

function createScope(engine?: LineCrossingEngineLike) {
  const scope = effectScope()
  let lineCrossing!: ReturnType<typeof useLineCrossing>
  scope.run(() => {
    lineCrossing = useLineCrossing({ engine })
  })
  return { lineCrossing, scope }
}

describe('useLineCrossing', () => {
  it('converts valid Pose results into domain observations', () => {
    const engine = createMockEngine()
    const { lineCrossing, scope } = createScope(engine)

    lineCrossing.processPoses([pose(12, 320, 300, 100), pose(null, 100, 100, 100)], 640, 480)

    expect(engine.processFrame).toHaveBeenCalledWith({
      line: FIXED_PHASE_3_LINE,
      sourceWidth: 640,
      sourceHeight: 480,
      timestamp: 100,
      observations: [
        {
          trackingId: 12,
          representativePoint: { x: 320, y: 300 },
          timestamp: 100,
        },
      ],
    })
    scope.stop()
  })

  it('does not process the same inference result twice', () => {
    const engine = createMockEngine()
    const { lineCrossing, scope } = createScope(engine)
    const poses = [pose(1, 320, 300, 100)]

    lineCrossing.processPoses(poses, 640, 480)
    lineCrossing.processPoses(poses, 640, 480)

    expect(engine.processFrame).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('pauses synchronously, resets Track state, and ignores Pose observations', () => {
    const engine = createMockEngine()
    const { lineCrossing, scope } = createScope(engine)

    lineCrossing.pause()
    const events = lineCrossing.processPoses([pose(1, 320, 300, 100)], 640, 480, 100)

    expect(lineCrossing.isPaused.value).toBe(true)
    expect(engine.reset).toHaveBeenCalledOnce()
    expect(engine.processFrame).not.toHaveBeenCalled()
    expect(events).toEqual([])
    scope.stop()
  })

  it('resumes from fresh state and processes only new observations', () => {
    const engine = createMockEngine()
    const { lineCrossing, scope } = createScope(engine)

    lineCrossing.processPoses([pose(1, 320, 300, 100)], 640, 480, 100)
    lineCrossing.pause()
    lineCrossing.processPoses([pose(1, 320, 200, 200)], 640, 480, 200)
    lineCrossing.resume()
    lineCrossing.processPoses([pose(1, 320, 100, 300)], 640, 480, 300)

    expect(lineCrossing.isPaused.value).toBe(false)
    expect(engine.reset).toHaveBeenCalledTimes(2)
    expect(engine.processFrame).toHaveBeenCalledTimes(2)
    expect(engine.processFrame).toHaveBeenLastCalledWith(
      expect.objectContaining({ timestamp: 300 }),
    )
    scope.stop()
  })

  it('reacquires a stable Side after resume instead of inferring movement during pause', () => {
    const { lineCrossing, scope } = createScope()

    lineCrossing.processPoses([pose(1, 320, 340, 0)], 640, 480, 0)
    lineCrossing.processPoses([pose(1, 320, 340, 250)], 640, 480, 250)
    lineCrossing.pause()
    lineCrossing.resume()

    const firstOppositeObservation = lineCrossing.processPoses(
      [pose(1, 320, 140, 500)],
      640,
      480,
      500,
    )
    const stabilizedOppositeObservation = lineCrossing.processPoses(
      [pose(1, 320, 140, 750)],
      640,
      480,
      750,
    )

    expect(firstOppositeObservation).toEqual([])
    expect(stabilizedOppositeObservation).toEqual([])
    scope.stop()
  })

  it('exposes all events from one inference frame and records the latest event', () => {
    const first: LineCrossingEvent = {
      lineId: 'phase-3-line',
      trackingId: 1,
      direction: 'A_TO_B',
      timestamp: 650,
      crossedAt: 500,
      crossingPoint: { x: 0.4, y: 0.5 },
    }
    const second: LineCrossingEvent = {
      ...first,
      trackingId: 2,
      direction: 'B_TO_A',
      crossingPoint: { x: 0.6, y: 0.5 },
    }
    const engine = createMockEngine([first, second])
    const { lineCrossing, scope } = createScope(engine)

    const events = lineCrossing.processPoses([pose(1, 1, 1, 650)], 640, 480)

    expect(events).toEqual([first, second])
    expect(lineCrossing.events.value).toEqual([first, second])
    expect(lineCrossing.eventLog.value).toEqual([first, second])
    expect(lineCrossing.latestEvent.value).toEqual(second)
    scope.stop()
  })

  it('resets state before processing a different source resolution', () => {
    const engine = createMockEngine()
    const { lineCrossing, scope } = createScope(engine)

    lineCrossing.processPoses([pose(1, 1, 1, 100)], 640, 480)
    lineCrossing.processPoses([pose(1, 1, 1, 200)], 1920, 1080)

    expect(engine.reset).toHaveBeenCalledOnce()
    expect(engine.processFrame).toHaveBeenCalledTimes(2)
    scope.stop()
  })

  it('resets when the line changes and ignores an equivalent line', () => {
    const engine = createMockEngine()
    const { lineCrossing, scope } = createScope(engine)

    lineCrossing.setLine({
      id: FIXED_PHASE_3_LINE.id,
      p1: { ...FIXED_PHASE_3_LINE.p1 },
      p2: { ...FIXED_PHASE_3_LINE.p2 },
    })
    expect(engine.reset).not.toHaveBeenCalled()

    lineCrossing.setLine({ id: 'new', p1: { x: 0.1, y: 0.5 }, p2: { x: 0.9, y: 0.5 } })
    expect(engine.reset).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('resets Camera-related state when its Vue scope is disposed', () => {
    const engine = createMockEngine()
    const { scope } = createScope(engine)

    scope.stop()

    expect(engine.reset).toHaveBeenCalledOnce()
  })

  it('integrates with the pure engine and keeps tracking IDs independent', () => {
    const { lineCrossing, scope } = createScope()
    const process = (timestamp: number, firstY: number, secondY: number) =>
      lineCrossing.processPoses(
        [pose(1, 256, firstY, timestamp), pose(2, 384, secondY, timestamp)],
        640,
        480,
      )

    process(0, 340, 140)
    process(250, 340, 140)
    process(400, 140, 340)
    const events = process(650, 140, 340)

    expect(events.map((event) => [event.trackingId, event.direction])).toEqual([
      [1, 'A_TO_B'],
      [2, 'B_TO_A'],
    ])
    scope.stop()
  })
})
