import { effectScope } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { useCountingLine } from '@/composables/useCountingLine'
import { type LineCrossingEngineLike, useLineCrossing } from '@/composables/useLineCrossing'
import { usePeopleCounter } from '@/composables/usePeopleCounter'
import type { DetectedPose } from '@/types/pose'
import type { LineCrossingEvent } from '@/types/lineCrossing'

const crossingEvent: LineCrossingEvent = {
  lineId: 'phase-3-line',
  trackingId: 12,
  direction: 'A_TO_B',
  timestamp: 100,
  crossedAt: 90,
  crossingPoint: { x: 0.5, y: 0.5 },
}

function pose(timestamp: number): DetectedPose {
  return {
    trackingId: 12,
    score: 0.9,
    keypoints: [],
    boundingBox: null,
    bottomCenter: { x: 320, y: 300 },
    sourceWidth: 640,
    sourceHeight: 480,
    inferenceTimestamp: timestamp,
  }
}

function createHarness() {
  const engine = {
    processFrame: vi.fn<LineCrossingEngineLike['processFrame']>().mockReturnValue({
      accepted: true,
      events: [crossingEvent],
      debug: { line: null, deadBandPx: 0, tracks: [], latestCrossingPoint: null },
    }),
    reset: vi.fn<LineCrossingEngineLike['reset']>(),
  }
  const scope = effectScope()
  let countingLine!: ReturnType<typeof useCountingLine>
  let lineCrossing!: ReturnType<typeof useLineCrossing>
  let counter!: ReturnType<typeof usePeopleCounter>

  scope.run(() => {
    countingLine = useCountingLine()
    lineCrossing = useLineCrossing({ engine, line: countingLine.line.value })
    counter = usePeopleCounter()
  })

  return { counter, countingLine, engine, lineCrossing, scope }
}

describe('Counting Line lifecycle integration', () => {
  it('pauses observations during editing and preserves Counter values', () => {
    const harness = createHarness()
    harness.counter.addEvents(harness.lineCrossing.processPoses([pose(100)], 640, 480, 100))

    harness.lineCrossing.pause()
    harness.countingLine.beginEditing()
    harness.counter.addEvents(harness.lineCrossing.processPoses([pose(200)], 640, 480, 200))

    expect(harness.counter.total.value).toBe(1)
    expect(harness.engine.processFrame).toHaveBeenCalledOnce()
    expect(harness.lineCrossing.isPaused.value).toBe(true)
    harness.scope.stop()
  })

  it('confirms a new line, resets Track state, and resumes without resetting the Counter', () => {
    const harness = createHarness()
    harness.counter.addEvents([crossingEvent])
    harness.lineCrossing.pause()
    harness.countingLine.beginEditing()
    harness.countingLine.beginDraft({ x: 0.1, y: 0.2 })
    harness.countingLine.finishDraft({ x: 0.9, y: 0.8 }, 640, 480)

    const nextLine = harness.countingLine.confirmDraft(640, 480)!
    harness.lineCrossing.setLine(nextLine)
    harness.lineCrossing.resume()

    expect(harness.lineCrossing.isPaused.value).toBe(false)
    expect(harness.counter.total.value).toBe(1)
    expect(harness.engine.reset).toHaveBeenCalledTimes(3)
    harness.scope.stop()
  })

  it('cancels to the original line and resumes without resetting the Counter', () => {
    const harness = createHarness()
    harness.counter.addEvents([crossingEvent])
    const originalLine = harness.countingLine.line.value
    harness.lineCrossing.pause()
    harness.countingLine.beginEditing()
    harness.countingLine.beginDraft({ x: 0.1, y: 0.2 })
    harness.countingLine.finishDraft({ x: 0.9, y: 0.8 }, 640, 480)

    harness.countingLine.cancelEditing()
    harness.lineCrossing.resume()

    expect(harness.countingLine.line.value).toEqual(originalLine)
    expect(harness.lineCrossing.isPaused.value).toBe(false)
    expect(harness.counter.total.value).toBe(1)
    expect(harness.engine.reset).toHaveBeenCalledTimes(2)
    harness.scope.stop()
  })
})
