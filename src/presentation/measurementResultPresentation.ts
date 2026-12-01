import type {
  MeasurementEndReason,
  MeasurementResultV1,
  MeasurementSourceKind,
} from '@/types/measurement'
import type { SupportedLocale } from '@/i18n'

export interface MeasurementDateTimeFormatOptions {
  readonly locale?: SupportedLocale
  readonly timeZone?: string
}

export interface MeasurementResultPresentation {
  readonly inCount: number
  readonly outCount: number
  readonly startedAt: string
  readonly endedAt: string
  readonly endReasonKey: MeasurementEndReasonTranslationKey
  readonly sourceKindKey: MeasurementSourceKindTranslationKey
}

export const MEASUREMENT_END_REASON_TRANSLATION_KEYS = {
  'user-finish': 'measurement.result.reason.userFinish',
  'source-lost': 'measurement.result.reason.sourceLost',
  'source-ended': 'measurement.result.reason.sourceEnded',
  'page-hidden': 'measurement.result.reason.pageHidden',
  'inference-failed': 'measurement.result.reason.inferenceFailed',
} as const satisfies Record<MeasurementEndReason, string>

export const MEASUREMENT_SOURCE_KIND_TRANSLATION_KEYS = {
  camera: 'measurement.result.sourceKind.camera',
  demo: 'measurement.result.sourceKind.demo',
} as const satisfies Record<MeasurementSourceKind, string>

export type MeasurementEndReasonTranslationKey =
  (typeof MEASUREMENT_END_REASON_TRANSLATION_KEYS)[MeasurementEndReason]
export type MeasurementSourceKindTranslationKey =
  (typeof MEASUREMENT_SOURCE_KIND_TRANSLATION_KEYS)[MeasurementSourceKind]

export function formatMeasurementDateTime(
  timestamp: string,
  { locale = 'ja', timeZone }: MeasurementDateTimeFormatOptions = {},
): string {
  const isEnglish = locale === 'en'
  const formatOptions: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: isEnglish ? 'short' : '2-digit',
    day: isEnglish ? 'numeric' : '2-digit',
    hour: isEnglish ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: isEnglish ? 'h12' : 'h23',
    ...(timeZone === undefined ? {} : { timeZone }),
  }
  const parts = new Intl.DateTimeFormat(isEnglish ? 'en-US' : 'ja-JP', formatOptions).formatToParts(
    new Date(timestamp),
  )
  const partValues = new Map(parts.map((part) => [part.type, part.value]))

  if (isEnglish) {
    return `${partValues.get('month')} ${partValues.get('day')}, ${partValues.get('year')}, ${partValues.get('hour')}:${partValues.get('minute')} ${partValues.get('dayPeriod')}`
  }
  return `${partValues.get('year')}/${partValues.get('month')}/${partValues.get('day')} ${partValues.get('hour')}:${partValues.get('minute')}`
}

export function getMeasurementEndReasonTranslationKey(
  reason: MeasurementEndReason,
): MeasurementEndReasonTranslationKey {
  return MEASUREMENT_END_REASON_TRANSLATION_KEYS[reason]
}

export function getMeasurementSourceKindTranslationKey(
  sourceKind: MeasurementSourceKind,
): MeasurementSourceKindTranslationKey {
  return MEASUREMENT_SOURCE_KIND_TRANSLATION_KEYS[sourceKind]
}

export function presentMeasurementResult(
  result: Readonly<MeasurementResultV1>,
  options: MeasurementDateTimeFormatOptions = {},
): MeasurementResultPresentation {
  return {
    inCount: result.derivedCounts.in,
    outCount: result.derivedCounts.out,
    startedAt: formatMeasurementDateTime(result.startedAt, options),
    endedAt: formatMeasurementDateTime(result.endedAt, options),
    endReasonKey: getMeasurementEndReasonTranslationKey(result.endReason),
    sourceKindKey: getMeasurementSourceKindTranslationKey(result.sourceKind),
  }
}
