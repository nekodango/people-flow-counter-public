import type { MeasurementEndReason, MeasurementSourceKind } from '@/types/measurement'
import type { MinuteRow } from '@/types/minuteAggregation'

/** IndexedDB record format, versioned independently of the live measurement result. */
export interface HistorySessionV1 {
  readonly schemaVersion: 1
  readonly sessionId: string
  readonly startedAt: number
  readonly endedAt: number | null
  readonly status: 'running' | 'completed' | 'interrupted'
  readonly endReason: MeasurementEndReason | 'unexpected-close' | null
  readonly sourceKind: MeasurementSourceKind
  readonly timeZone: string
  readonly totalIn: number
  readonly totalOut: number
  readonly checkpointAt: number
  readonly revision: number
}

export interface StoredSessionV1 extends HistorySessionV1 {
  readonly lastSavedAt: number
}

export interface MeasurementHistoryDetail {
  readonly session: StoredSessionV1
  readonly minutes: readonly MinuteRow[]
}
