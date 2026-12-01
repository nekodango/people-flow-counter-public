import { describe, expect, it } from 'vitest'

import { usePeopleCounter } from '@/composables/usePeopleCounter'
import type { LineCrossingDirection, LineCrossingEvent } from '@/types/lineCrossing'

function event(
  direction: LineCrossingDirection,
  trackingId = 1,
  timestamp = 100,
): LineCrossingEvent {
  return {
    lineId: 'phase-3-line',
    trackingId,
    direction,
    timestamp,
    crossedAt: timestamp - 50,
    crossingPoint: { x: trackingId / 10, y: 0.5 },
  }
}

describe('usePeopleCounter', () => {
  it('maps A_TO_B to IN by default', () => {
    const counter = usePeopleCounter()
    counter.addEvents([event('A_TO_B')])

    expect(counter.aToBCount.value).toBe(1)
    expect(counter.inCount.value).toBe(1)
    expect(counter.outCount.value).toBe(0)
  })

  it('maps B_TO_A to OUT by default', () => {
    const counter = usePeopleCounter()
    counter.addEvents([event('B_TO_A')])

    expect(counter.bToACount.value).toBe(1)
    expect(counter.inCount.value).toBe(0)
    expect(counter.outCount.value).toBe(1)
  })

  it('adds every event from different Tracking IDs at the same timestamp', () => {
    const counter = usePeopleCounter()
    counter.addEvents([event('A_TO_B', 1, 100), event('A_TO_B', 2, 100), event('B_TO_A', 3, 100)])

    expect(counter.aToBCount.value).toBe(2)
    expect(counter.bToACount.value).toBe(1)
    expect(counter.total.value).toBe(3)
  })

  it('adds both directions at the same timestamp', () => {
    const counter = usePeopleCounter()
    counter.addEvents([event('A_TO_B', 1, 100), event('B_TO_A', 1, 100)])

    expect(counter.aToBCount.value).toBe(1)
    expect(counter.bToACount.value).toBe(1)
    expect(counter.total.value).toBe(2)
  })

  it('does not add the same Event twice at the same timestamp', () => {
    const counter = usePeopleCounter()
    const crossingEvent = event('A_TO_B')

    counter.addEvents([crossingEvent])
    counter.addEvents([crossingEvent])

    expect(counter.total.value).toBe(1)
  })

  it('adds an Event after advancing to a newer timestamp', () => {
    const counter = usePeopleCounter()

    counter.addEvents([event('A_TO_B', 1, 100)])
    counter.addEvents([event('A_TO_B', 1, 200)])

    expect(counter.aToBCount.value).toBe(2)
    expect(counter.total.value).toBe(2)
  })

  it('ignores an Event older than the latest processed timestamp', () => {
    const counter = usePeopleCounter()

    counter.addEvents([event('A_TO_B', 1, 200)])
    counter.addEvents([event('B_TO_A', 2, 100)])

    expect(counter.aToBCount.value).toBe(1)
    expect(counter.bToACount.value).toBe(0)
    expect(counter.total.value).toBe(1)
  })

  it('counts many sequential timestamps without losing Events', () => {
    const counter = usePeopleCounter()
    const eventCount = 30_000

    for (let timestamp = 1; timestamp <= eventCount; timestamp += 1) {
      counter.addEvents([event(timestamp % 2 === 0 ? 'A_TO_B' : 'B_TO_A', 1, timestamp)])
    }

    expect(counter.aToBCount.value).toBe(eventCount / 2)
    expect(counter.bToACount.value).toBe(eventCount / 2)
    expect(counter.total.value).toBe(eventCount)
  })

  it('counts up to six people at the same inference timestamp', () => {
    const counter = usePeopleCounter()
    const events = Array.from({ length: 6 }, (_, index) =>
      event(index % 2 === 0 ? 'A_TO_B' : 'B_TO_A', index + 1, 100),
    )

    counter.addEvents(events)

    expect(counter.aToBCount.value).toBe(3)
    expect(counter.bToACount.value).toBe(3)
    expect(counter.total.value).toBe(6)
  })

  it('reverses the displayed historical IN and OUT counts without changing raw counts', () => {
    const counter = usePeopleCounter()
    counter.addEvents([
      ...Array.from({ length: 12 }, (_, index) => event('A_TO_B', index + 1, index + 1)),
      ...Array.from({ length: 9 }, (_, index) => event('B_TO_A', index + 20, index + 20)),
    ])

    counter.reverseDirection()

    expect(counter.inDirection.value).toBe('B_TO_A')
    expect(counter.inCount.value).toBe(9)
    expect(counter.outCount.value).toBe(12)
    expect(counter.aToBCount.value).toBe(12)
    expect(counter.bToACount.value).toBe(9)
    expect(counter.total.value).toBe(21)
  })

  it('does not change the total when direction is reversed', () => {
    const counter = usePeopleCounter()
    counter.addEvents([event('A_TO_B'), event('B_TO_A', 2, 200)])
    const totalBeforeReverse = counter.total.value

    counter.reverseDirection()

    expect(counter.total.value).toBe(totalBeforeReverse)
  })

  it('preserves duplicate detection when direction is reversed', () => {
    const counter = usePeopleCounter()
    const crossingEvent = event('A_TO_B', 1, 100)

    counter.addEvents([crossingEvent])
    counter.reverseDirection()
    counter.addEvents([crossingEvent])

    expect(counter.aToBCount.value).toBe(1)
    expect(counter.inCount.value).toBe(0)
    expect(counter.outCount.value).toBe(1)
    expect(counter.total.value).toBe(1)
  })

  it('resets raw counts while preserving the IN direction', () => {
    const counter = usePeopleCounter()
    counter.addEvents([event('A_TO_B'), event('B_TO_A', 2, 200)])
    counter.reverseDirection()

    counter.resetCounts()

    expect(counter.aToBCount.value).toBe(0)
    expect(counter.bToACount.value).toBe(0)
    expect(counter.inCount.value).toBe(0)
    expect(counter.outCount.value).toBe(0)
    expect(counter.total.value).toBe(0)
    expect(counter.inDirection.value).toBe('B_TO_A')
  })

  it('accepts the same Event again after Counter Reset', () => {
    const counter = usePeopleCounter()
    const crossingEvent = event('A_TO_B', 1, 100)

    counter.addEvents([crossingEvent])
    counter.resetCounts()
    counter.addEvents([crossingEvent])

    expect(counter.aToBCount.value).toBe(1)
    expect(counter.total.value).toBe(1)
  })
})
