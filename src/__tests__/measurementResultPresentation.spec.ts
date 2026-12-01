import { describe, expect, it } from 'vitest'

import { createMeasurementResultV1 } from '@/domain/measurementResult'
import {
  formatMeasurementDateTime,
  getMeasurementEndReasonTranslationKey,
  getMeasurementSourceKindTranslationKey,
  presentMeasurementResult,
} from '@/presentation/measurementResultPresentation'
import type { MeasurementEndReason, MeasurementSourceKind } from '@/types/measurement'
import { createTestI18n } from './testI18n'

function createResult(endReason: MeasurementEndReason = 'user-finish') {
  return createMeasurementResultV1({
    sessionId: 'presentation-session',
    startedAt: '2026-08-30T05:10:20.123Z',
    endedAt: '2026-08-30T05:40:20.123Z',
    endReason,
    sourceKind: 'camera',
    rawCounts: { aToB: 5, bToA: 3 },
    directionMapping: { inDirection: 'A_TO_B' },
    countingLine: {
      start: { x: 0.2, y: 0.5 },
      end: { x: 0.8, y: 0.5 },
    },
    appVersion: '0.1.0',
  })
}

describe('measurementResultPresentation', () => {
  it('formats UTC timestamps in an injected presentation timezone deterministically', () => {
    expect(
      formatMeasurementDateTime('2026-08-30T05:10:20.123Z', {
        locale: 'ja',
        timeZone: 'Asia/Tokyo',
      }),
    ).toBe('2026/08/30 14:10')
    expect(
      formatMeasurementDateTime('2026-08-30T05:10:20.123Z', {
        locale: 'ja',
        timeZone: 'UTC',
      }),
    ).toBe('2026/08/30 05:10')
  })

  it.each([
    ['user-finish', 'measurement.result.reason.userFinish'],
    ['source-lost', 'measurement.result.reason.sourceLost'],
    ['source-ended', 'measurement.result.reason.sourceEnded'],
    ['page-hidden', 'measurement.result.reason.pageHidden'],
  ] satisfies readonly (readonly [MeasurementEndReason, string])[])(
    'maps %s to a user-facing reason',
    (reason, expected) => {
      expect(getMeasurementEndReasonTranslationKey(reason)).toBe(expected)
    },
  )

  it.each([
    ['camera', 'measurement.result.sourceKind.camera'],
    ['demo', 'measurement.result.sourceKind.demo'],
  ] satisfies readonly (readonly [MeasurementSourceKind, string])[])(
    'maps %s to a user-facing source label',
    (sourceKind, expected) => {
      expect(getMeasurementSourceKindTranslationKey(sourceKind)).toBe(expected)
    },
  )

  it('presents only derived Result values and leaves the immutable Result unchanged', () => {
    const result = createResult()
    const presentation = presentMeasurementResult(result, {
      locale: 'ja',
      timeZone: 'Asia/Tokyo',
    })

    expect(presentation).toEqual({
      inCount: 5,
      outCount: 3,
      startedAt: '2026/08/30 14:10',
      endedAt: '2026/08/30 14:40',
      endReasonKey: 'measurement.result.reason.userFinish',
      sourceKindKey: 'measurement.result.sourceKind.camera',
    })
    expect(result.startedAt).toBe('2026-08-30T05:10:20.123Z')
    expect(result.endedAt).toBe('2026-08-30T05:40:20.123Z')
    expect(Object.isFrozen(result)).toBe(true)
  })

  it('formats the same immutable Result for English without changing stored UTC timestamps', () => {
    const result = createResult()
    const presentation = presentMeasurementResult(result, {
      locale: 'en',
      timeZone: 'Asia/Tokyo',
    })

    expect(presentation.startedAt).toBe('Aug 30, 2026, 2:10 PM')
    expect(presentation.endedAt).toBe('Aug 30, 2026, 2:40 PM')
    expect(presentation.endReasonKey).toBe('measurement.result.reason.userFinish')
    expect(presentation.sourceKindKey).toBe('measurement.result.sourceKind.camera')
    expect(result.startedAt).toBe('2026-08-30T05:10:20.123Z')
    expect(Object.isFrozen(result)).toBe(true)
  })

  it('translates one immutable Result through Japanese and English catalogs', () => {
    const result = createResult()
    const serializedResult = JSON.stringify(result)
    const jaPresentation = presentMeasurementResult(result, { locale: 'ja', timeZone: 'UTC' })
    const enPresentation = presentMeasurementResult(result, { locale: 'en', timeZone: 'UTC' })
    const jaI18n = createTestI18n('ja')
    const enI18n = createTestI18n('en')

    expect(jaI18n.global.t(jaPresentation.endReasonKey)).toBe('操作による終了')
    expect(enI18n.global.t(enPresentation.endReasonKey)).toBe('Ended by user')
    expect(jaI18n.global.t(jaPresentation.sourceKindKey)).toBe('カメラ')
    expect(enI18n.global.t(enPresentation.sourceKindKey)).toBe('Camera')
    expect(JSON.stringify(result)).toBe(serializedResult)
    expect(result.startedAt).toBe('2026-08-30T05:10:20.123Z')
    expect(Object.isFrozen(result)).toBe(true)
  })

  it('presents source-ended in Japanese and English without mutating the Result', () => {
    const result = createResult('source-ended')
    const serializedResult = JSON.stringify(result)
    const presentation = presentMeasurementResult(result, { locale: 'ja', timeZone: 'UTC' })

    expect(createTestI18n('ja').global.t(presentation.endReasonKey)).toBe('入力終了')
    expect(createTestI18n('en').global.t(presentation.endReasonKey)).toBe('Source ended')
    expect(JSON.stringify(result)).toBe(serializedResult)
    expect(Object.isFrozen(result)).toBe(true)
  })
})
