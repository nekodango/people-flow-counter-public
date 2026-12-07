import { effectScope } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { type LineCrossingEngineLike, useLineCrossing } from '@/composables/useLineCrossing'
import { useMeasurementSession } from '@/composables/useMeasurementSession'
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
    accepted: true,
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
  it.each(['A_TO_B', 'B_TO_A'] as const)(
    'keeps %s totals in sync for simultaneous crossings, replay and out-of-order delivery',
    (inDirection) => {
      const counter = usePeopleCounter()
      if (inDirection === 'B_TO_A') counter.reverseDirection()
      let time = 500
      const session = useMeasurementSession({
        counter: {
          addEvents: counter.addEvents,
          reset: counter.resetCounts,
          getRawCounts: () => ({ aToB: counter.aToBCount.value, bToA: counter.bToACount.value }),
        },
        resetLineCrossing: () => {},
        monotonicNow: () => time,
        now: () => '2026-08-30T12:00:00.000Z',
      })
      session.start({
        sourceKind: 'camera',
        directionMapping: { inDirection },
        countingLine: { start: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 } },
      })
      time = 700
      const batch = [event(1, 'A_TO_B'), event(2, 'B_TO_A'), event(3, 'A_TO_B')]
      for (const events of [batch, batch, [{ ...event(4, 'A_TO_B'), timestamp: 600 }]]) {
        session.recordCrossingEvents(events)
        const snapshot = session.minuteAggregation.value!
        expect(counter.total.value).toBe(3)
        expect(snapshot.totalIn).toBe(counter.inCount.value)
        expect(snapshot.totalOut).toBe(counter.outCount.value)
        expect(snapshot.minutes).toMatchObject([{ in: snapshot.totalIn, out: snapshot.totalOut }])
      }
      const result = session.finish('user-finish')
      expect(result.derivedCounts).toEqual({
        in: counter.inCount.value,
        out: counter.outCount.value,
        total: 3,
      })
    },
  )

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
