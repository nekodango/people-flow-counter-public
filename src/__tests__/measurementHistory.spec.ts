// @vitest-environment node
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  openMeasurementHistory,
  recoverInterruptedSessions,
  updateSession,
} from '@/storage/measurementHistory'
import { stubMeasurementLocks } from './testMeasurementLocks'
import type { HistorySessionV1 } from '@/types/measurementHistory'
import type { MinuteRow } from '@/types/minuteAggregation'

const minute = Date.UTC(2026, 5, 1, 12)
const session: HistorySessionV1 = {
  schemaVersion: 1,
  sessionId: 'a057cc4c-0516-4011-ae3a-7383cf36aa81',
  startedAt: minute + 35_000,
  endedAt: null,
  status: 'running',
  endReason: null,
  sourceKind: 'camera',
  timeZone: 'Asia/Tokyo',
  totalIn: 2,
  totalOut: 0,
  checkpointAt: minute + 120_000,
  revision: 1,
}
const id = session.sessionId
const first: MinuteRow = {
  sessionId: id,
  minuteStart: minute,
  in: 2,
  out: 0,
  measuredMs: 25_000,
  observedMs: 0,
}
const quiet: MinuteRow = {
  sessionId: id,
  minuteStart: minute + 60_000,
  in: 0,
  out: 0,
  measuredMs: 60_000,
  observedMs: 60_000,
}
const rows = [first, quiet]
const empty = { ...session, checkpointAt: session.startedAt, totalIn: 0, revision: 0 }
const completed: HistorySessionV1 = {
  ...session,
  status: 'completed',
  endReason: 'user-finish',
  endedAt: session.checkpointAt,
  revision: 2,
}
const interrupted: HistorySessionV1 = {
  ...completed,
  status: 'interrupted',
  endReason: 'page-hidden',
}
let db: IDBDatabase

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  db = await openMeasurementHistory()
})
afterEach(() => {
  db.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('measurement history', () => {
  it('opens v1 with the two key paths and a chronological session index', () => {
    expect(db.name).toBe('people-flow-counter')
    expect(db.version).toBe(1)
    expect(Array.from(db.objectStoreNames)).toEqual(['minutes', 'sessions'])
    const tx = db.transaction(['minutes', 'sessions'])
    expect(tx.objectStore('minutes').keyPath).toEqual(['sessionId', 'minuteStart'])
    const parents = tx.objectStore('sessions')
    expect(parents.keyPath).toBe('sessionId')
    expect(parents.index('startedAt').keyPath).toBe('startedAt')
  })

  it('creates an empty session, then restores ordered minutes including an observed zero after reopening', async () => {
    await createSession(db, empty)
    expect((await getSession(db, id))?.minutes).toEqual([])
    const savedAt = minute - 500 // The wall clock can go back without shortening the measurement.
    vi.spyOn(Date, 'now').mockReturnValue(savedAt)
    await updateSession(db, 0, session, [quiet, first])
    db.close()
    db = await openMeasurementHistory()
    expect(await getSession(db, id)).toEqual({
      session: { ...session, lastSavedAt: savedAt },
      minutes: rows,
    })
  })

  it('copies only history fields at submission, including when requests are still queued', async () => {
    const input = { ...session, note: 'synthetic note', trackingId: 12 }
    const row = { ...first, eventLog: ['synthetic event'] }
    const save = createSession(db, input, [row, quiet])
    input.timeZone = 'UTC'
    row.in = 3
    await save
    expect(await getSession(db, id)).toEqual({
      session: { ...session, lastSavedAt: expect.any(Number) },
      minutes: rows,
    })
  })

  it('updates one dirty minute by absolute value, without scanning or rewriting old minutes', async () => {
    await createSession(db, session, rows)
    const put = vi.spyOn(IDBObjectStore.prototype, 'put')
    const get = vi.spyOn(IDBObjectStore.prototype, 'get')
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll')
    const changed = { ...quiet, out: 2 }
    const next = { ...session, totalOut: 2, revision: 4 }
    await updateSession(db, 1, next, [changed])
    expect(put.mock.calls.map(([value]) => value)).toEqual([expect.objectContaining(next), changed])
    expect(get.mock.calls).toEqual([[[id, quiet.minuteStart]], [id]])
    expect(getAll).not.toHaveBeenCalled()
    await expect(updateSession(db, 1, next, [changed])).rejects.toThrow(/revision/)
    await updateSession(db, 4, { ...next, revision: 5 }, [changed])
    expect(await getSession(db, id)).toMatchObject({
      session: { totalOut: 2 },
      minutes: [first, changed],
    })
  })

  it('rejects duplicate create and stale or concurrent patches across connections', async () => {
    await createSession(db, session, rows)
    await expect(createSession(db, empty)).rejects.toMatchObject({ name: 'ConstraintError' })
    const other = await openMeasurementHistory()
    try {
      const next = { ...session, revision: 2, totalIn: 3 }
      const saved = updateSession(db, 1, next, [{ ...first, in: 3 }])
      const raced = updateSession(other, 1, { ...session, revision: 3 }, [])
      const results = await Promise.allSettled([saved, raced])
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
      await expect(updateSession(other, 2, session, [])).rejects.toThrow(/revision/)
      expect((await getSession(other, id))?.session).toMatchObject(next)
    } finally {
      other.close()
    }
  })

  it.each([completed, interrupted])(
    'preserves $status even if a later running write arrives',
    async (final) => {
      await createSession(db, session, rows)
      const end = updateSession(db, 1, final, [])
      const late = updateSession(db, 2, { ...session, revision: 3 }, [])
      await expect(late).rejects.toThrow(/finalized/)
      await end
      expect((await getSession(db, id))?.session).toMatchObject(final)
    },
  )

  it('can mark an unexpected close only at the saved checkpoint with its existing rows', async () => {
    await createSession(db, session, rows)
    const final: HistorySessionV1 = { ...interrupted, endReason: 'unexpected-close', endedAt: null }
    await expect(
      updateSession(db, 1, { ...final, checkpointAt: final.checkpointAt + 1 }, []),
    ).rejects.toThrow(/unexpected-close/)
    await expect(updateSession(db, 1, final, rows)).rejects.toThrow(/unexpected-close/)
    await updateSession(db, 1, final, [])
    expect(await getSession(db, id)).toMatchObject({ session: final, minutes: rows })
  })

  it('lists newest starts first and atomically deletes only the selected finished session', async () => {
    const later = {
      ...empty,
      sessionId: id + 'b',
      startedAt: minute + 300_000,
      checkpointAt: minute + 300_100,
    }
    const laterMinute = {
      ...quiet,
      sessionId: later.sessionId,
      minuteStart: later.startedAt,
      measuredMs: 100,
      observedMs: 0,
    }
    await createSession(db, later, [laterMinute])
    await createSession(db, completed, rows)
    expect((await listSessions(db)).map((s) => s.sessionId)).toEqual([later.sessionId, id])
    stubMeasurementLocks()
    await expect(deleteSession(later)).rejects.toThrow(/running/)
    await deleteSession(completed)
    expect(await getSession(db, id)).toBeNull() // Also rejects any orphan minute.
    await expect(updateSession(db, 2, { ...session, revision: 3 }, [])).rejects.toMatchObject({
      name: 'NotFoundError',
    })
    expect((await listSessions(db)).map((s) => s.sessionId)).toEqual([later.sessionId])
    expect((await getSession(db, later.sessionId))?.minutes).toEqual([laterMinute])
  })

  it('rolls back parent and earlier minute successes after a later request fails; retry commits once', async () => {
    await createSession(db, session, rows)
    const before = await getSession(db, id)
    const put = IDBObjectStore.prototype.put
    db.onerror = (event) => event.preventDefault()
    const succeeded: string[] = []
    const fault = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value,
    ) {
      // Substituting add for the last put produces a real asynchronous ConstraintError.
      const req = value.minuteStart === quiet.minuteStart ? this.add(value) : put.call(this, value)
      req.onsuccess = () => succeeded.push(this.name)
      return req
    })
    const changed = [
      { ...first, in: 3 },
      { ...quiet, out: 1 },
    ]
    const next = { ...session, totalIn: 3, totalOut: 1, revision: 2 }
    await expect(updateSession(db, 1, next, changed)).rejects.toMatchObject({
      name: 'ConstraintError',
    })
    expect(succeeded).toEqual(['sessions', 'minutes'])
    expect(await getSession(db, id)).toEqual(before)
    fault.mockRestore()
    await updateSession(db, 1, next, changed)
    expect(await getSession(db, id)).toMatchObject({ session: next, minutes: changed })
  })

  it('propagates quota failure during create and leaves neither parent nor minutes', async () => {
    const add = IDBObjectStore.prototype.add
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value,
    ) {
      if (this.name === 'minutes')
        throw new DOMException('Synthetic quota failure', 'QuotaExceededError')
      return add.call(this, value)
    })
    await expect(createSession(db, session, rows)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    })
    expect(await getSession(db, id)).toBeNull()
  })

  it.each([completed, interrupted])('holds the lock through commit for $status', async (record) => {
    await createSession(db, record, rows)
    const locks = stubMeasurementLocks()
    let lockedAtCommit = false
    const remove = IDBObjectStore.prototype.delete
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      this.transaction.addEventListener('complete', () => {
        lockedAtCommit = locks.held.has('people-flow-counter:measurement-history')
      })
      return remove.call(this, key)
    })
    await deleteSession(record)
    expect(locks.request).toHaveBeenCalledWith(
      'people-flow-counter:measurement-history',
      { mode: 'exclusive', ifAvailable: true },
      expect.any(Function),
    )
    expect(lockedAtCommit).toBe(true)
    expect(locks.held.size).toBe(0)
    expect(await getSession(db, id)).toBeNull()
  })

  it.each(['busy', 'unsupported'] as const)('does not even open the DB when %s', async (reason) => {
    const locks = stubMeasurementLocks()
    if (reason === 'busy') locks.held.add('people-flow-counter:measurement-history')
    else vi.stubGlobal('navigator', {})
    const open = vi.spyOn(indexedDB, 'open')
    await expect(deleteSession(completed)).rejects.toMatchObject({ reason })
    expect(open).not.toHaveBeenCalled()
  })

  it('rejects an explicit abort even after both delete requests succeed', async () => {
    await createSession(db, completed, rows)
    const locks = stubMeasurementLocks()
    let lockedAtAbort = false
    const remove = IDBObjectStore.prototype.delete
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      const request = remove.call(this, key)
      if (this.name === 'minutes') {
        this.transaction.addEventListener('abort', () => {
          lockedAtAbort = locks.held.size === 1
        })
        request.onsuccess = () => this.transaction.abort()
      }
      return request
    })
    await expect(deleteSession(completed)).rejects.toMatchObject({ name: 'AbortError' })
    expect(lockedAtAbort).toBe(true)
    expect(locks.held.size).toBe(0)
    expect(await getSession(db, id)).toMatchObject({ session: completed, minutes: rows })
  })

  it.each([
    { in: -1 },
    { out: 0.5 },
    { in: Number.MAX_SAFE_INTEGER + 1 },
    { out: NaN },
    { minuteStart: minute + 1 },
    { observedMs: -1 },
    { observedMs: 25_001 },
    { observedMs: 0.5 },
    { measuredMs: 60_001 },
    { measuredMs: 1 },
    { sessionId: 'other' },
  ])('rejects an invalid minute %j', async (patch) => {
    await expect(createSession(db, session, [{ ...first, ...patch }, quiet])).rejects.toMatchObject(
      { name: 'DataError' },
    )
    expect(await getSession(db, id)).toBeNull()
  })

  it('rejects duplicate minutes, missing zero-count minutes and mismatched totals', async () => {
    for (const invalid of [[first, quiet, quiet], [first], [first, { ...quiet, in: 1 }]]) {
      await expect(createSession(db, session, invalid)).rejects.toMatchObject({ name: 'DataError' })
    }
    await expect(
      createSession(db, { ...session, totalIn: Number.MAX_SAFE_INTEGER }, [
        { ...first, in: Number.MAX_SAFE_INTEGER },
        { ...quiet, in: 1 },
      ]),
    ).rejects.toThrow(/totals/)
    expect(await getSession(db, id)).toBeNull()
  })

  it('requires the old partial minute and every newly covered minute when advancing', async () => {
    const shortened = { ...session, checkpointAt: minute + 61_000 }
    await createSession(db, shortened, [first, { ...quiet, measuredMs: 1000, observedMs: 0 }])
    const next = { ...session, checkpointAt: minute + 120_001, revision: 2 }
    const last = { ...quiet, minuteStart: minute + 120_000, measuredMs: 1, observedMs: 0 }
    for (const missing of [[quiet], [last]]) {
      await expect(updateSession(db, 1, next, missing)).rejects.toThrow(/coverage/)
    }
    await updateSession(db, 1, next, [quiet, last])
    expect((await getSession(db, id))?.minutes).toEqual([first, quiet, last])
  })

  it.each([
    { schemaVersion: 2 },
    { sourceKind: 'other' },
    { timeZone: 'Not/AZone' },
    { timeZone: '+01:00' },
    { checkpointAt: session.startedAt - 1 },
    { revision: 1.5 },
    { totalOut: -1 },
    { status: 'running', endedAt: session.checkpointAt },
    { status: 'interrupted', endReason: 'user-finish' },
    { status: 'completed', endReason: 'source-ended', endedAt: session.checkpointAt - 1 },
  ])('rejects invalid session metadata %j', async (patch) => {
    await expect(
      createSession(db, { ...session, ...patch } as HistorySessionV1, rows),
    ).rejects.toMatchObject({ name: 'DataError' })
  })

  it.each([
    { startedAt: session.startedAt + 1 },
    { timeZone: 'UTC' },
    { sourceKind: 'demo' as const },
    { checkpointAt: session.checkpointAt - 1 },
  ])('rejects changes to identity or checkpoint regression %j', async (patch) => {
    await createSession(db, session, rows)
    await expect(
      updateSession(db, 1, { ...session, revision: 2, ...patch }, []),
    ).rejects.toMatchObject({ name: 'DataError' })
  })

  it.each(['missing zero', 'wrong totals', 'bad duration', 'out of interval'] as const)(
    'reports corrupt detail (%s) without filling gaps',
    async (fault) => {
      await createSession(db, session, rows)
      const tx = db.transaction(['minutes', 'sessions'], 'readwrite')
      const minutes = tx.objectStore('minutes')
      if (fault === 'missing zero') minutes.delete([id, quiet.minuteStart])
      if (fault === 'wrong totals') minutes.put({ ...first, in: first.in + 1 })
      if (fault === 'bad duration') minutes.put({ ...quiet, observedMs: 60_001 })
      if (fault === 'out of interval')
        minutes.put({ ...quiet, minuteStart: session.checkpointAt, measuredMs: 0, observedMs: 0 })
      await committed(tx)
      await expect(getSession(db, id)).rejects.toMatchObject({ name: 'DataError' })
    },
  )

  it('rejects orphan minutes on read and refuses to adopt them on create', async () => {
    const tx = db.transaction('minutes', 'readwrite')
    tx.objectStore('minutes').add(quiet)
    await committed(tx)
    await expect(getSession(db, id)).rejects.toThrow(/without a parent/)
    await expect(createSession(db, empty)).rejects.toThrow(/without a parent/)
    expect(await listSessions(db)).toEqual([])
  })

  it('preserves an unknown record schema when reading, updating or deleting', async () => {
    await createSession(db, completed, rows)
    const tx = db.transaction('sessions', 'readwrite')
    tx.objectStore('sessions').put({ ...completed, schemaVersion: 2, lastSavedAt: minute })
    await committed(tx)
    await expect(getSession(db, id)).rejects.toThrow(/unsupported session schema/)
    await expect(listSessions(db)).rejects.toThrow(/unsupported session schema/)
    await expect(updateSession(db, 2, { ...completed, revision: 3 }, [])).rejects.toThrow(
      /unsupported session schema/,
    )
    stubMeasurementLocks()
    await expect(deleteSession(completed)).rejects.toThrow(/unsupported session schema/)
  })

  it('surfaces an unindexed session in the overview', async () => {
    const tx = db.transaction('sessions', 'readwrite')
    tx.objectStore('sessions').add({ sessionId: id })
    await committed(tx)
    await expect(listSessions(db)).rejects.toThrow(/missing from startedAt index/)
  })

  it('rejects unavailable or denied IndexedDB access', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError')
    })
    await expect(openMeasurementHistory()).rejects.toMatchObject({ name: 'SecurityError' })
    vi.stubGlobal('indexedDB', undefined)
    await expect(openMeasurementHistory()).rejects.toMatchObject({ name: 'NotSupportedError' })
  })

  it('releases the connection on versionchange and refuses to downgrade a newer DB', async () => {
    const upgrade = indexedDB.open('people-flow-counter', 2)
    await new Promise<void>((resolve, reject) => {
      upgrade.onsuccess = () => {
        upgrade.result.close()
        resolve()
      }
      upgrade.onerror = () => reject(upgrade.error)
    })
    await expect(openMeasurementHistory()).rejects.toMatchObject({ name: 'VersionError' })
  })
})

describe('interrupted measurement history recovery', () => {
  beforeEach(() => {
    stubMeasurementLocks()
  })

  it('commits only the parent and reads the same checkpoint and minutes after reopening and repeating recovery', async () => {
    const savedRows = [{ ...first, out: 3 }, quiet]
    const running = { ...session, totalOut: 3 }
    await createSession(db, running, savedRows)
    const put = vi.spyOn(IDBObjectStore.prototype, 'put')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(minute + 900_000)
    await recoverInterruptedSessions()
    db.close()
    db = await openMeasurementHistory()
    const expected = {
      session: {
        ...running,
        status: 'interrupted',
        endReason: 'unexpected-close',
        endedAt: null,
        revision: running.revision + 1,
        lastSavedAt: clock(),
      },
      minutes: savedRows,
    }
    expect(await getSession(db, id)).toEqual(expected)
    clock.mockReturnValue(minute + 950_000)
    await recoverInterruptedSessions()
    expect(await getSession(db, id)).toEqual(expected)
    expect(put).toHaveBeenCalledExactlyOnceWith(expected.session)
  })

  it.each([completed, interrupted])(
    'leaves a previously $status session untouched',
    async (final) => {
      await createSession(db, final, rows)
      const before = await getSession(db, id)
      const put = vi.spyOn(IDBObjectStore.prototype, 'put')
      await recoverInterruptedSessions()
      expect(put).not.toHaveBeenCalled()
      expect(await getSession(db, id)).toEqual(before)
    },
  )

  it.each(['missing zero minute', 'wrong total', 'invalid observed time'])(
    'isolates invalid parents and %s while recovering other running sessions',
    async (fault) => {
      await createSession(db, session, rows)
      for (const sessionId of ['a-valid', 'z-valid'])
        await createSession(db, { ...empty, sessionId })
      const tx = db.transaction(['sessions', 'minutes'], 'readwrite')
      tx.objectStore('sessions').add({ sessionId: 'unindexed' })
      tx.objectStore('sessions').add({
        ...empty,
        sessionId: 'invalid-end',
        endReason: 'page-hidden',
        lastSavedAt: minute,
      })
      const minutes = tx.objectStore('minutes')
      if (fault === 'missing zero minute') minutes.delete([id, quiet.minuteStart])
      if (fault === 'wrong total') minutes.put({ ...first, out: 1 })
      if (fault === 'invalid observed time') minutes.put({ ...quiet, observedMs: -1 })
      await committed(tx)
      const report = vi.spyOn(console, 'error').mockImplementation(() => {})
      const put = vi.spyOn(IDBObjectStore.prototype, 'put')
      await recoverInterruptedSessions()
      expect(put.mock.calls.map(([parent]) => parent.sessionId)).toEqual(['a-valid', 'z-valid'])
      for (const sessionId of [id, 'unindexed', 'invalid-end']) {
        expect(report).toHaveBeenCalledWith(
          expect.any(String),
          sessionId,
          expect.objectContaining({ name: 'DataError' }),
        )
      }
      await expect(getSession(db, id)).rejects.toMatchObject({ name: 'DataError' })
      for (const sessionId of ['a-valid', 'z-valid']) {
        expect(await getSession(db, sessionId)).toMatchObject({
          session: { status: 'interrupted', revision: 1 },
          minutes: [],
        })
      }
    },
  )

  it('keeps the lock through a write abort, preserves the old checkpoint and continues with the next parent', async () => {
    const locks = stubMeasurementLocks()
    await createSession(db, session, rows)
    await createSession(db, { ...empty, sessionId: 'z-next' })
    const before = await getSession(db, id)
    const original = IDBObjectStore.prototype.put
    let lockedAtAbort = false
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
      this: IDBObjectStore,
      value,
    ) {
      const req = original.call(this, value)
      req.onsuccess = () => this.transaction.abort()
      this.transaction.addEventListener('abort', () => {
        lockedAtAbort = locks.held.has('people-flow-counter:measurement-history')
      })
      return req
    })
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    await recoverInterruptedSessions()
    expect(lockedAtAbort).toBe(true)
    expect(locks.held.size).toBe(0)
    expect(report).toHaveBeenCalledWith(
      expect.any(String),
      id,
      expect.objectContaining({ name: 'AbortError' }),
    )
    expect(await getSession(db, id)).toEqual(before)
    expect((await getSession(db, 'z-next'))?.session.status).toBe('interrupted')
  })

  it('rejects a stale recovery revision when a newer checkpoint was committed after the scan', async () => {
    await createSession(db, session, rows)
    const next = { ...session, totalOut: 1, revision: 2 }
    const changed = { ...first, out: 1 }
    const original = IDBObjectStore.prototype.getAll
    let write: Promise<void> | undefined
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementationOnce(function (
      this: IDBObjectStore,
    ) {
      const request = original.call(this)
      request.addEventListener('success', () => {
        write = updateSession(db, session.revision, next, [changed])
      })
      return request
    })
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    await recoverInterruptedSessions()
    await write
    expect(report).toHaveBeenCalledWith(
      expect.any(String),
      id,
      expect.objectContaining({ name: 'InvalidStateError' }),
    )
    expect(await getSession(db, id)).toMatchObject({ session: next, minutes: [changed, quiet] })
  })
})
