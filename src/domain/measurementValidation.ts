import type {
  DirectionMappingV1,
  MeasurementConfigurationSnapshot,
  MeasurementDirection,
  MeasurementPointV1,
  MeasurementResultValidationErrorCode,
  MeasurementSourceKind,
} from '@/types/measurement'

export const MEASUREMENT_RESULT_METADATA_LIMITS = Object.freeze({
  siteIdLength: 256,
  noteLength: 4096,
})

const ISO_UTC_TIMESTAMP_PATTERN =
  /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/

export class MeasurementResultValidationError extends Error {
  readonly code: MeasurementResultValidationErrorCode

  constructor(code: MeasurementResultValidationErrorCode, message: string) {
    super(message)
    this.name = 'MeasurementResultValidationError'
    this.code = code
  }
}

function fail(code: MeasurementResultValidationErrorCode, message: string): never {
  throw new MeasurementResultValidationError(code, message)
}

function requireNonBlankString(
  value: unknown,
  code: MeasurementResultValidationErrorCode,
  field: string,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(code, `${field} must be a non-empty string`)
  }
  return value
}

function isMeasurementSourceKind(value: unknown): value is MeasurementSourceKind {
  return value === 'camera' || value === 'demo'
}

function isMeasurementDirection(value: unknown): value is MeasurementDirection {
  return value === 'A_TO_B' || value === 'B_TO_A'
}

function copyDirectionMapping(value: DirectionMappingV1): Readonly<DirectionMappingV1> {
  if (!isMeasurementDirection(value.inDirection)) {
    fail('invalid-direction-mapping', 'directionMapping.inDirection is invalid')
  }
  return Object.freeze({ inDirection: value.inDirection })
}

function copyNormalizedPoint(value: MeasurementPointV1, field: string): MeasurementPointV1 {
  if (
    !Number.isFinite(value.x) ||
    !Number.isFinite(value.y) ||
    value.x < 0 ||
    value.x > 1 ||
    value.y < 0 ||
    value.y > 1
  ) {
    fail('invalid-counting-line', `${field} must use finite normalized coordinates`)
  }
  return Object.freeze({ x: value.x, y: value.y })
}

function copyOptionalMetadata(
  value: unknown,
  maximumLength: number,
  code: Extract<MeasurementResultValidationErrorCode, 'invalid-site-id' | 'invalid-note'>,
  field: string,
): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') fail(code, `${field} must be a string when specified`)
  if (value.length > maximumLength) {
    fail(code, `${field} must not exceed ${maximumLength} characters`)
  }
  return value
}

export function validateMeasurementSessionId(value: unknown): string {
  return requireNonBlankString(value, 'invalid-session-id', 'sessionId')
}

export function validateMeasurementUtcTimestamp(
  value: unknown,
  field: 'startedAt' | 'endedAt',
): { value: string; milliseconds: number } {
  const code = field === 'startedAt' ? 'invalid-started-at' : 'invalid-ended-at'
  if (typeof value !== 'string' || !ISO_UTC_TIMESTAMP_PATTERN.test(value)) {
    fail(code, `${field} must be a canonical ISO 8601 UTC timestamp`)
  }

  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString() !== value) {
    fail(code, `${field} must be a valid ISO 8601 UTC timestamp`)
  }

  return { value, milliseconds }
}

export function createMeasurementConfigurationSnapshot(
  input: MeasurementConfigurationSnapshot,
): Readonly<MeasurementConfigurationSnapshot> {
  if (!isMeasurementSourceKind(input.sourceKind)) {
    fail('invalid-source-kind', 'sourceKind is invalid')
  }

  const directionMapping = copyDirectionMapping(input.directionMapping)
  const start = copyNormalizedPoint(input.countingLine.start, 'countingLine.start')
  const end = copyNormalizedPoint(input.countingLine.end, 'countingLine.end')
  if (start.x === end.x && start.y === end.y) {
    fail('invalid-counting-line', 'countingLine endpoints must not be identical')
  }
  const countingLine = Object.freeze({ start, end })
  const siteId = copyOptionalMetadata(
    input.siteId,
    MEASUREMENT_RESULT_METADATA_LIMITS.siteIdLength,
    'invalid-site-id',
    'siteId',
  )
  const note = copyOptionalMetadata(
    input.note,
    MEASUREMENT_RESULT_METADATA_LIMITS.noteLength,
    'invalid-note',
    'note',
  )
  const appVersion = requireNonBlankString(input.appVersion, 'invalid-app-version', 'appVersion')

  return Object.freeze({
    sourceKind: input.sourceKind,
    directionMapping,
    countingLine,
    ...(siteId === undefined ? {} : { siteId }),
    ...(note === undefined ? {} : { note }),
    appVersion,
  })
}
