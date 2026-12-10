import { maxRows, snapshotQrTransfer, validateHeader } from './measurementQrPayload'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'
import type {
  QrImportHeader,
  QrImportDetails,
  SavedQrImport,
  QrImportComparison,
} from '@/types/measurementQrImport'

export function requireQrData(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DOMException(message, 'DataError')
}

// Normalize the shared wire/history validators at the storage API boundary.
function validateData<T>(validate: () => T): T {
  try {
    return validate()
  } catch (error) {
    throw new DOMException(error instanceof Error ? error.message : 'Invalid QR data', 'DataError')
  }
}

export function copyQrTransfer(input: MeasurementQrTransferV1) {
  checkVersion(input?.formatVersion)
  return validateData(() => snapshotQrTransfer(input))
}

export function checkTimestamp(value: number) {
  requireQrData(
    Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime()),
    'Invalid device timestamp',
  )
}

export function checkVersion(version: unknown) {
  if (version !== 1 && Number.isInteger(version))
    throw new DOMException('Unsupported QR version', 'VersionError')
  requireQrData(version === 1, 'Missing or invalid QR version')
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function checkQrHeader(h: QrImportHeader, id: string) {
  requireQrData(h && h.sessionId === id, 'QR header key mismatch')
  checkVersion(h.recordSchemaVersion)
  checkVersion(h.formatVersion)
  validateData(() => validateHeader(h))
  checkTimestamp(h.receivedAt)
  checkTimestamp(h.savedAt)
  requireQrData(
    h.originKind === 'qr-import' && typeof h.entryId === 'string' && uuid.test(h.entryId),
    'Invalid QR import identity',
  )
  requireQrData(
    Number.isSafeInteger(h.intervalCount) &&
      h.intervalCount >= 0 &&
      h.intervalCount <= maxRows &&
      (h.intervalCount === 0) === (h.checkpointAt === h.startedAt) &&
      (h.intervalCount !== 0 || (h.totalIn === 0 && h.totalOut === 0)),
    'Invalid QR interval count',
  )
  requireQrData(Object.keys(h).length === 18, 'Unexpected header fields')
}

export function restoreQrImport(
  id: string,
  h?: QrImportHeader,
  d?: QrImportDetails,
): SavedQrImport | null {
  if (h === undefined && d === undefined) return null
  requireQrData(h && d, 'Incomplete QR import')
  checkQrHeader(h, id)
  checkVersion(d.recordSchemaVersion)
  requireQrData(
    d.sessionId === id &&
      d.entryId === h.entryId &&
      Array.isArray(d.intervals) &&
      d.intervals.length === h.intervalCount &&
      Object.keys(d).length === 4,
    'Inconsistent QR details',
  )
  for (const row of d.intervals)
    requireQrData(row && Object.keys(row).length === 8, 'Unexpected interval fields')
  return { header: h, transfer: copyQrTransfer({ ...h, intervals: d.intervals }) }
}

// Both transfers have validated contiguous ranges, local labels and offsets. A fine
// row belongs to a coarse row iff it fits that UTC range with the same offset:
// all supported widths divide the next width on the same local clock grid.
export function compareQrImports(
  a: MeasurementQrTransferV1,
  b: MeasurementQrTransferV1,
): QrImportComparison {
  if (a.sessionId !== b.sessionId || a.startedAt !== b.startedAt || a.timeZone !== b.timeZone)
    return 'content-conflict'
  if (a.revision !== b.revision) return 'different-revision'
  if (
    a.status !== b.status ||
    a.endReason !== b.endReason ||
    a.endedAt !== b.endedAt ||
    a.checkpointAt !== b.checkpointAt ||
    a.totalIn !== b.totalIn ||
    a.totalOut !== b.totalOut
  )
    return 'content-conflict'
  const [fine, coarse] = a.intervalMinutes <= b.intervalMinutes ? [a, b] : [b, a]
  let i = 0
  for (const group of coarse.intervals) {
    let incoming = 0,
      outgoing = 0,
      observed = 0,
      duration = 0
    while (i < fine.intervals.length && fine.intervals[i]!.startUtcMs < group.endUtcMs) {
      const row = fine.intervals[i++]!
      if (row.utcOffset !== group.utcOffset || row.endUtcMs > group.endUtcMs)
        return 'content-conflict'
      incoming += row.in
      outgoing += row.out
      observed += row.observedMs
      duration += row.measuredMs
    }
    if (
      duration !== group.measuredMs ||
      observed !== group.observedMs ||
      incoming !== group.in ||
      outgoing !== group.out
    )
      return 'content-conflict'
  }
  return a.intervalMinutes === b.intervalMinutes ? 'already-saved' : 'different-granularity'
}
