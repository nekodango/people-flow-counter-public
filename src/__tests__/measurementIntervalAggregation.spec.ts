// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import type { MeasurementHistoryDetail } from '@/types/measurementHistory'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'
import type { MinuteRow } from '@/types/minuteAggregation'

const minuteMs = 60_000

function history(start: string, end: string, timeZone: string): MeasurementHistoryDetail {
  const sessionId = 'interval-test'
  const startedAt = Date.parse(start)
  const checkpointAt = Date.parse(end)
  const minutes: MinuteRow[] = []
  let cursor = startedAt
  while (cursor < checkpointAt) {
    const minuteStart = cursor - (cursor % minuteMs)
    const measuredMs = Math.min(minuteStart + minuteMs, checkpointAt) - cursor
    minutes.push({ sessionId, minuteStart, in: 1, out: 2, measuredMs, observedMs: measuredMs })
    cursor += measuredMs
  }
  return {
    session: {
      schemaVersion: 1,
      sessionId,
      revision: 3,
      timeZone,
      startedAt,
      checkpointAt,
      endedAt: checkpointAt,
      status: 'completed',
      endReason: 'user-finish',
      sourceKind: 'camera',
      totalIn: minutes.length,
      totalOut: 2 * minutes.length,
      lastSavedAt: checkpointAt + 5000,
    },
    minutes,
  }
}

const tokyo = history('2026-06-01T12:03:30.125Z', '2026-06-01T12:06:00.250Z', 'Asia/Tokyo')
const detail = {
  session: { ...tokyo.session, totalIn: 6, totalOut: 4 },
  minutes: [
    { ...tokyo.minutes[0]!, in: 2, out: 1, observedMs: 20_000 },
    { ...tokyo.minutes[1]!, in: 0, out: 0 },
    { ...tokyo.minutes[2]!, in: 0, out: 3, observedMs: 0 },
    { ...tokyo.minutes[3]!, in: 4, out: 0, observedMs: 125 },
  ] as const,
} satisfies MeasurementHistoryDetail

describe('measurement interval aggregation', () => {
  it('preserves the counts, coverage and observation of every minute, including observed zeros', () => {
    const { intervals } = aggregateMeasurementIntervals(detail, 1)
    expect(intervals.map(({ localStart }) => localStart)).toEqual([
      '2026-06-01T21:03',
      '2026-06-01T21:04',
      '2026-06-01T21:05',
      '2026-06-01T21:06',
    ])
    expect(
      intervals.map(({ in: incoming, out, measuredMs, observedMs }) => [
        incoming,
        out,
        measuredMs,
        observedMs,
      ]),
    ).toEqual([
      [2, 1, 29_875, 20_000],
      [0, 0, 60_000, 60_000],
      [0, 3, 60_000, 0],
      [4, 0, 250, 125],
    ])
  })

  it('puts a 21:03 start in the 21:00 five-minute slot and retains the actual UTC bounds', () => {
    expect(aggregateMeasurementIntervals(detail, 5)).toEqual({
      sessionId: detail.session.sessionId,
      revision: 3,
      timeZone: 'Asia/Tokyo',
      intervalMinutes: 5,
      startedAt: detail.session.startedAt,
      endedAt: detail.session.endedAt,
      checkpointAt: detail.session.checkpointAt,
      status: 'completed',
      endReason: 'user-finish',
      totalIn: 6,
      totalOut: 4,
      intervals: [
        {
          localStart: '2026-06-01T21:00',
          utcOffset: '+09:00',
          startUtcMs: Date.parse('2026-06-01T12:03:30.125Z'),
          endUtcMs: Date.parse('2026-06-01T12:05:00Z'),
          in: 2,
          out: 1,
          measuredMs: 89_875,
          observedMs: 80_000,
        },
        {
          localStart: '2026-06-01T21:05',
          utcOffset: '+09:00',
          startUtcMs: Date.parse('2026-06-01T12:05:00Z'),
          endUtcMs: Date.parse('2026-06-01T12:06:00.250Z'),
          in: 4,
          out: 3,
          measuredMs: 60_250,
          observedMs: 125,
        },
      ],
    })
  })

  it.each([
    { n: 15 as const, labels: ['21:30', '21:45', '22:00'], counts: [1, 15, 1] },
    { n: 60 as const, labels: ['21:00', '22:00'], counts: [16, 1] },
  ])('groups whole minutes at the local $n-minute boundary', ({ n, labels, counts }) => {
    const data = history('2026-06-01T12:44:00Z', '2026-06-01T13:01:00Z', 'Asia/Tokyo')
    const { intervals } = aggregateMeasurementIntervals(data, n)
    expect(intervals.map((i) => i.localStart)).toEqual(labels.map((label) => '2026-06-01T' + label))
    expect(intervals.map((i) => i.in)).toEqual(counts)
    expect(intervals.map((i) => i.out)).toEqual(counts.map((count) => count * 2))
  })

  it.each([1, 5, 15, 60] as const)(
    'conserves independent counts and durations at %i minutes',
    (n) => {
      const { intervals } = aggregateMeasurementIntervals(detail, n)
      for (const field of ['in', 'out', 'measuredMs', 'observedMs'] as const) {
        expect(intervals.reduce((sum, i) => sum + i[field], 0)).toBe(
          detail.minutes.reduce((sum, row) => sum + row[field], 0),
        )
      }
      expect(intervals.reduce((sum, i) => sum + i.in, 0)).toBe(detail.session.totalIn)
      expect(intervals.reduce((sum, i) => sum + i.out, 0)).toBe(detail.session.totalOut)
      for (const i of intervals) {
        expect(i.endUtcMs - i.startUtcMs).toBe(i.measuredMs)
        expect(i.observedMs).toBeGreaterThanOrEqual(0)
        expect(i.observedMs).toBeLessThanOrEqual(i.measuredMs)
      }
    },
  )

  it.each([
    {
      name: 'local midnight',
      zone: 'Asia/Tokyo',
      before: '2026-06-01T14:59:00Z',
      after: '2026-06-01T15:01:00Z',
      keys: [
        ['2026-06-01T23:00', '+09:00'],
        ['2026-06-02T00:00', '+09:00'],
      ],
    },
    {
      name: 'New York spring gap',
      zone: 'America/New_York',
      before: '2024-03-10T06:59:00Z',
      after: '2024-03-10T07:01:00Z',
      keys: [
        ['2024-03-10T01:00', '-05:00'],
        ['2024-03-10T03:00', '-04:00'],
      ],
    },
    {
      name: 'New York repeated hour',
      zone: 'America/New_York',
      before: '2024-11-03T05:59:00Z',
      after: '2024-11-03T06:01:00Z',
      keys: [
        ['2024-11-03T01:00', '-04:00'],
        ['2024-11-03T01:00', '-05:00'],
      ],
    },
    {
      name: 'Adelaide half-hour offset',
      zone: 'Australia/Adelaide',
      before: '2026-06-01T12:29:00Z',
      after: '2026-06-01T12:31:00Z',
      keys: [
        ['2026-06-01T21:00', '+09:30'],
        ['2026-06-01T22:00', '+09:30'],
      ],
    },
    {
      name: 'Kathmandu quarter-hour offset',
      zone: 'Asia/Kathmandu',
      before: '2026-06-01T12:14:00Z',
      after: '2026-06-01T12:16:00Z',
      keys: [
        ['2026-06-01T17:00', '+05:45'],
        ['2026-06-01T18:00', '+05:45'],
      ],
    },
    {
      name: 'Lord Howe offset change within the 01:00 slot',
      zone: 'Australia/Lord_Howe',
      before: '2024-04-06T14:59:00Z',
      after: '2024-04-06T15:01:00Z',
      keys: [
        ['2024-04-07T01:00', '+11:00'],
        ['2024-04-07T01:00', '+10:30'],
      ],
    },
    {
      name: 'historical offset change inside a UTC source minute',
      zone: 'Africa/Monrovia',
      before: '1972-01-07T00:44:00Z',
      after: '1972-01-07T00:46:00Z',
      keys: [
        ['1972-01-06T23:00', '-00:44:30'],
        ['1972-01-07T00:00', '+00:00'],
      ],
    },
  ])('keeps actual UTC ranges in order across $name', ({ zone, before, after, keys }) => {
    const data = history(before, after, zone)
    const { intervals } = aggregateMeasurementIntervals(data, 60)
    expect(intervals.map((i) => [i.localStart, i.utcOffset])).toEqual(keys)
    expect(intervals.map((i) => [i.startUtcMs, i.endUtcMs, i.in, i.out, i.observedMs])).toEqual(
      data.minutes.map((row) => [row.minuteStart, row.minuteStart + minuteMs, 1, 2, minuteMs]),
    )
  })

  it.each(['unexpected-close', 'page-hidden'] as const)(
    'preserves interrupted / %s and the last saved range',
    (endReason) => {
      const endedAt = endReason === 'unexpected-close' ? null : detail.session.checkpointAt
      const session = { ...detail.session, status: 'interrupted' as const, endReason, endedAt }
      const result = aggregateMeasurementIntervals({ session, minutes: detail.minutes }, 5)
      expect(result).toMatchObject({
        status: 'interrupted',
        endReason,
        endedAt,
        checkpointAt: session.checkpointAt,
      })
      expect(result.intervals[result.intervals.length - 1]?.endUtcMs).toBe(session.checkpointAt)
    },
  )

  it('rejects a running session', () => {
    const session = {
      ...detail.session,
      status: 'running' as const,
      endReason: null,
      endedAt: null,
    }
    expect(() => aggregateMeasurementIntervals({ ...detail, session }, 5)).toThrow(/running/)
  })

  it('returns zero intervals and zero totals for a zero-length session', () => {
    const instant = '2026-06-01T12:00:30.500Z'
    expect(aggregateMeasurementIntervals(history(instant, instant, 'UTC'), 60)).toMatchObject({
      startedAt: Date.parse(instant),
      endedAt: Date.parse(instant),
      totalIn: 0,
      totalOut: 0,
      intervals: [],
    })
  })

  it('is repeatable on frozen input and returns read-only snapshots', () => {
    const input = structuredClone(detail)
    Object.freeze(input.session)
    input.minutes.forEach(Object.freeze)
    Object.freeze(input.minutes)
    Object.freeze(input)
    const first = aggregateMeasurementIntervals(input, 5)
    aggregateMeasurementIntervals(input, 15)
    expect(aggregateMeasurementIntervals(input, 5)).toEqual(first)
    expect(input).toEqual(detail)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.intervals)).toBe(true)
    expect(first.intervals.every(Object.isFrozen)).toBe(true)
  })

  it.each([0, 10, 1.5, '5'])('rejects unsupported granularity %s', (n) => {
    expect(() => aggregateMeasurementIntervals(detail, n as MeasurementIntervalMinutes)).toThrow(
      /intervalMinutes/,
    )
  })

  it.each(['Mars/Olympus', '+05:45', '', undefined])(
    'rejects invalid zone %s even without rows',
    (timeZone) => {
      const instant = '2026-06-01T12:00:00Z'
      const empty = history(instant, instant, 'UTC')
      const session = { ...empty.session, timeZone: timeZone as string }
      expect(() => aggregateMeasurementIntervals({ ...empty, session }, 15)).toThrow(/timeZone/)
    },
  )

  const [first, quiet, third, last] = detail.minutes
  it.each([
    { fault: 'missing first', rows: [quiet, third, last] },
    { fault: 'missing zero-count row', rows: [first, third, last] },
    { fault: 'missing last', rows: [first, quiet, third] },
    { fault: 'duplicate', rows: [first, quiet, quiet, third, last] },
    { fault: 'out of order', rows: [quiet, first, third, last] },
    { fault: 'missing all', rows: [] },
  ])('rejects a minute sequence with $fault', ({ rows }) => {
    expect(() => aggregateMeasurementIntervals({ ...detail, minutes: rows }, 5)).toThrow(/minute/)
  })

  it.each([
    { sessionId: 'another-session' },
    { minuteStart: first.minuteStart + 1 },
    { in: -1 },
    { out: 0.5 },
    { in: Number.MAX_SAFE_INTEGER + 1 },
    { out: NaN },
    { measuredMs: 0 },
    { measuredMs: first.measuredMs + 1 },
    { observedMs: -1 },
    { observedMs: first.measuredMs + 1 },
    { observedMs: 0.5 },
  ])('rejects invalid minute fields %j', (patch) => {
    const minutes = [{ ...first, ...patch }, quiet, third, last]
    expect(() => aggregateMeasurementIntervals({ ...detail, minutes }, 5)).toThrow(
      /Invalid measurement history/,
    )
  })

  it.each([{ totalIn: 7 }, { totalOut: 3 }])('rejects inconsistent session totals %j', (patch) => {
    const session = { ...detail.session, ...patch }
    expect(() => aggregateMeasurementIntervals({ ...detail, session }, 1)).toThrow(/totals/)
  })

  it.each(['in', 'out'] as const)(
    'accepts the safe limit and rejects overflowing %s within and across intervals',
    (field) => {
      const data = history('2026-06-01T12:00:00Z', '2026-06-01T12:02:00Z', 'UTC')
      const max = Number.MAX_SAFE_INTEGER
      const session = { ...data.session, [field === 'in' ? 'totalIn' : 'totalOut']: max }
      const minutes = [
        { ...data.minutes[0]!, [field]: max - 1 },
        { ...data.minutes[1]!, [field]: 1 },
      ]
      expect(aggregateMeasurementIntervals({ session, minutes }, 5).intervals[0]?.[field]).toBe(max)
      const overflow = [minutes[0]!, { ...minutes[1]!, [field]: 2 }]
      for (const n of [1, 5] as const) {
        expect(() => aggregateMeasurementIntervals({ session, minutes: overflow }, n)).toThrow(
          /unsafe count/,
        )
      }
    },
  )
})
