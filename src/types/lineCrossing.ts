import type { PosePoint } from '@/types/pose'

export type LineSide = 'SIDE_A' | 'SIDE_B' | 'DEAD_BAND'

export type StableLineSide = Exclude<LineSide, 'DEAD_BAND'>

export type LineCrossingDirection = 'A_TO_B' | 'B_TO_A'

export interface NormalizedLineSegment {
  id: string
  p1: PosePoint
  p2: PosePoint
}

export interface PixelLineSegment {
  p1: PosePoint
  p2: PosePoint
}

export interface LineCrossingObservation {
  trackingId: number
  representativePoint: PosePoint
  timestamp: number
}

export interface LineCrossingFrame {
  line: NormalizedLineSegment
  observations: readonly LineCrossingObservation[]
  sourceWidth: number
  sourceHeight: number
  timestamp: number
}

export interface LineCrossingEvent {
  lineId: string
  trackingId: number
  direction: LineCrossingDirection
  timestamp: number
  crossedAt: number
  crossingPoint: PosePoint
}

export interface LineCrossingConfig {
  deadBandRatio: number
  endpointToleranceRatio: number
  confirmationMs: number
  minimumConfirmationSamples: number
  maximumConfirmationGapMs: number
  initialStabilityMs: number
  minimumInitialSamples: number
  maximumSegmentGapMs: number
  trackStateTtlMs: number
}

export interface LineCrossingTrackDebug {
  trackingId: number
  point: PosePoint
  currentSide: LineSide
  stableSide: StableLineSide | null
}

export interface LineCrossingDebugSnapshot {
  line: PixelLineSegment | null
  deadBandPx: number
  tracks: LineCrossingTrackDebug[]
  latestCrossingPoint: PosePoint | null
}

export interface LineCrossingFrameResult {
  accepted: boolean
  events: LineCrossingEvent[]
  debug: LineCrossingDebugSnapshot
}
