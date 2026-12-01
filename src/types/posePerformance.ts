export type PoseQuality = 'high' | 'reduced'

export type PosePerformancePhase = 'warming' | 'sampling' | 'stable' | 'reconfiguring'

export type PosePerformanceRecommendationReason =
  'none' | 'compute-and-gap-slow' | 'compute-and-long-gap' | 'insufficient-samples' | 'warming-up'

export type PoseDownshiftReason = Extract<
  PosePerformanceRecommendationReason,
  'compute-and-gap-slow' | 'compute-and-long-gap'
>

export type PoseQualityReconfigurationState = 'high' | 'reconfiguring' | 'reduced' | 'failed'

export type PoseQualityReconfigurationErrorCode = 'dimension-reconfiguration-failed'

export interface PosePerformanceSample {
  startedAt: number
  durationMs: number
}

export interface PosePerformanceWindowSample extends PosePerformanceSample {
  gapMs: number
}

export interface PosePerformanceStatistics {
  validSampleCount: number
  samplingElapsedMs: number
  medianInferenceDurationMs: number | null
  medianInferenceGapMs: number | null
  p90InferenceGapMs: number | null
  gapsOver400Ms: number
  gapsOver500Ms: number
}

export interface PosePerformancePolicyState {
  phase: PosePerformancePhase
  recommendedQuality: PoseQuality
  recommendationReason: PosePerformanceRecommendationReason
  statistics: PosePerformanceStatistics
  firstSuccessfulInferenceAt: number | null
  successfulInferenceCount: number
  samplingStartedAt: number | null
  lastSuccessfulInferenceAt: number | null
  window: readonly PosePerformanceWindowSample[]
}
