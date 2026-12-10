import {
  measuredMs,
  valid,
  validateMinute,
  validateSession,
} from '@/domain/measurementHistoryValidation'
import { withMeasurementHistoryLock } from '@/storage/measurementHistoryLock'
import type {
  HistorySessionV1,
  MeasurementHistoryDetail,
  StoredSessionV1,
} from '@/types/measurementHistory'
import type { MinuteRow } from '@/types/minuteAggregation'

import {
  ALL_STORES,
  HISTORY_STORES as BOTH_STORES,
  openMeasurementHistory,
  transact,
} from './measurementDatabase'
export { openMeasurementHistory } from './measurementDatabase'

export class QrSessionConflict extends Error {}

function validateStored(s: StoredSessionV1) {
  validateSession(s)
  valid(Number.isSafeInteger(s.lastSavedAt), 'lastSavedAt')
}

// Copy only the persisted fields, even if a caller passes a richer runtime object or Vue proxy.
function copySession(input: HistorySessionV1): HistorySessionV1 {
  const session = {
    schemaVersion: input.schemaVersion,
    sessionId: input.sessionId,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    status: input.status,
    endReason: input.endReason,
    sourceKind: input.sourceKind,
    timeZone: input.timeZone,
    totalIn: input.totalIn,
    totalOut: input.totalOut,
    checkpointAt: input.checkpointAt,
    revision: input.revision,
  }
  validateSession(session)
  return session
}

function copyMinutes(s: HistorySessionV1, rows: readonly MinuteRow[]) {
  const seen = new Set<number>()
  return rows.map(({ sessionId, minuteStart, in: incoming, out, measuredMs, observedMs }) => {
    const row = { sessionId, minuteStart, in: incoming, out, measuredMs, observedMs }
    validateMinute(s, row)
    valid(!seen.has(minuteStart), 'duplicate minuteStart')
    seen.add(minuteStart)
    return row
  })
}

// Distinct minute keys with exact overlaps cover the whole interval iff their durations sum to it.
function checkTotals(
  s: HistorySessionV1,
  rows: readonly MinuteRow[],
  unchangedIn = 0,
  unchangedOut = 0,
  unchangedMs = 0,
) {
  let totalIn = unchangedIn
  let totalOut = unchangedOut
  let duration = unchangedMs
  for (const row of rows) {
    totalIn += row.in
    totalOut += row.out
    duration += row.measuredMs
  }
  valid(duration === s.checkpointAt - s.startedAt, 'incomplete minute coverage')
  valid(
    totalIn === s.totalIn && totalOut === s.totalOut,
    'minute counts differ from session totals',
  )
}

function validateStoredMinutes(session: StoredSessionV1, rows: readonly MinuteRow[]) {
  for (const row of rows) validateMinute(session, row)
  checkTotals(session, rows)
}

export function minuteRange(id: string) {
  // The next string after id bounds every compound key with exactly this sessionId.
  return IDBKeyRange.bound([id], [id + '\u0000'], false, true)
}

export async function createSession(
  db: IDBDatabase,
  input: HistorySessionV1,
  minutes: readonly MinuteRow[] = [],
): Promise<void> {
  const session = copySession(input)
  const rows = copyMinutes(session, minutes)
  checkTotals(session, rows)
  return transact(db, db.version === 2 ? ALL_STORES : BOTH_STORES, 'readwrite', (tx, receive) => {
    if (db.version === 2) {
      for (const name of ['qrImports', 'qrImportDetails']) {
        receive(tx.objectStore(name).getKey(session.sessionId), (key) => {
          if (key !== undefined) throw new QrSessionConflict('Session ID occupied by QR import')
        })
      }
    }
    tx.objectStore('sessions').add({ ...session, lastSavedAt: Date.now() })
    const store = tx.objectStore('minutes')
    receive(store.openKeyCursor(minuteRange(session.sessionId)), (orphan) => {
      valid(!orphan, 'minutes already exist without a parent')
      for (const row of rows) store.add(row)
    })
  })
}

/** changedMinutes is relative to the committed baseRevision; revisions may be coalesced. */
export async function updateSession(
  db: IDBDatabase,
  baseRevision: number,
  input: HistorySessionV1,
  changedMinutes: readonly MinuteRow[],
): Promise<void> {
  const session = copySession(input)
  const rows = copyMinutes(session, changedMinutes)
  return transact(db, BOTH_STORES, 'readwrite', (tx, receive) => {
    const sessions = tx.objectStore('sessions')
    const minutes = tx.objectStore('minutes')
    // Queue minute reads before the parent callback. Only recovery reads all unchanged rows.
    const savedMinutes =
      session.endReason === 'unexpected-close'
        ? minutes.getAll(minuteRange(session.sessionId))
        : null
    const oldRows = rows.map((row) => minutes.get([session.sessionId, row.minuteStart]))
    receive(sessions.get(session.sessionId), (previous: StoredSessionV1 | undefined) => {
      if (!previous) throw new DOMException('Session no longer exists', 'NotFoundError')
      validateStored(previous)
      if (previous.revision !== baseRevision || session.revision <= previous.revision) {
        throw new DOMException('Conflicting session revision', 'InvalidStateError')
      }
      if (previous.status !== 'running')
        throw new DOMException('Session already finalized', 'InvalidStateError')
      valid(
        previous.startedAt === session.startedAt &&
          previous.timeZone === session.timeZone &&
          previous.sourceKind === session.sourceKind,
        'session identity changed',
      )
      valid(previous.checkpointAt <= session.checkpointAt, 'checkpoint moved backwards')
      if (savedMinutes) {
        valid(
          session.checkpointAt === previous.checkpointAt && rows.length === 0,
          'unexpected-close must retain the last saved minutes',
        )
        validateStoredMinutes(previous, savedMinutes.result)
      }
      let unchangedIn = previous.totalIn
      let unchangedOut = previous.totalOut
      let unchangedMs = previous.checkpointAt - previous.startedAt
      for (const [i, request] of oldRows.entries()) {
        const old: MinuteRow | undefined = request.result
        if (old === undefined) {
          valid(measuredMs(previous, rows[i]!.minuteStart) === 0, 'missing stored minute')
        } else {
          validateMinute(previous, old)
          unchangedIn -= old.in
          unchangedOut -= old.out
          unchangedMs -= old.measuredMs
        }
      }
      valid(unchangedIn >= 0 && unchangedOut >= 0 && unchangedMs >= 0, 'inconsistent stored totals')
      checkTotals(session, rows, unchangedIn, unchangedOut, unchangedMs)
      sessions.put({ ...session, lastSavedAt: Date.now() })
      for (const row of rows) minutes.put(row)
    })
  })
}

export function getSession(
  db: IDBDatabase,
  sessionId: string,
): Promise<MeasurementHistoryDetail | null> {
  return transact(db, BOTH_STORES, 'readonly', (tx, receive, result) => {
    const minutes = tx.objectStore('minutes').getAll(minuteRange(sessionId))
    receive(tx.objectStore('sessions').get(sessionId), (session: StoredSessionV1 | undefined) => {
      const rows: MinuteRow[] = minutes.result
      if (session === undefined) {
        valid(rows.length === 0, 'minutes without a parent')
        result(null)
        return
      }
      validateStored(session)
      validateStoredMinutes(session, rows)
      result({ session, minutes: rows })
    })
  })
}

export function listSessions(db: IDBDatabase): Promise<StoredSessionV1[]> {
  return transact(db, ['sessions'], 'readonly', (tx, receive, result) => {
    const sessions = tx.objectStore('sessions')
    const count = sessions.count()
    receive(sessions.index('startedAt').getAll(), (rows: StoredSessionV1[]) => {
      valid(rows.length === count.result, 'session missing from startedAt index')
      for (const row of rows) validateStored(row)
      result(rows.reverse())
    })
  })
}

/** A fresh lock excludes live writers for the whole scan, including commit or abort of each update. */
export async function recoverInterruptedSessions(): Promise<void> {
  await withMeasurementHistoryLock(async () => {
    const db = await openMeasurementHistory()
    try {
      // listSessions validates the overview as a whole. Scan the primary store here so even
      // an unindexed or invalid parent can be reported without hiding other sessions.
      const parents = await transact<StoredSessionV1[]>(
        db,
        ['sessions'],
        'readonly',
        (tx, receive, result) => {
          receive(tx.objectStore('sessions').getAll(), result)
        },
      )
      for (const parent of parents) {
        try {
          validateStored(parent)
          if (parent.status !== 'running') continue
          const interrupted: HistorySessionV1 = {
            ...parent,
            status: 'interrupted',
            endReason: 'unexpected-close',
            revision: parent.revision + 1,
          }
          await updateSession(db, parent.revision, interrupted, [])
        } catch (error) {
          console.error(
            'Could not recover measurement history for session',
            parent.sessionId,
            error,
          )
        }
      }
    } finally {
      db.close()
    }
  })
}

export class HistoryDeletionError extends Error {
  constructor(readonly reason: 'busy' | 'unsupported' | 'changed' | 'missing' | 'running') {
    super(reason)
  }
}

/** Compare the displayed snapshot and erase both stores before releasing the writer lock. */
export async function deleteSession({
  sessionId,
  revision,
  status,
}: Pick<StoredSessionV1, 'sessionId' | 'revision' | 'status'>): Promise<void> {
  if (!globalThis.navigator?.locks) throw new HistoryDeletionError('unsupported')
  const acquired = await withMeasurementHistoryLock(async () => {
    const db = await openMeasurementHistory('existing')
    if (!db) throw new HistoryDeletionError('missing')
    try {
      await transact(db, BOTH_STORES, 'readwrite', (tx, receive) => {
        const sessions = tx.objectStore('sessions')
        receive(sessions.get(sessionId), (session: StoredSessionV1 | undefined) => {
          if (!session) throw new HistoryDeletionError('missing')
          validateStored(session)
          if (session.status === 'running') throw new HistoryDeletionError('running')
          if (
            session.sessionId !== sessionId ||
            session.revision !== revision ||
            session.status !== status
          )
            throw new HistoryDeletionError('changed')
          sessions.delete(sessionId)
          tx.objectStore('minutes').delete(minuteRange(sessionId))
        })
      })
    } finally {
      db.close()
    }
  })
  if (!acquired) throw new HistoryDeletionError('busy')
}
