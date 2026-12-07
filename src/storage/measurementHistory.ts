import { validateMeasurementSessionId } from '@/domain/measurementValidation'
import { withMeasurementHistoryLock } from '@/storage/measurementHistoryLock'
import type {
  HistorySessionV1,
  MeasurementHistoryDetail,
  StoredSessionV1,
} from '@/types/measurementHistory'
import type { MinuteRow } from '@/types/minuteAggregation'

const MINUTE_MS = 60_000
const BOTH_STORES = ['sessions', 'minutes']

export function openMeasurementHistory(): Promise<IDBDatabase>
export function openMeasurementHistory(mode: 'existing'): Promise<IDBDatabase | null>
export function openMeasurementHistory(mode?: 'existing'): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB)
      throw new DOMException('IndexedDB is unavailable', 'NotSupportedError')
    const request = globalThis.indexedDB.open('people-flow-counter', 1)
    let missing = false
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(
        new DOMException(
          'Another connection is blocking the history database',
          'InvalidStateError',
        ),
      )
    }
    request.onupgradeneeded = (event) => {
      // A viewer may be the first client when startup recovery could not take the lock.
      // Abort first-time creation so browsing an empty site leaves no database behind.
      missing = mode === 'existing' && event.oldVersion === 0
      if (blocked || missing) {
        request.transaction!.abort()
        return
      }
      const sessions = request.result.createObjectStore('sessions', { keyPath: 'sessionId' })
      sessions.createIndex('startedAt', 'startedAt')
      request.result.createObjectStore('minutes', { keyPath: ['sessionId', 'minuteStart'] })
    }
    request.onerror = () => {
      if (missing && request.error?.name === 'AbortError') resolve(null)
      else reject(request.error)
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      if (blocked) db.close()
      else resolve(db)
    }
  })
}

type Receive = <T>(request: IDBRequest<T>, handle: (value: T) => void) => void

/** Run dependent requests in the active IDB event, and publish the result only after commit. */
function transact<T = void>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  schedule: (tx: IDBTransaction, receive: Receive, result: (value: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    let result: T
    let failure: unknown
    function run(action: () => void) {
      try {
        action()
      } catch (error) {
        failure = error
        tx.abort()
      }
    }
    const receive: Receive = (request, handle) => {
      request.onsuccess = () => run(() => handle(request.result))
    }
    tx.onerror = (event) => {
      const error = (event.target as IDBRequest).error
      // Abort explicitly even if a connection-level error listener cancels the default action.
      // Pending requests also emit AbortError after an abort has already started.
      if (error && error.name !== 'AbortError') {
        event.preventDefault()
        failure = error
        tx.abort()
      }
    }
    tx.onabort = () =>
      reject(failure ?? tx.error ?? new DOMException('History transaction aborted', 'AbortError'))
    tx.oncomplete = () => resolve(result)
    run(() =>
      schedule(tx, receive, (value) => {
        result = value
      }),
    )
  })
}

function valid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DOMException(`Invalid measurement history: ${message}`, 'DataError')
}

function natural(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

function validateSession(s: HistorySessionV1) {
  valid(s && s.schemaVersion === 1, 'unsupported session schema')
  validateMeasurementSessionId(s.sessionId)
  valid(
    natural(s.startedAt) && natural(s.checkpointAt) && s.startedAt <= s.checkpointAt,
    'checkpoint interval',
  )
  valid(Number.isFinite(new Date(s.checkpointAt).getTime()), 'unrepresentable date')
  valid(
    natural(s.totalIn) && natural(s.totalOut) && natural(s.revision),
    'session counts or revision',
  )
  valid(s.sourceKind === 'camera' || s.sourceKind === 'demo', 'sourceKind')
  valid(
    typeof s.timeZone === 'string' && s.timeZone.length > 0 && !/^[+-]/.test(s.timeZone),
    'timeZone',
  )
  // Reject unknown IANA zones, preserving the zone originally captured at start.
  try {
    new Intl.DateTimeFormat('en', { timeZone: s.timeZone })
  } catch {
    throw new DOMException('Invalid measurement history: unknown timeZone', 'DataError')
  }
  if (s.status === 'running') {
    valid(s.endReason === null && s.endedAt === null, 'running session has an end')
  } else if (s.status === 'interrupted' && s.endReason === 'unexpected-close') {
    valid(s.endedAt === null, 'unexpected-close has a known end')
  } else {
    valid(s.endedAt === s.checkpointAt, 'end differs from checkpoint')
    valid(
      (s.status === 'completed' &&
        (s.endReason === 'user-finish' || s.endReason === 'source-ended')) ||
        (s.status === 'interrupted' &&
          (s.endReason === 'source-lost' ||
            s.endReason === 'page-hidden' ||
            s.endReason === 'inference-failed')),
      'end reason does not match status',
    )
  }
}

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

function measuredMs(s: HistorySessionV1, minuteStart: number) {
  return Math.max(
    0,
    Math.min(s.checkpointAt, minuteStart + MINUTE_MS) - Math.max(s.startedAt, minuteStart),
  )
}

function validateMinute(s: HistorySessionV1, row: MinuteRow) {
  valid(row && row.sessionId === s.sessionId, 'minute sessionId')
  valid(natural(row.minuteStart) && row.minuteStart % MINUTE_MS === 0, 'minuteStart')
  valid(natural(row.in) && natural(row.out), 'minute counts')
  valid(
    row.measuredMs > 0 && row.measuredMs === measuredMs(s, row.minuteStart),
    'minute outside checkpoint or wrong measuredMs',
  )
  valid(natural(row.observedMs) && row.observedMs <= row.measuredMs, 'observedMs')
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

function minuteRange(id: string) {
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
  return transact(db, BOTH_STORES, 'readwrite', (tx, receive) => {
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
