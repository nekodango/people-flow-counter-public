import { valid, validateMinute, validateSession } from '@/domain/measurementHistoryValidation'
import type { MeasurementHistoryDetail } from '@/types/measurementHistory'
import type {
  MeasurementIntervalAggregation,
  MeasurementIntervalMinutes,
} from '@/types/measurementIntervalAggregation'
import type { MinuteRow } from '@/types/minuteAggregation'

function intervalForMinute(
  formatter: Intl.DateTimeFormat,
  intervalMinutes: MeasurementIntervalMinutes,
  startedAt: number,
  row: MinuteRow,
) {
  const parts = new Map(
    formatter.formatToParts(row.minuteStart).map(({ type, value }) => [type, value]),
  )
  const minute = Math.floor(Number(parts.get('minute')) / intervalMinutes) * intervalMinutes
  const date = `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}`
  const localStart = `${date}T${parts.get('hour')}:${String(minute).padStart(2, '0')}`
  // en-US longOffset gives GMT±HH:mm[:ss]. Some ICU versions render zero as just GMT.
  const utcOffset = parts.get('timeZoneName')!.slice(3) || '+00:00'
  const startUtcMs = Math.max(startedAt, row.minuteStart)
  return {
    localStart,
    utcOffset,
    startUtcMs,
    endUtcMs: startUtcMs + row.measuredMs,
    in: row.in,
    out: row.out,
    measuredMs: row.measuredMs,
    observedMs: row.observedMs,
  }
}

/** Aggregate the saved UTC minutes of a finalized session in their original order. */
export function aggregateMeasurementIntervals(
  { session, minutes }: MeasurementHistoryDetail,
  intervalMinutes: MeasurementIntervalMinutes,
): MeasurementIntervalAggregation {
  valid([1, 5, 15, 60].includes(intervalMinutes), 'unsupported intervalMinutes')
  validateSession(session)
  valid(
    session.status !== 'running' && session.endReason !== null,
    'cannot aggregate a running session',
  )
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: session.timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  })

  const intervals: ReturnType<typeof intervalForMinute>[] = []
  let coveredUntil = session.startedAt
  let totalIn = 0
  let totalOut = 0
  for (const row of minutes) {
    validateMinute(session, row)
    const next = intervalForMinute(formatter, intervalMinutes, session.startedAt, row)
    valid(next.startUtcMs === coveredUntil, 'missing, duplicate or unordered minute')
    coveredUntil = next.endUtcMs

    totalIn += row.in
    totalOut += row.out
    // All counts are nonnegative, so these bounds also cover each interval sum.
    valid(Number.isSafeInteger(totalIn) && Number.isSafeInteger(totalOut), 'unsafe count sum')

    const previous = intervals[intervals.length - 1]
    if (previous?.localStart === next.localStart && previous.utcOffset === next.utcOffset) {
      previous.endUtcMs = next.endUtcMs
      previous.in += next.in
      previous.out += next.out
      previous.measuredMs += next.measuredMs
      previous.observedMs += next.observedMs
    } else {
      intervals.push(next)
    }
  }
  valid(coveredUntil === session.checkpointAt, 'incomplete minute coverage')
  valid(
    totalIn === session.totalIn && totalOut === session.totalOut,
    'counts differ from session totals',
  )

  intervals.forEach(Object.freeze)
  return Object.freeze({
    sessionId: session.sessionId,
    revision: session.revision,
    intervalMinutes,
    timeZone: session.timeZone,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    checkpointAt: session.checkpointAt,
    status: session.status,
    endReason: session.endReason,
    totalIn,
    totalOut,
    intervals: Object.freeze(intervals),
  })
}
