import { describe, expect, it } from 'vitest'

import {
  createMeasurementResultV1,
  MEASUREMENT_RESULT_METADATA_LIMITS,
  MeasurementResultValidationError,
} from '@/domain/measurementResult'
import type {
  CreateMeasurementResultV1Input,
  MeasurementDirection,
  MeasurementEndReason,
  MeasurementSourceKind,
} from '@/types/measurement'

function createInput(): CreateMeasurementResultV1Input {
  return {
    sessionId: '018f47a8-6277-7d8a-b884-54f12f4f244a',
    startedAt: '2026-08-30T05:10:20.123Z',
    endedAt: '2026-08-30T05:40:20.123Z',
    endReason: 'user-finish',
    sourceKind: 'camera',
    rawCounts: { aToB: 5, bToA: 3 },
    directionMapping: { inDirection: 'A_TO_B' },
    countingLine: {
      start: { x: 0.2, y: 0.3 },
      end: { x: 0.8, y: 0.7 },
    },
    appVersion: '1.0.0',
  }
}

function getValidationError(createResult: () => unknown): MeasurementResultValidationError {
  try {
    createResult()
  } catch (error) {
    if (error instanceof MeasurementResultValidationError) return error
    throw error
  }

  throw new Error('Expected createMeasurementResultV1 to reject invalid input')
}

describe('createMeasurementResultV1', () => {
  it.each([
    ['camera', 'user-finish'],
    ['camera', 'source-lost'],
    ['demo', 'source-ended'],
    ['demo', 'page-hidden'],
  ] as const)(
    'creates schema V1 for %s with end reason %s',
    (sourceKind: MeasurementSourceKind, endReason: MeasurementEndReason) => {
      const result = createMeasurementResultV1({ ...createInput(), sourceKind, endReason })

      expect(result.schemaVersion).toBe(1)
      expect(result.sourceKind).toBe(sourceKind)
      expect(result.endReason).toBe(endReason)
      expect(result.sessionId).toBe('018f47a8-6277-7d8a-b884-54f12f4f244a')
      expect(result.appVersion).toBe('1.0.0')
    },
  )

  it.each([
    ['A_TO_B', 5, 3],
    ['B_TO_A', 3, 5],
  ] as const)(
    'derives IN and OUT from %s without changing raw counts',
    (inDirection: MeasurementDirection, expectedIn: number, expectedOut: number) => {
      const result = createMeasurementResultV1({
        ...createInput(),
        directionMapping: { inDirection },
      })

      expect(result.rawCounts).toEqual({ aToB: 5, bToA: 3 })
      expect(result.derivedCounts).toEqual({ in: expectedIn, out: expectedOut, total: 8 })
    },
  )

  it('supports zero counts and a large safe integer total', () => {
    const zero = createMeasurementResultV1({
      ...createInput(),
      rawCounts: { aToB: 0, bToA: 0 },
    })
    const large = createMeasurementResultV1({
      ...createInput(),
      rawCounts: { aToB: Number.MAX_SAFE_INTEGER, bToA: 0 },
    })

    expect(zero.derivedCounts).toEqual({ in: 0, out: 0, total: 0 })
    expect(large.derivedCounts.total).toBe(Number.MAX_SAFE_INTEGER)
  })

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid raw count %s',
    (aToB) => {
      expect(
        getValidationError(() =>
          createMeasurementResultV1({ ...createInput(), rawCounts: { aToB, bToA: 0 } }),
        ).code,
      ).toBe('invalid-raw-counts')
    },
  )

  it('rejects a raw count total that exceeds the safe integer range', () => {
    expect(
      getValidationError(() =>
        createMeasurementResultV1({
          ...createInput(),
          rawCounts: { aToB: Number.MAX_SAFE_INTEGER, bToA: 1 },
        }),
      ).code,
    ).toBe('invalid-raw-counts')
  })

  it('preserves normalized line endpoint order including zero and one boundaries', () => {
    const result = createMeasurementResultV1({
      ...createInput(),
      countingLine: { start: { x: 0, y: 1 }, end: { x: 1, y: 0 } },
    })

    expect(result.countingLine).toEqual({ start: { x: 0, y: 1 }, end: { x: 1, y: 0 } })
  })

  it.each([
    [
      { x: -0.01, y: 0 },
      { x: 1, y: 1 },
    ],
    [
      { x: 0, y: 0 },
      { x: 1.01, y: 1 },
    ],
    [
      { x: Number.NaN, y: 0 },
      { x: 1, y: 1 },
    ],
    [
      { x: 0, y: 0 },
      { x: 1, y: Number.POSITIVE_INFINITY },
    ],
  ])('rejects non-normalized or non-finite line points', (start, end) => {
    expect(
      getValidationError(() =>
        createMeasurementResultV1({ ...createInput(), countingLine: { start, end } }),
      ).code,
    ).toBe('invalid-counting-line')
  })

  it('rejects identical line endpoints without applying a Phase 3 minimum length', () => {
    expect(
      getValidationError(() =>
        createMeasurementResultV1({
          ...createInput(),
          countingLine: { start: { x: 0.5, y: 0.5 }, end: { x: 0.5, y: 0.5 } },
        }),
      ).code,
    ).toBe('invalid-counting-line')
  })

  it.each([
    ['2026-08-30T05:10:20.123Z', '2026-08-30T05:10:20.123Z'],
    ['2026-08-30T05:10:20.123Z', '2026-08-30T05:10:20.124Z'],
  ])('accepts an ordered UTC time range from %s to %s', (startedAt, endedAt) => {
    const result = createMeasurementResultV1({ ...createInput(), startedAt, endedAt })

    expect(result.startedAt).toBe(startedAt)
    expect(result.endedAt).toBe(endedAt)
  })

  it('rejects an end timestamp earlier than the start timestamp', () => {
    expect(
      getValidationError(() =>
        createMeasurementResultV1({
          ...createInput(),
          startedAt: '2026-08-30T05:10:20.124Z',
          endedAt: '2026-08-30T05:10:20.123Z',
        }),
      ).code,
    ).toBe('invalid-time-range')
  })

  it.each([
    ['startedAt', 'not-a-date', 'invalid-started-at'],
    ['startedAt', '2026-02-30T05:10:20.123Z', 'invalid-started-at'],
    ['startedAt', '2026-08-30T05:10:20+00:00', 'invalid-started-at'],
    ['endedAt', 'not-a-date', 'invalid-ended-at'],
  ] as const)('rejects invalid UTC %s value %s', (field, value, code) => {
    expect(
      getValidationError(() => createMeasurementResultV1({ ...createInput(), [field]: value }))
        .code,
    ).toBe(code)
  })

  it('creates a deep snapshot independent of caller mutations', () => {
    const input = {
      ...createInput(),
      rawCounts: { aToB: 5, bToA: 3 },
      directionMapping: { inDirection: 'A_TO_B' as MeasurementDirection },
      countingLine: { start: { x: 0.2, y: 0.3 }, end: { x: 0.8, y: 0.7 } },
    }
    const result = createMeasurementResultV1(input)

    input.rawCounts.aToB = 99
    input.directionMapping.inDirection = 'B_TO_A'
    input.countingLine.start.x = 0.9

    expect(result.rawCounts).toEqual({ aToB: 5, bToA: 3 })
    expect(result.directionMapping.inDirection).toBe('A_TO_B')
    expect(result.countingLine.start.x).toBe(0.2)
  })

  it('freezes the result and every nested result object', () => {
    const result = createMeasurementResultV1(createInput())

    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result.rawCounts)).toBe(true)
    expect(Object.isFrozen(result.derivedCounts)).toBe(true)
    expect(Object.isFrozen(result.directionMapping)).toBe(true)
    expect(Object.isFrozen(result.countingLine)).toBe(true)
    expect(Object.isFrozen(result.countingLine.start)).toBe(true)
    expect(Object.isFrozen(result.countingLine.end)).toBe(true)

    expect(() => {
      ;(result.countingLine.start as { x: number }).x = 0.9
    }).toThrow(TypeError)
    expect(result.countingLine.start.x).toBe(0.2)
  })

  it('round-trips through JSON as semantically identical plain data', () => {
    const result = createMeasurementResultV1({
      ...createInput(),
      siteId: 'shelter-01',
      note: 'morning survey',
    })
    const parsed: unknown = JSON.parse(JSON.stringify(result))

    expect(parsed).toEqual(result)
  })

  it('keeps a source-ended Result immutable and JSON-compatible', () => {
    const result = createMeasurementResultV1({
      ...createInput(),
      sourceKind: 'demo',
      endReason: 'source-ended',
    })

    expect(result.schemaVersion).toBe(1)
    expect(result.endReason).toBe('source-ended')
    expect(Object.isFrozen(result)).toBe(true)
    expect(JSON.parse(JSON.stringify(result))).toEqual(result)
  })

  it('omits optional metadata when absent and copies it when specified', () => {
    const omitted = createMeasurementResultV1(createInput())
    const specified = createMeasurementResultV1({
      ...createInput(),
      siteId: 'library-east',
      note: 'weekday',
    })

    expect(omitted).not.toHaveProperty('siteId')
    expect(omitted).not.toHaveProperty('note')
    expect(specified.siteId).toBe('library-east')
    expect(specified.note).toBe('weekday')
  })

  it.each([
    ['siteId', MEASUREMENT_RESULT_METADATA_LIMITS.siteIdLength + 1, 'invalid-site-id'],
    ['note', MEASUREMENT_RESULT_METADATA_LIMITS.noteLength + 1, 'invalid-note'],
  ] as const)('rejects oversized %s metadata', (field, length, code) => {
    expect(
      getValidationError(() =>
        createMeasurementResultV1({ ...createInput(), [field]: 'x'.repeat(length) }),
      ).code,
    ).toBe(code)
  })

  it.each([
    ['sessionId', '   ', 'invalid-session-id'],
    ['appVersion', '', 'invalid-app-version'],
  ] as const)('rejects invalid required string %s', (field, value, code) => {
    expect(
      getValidationError(() => createMeasurementResultV1({ ...createInput(), [field]: value }))
        .code,
    ).toBe(code)
  })
})
