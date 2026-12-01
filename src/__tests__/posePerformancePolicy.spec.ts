import { describe, expect, it } from 'vitest'

import {
  calculateMedian,
  calculateNearestRankPercentile,
  createPosePerformancePolicyState,
  isPoseInteractionReadyEarly,
  recordPosePerformanceSample,
} from '@/domain/posePerformancePolicy'
import type { PosePerformancePolicyState, PosePerformanceSample } from '@/types/posePerformance'

function reachSamplingBaseline(): PosePerformancePolicyState {
  let state = createPosePerformancePolicyState()
  for (const startedAt of [0, 250, 500, 750, 1000]) {
    state = recordPosePerformanceSample(state, { startedAt, durationMs: 80 })
  }
  return state
}

function addWindowSamples(
  state: PosePerformancePolicyState,
  gaps: readonly number[],
  duration: number | ((index: number) => number),
): PosePerformancePolicyState {
  let nextState = state
  let startedAt = state.lastSuccessfulInferenceAt ?? 0

  gaps.forEach((gap, index) => {
    startedAt += gap
    const sample: PosePerformanceSample = {
      startedAt,
      durationMs: typeof duration === 'function' ? duration(index) : duration,
    }
    nextState = recordPosePerformanceSample(nextState, sample)
  })

  return nextState
}

describe('posePerformancePolicy', () => {
  it('keeps a fast Xperia-like profile at High', () => {
    const state = addWindowSamples(reachSamplingBaseline(), Array(22).fill(140), 70)

    expect(state.phase).toBe('stable')
    expect(state.recommendedQuality).toBe('high')
    expect(state.recommendationReason).toBe('none')
    expect(state.statistics.medianInferenceDurationMs).toBe(70)
    expect(state.statistics.medianInferenceGapMs).toBe(140)
  })

  it('recommends Reduced for a slow Teclast-like profile', () => {
    const state = addWindowSamples(reachSamplingBaseline(), Array(12).fill(300), 160)

    expect(state.phase).toBe('stable')
    expect(state.recommendedQuality).toBe('reduced')
    expect(state.recommendationReason).toBe('compute-and-gap-slow')
  })

  it('does not recommend Reduced for one or two temporary spikes', () => {
    const gaps = [...Array(10).fill(140), 450, 450, ...Array(10).fill(140)]
    const state = addWindowSamples(reachSamplingBaseline(), gaps, (index) =>
      index === 10 || index === 11 ? 300 : 70,
    )

    expect(state.phase).toBe('stable')
    expect(state.statistics.validSampleCount).toBe(12)
    expect(state.statistics.medianInferenceDurationMs).toBe(70)
    expect(state.recommendedQuality).toBe('high')
  })

  it('requires both four excluded successes and one second before sampling', () => {
    let countLimited = createPosePerformancePolicyState()
    for (const startedAt of [0, 400, 800, 1200]) {
      countLimited = recordPosePerformanceSample(countLimited, { startedAt, durationMs: 80 })
    }
    expect(countLimited.phase).toBe('warming')

    countLimited = recordPosePerformanceSample(countLimited, { startedAt: 1300, durationMs: 80 })
    expect(countLimited.phase).toBe('sampling')
    expect(countLimited.statistics.validSampleCount).toBe(0)

    let timeLimited = createPosePerformancePolicyState()
    for (const startedAt of [0, 100, 200, 300, 400, 999]) {
      timeLimited = recordPosePerformanceSample(timeLimited, { startedAt, durationMs: 80 })
    }
    expect(timeLimited.phase).toBe('warming')

    timeLimited = recordPosePerformanceSample(timeLimited, { startedAt: 1000, durationMs: 80 })
    expect(timeLimited.phase).toBe('sampling')
  })

  it('does not decide with fewer than twelve gaps', () => {
    const state = addWindowSamples(reachSamplingBaseline(), Array(11).fill(300), 160)

    expect(state.statistics.samplingElapsedMs).toBe(3300)
    expect(state.statistics.validSampleCount).toBe(11)
    expect(state.phase).toBe('sampling')
    expect(state.recommendedQuality).toBe('high')
    expect(state.recommendationReason).toBe('insufficient-samples')
  })

  it('does not decide before three sampling seconds even with twelve gaps', () => {
    const state = addWindowSamples(reachSamplingBaseline(), Array(12).fill(200), 160)

    expect(state.statistics.validSampleCount).toBe(12)
    expect(state.statistics.samplingElapsedMs).toBe(2400)
    expect(state.phase).toBe('sampling')
    expect(state.recommendedQuality).toBe('high')
  })

  it('uses inference duration as the compute gate', () => {
    const state = addWindowSamples(reachSamplingBaseline(), Array(12).fill(300), 80)

    expect(state.phase).toBe('stable')
    expect(state.statistics.medianInferenceGapMs).toBe(300)
    expect(state.recommendedQuality).toBe('high')
    expect(state.recommendationReason).toBe('none')
  })

  it('recommends Reduced for compute pressure with two long gaps', () => {
    const state = addWindowSamples(reachSamplingBaseline(), [...Array(10).fill(200), 550, 550], 160)

    expect(state.statistics.medianInferenceGapMs).toBe(200)
    expect(state.statistics.gapsOver400Ms).toBe(2)
    expect(state.statistics.gapsOver500Ms).toBe(2)
    expect(state.recommendedQuality).toBe('reduced')
    expect(state.recommendationReason).toBe('compute-and-long-gap')
  })

  it('defines median and p90 with sorted median and nearest rank', () => {
    const values = [12, 1, 8, 2, 7, 3, 11, 4, 10, 5, 9, 6]

    expect(calculateMedian(values)).toBe(6.5)
    expect(calculateNearestRankPercentile(values, 0.9)).toBe(11)
  })

  it('keeps only the latest twelve gaps in the rolling window', () => {
    const state = addWindowSamples(reachSamplingBaseline(), [600, ...Array(12).fill(250)], 160)

    expect(state.statistics.validSampleCount).toBe(12)
    expect(state.statistics.medianInferenceGapMs).toBe(250)
    expect(state.statistics.p90InferenceGapMs).toBe(250)
    expect(state.statistics.gapsOver400Ms).toBe(0)
    expect(state.window.map((sample) => sample.gapMs)).toEqual(Array(12).fill(250))
  })

  it('requires three valid fast gaps before declaring interaction readiness', () => {
    const twoGaps = addWindowSamples(reachSamplingBaseline(), [225, 225], 125)
    const threeGaps = addWindowSamples(reachSamplingBaseline(), [225, 225, 225], 125)

    expect(isPoseInteractionReadyEarly(twoGaps.statistics)).toBe(false)
    expect(isPoseInteractionReadyEarly(threeGaps.statistics)).toBe(true)
  })

  it.each([
    ['slow inference duration', 126, 225],
    ['slow inference gap', 125, 226],
  ] as const)('does not declare early interaction readiness for %s', (_label, duration, gap) => {
    const state = addWindowSamples(reachSamplingBaseline(), [gap, gap, gap], duration)

    expect(isPoseInteractionReadyEarly(state.statistics)).toBe(false)
  })

  it('ignores invalid and non-monotonic samples', () => {
    const state = reachSamplingBaseline()

    expect(recordPosePerformanceSample(state, { startedAt: 1000, durationMs: 10 })).toBe(state)
    expect(recordPosePerformanceSample(state, { startedAt: Number.NaN, durationMs: 10 })).toBe(
      state,
    )
    expect(recordPosePerformanceSample(state, { startedAt: 1100, durationMs: -1 })).toBe(state)
  })
})
