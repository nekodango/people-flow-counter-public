import type {
  CreateMeasurementResultV1Input,
  DirectionMappingV1,
  MeasurementDerivedCountsV1,
  MeasurementEndReason,
  MeasurementRawCountsV1,
  MeasurementResultV1,
} from '@/types/measurement'
import {
  createMeasurementConfigurationSnapshot,
  MeasurementResultValidationError,
  validateMeasurementSessionId,
  validateMeasurementUtcTimestamp,
} from '@/domain/measurementValidation'

export {
  MEASUREMENT_RESULT_METADATA_LIMITS,
  MeasurementResultValidationError,
} from '@/domain/measurementValidation'

function isMeasurementEndReason(value: unknown): value is MeasurementEndReason {
  return (
    value === 'user-finish' ||
    value === 'source-lost' ||
    value === 'source-ended' ||
    value === 'page-hidden' ||
    value === 'inference-failed'
  )
}

function copyRawCounts(value: MeasurementRawCountsV1): Readonly<MeasurementRawCountsV1> {
  if (!Number.isSafeInteger(value.aToB) || value.aToB < 0) {
    throw new MeasurementResultValidationError(
      'invalid-raw-counts',
      'rawCounts.aToB must be a non-negative safe integer',
    )
  }
  if (!Number.isSafeInteger(value.bToA) || value.bToA < 0) {
    throw new MeasurementResultValidationError(
      'invalid-raw-counts',
      'rawCounts.bToA must be a non-negative safe integer',
    )
  }
  if (!Number.isSafeInteger(value.aToB + value.bToA)) {
    throw new MeasurementResultValidationError(
      'invalid-raw-counts',
      'rawCounts total must be a safe integer',
    )
  }

  return Object.freeze({ aToB: value.aToB, bToA: value.bToA })
}

function createDerivedCounts(
  rawCounts: Readonly<MeasurementRawCountsV1>,
  directionMapping: Readonly<DirectionMappingV1>,
): Readonly<MeasurementDerivedCountsV1> {
  const inCount = directionMapping.inDirection === 'A_TO_B' ? rawCounts.aToB : rawCounts.bToA
  const outCount = directionMapping.inDirection === 'A_TO_B' ? rawCounts.bToA : rawCounts.aToB

  return Object.freeze({ in: inCount, out: outCount, total: inCount + outCount })
}

export function createMeasurementResultV1(
  input: CreateMeasurementResultV1Input,
): Readonly<MeasurementResultV1> {
  const sessionId = validateMeasurementSessionId(input.sessionId)
  const startedAt = validateMeasurementUtcTimestamp(input.startedAt, 'startedAt')
  const endedAt = validateMeasurementUtcTimestamp(input.endedAt, 'endedAt')

  if (endedAt.milliseconds < startedAt.milliseconds) {
    throw new MeasurementResultValidationError(
      'invalid-time-range',
      'endedAt must not be earlier than startedAt',
    )
  }
  if (!isMeasurementEndReason(input.endReason)) {
    throw new MeasurementResultValidationError('invalid-end-reason', 'endReason is invalid')
  }

  const configuration = createMeasurementConfigurationSnapshot({
    sourceKind: input.sourceKind,
    directionMapping: input.directionMapping,
    countingLine: input.countingLine,
    ...(input.siteId === undefined ? {} : { siteId: input.siteId }),
    ...(input.note === undefined ? {} : { note: input.note }),
    appVersion: input.appVersion,
  })
  const rawCounts = copyRawCounts(input.rawCounts)
  const derivedCounts = createDerivedCounts(rawCounts, configuration.directionMapping)

  const result: MeasurementResultV1 = {
    schemaVersion: 1,
    sessionId,
    startedAt: startedAt.value,
    endedAt: endedAt.value,
    endReason: input.endReason,
    sourceKind: configuration.sourceKind,
    rawCounts,
    derivedCounts,
    directionMapping: configuration.directionMapping,
    countingLine: configuration.countingLine,
    ...(configuration.siteId === undefined ? {} : { siteId: configuration.siteId }),
    ...(configuration.note === undefined ? {} : { note: configuration.note }),
    appVersion: configuration.appVersion,
  }

  return Object.freeze(result)
}
