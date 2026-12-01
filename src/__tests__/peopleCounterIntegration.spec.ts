import { effectScope } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { type LineCrossingEngineLike, useLineCrossing } from '@/composables/useLineCrossing'
import { usePeopleCounter } from '@/composables/usePeopleCounter'
import type { DetectedPose } from '@/types/pose'
import type { LineCrossingEvent, LineCrossingFrameResult } from '@/types/lineCrossing'

function event(trackingId: number, direction: 'A_TO_B' | 'B_TO_A'): LineCrossingEvent {
  return {
    lineId: 'phase-3-line',
    trackingId,
    direction,
    timestamp: 650,
    crossedAt: 500,
    crossingPoint: { x: trackingId / 10, y: 0.5 },
  }
}

function pose(trackingId: number, timestamp: number): DetectedPose {
  return {
    trackingId,
    score: 0.9,
    keypoints: [],
    boundingBox: null,
    bottomCenter: { x: 320, y: 300 },
    sourceWidth: 640,
    sourceHeight: 480,
    inferenceTimestamp: timestamp,
  }
}

function createHarness(events: LineCrossingEvent[]) {
  const result: LineCrossingFrameResult = {
    events,
    debug: { line: null, deadBandPx: 0, tracks: [], latestCrossingPoint: null },
  }
  const engine = {
    processFrame: vi.fn<LineCrossingEngineLike['processFrame']>().mockReturnValue(result),
    reset: vi.fn<LineCrossingEngineLike['reset']>(),
  }
  const scope = effectScope()
  let lineCrossing!: ReturnType<typeof useLineCrossing>
  let counter!: ReturnType<typeof usePeopleCounter>

  scope.run(() => {
    lineCrossing = useLineCrossing({ engine })
    counter = usePeopleCounter()
  })

  function process(timestamp: number): void {
    counter.addEvents(lineCrossing.processPoses([pose(1, timestamp)], 640, 480, timestamp))
  }

  return { counter, engine, lineCrossing, process, scope }
}

describe('People Counter integration', () => {
  it('adds every crossing event from the same inference frame once', () => {
    const harness = createHarness([event(1, 'A_TO_B'), event(2, 'B_TO_A')])

    harness.process(650)
    harness.process(650)

    expect(harness.counter.aToBCount.value).toBe(1)
    expect(harness.counter.bToACount.value).toBe(1)
    expect(harness.counter.total.value).toBe(2)
    expect(harness.engine.processFrame).toHaveBeenCalledOnce()
    harness.scope.stop()
  })

  it('keeps counts and direction when Camera lifecycle resets Line Crossing only', () => {
    const harness = createHarness([event(1, 'A_TO_B')])
    harness.process(650)
    harness.counter.reverseDirection()

    harness.lineCrossing.reset()

    expect(harness.engine.reset).toHaveBeenCalled()
    expect(harness.counter.total.value).toBe(1)
    expect(harness.counter.inDirection.value).toBe('B_TO_A')
    harness.scope.stop()
  })

  it('continues counting newer Events after Line Crossing state is reset', () => {
    const harness = createHarness([event(1, 'A_TO_B')])
    harness.process(650)

    harness.lineCrossing.reset()
    harness.counter.addEvents([
      {
        ...event(2, 'B_TO_A'),
        timestamp: 700,
        crossedAt: 680,
      },
    ])

    expect(harness.counter.aToBCount.value).toBe(1)
    expect(harness.counter.bToACount.value).toBe(1)
    expect(harness.counter.total.value).toBe(2)
    harness.scope.stop()
  })

  it('resets Line Crossing state together with an explicit Counter Reset', () => {
    const harness = createHarness([event(1, 'A_TO_B')])
    harness.process(650)
    const resetsBeforeCounterReset = harness.engine.reset.mock.calls.length

    harness.counter.resetCounts()
    harness.lineCrossing.reset()

    expect(harness.counter.total.value).toBe(0)
    expect(harness.engine.reset).toHaveBeenCalledTimes(resetsBeforeCounterReset + 1)
    harness.scope.stop()
  })
})
