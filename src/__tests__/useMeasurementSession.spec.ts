import { describe, expect, it, vi } from 'vitest'

import {
  MEASUREMENT_RESULT_METADATA_LIMITS,
  MeasurementResultValidationError,
} from '@/domain/measurementResult'
import {
  type MeasurementCounterOperations,
  MeasurementSessionActionError,
  useMeasurementSession,
} from '@/composables/useMeasurementSession'
import type { LineCrossingDirection, LineCrossingEvent } from '@/types/lineCrossing'
import type {
  MeasurementEndReason,
  MeasurementDirection,
  MeasurementRawCountsV1,
  MeasurementSourceKind,
  StartMeasurementInput,
} from '@/types/measurement'

const START_A = '2026-08-30T05:10:20.123Z'
const START_B = '2026-08-30T06:10:20.123Z'

function createStartInput(): StartMeasurementInput {
  return {
    sourceKind: 'camera',
    directionMapping: { inDirection: 'A_TO_B' },
    countingLine: {
      start: { x: 0.2, y: 0.3 },
      end: { x: 0.8, y: 0.7 },
    },
  }
}

function crossingEvent(
  direction: LineCrossingDirection,
  trackingId: number,
  timestamp: number,
): LineCrossingEvent {
  return {
    lineId: 'phase-3-line',
    trackingId,
    direction,
    timestamp,
    crossedAt: timestamp,
    crossingPoint: { x: 0.5, y: 0.5 },
  }
}

function getSessionActionError(action: () => unknown): MeasurementSessionActionError {
  try {
    action()
  } catch (error) {
    if (error instanceof MeasurementSessionActionError) return error
    throw error
  }
  throw new Error('Expected a MeasurementSessionActionError')
}

function getResultValidationError(action: () => unknown): MeasurementResultValidationError {
  try {
    action()
  } catch (error) {
    if (error instanceof MeasurementResultValidationError) return error
    throw error
  }
  throw new Error('Expected a MeasurementResultValidationError')
}

interface HarnessOptions {
  ids?: string[]
  timestamps?: string[]
  appVersion?: string
  initialCounts?: MeasurementRawCountsV1
}

function createHarness({
  ids = ['session-a'],
  timestamps = [START_A],
  appVersion = '0.1.0-test',
  initialCounts = { aToB: 7, bToA: 4 },
}: HarnessOptions = {}) {
  let rawCounts = { ...initialCounts }
  const operationLog: string[] = []
  const remainingIds = [...ids]
  const remainingTimestamps = [...timestamps]
  const resetCounter = vi.fn<() => void>(() => {
    operationLog.push(`counter-reset:${session.state.value.status}`)
    rawCounts = { aToB: 0, bToA: 0 }
  })
  const addEvents = vi.fn<MeasurementCounterOperations['addEvents']>((events) => {
    for (const event of events) {
      if (event.direction === 'A_TO_B') rawCounts.aToB += 1
      else rawCounts.bToA += 1
    }
    return events
  })
  const getRawCounts = vi.fn<() => MeasurementRawCountsV1>(() => ({ ...rawCounts }))
  const resetLineCrossing = vi.fn<() => void>(() => {
    operationLog.push(`line-reset:${session.state.value.status}`)
  })
  const createSessionId = vi.fn<() => string>(() => {
    const id = remainingIds.shift()
    if (id === undefined) throw new Error('No test session ID remains')
    return id
  })
  const now = vi.fn<() => string>(() => {
    const timestamp = remainingTimestamps.shift()
    if (timestamp === undefined) throw new Error('No test timestamp remains')
    return timestamp
  })

  let monotonicMs = 0
  const session = useMeasurementSession({
    counter: { reset: resetCounter, addEvents, getRawCounts },
    resetLineCrossing,
    createSessionId,
    now,
    monotonicNow: () => monotonicMs,
    appVersion,
  })

  return {
    session,
    resetCounter,
    addEvents,
    getRawCounts,
    resetLineCrossing,
    createSessionId,
    now,
    operationLog,
    setTime: (ms: number) => {
      monotonicMs = ms
    },
    getCounts: (): MeasurementRawCountsV1 => ({ ...rawCounts }),
  }
}

describe('useMeasurementSession', () => {
  it('starts idle with no latest Result', () => {
    const { session } = createHarness()

    expect(session.state.value).toEqual({ status: 'idle' })
    expect(session.isRunning.value).toBe(false)
    expect(session.latestResult.value).toBeNull()
  })

  it('starts synchronously after resetting Counter and Line Crossing while still idle', () => {
    const { session, resetCounter, getRawCounts, resetLineCrossing, operationLog, getCounts } =
      createHarness()

    const running = session.start(createStartInput())

    expect(operationLog).toEqual(['counter-reset:idle', 'line-reset:idle'])
    expect(resetCounter).toHaveBeenCalledOnce()
    expect(getRawCounts).not.toHaveBeenCalled()
    expect(resetLineCrossing).toHaveBeenCalledOnce()
    expect(getCounts()).toEqual({ aToB: 0, bToA: 0 })
    expect(session.state.value).toEqual({ status: 'running', session: running })
    expect(session.isRunning.value).toBe(true)
  })

  it('snapshots session ID, time, source, direction, line, metadata, and app version', () => {
    const { session } = createHarness()
    const input = {
      sourceKind: 'demo' as const,
      directionMapping: { inDirection: 'A_TO_B' as MeasurementDirection },
      countingLine: {
        start: { x: 0.1, y: 0.2 },
        end: { x: 0.9, y: 0.8 },
      },
      siteId: 'site-a',
      note: 'morning',
    }

    const running = session.start(input)
    input.directionMapping.inDirection = 'B_TO_A'
    input.countingLine.start.x = 0.7

    expect(running).toEqual({
      sessionId: 'session-a',
      startedAt: START_A,
      sourceKind: 'demo',
      directionMapping: { inDirection: 'A_TO_B' },
      countingLine: {
        start: { x: 0.1, y: 0.2 },
        end: { x: 0.9, y: 0.8 },
      },
      siteId: 'site-a',
      note: 'morning',
      appVersion: '0.1.0-test',
    })
    expect(Object.isFrozen(running)).toBe(true)
    expect(Object.isFrozen(running.directionMapping)).toBe(true)
    expect(Object.isFrozen(running.countingLine)).toBe(true)
    expect(Object.isFrozen(running.countingLine.start)).toBe(true)
    expect(Object.isFrozen(running.countingLine.end)).toBe(true)
  })

  it('uses the build-time application version when none is injected', () => {
    const counter = {
      reset: vi.fn<() => void>(),
      addEvents: vi.fn<MeasurementCounterOperations['addEvents']>((events) => events),
      getRawCounts: vi.fn<() => MeasurementRawCountsV1>(() => ({ aToB: 0, bToA: 0 })),
    }
    const session = useMeasurementSession({
      counter,
      resetLineCrossing: vi.fn<() => void>(),
      createSessionId: () => 'session-default-version',
      now: () => START_A,
    })

    expect(session.start(createStartInput()).appVersion).toBe(__APP_VERSION__)
  })

  it('rejects duplicate Start before generating another ID or resetting state', () => {
    const { session, createSessionId, now, resetCounter, resetLineCrossing } = createHarness()
    session.start(createStartInput())

    const error = getSessionActionError(() => session.start(createStartInput()))

    expect(error.code).toBe('already-running')
    expect(createSessionId).toHaveBeenCalledOnce()
    expect(now).toHaveBeenCalledOnce()
    expect(resetCounter).toHaveBeenCalledOnce()
    expect(resetLineCrossing).toHaveBeenCalledOnce()
    expect(session.state.value.status).toBe('running')
  })

  it('keeps Start failure atomic when configuration validation fails', () => {
    const { session, resetCounter, resetLineCrossing } = createHarness()
    const invalidInput: StartMeasurementInput = {
      ...createStartInput(),
      countingLine: { start: { x: 0.5, y: 0.5 }, end: { x: 0.5, y: 0.5 } },
    }

    const error = getResultValidationError(() => session.start(invalidInput))

    expect(error.code).toBe('invalid-counting-line')
    expect(session.state.value.status).toBe('idle')
    expect(session.latestResult.value).toBeNull()
    expect(resetCounter).not.toHaveBeenCalled()
    expect(resetLineCrossing).not.toHaveBeenCalled()
  })

  it.each([
    [
      'invalid source kind',
      {
        ...createStartInput(),
        sourceKind: 'invalid' as MeasurementSourceKind,
      },
      'invalid-source-kind',
    ],
    [
      'invalid direction',
      {
        ...createStartInput(),
        directionMapping: { inDirection: 'invalid' as MeasurementDirection },
      },
      'invalid-direction-mapping',
    ],
    [
      'non-normalized line',
      {
        ...createStartInput(),
        countingLine: { start: { x: -0.1, y: 0.2 }, end: { x: 0.8, y: 0.7 } },
      },
      'invalid-counting-line',
    ],
    [
      'identical endpoints',
      {
        ...createStartInput(),
        countingLine: { start: { x: 0.5, y: 0.5 }, end: { x: 0.5, y: 0.5 } },
      },
      'invalid-counting-line',
    ],
  ] as const)('rejects %s without crossing the Start reset boundary', (_label, input, code) => {
    const { session, resetCounter, resetLineCrossing } = createHarness()

    expect(getResultValidationError(() => session.start(input)).code).toBe(code)
    expect(session.state.value.status).toBe('idle')
    expect(session.latestResult.value).toBeNull()
    expect(resetCounter).not.toHaveBeenCalled()
    expect(resetLineCrossing).not.toHaveBeenCalled()
  })

  it('rejects an invalid app version without crossing the Start reset boundary', () => {
    const { session, resetCounter, resetLineCrossing } = createHarness({ appVersion: '   ' })

    expect(getResultValidationError(() => session.start(createStartInput())).code).toBe(
      'invalid-app-version',
    )
    expect(session.state.value.status).toBe('idle')
    expect(resetCounter).not.toHaveBeenCalled()
    expect(resetLineCrossing).not.toHaveBeenCalled()
  })

  it.each([
    ['siteId', MEASUREMENT_RESULT_METADATA_LIMITS.siteIdLength + 1, 'invalid-site-id'],
    ['note', MEASUREMENT_RESULT_METADATA_LIMITS.noteLength + 1, 'invalid-note'],
  ] as const)('keeps the shared optional metadata rule for %s', (field, length, code) => {
    const { session, resetCounter, resetLineCrossing } = createHarness()
    const input = { ...createStartInput(), [field]: 'x'.repeat(length) }

    expect(getResultValidationError(() => session.start(input)).code).toBe(code)
    expect(session.state.value.status).toBe('idle')
    expect(resetCounter).not.toHaveBeenCalled()
    expect(resetLineCrossing).not.toHaveBeenCalled()
  })

  it('gates crossing events before Start and after Finish without adding another dedupe layer', () => {
    const { session, addEvents, setTime } = createHarness()
    const events = [crossingEvent('A_TO_B', 1, 100)]

    session.recordCrossingEvents(events)
    expect(addEvents).not.toHaveBeenCalled()

    session.start(createStartInput())
    setTime(100)
    session.recordCrossingEvents(events)
    expect(addEvents).toHaveBeenCalledOnce()
    expect(addEvents).toHaveBeenLastCalledWith(events)

    session.finish('user-finish')
    session.recordCrossingEvents(events)
    expect(addEvents).toHaveBeenCalledOnce()
  })

  it.each(['user-finish', 'source-lost', 'source-ended', 'page-hidden'] as const)(
    'finishes with end reason %s through the same Result path',
    (reason: MeasurementEndReason) => {
      const { session, resetCounter, resetLineCrossing } = createHarness()
      session.start(createStartInput())

      const result = session.finish(reason)

      expect(result.endReason).toBe(reason)
      expect(session.state.value.status).toBe('idle')
      expect(session.isRunning.value).toBe(false)
      expect(session.latestResult.value).toBe(result)
      expect(Object.isFrozen(result)).toBe(true)
      expect(resetCounter).toHaveBeenCalledOnce()
      expect(resetLineCrossing).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    ['A_TO_B', 2, 1],
    ['B_TO_A', 1, 2],
  ] as const)(
    'finishes with raw counts and factory-derived %s mapping',
    (inDirection, inCount, outCount) => {
      const { session, getCounts, resetCounter, setTime } = createHarness()
      session.start({ ...createStartInput(), directionMapping: { inDirection } })
      setTime(100)
      session.recordCrossingEvents([
        crossingEvent('A_TO_B', 1, 100),
        crossingEvent('A_TO_B', 2, 100),
        crossingEvent('B_TO_A', 3, 100),
      ])

      const result = session.finish('user-finish')

      expect(result.rawCounts).toEqual({ aToB: 2, bToA: 1 })
      expect(result.derivedCounts).toEqual({ in: inCount, out: outCount, total: 3 })
      expect(getCounts()).toEqual({ aToB: 2, bToA: 1 })
      expect(resetCounter).toHaveBeenCalledOnce()
    },
  )

  it('moves to idle before the Finish Line Crossing reset and publishes latest Result after it', () => {
    const { session, operationLog } = createHarness()
    session.start(createStartInput())

    const result = session.finish('user-finish')

    expect(operationLog).toEqual(['counter-reset:idle', 'line-reset:idle', 'line-reset:idle'])
    expect(session.latestResult.value).toBe(result)
  })

  it('rejects Finish while idle without changing dependencies or latest Result', () => {
    const { session, now, getRawCounts, resetCounter, resetLineCrossing } = createHarness()

    const error = getSessionActionError(() => session.finish('user-finish'))

    expect(error.code).toBe('not-running')
    expect(session.state.value.status).toBe('idle')
    expect(session.latestResult.value).toBeNull()
    expect(now).not.toHaveBeenCalled()
    expect(getRawCounts).not.toHaveBeenCalled()
    expect(resetCounter).not.toHaveBeenCalled()
    expect(resetLineCrossing).not.toHaveBeenCalled()
  })

  it('keeps Finish failure atomic when the monotonic clock moves before Session start', () => {
    const { session, getCounts, resetCounter, resetLineCrossing, setTime } = createHarness()
    setTime(50)
    session.start(createStartInput())
    setTime(100)
    session.recordCrossingEvents([crossingEvent('A_TO_B', 1, 100)])
    const countsBeforeFinish = getCounts()

    setTime(49)
    expect(() => session.finish('page-hidden')).toThrow(RangeError)
    expect(session.state.value.status).toBe('running')
    expect(session.latestResult.value).toBeNull()
    expect(getCounts()).toEqual(countsBeforeFinish)
    expect(resetCounter).toHaveBeenCalledOnce()
    expect(resetLineCrossing).toHaveBeenCalledOnce()
  })

  it('retains Result A during Session B and replaces it only after Finish B', () => {
    const { session, getCounts, setTime } = createHarness({
      ids: ['session-a', 'session-b'],
      timestamps: [START_A, START_B],
    })

    session.start(createStartInput())
    setTime(100)
    session.recordCrossingEvents([crossingEvent('A_TO_B', 1, 100)])
    const resultA = session.finish('user-finish')

    session.start({ ...createStartInput(), directionMapping: { inDirection: 'B_TO_A' } })
    expect(getCounts()).toEqual({ aToB: 0, bToA: 0 })
    expect(session.latestResult.value).toBe(resultA)

    setTime(200)
    session.recordCrossingEvents([crossingEvent('B_TO_A', 2, 200)])
    const resultB = session.finish('source-lost')

    expect(resultA.sessionId).toBe('session-a')
    expect(resultA.rawCounts).toEqual({ aToB: 1, bToA: 0 })
    expect(resultB.sessionId).toBe('session-b')
    expect(resultB.rawCounts).toEqual({ aToB: 0, bToA: 1 })
    expect(resultB.derivedCounts.in).toBe(1)
    expect(session.latestResult.value).toBe(resultB)
    expect(session).not.toHaveProperty('results')
  })
})
