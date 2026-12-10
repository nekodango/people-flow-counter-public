import { validateSession } from '@/domain/measurementHistoryValidation'
import type { HistorySessionV1 } from '@/types/measurementHistory'
import type {
  MeasurementInterval,
  MeasurementIntervalAggregation,
} from '@/types/measurementIntervalAggregation'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'

export const maxQrJsonBytes = 4 * 1024 * 1024
const headerFields = 13
const rowFields = 5
// Each valid row plus its separator needs at least 19 bytes: [1,0,0,0,"+00:00"],
export const maxRows = Math.floor(maxQrJsonBytes / 19)

const minuteMs = 60_000
const dayMs = 24 * 60 * minuteMs

function requireField(condition: unknown, field: string): asserts condition {
  if (!condition) throw new Error(`Invalid QR payload: ${field}`)
}

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function tuple(value: unknown, length: number): value is unknown[] {
  return Array.isArray(value) && value.length === length
}

function offsetMilliseconds(offset: string) {
  const parts = /^([+-])([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(offset)
  requireField(parts && parts[0] === offset, 'utcOffset')
  const seconds = 3600 * Number(parts[2]) + 60 * Number(parts[3]) + Number(parts[4] ?? 0)
  return (parts[1] === '-' ? -1000 : 1000) * seconds
}

// D-1 assigns the entire UTC source minute to the offset at its start, even
// when the measurement starts partway through it or a historical offset has seconds.
function localSlot(utcMs: number, offsetMs: number, minutes: number) {
  const localMs = utcMs - (utcMs % minuteMs) + offsetMs
  const width = minutes * minuteMs
  return Math.floor(localMs / width) * width
}

function localLabel(slot: number) {
  // Midnight stays representable even for a positive offset on the last JS Date.
  const midnight = Math.floor(slot / dayMs) * dayMs
  const date = new Date(midnight).toISOString().split('T')[0]!.replace(/^\+0*/, '')
  const minutes = (slot - midnight) / minuteMs
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0')
  return `${date}T${hh}:${String(minutes % 60).padStart(2, '0')}`
}

export function packMeasurementQr(a: MeasurementIntervalAggregation): string {
  const rows = a.intervals.map((row) => {
    const slot = localSlot(row.startUtcMs, offsetMilliseconds(row.utcOffset), a.intervalMinutes)
    requireField(localLabel(slot) === row.localStart, 'localStart')
    return [row.measuredMs, row.observedMs, row.in, row.out, row.utcOffset]
  })
  return JSON.stringify([
    1,
    a.sessionId,
    a.revision,
    a.intervalMinutes,
    a.timeZone,
    a.startedAt,
    a.endedAt === null ? null : a.endedAt - a.startedAt,
    a.checkpointAt - a.startedAt,
    a.status,
    a.endReason,
    a.totalIn,
    a.totalOut,
    rows,
  ])
}

type Header = Omit<MeasurementQrTransferV1, 'intervals'>

export function validateHeader(h: Record<keyof Header, unknown>): asserts h is Header {
  requireField(h.formatVersion === 1, 'unsupported formatVersion')
  requireField(
    h.intervalMinutes === 1 ||
      h.intervalMinutes === 5 ||
      h.intervalMinutes === 15 ||
      h.intervalMinutes === 60,
    'intervalMinutes',
  )
  requireField(h.status === 'completed' || h.status === 'interrupted', 'status')
  // The history validator checks the original ID, totals, dates, zone and
  // status/reason pair. Its storage-only discriminators are not transferred.
  validateSession({ ...h, schemaVersion: 1, sourceKind: 'camera' } as HistorySessionV1)
}

// Expanded storage/API rows carry explicit boundaries and labels. Verify these against
// the same values the wire decoder derives, before making a field-limited snapshot.
function unpackRows(
  rows: readonly unknown[],
  header: Header,
  expanded = false,
): readonly MeasurementInterval[] {
  const intervals: MeasurementInterval[] = []
  let cursor = header.startedAt
  let totalIn = 0
  let totalOut = 0
  for (const row of rows) {
    const explicit = expanded ? (row as MeasurementInterval) : undefined
    const fields = explicit
      ? [explicit.measuredMs, explicit.observedMs, explicit.in, explicit.out, explicit.utcOffset]
      : row
    requireField(tuple(fields, rowFields), 'interval tuple')
    const [measuredMs, observedMs, incoming, outgoing, utcOffset] = fields
    requireField(natural(measuredMs) && measuredMs > 0, 'measuredMs')
    requireField(natural(observedMs) && observedMs <= measuredMs, 'observedMs')
    requireField(natural(incoming) && natural(outgoing), 'interval counts')
    requireField(typeof utcOffset === 'string', 'utcOffset')
    const endUtcMs = cursor + measuredMs
    requireField(endUtcMs <= header.checkpointAt, 'interval exceeds checkpoint')
    requireField(
      endUtcMs === header.checkpointAt || endUtcMs % minuteMs === 0,
      'split source minute',
    )
    const offset = offsetMilliseconds(utcOffset)
    const slot = localSlot(cursor, offset, header.intervalMinutes)
    requireField(
      slot === localSlot(endUtcMs - 1, offset, header.intervalMinutes),
      'interval crosses local slot',
    )
    const localStart = localLabel(slot)
    if (expanded)
      requireField(
        explicit &&
          explicit.startUtcMs === cursor &&
          explicit.endUtcMs === endUtcMs &&
          explicit.localStart === localStart,
        'explicit interval boundaries or label',
      )
    const previous = intervals[intervals.length - 1]
    requireField(
      previous?.localStart !== localStart || previous.utcOffset !== utcOffset,
      'duplicate local slot',
    )
    intervals.push(
      Object.freeze({
        startUtcMs: cursor,
        endUtcMs,
        localStart,
        utcOffset,
        in: incoming,
        out: outgoing,
        measuredMs,
        observedMs,
      }),
    )
    cursor = endUtcMs
    totalIn += incoming
    totalOut += outgoing
    requireField(totalIn <= header.totalIn && totalOut <= header.totalOut, 'interval totals')
  }
  requireField(cursor === header.checkpointAt, 'incomplete UTC coverage')
  requireField(totalIn === header.totalIn && totalOut === header.totalOut, 'session totals')
  return Object.freeze(intervals)
}

// Limit allocations before the native parser constructs arrays. JSON.parse still
// handles JSON syntax and escaping. V1 allows only the header, rows and row tuples.
function checkJsonArrays(json: string) {
  const limits = [headerFields, maxRows, rowFields]
  const commas: number[] = []
  let inString = false
  for (let i = 0; i < json.length; i++) {
    const char = json[i]
    if (inString) {
      if (char === '\\') i++
      else if (char === '"') inString = false
    } else if (char === '"') {
      inString = true
    } else if (char === '[') {
      requireField(commas.length < limits.length, 'array depth')
      requireField(commas.length !== 1 || commas[0] === headerFields - 1, 'unexpected array')
      commas.push(0)
    } else if (char === ']') {
      commas.pop()
    } else if (char === ',') {
      const level = commas.length - 1
      requireField(level >= 0, 'unexpected comma')
      const count = commas[level]! + 1
      requireField(count < limits[level]!, 'array length')
      commas[level] = count
    } else if (char === '{') {
      throw new Error('Invalid QR payload: unexpected object')
    }
  }
}

export function unpackMeasurementQr(json: string): MeasurementQrTransferV1 {
  checkJsonArrays(json)
  const value: unknown = JSON.parse(json)
  requireField(tuple(value, headerFields), 'header tuple')
  const [
    formatVersion,
    sessionId,
    revision,
    intervalMinutes,
    timeZone,
    startedAt,
    endDelta,
    checkpointDelta,
    status,
    endReason,
    totalIn,
    totalOut,
    rows,
  ] = value
  requireField(natural(startedAt) && natural(checkpointDelta), 'checkpoint delta')
  requireField(endDelta === null || natural(endDelta), 'end delta')
  const header = {
    formatVersion,
    sessionId,
    revision,
    intervalMinutes,
    timeZone,
    startedAt,
    endedAt: endDelta === null ? null : startedAt + endDelta,
    checkpointAt: startedAt + checkpointDelta,
    status,
    endReason,
    totalIn,
    totalOut,
  }
  validateHeader(header)
  requireField(Array.isArray(rows), 'intervals')
  return Object.freeze({ ...header, intervals: unpackRows(rows, header) })
}

export function snapshotQrTransfer(input: MeasurementQrTransferV1): MeasurementQrTransferV1 {
  const {
    formatVersion,
    sessionId,
    revision,
    intervalMinutes,
    timeZone,
    startedAt,
    endedAt,
    checkpointAt,
    status,
    endReason,
    totalIn,
    totalOut,
  } = input
  const header = {
    formatVersion,
    sessionId,
    revision,
    intervalMinutes,
    timeZone,
    startedAt,
    endedAt,
    checkpointAt,
    status,
    endReason,
    totalIn,
    totalOut,
  }
  validateHeader(header)
  const rows = input.intervals
  requireField(Array.isArray(rows) && rows.length <= maxRows, 'intervals')
  return Object.freeze({ ...header, intervals: unpackRows(rows, header, true) })
}
