import { afterEach, describe, expect, it, vi } from 'vitest'
import { advanceMinuteAggregation, createMinuteAggregation } from '@/domain/minuteAggregation'
import type { MinuteAggregationStart, MinuteAggregationUpdate } from '@/types/minuteAggregation'

const minute = Date.parse('2026-06-01T12:00:00Z')
const M = 2000.25
const start: MinuteAggregationStart = {
  sessionId: 'synthetic-session',
  startedAt: minute + 35_000,
  startMonotonicMs: M,
  inDirection: 'A_TO_B',
}
const incoming = (offset: number) => ({ timestamp: M + offset, direction: 'A_TO_B' as const })
const outgoing = (offset: number) => ({ timestamp: M + offset, direction: 'B_TO_A' as const })
const finish: MinuteAggregationUpdate = {
  checkpointMonotonicMs: M + 105_000,
  acceptedEvents: [incoming(0), incoming(90_000), incoming(90_000), outgoing(90_000)],
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('minute aggregation', () => {
  it.each(['A_TO_B', 'B_TO_A'] as const)('matches accepted counts with IN = %s', (inDirection) => {
    const state = createMinuteAggregation({ ...start, inDirection })
    const { minutes, totalIn, totalOut, checkpointAt } = advanceMinuteAggregation(state, finish)
    expect(minutes.map((row) => row.minuteStart)).toEqual([
      minute,
      minute + 60_000,
      minute + 120_000,
    ])
    expect(minutes.map((row) => row.measuredMs)).toEqual([25_000, 60_000, 20_000])
    expect(minutes.map((row) => [row.in, row.out])).toEqual(
      inDirection === 'A_TO_B'
        ? [
            [1, 0],
            [0, 0],
            [2, 1],
          ]
        : [
            [0, 1],
            [0, 0],
            [1, 2],
          ],
    )
    expect([totalIn, totalOut]).toEqual(inDirection === 'A_TO_B' ? [3, 1] : [1, 3])
    expect(minutes.reduce((n, row) => n + row.in, 0)).toBe(totalIn)
    expect(minutes.reduce((n, row) => n + row.out, 0)).toBe(totalOut)
    expect(minutes.reduce((ms, row) => ms + row.measuredMs, 0)).toBe(checkpointAt - start.startedAt)
    expect(state.minutes).toEqual([])
  })

  it('floors elapsed time before adding the epoch and uses confirmation time', () => {
    const crossing = Object.freeze({ ...outgoing(25_000.2), crossedAt: M + 24_999.9 })
    const state = advanceMinuteAggregation(createMinuteAggregation(start), {
      checkpointMonotonicMs: M + 25_001,
      acceptedEvents: [incoming(24_999.99999), incoming(25_000), crossing],
    })
    expect(state.minutes.map((row) => [row.in, row.out])).toEqual([
      [1, 0],
      [1, 1],
    ])
    expect(crossing.timestamp).toBe(M + 25_000.2)
  })

  it('does not open the following minute at an exclusive boundary or an empty session', () => {
    const state = createMinuteAggregation(start)
    expect(advanceMinuteAggregation(state, { checkpointMonotonicMs: M }).minutes).toEqual([])
    expect(advanceMinuteAggregation(state, { checkpointMonotonicMs: M + 25_000 }).minutes).toEqual([
      {
        sessionId: start.sessionId,
        minuteStart: minute,
        in: 0,
        out: 0,
        measuredMs: 25_000,
        observedMs: 0,
      },
    ])
  })

  it('includes a previously accepted event in the same rounded ms as finish and never retreats', () => {
    const state = advanceMinuteAggregation(createMinuteAggregation(start), {
      checkpointMonotonicMs: M + 25_000.8,
      acceptedEvents: [incoming(25_000.5)],
    })
    expect(state.checkpointAt).toBe(minute + 60_001)
    expect(state.minutes[1]).toMatchObject({ measuredMs: 1, observedMs: 0, in: 1 })
    expect(advanceMinuteAggregation(state, { checkpointMonotonicMs: M + 25_000.9 })).toEqual(state)
  })

  it('distributes delayed successful empty frames across a minute boundary only once', () => {
    const checkpointMonotonicMs = M + 26_000
    const checkpoint = advanceMinuteAggregation(createMinuteAggregation(start), {
      checkpointMonotonicMs,
    })
    let state = checkpoint
    for (const offset of [24_900, 25_200, 25_200, 25_000, 25_500]) {
      state = advanceMinuteAggregation(state, { checkpointMonotonicMs, observation: M + offset })
    }
    expect(state.minutes.map((row) => [row.observedMs, row.in, row.out])).toEqual([
      [100, 0, 0],
      [500, 0, 0],
    ])
    expect(checkpoint.minutes.map((row) => row.observedMs)).toEqual([0, 0])
  })

  it('compares the raw gap to G before rounding and preserves counts for other G values', () => {
    for (const [gap, expected] of [
      [undefined, 1000],
      [1001, 2000],
    ] as const) {
      let state = createMinuteAggregation(
        gap === undefined ? start : { ...start, maxObservationGapMs: gap },
      )
      for (const offset of [0, 1000, 2000.1]) {
        state = advanceMinuteAggregation(state, {
          checkpointMonotonicMs: M + offset,
          observation: M + offset,
          acceptedEvents: [incoming(offset)],
        })
      }
      expect(state.minutes[0]).toMatchObject({ observedMs: expected, in: 3, out: 0 })
    }
  })

  it('skips non-inferences and breaks continuity on a reset such as failure or source change', () => {
    let state = createMinuteAggregation(start)
    for (const [offset, observation] of [
      [0, M],
      [100, undefined],
      [300, M + 300],
      [400, null],
      [450, M + 300],
      [500, M + 500],
      [800, M + 800],
      [1000, undefined],
    ] as const) {
      state = advanceMinuteAggregation(state, {
        checkpointMonotonicMs: M + offset,
        ...(observation === undefined ? {} : { observation }),
      })
    }
    expect(state.minutes[0]).toMatchObject({ measuredMs: 1000, observedMs: 600 })
  })

  it('keeps UTC minute keys and session identity over midnight', () => {
    const state = createMinuteAggregation({
      ...start,
      startedAt: Date.parse('2026-06-01T23:59:59.800Z'),
    })
    const result = advanceMinuteAggregation(state, {
      checkpointMonotonicMs: M + 201,
      acceptedEvents: [incoming(199), outgoing(200)],
    })
    expect(
      result.minutes.map((row) => [
        row.sessionId,
        new Date(row.minuteStart).toISOString(),
        row.in,
        row.out,
      ]),
    ).toEqual([
      [start.sessionId, '2026-06-01T23:59:00.000Z', 1, 0],
      [start.sessionId, '2026-06-02T00:00:00.000Z', 0, 1],
    ])
  })

  it('uses the start anchor across device clock and time zone changes', () => {
    vi.useFakeTimers()
    vi.stubEnv('TZ', 'Asia/Tokyo')
    vi.setSystemTime(start.startedAt)
    const state = createMinuteAggregation(start)
    const expected = advanceMinuteAggregation(state, finish)
    vi.stubEnv('TZ', 'America/New_York')
    for (const year of [2040, 2000]) {
      vi.setSystemTime(new Date(Date.UTC(year, 0, 1)))
      expect(advanceMinuteAggregation(state, finish)).toEqual(expected)
    }
  })

  it('rejects invalid anchors, directions, gaps and times atomically', () => {
    for (const invalid of [
      { startedAt: 1.5 },
      { startedAt: -1 },
      { startMonotonicMs: NaN },
      { maxObservationGapMs: -1 },
      { maxObservationGapMs: Infinity },
      { inDirection: 'invalid' as const },
    ]) {
      expect(() =>
        createMinuteAggregation({ ...start, ...invalid } as MinuteAggregationStart),
      ).toThrow(RangeError)
    }
    const state = createMinuteAggregation(start)
    for (const update of [
      { checkpointMonotonicMs: M - 1 },
      { checkpointMonotonicMs: Infinity },
      { observation: NaN },
      { observation: M - 0.1 },
      { observation: M + 11 },
      { acceptedEvents: [incoming(-1)] },
      { acceptedEvents: [incoming(11)] },
      { acceptedEvents: [{ timestamp: M, direction: 'UNKNOWN' }] },
    ]) {
      expect(() =>
        advanceMinuteAggregation(state, {
          checkpointMonotonicMs: M + 10,
          ...update,
        } as MinuteAggregationUpdate),
      ).toThrow(RangeError)
    }
    expect(state.minutes).toEqual([])
  })

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    'rejects invalid or overflowing count %s',
    (totalIn) => {
      const state = { ...createMinuteAggregation(start), totalIn }
      expect(() =>
        advanceMinuteAggregation(state, {
          checkpointMonotonicMs: M,
          acceptedEvents: [incoming(0)],
        }),
      ).toThrow(RangeError)
    },
  )
})
