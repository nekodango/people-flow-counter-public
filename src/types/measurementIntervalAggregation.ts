import type { HistorySessionV1 } from '@/types/measurementHistory'
import type { MinuteRow } from '@/types/minuteAggregation'

export type MeasurementIntervalMinutes = 1 | 5 | 15 | 60

export interface MeasurementInterval extends Pick<
  MinuteRow,
  'in' | 'out' | 'measuredMs' | 'observedMs'
> {
  /** Nominal local clock label (date + THH:mm), rounded down to the selected interval. */
  readonly localStart: string
  /** Signed offset at the source minute start, ±HH:mm (±HH:mm:ss for historical offsets). */
  readonly utcOffset: string
  /** Actual measured half-open range [startUtcMs, endUtcMs), in UTC epoch milliseconds. */
  readonly startUtcMs: number
  readonly endUtcMs: number
}

export interface MeasurementIntervalAggregation extends Pick<
  HistorySessionV1,
  | 'sessionId'
  | 'revision'
  | 'timeZone'
  | 'startedAt'
  | 'endedAt'
  | 'checkpointAt'
  | 'totalIn'
  | 'totalOut'
> {
  readonly status: Exclude<HistorySessionV1['status'], 'running'>
  readonly endReason: NonNullable<HistorySessionV1['endReason']>
  readonly intervalMinutes: MeasurementIntervalMinutes
  readonly intervals: readonly MeasurementInterval[]
}
