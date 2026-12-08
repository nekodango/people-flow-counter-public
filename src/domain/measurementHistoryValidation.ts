import { validateMeasurementSessionId } from '@/domain/measurementValidation'
import type { HistorySessionV1 } from '@/types/measurementHistory'
import type { MinuteRow } from '@/types/minuteAggregation'

const MINUTE_MS = 60_000

export function valid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DOMException(`Invalid measurement history: ${message}`, 'DataError')
}

function natural(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

export function validateSession(s: HistorySessionV1) {
  valid(s && s.schemaVersion === 1, 'unsupported session schema')
  validateMeasurementSessionId(s.sessionId)
  valid(
    natural(s.startedAt) && natural(s.checkpointAt) && s.startedAt <= s.checkpointAt,
    'checkpoint interval',
  )
  valid(Number.isFinite(new Date(s.checkpointAt).getTime()), 'unrepresentable date')
  valid(
    natural(s.totalIn) && natural(s.totalOut) && natural(s.revision),
    'session counts or revision',
  )
  valid(s.sourceKind === 'camera' || s.sourceKind === 'demo', 'sourceKind')
  valid(
    typeof s.timeZone === 'string' && s.timeZone.length > 0 && !/^[+-]/.test(s.timeZone),
    'timeZone',
  )
  // Reject unknown IANA zones, preserving the zone originally captured at start.
  try {
    new Intl.DateTimeFormat('en', { timeZone: s.timeZone })
  } catch {
    throw new DOMException('Invalid measurement history: unknown timeZone', 'DataError')
  }
  if (s.status === 'running') {
    valid(s.endReason === null && s.endedAt === null, 'running session has an end')
  } else if (s.status === 'interrupted' && s.endReason === 'unexpected-close') {
    valid(s.endedAt === null, 'unexpected-close has a known end')
  } else {
    valid(s.endedAt === s.checkpointAt, 'end differs from checkpoint')
    valid(
      (s.status === 'completed' &&
        (s.endReason === 'user-finish' || s.endReason === 'source-ended')) ||
        (s.status === 'interrupted' &&
          (s.endReason === 'source-lost' ||
            s.endReason === 'page-hidden' ||
            s.endReason === 'inference-failed')),
      'end reason does not match status',
    )
  }
}

export function measuredMs(s: HistorySessionV1, minuteStart: number) {
  return Math.max(
    0,
    Math.min(s.checkpointAt, minuteStart + MINUTE_MS) - Math.max(s.startedAt, minuteStart),
  )
}

export function validateMinute(s: HistorySessionV1, row: MinuteRow) {
  valid(row && row.sessionId === s.sessionId, 'minute sessionId')
  valid(natural(row.minuteStart) && row.minuteStart % MINUTE_MS === 0, 'minuteStart')
  valid(natural(row.in) && natural(row.out), 'minute counts')
  valid(
    row.measuredMs > 0 && row.measuredMs === measuredMs(s, row.minuteStart),
    'minute outside checkpoint or wrong measuredMs',
  )
  valid(natural(row.observedMs) && row.observedMs <= row.measuredMs, 'observedMs')
}
