import { validateMeasurementSessionId } from '@/domain/measurementValidation'
import type { MeasurementDirection } from '@/types/measurement'
import type {
  MinuteAggregation,
  MinuteAggregationStart,
  MinuteAggregationUpdate,
  MinuteRow,
} from '@/types/minuteAggregation'

const MINUTE_MS = 60_000
const DEFAULT_MAX_OBSERVATION_GAP_MS = 1000

function nonNegative(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`Invalid ${field}`)
  return value
}

function integer(value: number, field: string): number {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Invalid ${field}`)
  return nonNegative(value, field)
}

function checkDirection(value: MeasurementDirection) {
  if (value !== 'A_TO_B' && value !== 'B_TO_A') throw new RangeError('Invalid direction')
}

export function createMinuteAggregation(start: MinuteAggregationStart): MinuteAggregation {
  validateMeasurementSessionId(start.sessionId)
  integer(start.startedAt, 'startedAt')
  nonNegative(start.startMonotonicMs, 'startMonotonicMs')
  checkDirection(start.inDirection)
  const maxObservationGapMs = nonNegative(
    start.maxObservationGapMs ?? DEFAULT_MAX_OBSERVATION_GAP_MS,
    'maxObservationGapMs',
  )
  return {
    sessionId: start.sessionId,
    startedAt: start.startedAt,
    startMonotonicMs: start.startMonotonicMs,
    inDirection: start.inDirection,
    maxObservationGapMs,
    checkpointAt: start.startedAt,
    minutes: [],
    totalIn: 0,
    totalOut: 0,
    lastFrameMs: null,
    observationContinuous: false,
  }
}

function logicalUtc(state: MinuteAggregation, timestamp: number) {
  nonNegative(timestamp, 'timestamp')
  const elapsed = nonNegative(timestamp - state.startMonotonicMs, 'elapsed time')
  return integer(state.startedAt + Math.floor(elapsed), 'logical UTC')
}

function minuteStartOf(utc: number) {
  return utc - (utc % MINUTE_MS)
}

function increment(count: number) {
  return integer(integer(count, 'count') + 1, 'count')
}

/** Apply one processing step. Only touched rows are replaced in the new snapshot. */
export function advanceMinuteAggregation(
  state: MinuteAggregation,
  update: MinuteAggregationUpdate,
): MinuteAggregation {
  const { checkpointMonotonicMs, acceptedEvents = [], observation } = update
  let checkpointAt = Math.max(state.checkpointAt, logicalUtc(state, checkpointMonotonicMs))
  function sampleUtc(timestamp: number) {
    if (timestamp > checkpointMonotonicMs) throw new RangeError('Sample after checkpoint')
    return logicalUtc(state, timestamp)
  }

  const minutes = state.minutes.slice()
  const firstMinute = minuteStartOf(state.startedAt)
  function rowIndex(utc: number) {
    return (minuteStartOf(utc) - firstMinute) / MINUTE_MS
  }

  // Extend through the last accepted confirmation even when flooring loses the gap to finish.
  for (const event of acceptedEvents) {
    checkpointAt = Math.max(checkpointAt, integer(sampleUtc(event.timestamp) + 1, 'event end'))
  }

  if (checkpointAt > state.checkpointAt) {
    const lastIndex = rowIndex(checkpointAt - 1)
    if (lastIndex >= 0xffff_ffff) throw new RangeError('Too many minute rows')
    for (let i = rowIndex(state.checkpointAt); i <= lastIndex; i++) {
      const minuteStart = firstMinute + i * MINUTE_MS
      const row = minutes[i] ?? {
        sessionId: state.sessionId,
        minuteStart,
        in: 0,
        out: 0,
        observedMs: 0,
      }
      minutes[i] = {
        ...row,
        measuredMs:
          Math.min(checkpointAt, minuteStart + MINUTE_MS) - Math.max(minuteStart, state.startedAt),
      }
    }
  }

  let { totalIn, totalOut, lastFrameMs, observationContinuous } = state
  for (const event of acceptedEvents) {
    checkDirection(event.direction)
    const i = rowIndex(sampleUtc(event.timestamp))
    const row = minutes[i]!
    const direction = event.direction === state.inDirection ? 'in' : 'out'
    minutes[i] = { ...row, [direction]: increment(row[direction]) }
    if (direction === 'in') totalIn = increment(totalIn)
    else totalOut = increment(totalOut)
  }

  if (observation === null) {
    observationContinuous = false
  } else if (observation !== undefined) {
    const end = sampleUtc(observation)
    if (lastFrameMs === null || observation > lastFrameMs) {
      if (
        lastFrameMs !== null &&
        observationContinuous &&
        observation - lastFrameMs <= state.maxObservationGapMs
      ) {
        let cursor = logicalUtc(state, lastFrameMs)
        while (cursor < end) {
          const i = rowIndex(cursor)
          const row: MinuteRow = minutes[i]!
          const next = Math.min(end, row.minuteStart + MINUTE_MS)
          minutes[i] = { ...row, observedMs: row.observedMs + (next - cursor) }
          cursor = next
        }
      }
      lastFrameMs = observation
      observationContinuous = true
    }
  }

  return { ...state, checkpointAt, minutes, totalIn, totalOut, lastFrameMs, observationContinuous }
}
