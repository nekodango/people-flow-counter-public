import type {
  PosePerformancePolicyState,
  PosePerformanceSample,
  PosePerformanceStatistics,
  PosePerformanceWindowSample,
  PoseQuality,
} from '@/types/posePerformance'

export const POSE_PERFORMANCE_POLICY_SETTINGS = Object.freeze({
  excludedWarmupInferences: 4,
  minimumWarmupElapsedMs: 1000,
  rollingWindowSize: 12,
  minimumValidSamples: 12,
  minimumSamplingElapsedMs: 3000,
  slowInferenceDurationMs: 125,
  slowInferenceGapMs: 225,
  longInferenceGapMs: 400,
  severeInferenceGapMs: 500,
  minimumLongGaps: 2,
})

export const POSE_INTERACTION_READINESS_SETTINGS = Object.freeze({
  minimumValidSamples: 3,
  maximumMedianInferenceDurationMs: POSE_PERFORMANCE_POLICY_SETTINGS.slowInferenceDurationMs,
  maximumMedianInferenceGapMs: POSE_PERFORMANCE_POLICY_SETTINGS.slowInferenceGapMs,
})

const EMPTY_STATISTICS: Readonly<PosePerformanceStatistics> = Object.freeze({
  validSampleCount: 0,
  samplingElapsedMs: 0,
  medianInferenceDurationMs: null,
  medianInferenceGapMs: null,
  p90InferenceGapMs: null,
  gapsOver400Ms: 0,
  gapsOver500Ms: 0,
})

function isValidSample(sample: PosePerformanceSample): boolean {
  return (
    Number.isFinite(sample.startedAt) &&
    Number.isFinite(sample.durationMs) &&
    sample.startedAt >= 0 &&
    sample.durationMs >= 0
  )
}

export function calculateMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null

  const sorted = [...values].sort((first, second) => first - second)
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[middle] ?? null

  const lower = sorted[middle - 1]
  const upper = sorted[middle]
  return lower === undefined || upper === undefined ? null : (lower + upper) / 2
}

export function calculateNearestRankPercentile(
  values: readonly number[],
  percentile: number,
): number | null {
  if (values.length === 0 || !Number.isFinite(percentile) || percentile <= 0 || percentile > 1) {
    return null
  }

  const sorted = [...values].sort((first, second) => first - second)
  return sorted[Math.ceil(percentile * sorted.length) - 1] ?? null
}

function calculateStatistics(
  window: readonly PosePerformanceWindowSample[],
  samplingElapsedMs: number,
): PosePerformanceStatistics {
  if (window.length === 0) {
    return { ...EMPTY_STATISTICS, samplingElapsedMs }
  }

  const durations = window.map((sample) => sample.durationMs)
  const gaps = window.map((sample) => sample.gapMs)

  return {
    validSampleCount: window.length,
    samplingElapsedMs,
    medianInferenceDurationMs: calculateMedian(durations),
    medianInferenceGapMs: calculateMedian(gaps),
    p90InferenceGapMs: calculateNearestRankPercentile(gaps, 0.9),
    gapsOver400Ms: gaps.filter((gap) => gap > POSE_PERFORMANCE_POLICY_SETTINGS.longInferenceGapMs)
      .length,
    gapsOver500Ms: gaps.filter((gap) => gap > POSE_PERFORMANCE_POLICY_SETTINGS.severeInferenceGapMs)
      .length,
  }
}

function recommendQuality(statistics: PosePerformanceStatistics): {
  quality: PoseQuality
  reason: PosePerformancePolicyState['recommendationReason']
} {
  const duration = statistics.medianInferenceDurationMs
  const gap = statistics.medianInferenceGapMs
  if (duration === null || gap === null) {
    return { quality: 'high', reason: 'insufficient-samples' }
  }

  const computeIsSlow = duration > POSE_PERFORMANCE_POLICY_SETTINGS.slowInferenceDurationMs
  if (computeIsSlow && gap > POSE_PERFORMANCE_POLICY_SETTINGS.slowInferenceGapMs) {
    return { quality: 'reduced', reason: 'compute-and-gap-slow' }
  }

  if (
    computeIsSlow &&
    statistics.gapsOver400Ms >= POSE_PERFORMANCE_POLICY_SETTINGS.minimumLongGaps
  ) {
    return { quality: 'reduced', reason: 'compute-and-long-gap' }
  }

  return { quality: 'high', reason: 'none' }
}

/** UI interaction readiness only. This does not change the adaptive quality recommendation. */
export function isPoseInteractionReadyEarly(
  statistics: Readonly<PosePerformanceStatistics>,
): boolean {
  const duration = statistics.medianInferenceDurationMs
  const gap = statistics.medianInferenceGapMs

  return (
    statistics.validSampleCount >= POSE_INTERACTION_READINESS_SETTINGS.minimumValidSamples &&
    duration !== null &&
    gap !== null &&
    duration <= POSE_INTERACTION_READINESS_SETTINGS.maximumMedianInferenceDurationMs &&
    gap <= POSE_INTERACTION_READINESS_SETTINGS.maximumMedianInferenceGapMs
  )
}

export function createPosePerformancePolicyState(): PosePerformancePolicyState {
  return {
    phase: 'warming',
    recommendedQuality: 'high',
    recommendationReason: 'warming-up',
    statistics: EMPTY_STATISTICS,
    firstSuccessfulInferenceAt: null,
    successfulInferenceCount: 0,
    samplingStartedAt: null,
    lastSuccessfulInferenceAt: null,
    window: [],
  }
}

export function recordPosePerformanceSample(
  state: PosePerformancePolicyState,
  sample: PosePerformanceSample,
): PosePerformancePolicyState {
  if (
    !isValidSample(sample) ||
    (state.lastSuccessfulInferenceAt !== null &&
      sample.startedAt <= state.lastSuccessfulInferenceAt)
  ) {
    return state
  }

  const firstSuccessfulInferenceAt = state.firstSuccessfulInferenceAt ?? sample.startedAt
  const successfulInferenceCount = state.successfulInferenceCount + 1

  if (state.phase === 'warming') {
    const warmupCountComplete =
      successfulInferenceCount > POSE_PERFORMANCE_POLICY_SETTINGS.excludedWarmupInferences
    const warmupTimeComplete =
      sample.startedAt - firstSuccessfulInferenceAt >=
      POSE_PERFORMANCE_POLICY_SETTINGS.minimumWarmupElapsedMs

    if (!warmupCountComplete || !warmupTimeComplete) {
      return {
        ...state,
        firstSuccessfulInferenceAt,
        successfulInferenceCount,
        lastSuccessfulInferenceAt: sample.startedAt,
      }
    }

    // The first post-warm-up inference is the gap baseline. The following inference
    // produces the first valid gap, so 12 gaps require 13 post-warm-up starts.
    return {
      ...state,
      phase: 'sampling',
      recommendationReason: 'insufficient-samples',
      firstSuccessfulInferenceAt,
      successfulInferenceCount,
      samplingStartedAt: sample.startedAt,
      lastSuccessfulInferenceAt: sample.startedAt,
    }
  }

  const samplingStartedAt = state.samplingStartedAt
  const previousStartedAt = state.lastSuccessfulInferenceAt
  if (samplingStartedAt === null || previousStartedAt === null) return state

  const nextWindowSample: PosePerformanceWindowSample = {
    ...sample,
    gapMs: sample.startedAt - previousStartedAt,
  }
  const window = [...state.window, nextWindowSample].slice(
    -POSE_PERFORMANCE_POLICY_SETTINGS.rollingWindowSize,
  )
  const samplingElapsedMs = sample.startedAt - samplingStartedAt
  const statistics = calculateStatistics(window, samplingElapsedMs)
  const hasEnoughSamples =
    statistics.validSampleCount >= POSE_PERFORMANCE_POLICY_SETTINGS.minimumValidSamples
  const hasEnoughElapsedTime =
    samplingElapsedMs >= POSE_PERFORMANCE_POLICY_SETTINGS.minimumSamplingElapsedMs

  if (!hasEnoughSamples || !hasEnoughElapsedTime) {
    return {
      ...state,
      phase: 'sampling',
      recommendedQuality: 'high',
      recommendationReason: 'insufficient-samples',
      statistics,
      successfulInferenceCount,
      lastSuccessfulInferenceAt: sample.startedAt,
      window,
    }
  }

  const recommendation = recommendQuality(statistics)
  return {
    ...state,
    phase: 'stable',
    recommendedQuality: recommendation.quality,
    recommendationReason: recommendation.reason,
    statistics,
    successfulInferenceCount,
    lastSuccessfulInferenceAt: sample.startedAt,
    window,
  }
}
