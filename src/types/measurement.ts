export type MeasurementSourceKind = 'camera' | 'demo'

export type MeasurementDirection = 'A_TO_B' | 'B_TO_A'

export type MeasurementEndReason =
  'user-finish' | 'source-lost' | 'source-ended' | 'page-hidden' | 'inference-failed'

export interface MeasurementPointV1 {
  readonly x: number
  readonly y: number
}

export interface MeasurementCountingLineV1 {
  readonly start: MeasurementPointV1
  readonly end: MeasurementPointV1
}

export interface DirectionMappingV1 {
  readonly inDirection: MeasurementDirection
}

export interface MeasurementRawCountsV1 {
  readonly aToB: number
  readonly bToA: number
}

export interface MeasurementDerivedCountsV1 {
  readonly in: number
  readonly out: number
  readonly total: number
}

export interface MeasurementResultV1 {
  readonly schemaVersion: 1
  readonly sessionId: string
  readonly startedAt: string
  readonly endedAt: string
  readonly endReason: MeasurementEndReason
  readonly sourceKind: MeasurementSourceKind
  readonly rawCounts: MeasurementRawCountsV1
  readonly derivedCounts: MeasurementDerivedCountsV1
  readonly directionMapping: DirectionMappingV1
  readonly countingLine: MeasurementCountingLineV1
  readonly siteId?: string
  readonly note?: string
  readonly appVersion: string
}

export interface CreateMeasurementResultV1Input {
  readonly sessionId: string
  readonly startedAt: string
  readonly endedAt: string
  readonly endReason: MeasurementEndReason
  readonly sourceKind: MeasurementSourceKind
  readonly rawCounts: MeasurementRawCountsV1
  readonly directionMapping: DirectionMappingV1
  readonly countingLine: MeasurementCountingLineV1
  readonly siteId?: string
  readonly note?: string
  readonly appVersion: string
}

export interface StartMeasurementInput {
  readonly sourceKind: MeasurementSourceKind
  readonly directionMapping: DirectionMappingV1
  readonly countingLine: MeasurementCountingLineV1
  readonly siteId?: string
  readonly note?: string
}

export interface MeasurementConfigurationSnapshot {
  readonly sourceKind: MeasurementSourceKind
  readonly directionMapping: DirectionMappingV1
  readonly countingLine: MeasurementCountingLineV1
  readonly siteId?: string
  readonly note?: string
  readonly appVersion: string
}

export interface RunningMeasurementSession {
  readonly sessionId: string
  readonly startedAt: string
  readonly sourceKind: MeasurementSourceKind
  readonly directionMapping: DirectionMappingV1
  readonly countingLine: MeasurementCountingLineV1
  readonly siteId?: string
  readonly note?: string
  readonly appVersion: string
}

export type MeasurementSessionState =
  Readonly<{ status: 'idle' }> | Readonly<{ status: 'running'; session: RunningMeasurementSession }>

export type MeasurementSessionErrorCode = 'already-running' | 'not-running'

export type MeasurementResultValidationErrorCode =
  | 'invalid-session-id'
  | 'invalid-started-at'
  | 'invalid-ended-at'
  | 'invalid-time-range'
  | 'invalid-end-reason'
  | 'invalid-source-kind'
  | 'invalid-raw-counts'
  | 'invalid-direction-mapping'
  | 'invalid-counting-line'
  | 'invalid-site-id'
  | 'invalid-note'
  | 'invalid-app-version'
