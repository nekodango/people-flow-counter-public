import type { LineCrossingEvent } from '@/types/lineCrossing'
import type { MeasurementDirection } from '@/types/measurement'

export interface MinuteAggregationStart {
  readonly sessionId: string
  readonly startedAt: number // UTC epoch milliseconds (W)
  readonly startMonotonicMs: number // Same time origin as inference timestamps (M)
  readonly inDirection: MeasurementDirection
  readonly maxObservationGapMs?: number
}

export interface MinuteRow {
  readonly sessionId: string
  readonly minuteStart: number
  readonly in: number
  readonly out: number
  readonly measuredMs: number
  readonly observedMs: number
}

export interface MinuteAggregation extends Required<MinuteAggregationStart> {
  readonly checkpointAt: number
  readonly minutes: readonly MinuteRow[]
  readonly totalIn: number
  readonly totalOut: number
  /** Keep the watermark across resets to ignore replayed observation frames. */
  readonly lastFrameMs: number | null
  readonly observationContinuous: boolean
}

export interface MinuteAggregationUpdate {
  /** Monotonic time of this checkpoint or finish, after processing its inputs. */
  readonly checkpointMonotonicMs: number
  /** Only newly accepted events, exactly once. Each event represents one person. */
  readonly acceptedEvents?: readonly Readonly<Pick<LineCrossingEvent, 'timestamp' | 'direction'>>[]
  /** Accepted inference timestamp (including empty detections), null on reset, omit on no update. */
  readonly observation?: number | null
}
