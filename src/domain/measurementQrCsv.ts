import { checkQrHeader, copyQrTransfer } from './measurementQrImport'
import { validateMeasurementSessionId } from './measurementValidation'
import type { MeasurementInterval } from '@/types/measurementIntervalAggregation'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'
import type { QrImportHeader } from '@/types/measurementQrImport'

export type QrCsvFormat = 'sessions' | 'intervals'
export interface QrCsvLimits {
  readonly maxRecords?: number
  readonly maxRows?: number
  readonly maxBytes?: number
}

type Failure =
  | 'empty-selection'
  | 'no-intervals'
  | 'duplicate-session'
  | 'key-collision'
  | 'hash-unavailable'
  | 'invalid-data'
  | 'selection-changed'
  | 'invalid-option'
  | 'record-limit'
  | 'row-limit'
  | 'byte-limit'
  | 'incomplete'
  | 'closed'

export class QrCsvError extends Error {
  constructor(readonly code: Failure) {
    super(code)
  }
}

const common =
  'csv_version,record_no,session_key,revision,interval_minutes,time_zone,status,end_reason,started_at_utc,ended_at_utc,checkpoint_at_utc,qr_version,'
const headers = {
  sessions: common + 'interval_count,session_in,session_out,session_total,measured_ms,observed_ms',
  intervals:
    common +
    'interval_no,local_date,local_hour,local_start,utc_offset,start_utc,end_utc,in_count,out_count,total_count,measured_ms,observed_ms',
}

/** Stable across revisions and resolutions. This is a linkable identifier, not authentication. */
export async function qrSessionKey(sessionId: string): Promise<string> {
  validateMeasurementSessionId(sessionId)
  try {
    const input = new TextEncoder().encode(JSON.stringify(sessionId))
    const bytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input))
    if (bytes.length !== 32) throw new QrCsvError('hash-unavailable')
    return 'sid_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    throw new QrCsvError('hash-unavailable')
  }
}

function utc(ms: number) {
  const iso = new Date(ms).toISOString()
  if (iso.length !== 24) throw new QrCsvError('invalid-data')
  return iso
}

type Cell = string | number | bigint
type Metrics = Pick<MeasurementInterval, 'in' | 'out' | 'measuredMs' | 'observedMs'>
const longInteger = 1_000_000_000_000_000n

// CSV syntax is separate from the column allowlist. No free text is a v1 column.
function escapeCell(cell: Cell) {
  const text = String(cell)
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

function limit(value: number | undefined) {
  if (value === undefined) return Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(value) || value < 0) throw new QrCsvError('invalid-option')
  return value
}

interface RecordPlan {
  readonly header: QrImportHeader
  readonly sessionKey: string
  readonly recordNo: number
}

/** Snapshot the selected saved headers before the first await. No details are needed to sort. */
export async function prepareQrCsv(
  format: QrCsvFormat,
  selection: readonly QrImportHeader[],
  limits: QrCsvLimits = {},
) {
  if (format !== 'sessions' && format !== 'intervals') throw new QrCsvError('invalid-option')
  if (!selection.length) throw new QrCsvError('empty-selection')
  if (selection.length > limit(limits.maxRecords)) throw new QrCsvError('record-limit')
  const maxRows = limit(limits.maxRows)
  const maxBytes = limit(limits.maxBytes)
  const ids = new Set<string>()
  const snapshots = selection.map((item) => {
    const h = Object.freeze({ ...item })
    checkQrHeader(h, h.sessionId)
    if (!/^[A-Za-z][A-Za-z0-9._+/-]*$/.test(h.timeZone)) throw new QrCsvError('invalid-data')
    if (ids.has(h.sessionId)) throw new QrCsvError('duplicate-session')
    ids.add(h.sessionId)
    return h
  })

  const keys = new Set<string>()
  const keyed: Omit<RecordPlan, 'recordNo'>[] = []
  for (const header of snapshots) {
    const sessionKey = await qrSessionKey(header.sessionId)
    if (keys.has(sessionKey)) throw new QrCsvError('key-collision')
    keys.add(sessionKey)
    keyed.push({ header, sessionKey })
  }
  keyed.sort(
    (a, b) =>
      a.header.startedAt - b.header.startedAt ||
      a.header.checkpointAt - b.header.checkpointAt ||
      (a.sessionKey < b.sessionKey ? -1 : a.sessionKey > b.sessionKey ? 1 : 0),
  )
  const records = Object.freeze(keyed.map((item, i) => Object.freeze({ ...item, recordNo: i + 1 })))
  return createWriter(format, records, maxRows, maxBytes)
}

function writeRecord(
  format: QrCsvFormat,
  plan: RecordPlan,
  input: MeasurementQrTransferV1,
  emit: (columns: Cell[], metrics: Metrics) => void,
) {
  // Reuse the D-6 validation boundary for one transfer at a time, including summary exports.
  const { intervals, ...fields } = copyQrTransfer(input)
  const { header, recordNo, sessionKey } = plan
  if (
    intervals.length !== header.intervalCount ||
    (Object.keys(fields) as (keyof typeof fields)[]).some((key) => fields[key] !== header[key])
  )
    throw new QrCsvError('selection-changed')

  const prefix = [
    `pfc-qr-${format}-v1`,
    recordNo,
    sessionKey,
    fields.revision,
    fields.intervalMinutes,
    fields.timeZone,
    fields.status,
    fields.endReason,
    utc(fields.startedAt),
    fields.endedAt === null ? '' : utc(fields.endedAt),
    utc(fields.checkpointAt),
    fields.formatVersion,
  ]
  let measured = 0
  let observed = 0
  for (const [i, row] of intervals.entries()) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(row.localStart))
      throw new QrCsvError('invalid-data')
    measured += row.measuredMs
    observed += row.observedMs
    if (format === 'intervals') {
      emit(
        [
          ...prefix,
          i + 1,
          row.localStart.slice(0, 10),
          Number(row.localStart.slice(11, 13)),
          row.localStart,
          'UTC' + row.utcOffset,
          utc(row.startUtcMs),
          utc(row.endUtcMs),
        ],
        row,
      )
    }
  }
  if (format === 'sessions') {
    emit([...prefix, intervals.length], {
      in: fields.totalIn,
      out: fields.totalOut,
      measuredMs: measured,
      observedMs: observed,
    })
  }
}

/**
 * Append exactly once per record in plan order, including zero-length measurements.
 * The caller checks storage generations separately. Only finish() releases CSV content.
 */
function createWriter(
  format: QrCsvFormat,
  records: readonly RecordPlan[],
  maxRows: number,
  maxBytes: number,
) {
  const encoder = new TextEncoder()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  const lines = ['\uFEFF']
  let bytes = 3
  let rows = 0
  let next = 0
  let passages = 0n
  let measured = 0n
  let hasLongIntegers = false
  let closed = false

  function flush() {
    if (lines.length) chunks.push(encoder.encode(lines.join('')))
    lines.length = 0
  }

  // The only non-ASCII bytes permitted in v1 are the three BOM bytes above.
  function line(text: string) {
    if (text.length + 2 > maxBytes - bytes) throw new QrCsvError('byte-limit')
    bytes += text.length + 2
    lines.push(text + '\r\n')
    if (lines.length >= 128) flush()
  }
  line(headers[format])

  function emit(columns: Cell[], metrics: Metrics) {
    if (rows >= maxRows) throw new QrCsvError('row-limit')
    const total = BigInt(metrics.in) + BigInt(metrics.out)
    const row = [...columns, metrics.in, metrics.out, total, metrics.measuredMs, metrics.observedMs]
    line(row.map(escapeCell).join(','))
    rows++

    // Only count emitted rows. Nonnegative passages bound each direction, and
    // measured ms bound both observed ms and the number of positive-length intervals.
    if (hasLongIntegers) return
    passages += total
    measured += BigInt(metrics.measuredMs)
    hasLongIntegers =
      passages >= longInteger ||
      measured >= longInteger ||
      row.some((cell) => typeof cell !== 'string' && cell >= longInteger)
  }

  const zeroIntervalRecords = Object.freeze(
    records.filter((r) => r.header.intervalCount === 0).map((r) => r.recordNo),
  )
  function progress() {
    return { bytes, rows, hasLongIntegers, zeroIntervalRecords }
  }

  return Object.freeze({
    records,
    progress,
    append(transfer: MeasurementQrTransferV1) {
      if (closed) throw new QrCsvError('closed')
      closed = true
      const plan = records[next]
      try {
        if (!plan) throw new QrCsvError('selection-changed')
        writeRecord(format, plan, transfer, emit)
      } catch (error) {
        chunks.length = lines.length = 0
        throw error
      }
      next++
      closed = false
    },
    finish() {
      if (closed) throw new QrCsvError('closed')
      closed = true
      if (next !== records.length) throw new QrCsvError('incomplete')
      if (rows === 0) throw new QrCsvError('no-intervals')
      flush()
      return { ...progress(), chunks: Object.freeze(chunks) }
    },
  })
}
