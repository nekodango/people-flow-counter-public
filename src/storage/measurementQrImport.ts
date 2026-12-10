import {
  checkQrHeader,
  checkTimestamp,
  copyQrTransfer,
  compareQrImports,
  requireQrData,
  restoreQrImport,
} from '@/domain/measurementQrImport'
import { validateMeasurementSessionId } from '@/domain/measurementValidation'
import type { MeasurementQrTransferV1 } from '@/types/measurementQr'
import type {
  QrImportDetails,
  QrImportHeader,
  QrImportSaveResult,
} from '@/types/measurementQrImport'
import {
  ALL_STORES,
  HISTORY_STORES,
  QR_STORES,
  transact,
  type Receive,
} from './measurementDatabase'
import { minuteRange } from './measurementHistory'

type ExistingQr = { status: 'qr-import'; header: QrImportHeader; details: QrImportDetails }
type Occupancy = { status: 'available' } | { status: 'local-session' } | ExistingQr

// Queue reads together. The final callback can still schedule both adds on this transaction.
function inspect(
  tx: IDBTransaction,
  receive: Receive,
  id: string,
  handle: (value: Occupancy) => void,
) {
  const local = tx.objectStore('sessions').getKey(id)
  const minute = tx.objectStore('minutes').getKey(minuteRange(id))
  const header = tx.db.version === 2 ? tx.objectStore('qrImports').get(id) : undefined
  const details = tx.db.version === 2 ? tx.objectStore('qrImportDetails').get(id) : undefined
  receive(details ?? minute, () => {
    const h: QrImportHeader | undefined = header?.result
    const d: QrImportDetails | undefined = details?.result
    requireQrData(
      local.result !== undefined || minute.result === undefined,
      'Orphaned local minute',
    )
    requireQrData((h === undefined) === (d === undefined), 'Incomplete QR import')
    if (h && d) {
      requireQrData(local.result === undefined, 'Local and QR records share a session ID')
      handle({ status: 'qr-import', header: h, details: d })
    } else handle({ status: local.result === undefined ? 'available' : 'local-session' })
  })
}

type QrImportLookup = Exclude<Occupancy, ExistingQr> | Pick<ExistingQr, 'status' | 'header'>

/** Use openMeasurementHistory('existing') for lookup, list and detail. A missing DB is empty. */
export async function lookupQrImport(db: IDBDatabase | null, id: string): Promise<QrImportLookup> {
  validateMeasurementSessionId(id)
  if (!db) return { status: 'available' } as const
  const value = await transact<Occupancy>(
    db,
    db.version === 1 ? HISTORY_STORES : ALL_STORES,
    'readonly',
    (tx, receive, result) => {
      inspect(tx, receive, id, result)
    },
  )
  if (value.status === 'qr-import') {
    restoreQrImport(id, value.header, value.details)
    return { status: value.status, header: value.header }
  }
  return value
}

export async function saveQrImport(
  db: IDBDatabase,
  input: MeasurementQrTransferV1,
  receivedAt: number,
): Promise<QrImportSaveResult> {
  if (db.version !== 2) throw new DOMException('QR storage requires v2', 'VersionError')
  checkTimestamp(receivedAt)
  const { intervals, ...fields } = copyQrTransfer(input)
  const id = fields.sessionId
  const entryId = crypto.randomUUID()
  const outcome = await transact<ExistingQr | QrImportSaveResult>(
    db,
    ALL_STORES,
    'readwrite',
    (tx, receive, result) => {
      inspect(tx, receive, id, (value) => {
        if (value.status === 'local-session') return result({ status: 'local-session' })
        if (value.status === 'qr-import') return result(value)
        const header: QrImportHeader = {
          ...fields,
          recordSchemaVersion: 1,
          originKind: 'qr-import',
          receivedAt,
          savedAt: Date.now(),
          entryId,
          intervalCount: intervals.length,
        }
        const details: QrImportDetails = {
          recordSchemaVersion: 1,
          sessionId: id,
          entryId,
          intervals,
        }
        tx.objectStore('qrImports').add(header)
        tx.objectStore('qrImportDetails').add(details)
        result({ status: 'saved', header })
      })
    },
  )
  if (outcome.status !== 'qr-import') return outcome
  const saved = restoreQrImport(id, outcome.header, outcome.details)!
  return {
    status: compareQrImports(saved.transfer, { ...fields, intervals }),
    header: saved.header,
  }
}

export async function getQrImport(db: IDBDatabase | null, id: string) {
  validateMeasurementSessionId(id)
  if (!db || db.version === 1) return null
  const [header, details] = await transact<[QrImportHeader?, QrImportDetails?]>(
    db,
    QR_STORES,
    'readonly',
    (tx, receive, result) => {
      const h = tx.objectStore('qrImports').get(id)
      receive(tx.objectStore('qrImportDetails').get(id), (d) => result([h.result, d]))
    },
  )
  return restoreQrImport(id, header, details)
}

export async function listQrImports(
  db: IDBDatabase | null,
  offset = 0,
  limit = 60,
): Promise<QrImportHeader[]> {
  requireQrData(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      offset <= 0xffffffff &&
      Number.isSafeInteger(limit) &&
      limit > 0,
    'Invalid QR page',
  )
  if (!db || db.version === 1) return []
  return transact(db, ['qrImports'], 'readonly', (tx, receive, result) => {
    const store = tx.objectStore('qrImports')
    const index = store.index('savedAt')
    const total = store.count()
    const indexed = index.count()
    const rows: QrImportHeader[] = []
    let skip = offset
    receive(index.openCursor(null, 'prev'), (cursor) => {
      requireQrData(total.result === indexed.result, 'QR header missing from savedAt index')
      if (cursor && skip) {
        cursor.advance(skip)
        skip = 0
        return
      }
      if (cursor) {
        checkQrHeader(cursor.value, cursor.primaryKey as string)
        rows.push(cursor.value)
        if (rows.length < limit) {
          cursor.continue()
          return
        }
      }
      result(rows)
    })
  })
}

export async function deleteQrImport(
  db: IDBDatabase,
  confirmation: Pick<QrImportHeader, 'sessionId' | 'entryId' | 'revision'>,
) {
  const { sessionId, entryId, revision } = confirmation
  validateMeasurementSessionId(sessionId)
  if (db.version === 1) return 'missing'
  return transact<'missing' | 'changed' | 'deleted'>(
    db,
    QR_STORES,
    'readwrite',
    (tx, receive, result) => {
      const parents = tx.objectStore('qrImports')
      const children = tx.objectStore('qrImportDetails')
      const h = parents.get(sessionId)
      receive(children.get(sessionId), (d) => {
        const saved = restoreQrImport(sessionId, h.result, d)
        if (!saved) return result('missing')
        if (saved.header.entryId !== entryId || saved.header.revision !== revision)
          return result('changed')
        parents.delete(sessionId)
        children.delete(sessionId)
        result('deleted')
      })
    },
  )
}
