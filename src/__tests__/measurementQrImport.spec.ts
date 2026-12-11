// @vitest-environment node
import {
  IDBDatabase as FakeDatabase,
  IDBFactory,
  IDBKeyRange,
  IDBObjectStore,
} from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { maxQrJsonBytes, unpackMeasurementQr } from '@/domain/measurementQrPayload'
import { qrHistory } from '@/presentation/measurementQrFixture'
import {
  migrateQrImportStorage,
  openExistingQrDatabase,
  transact,
} from '@/storage/measurementDatabase'
import {
  createSession,
  deleteSession,
  getSession,
  listSessions,
  openMeasurementHistory,
  QrSessionConflict,
  recoverInterruptedSessions,
} from '@/storage/measurementHistory'
import {
  deleteQrImport,
  getQrImport,
  listQrImports,
  lookupQrImport,
  saveQrImport,
} from '@/storage/measurementQrImport'
import type { MeasurementIntervalMinutes } from '@/types/measurementIntervalAggregation'
import { stubMeasurementLocks } from './testMeasurementLocks'

const history = qrHistory(1)
const id = history.session.sessionId
const receivedAt = Date.UTC(2027, 0, 1)
function transfer(width: MeasurementIntervalMinutes = 1, source = history) {
  return { ...aggregateMeasurementIntervals(source, width), formatVersion: 1 as const }
}
const connections: IDBDatabase[] = []
async function connect() {
  const db = await openMeasurementHistory()
  connections.push(db)
  return db
}
function rawOpen(version: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('people-flow-counter', version)
    request.onupgradeneeded = () => upgrade?.(request.result)
    request.onsuccess = () => {
      connections.push(request.result)
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  })
}
let locks: ReturnType<typeof stubMeasurementLocks>
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  locks = stubMeasurementLocks()
})
afterEach(() => {
  connections.splice(0).forEach((db) => db.close())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('explicit IndexedDB migration', () => {
  it('leaves the DB absent on first view and at v1 through startup recovery, measurement and QR queries', async () => {
    const viewer = await openMeasurementHistory('existing')
    expect(viewer).toBeNull()
    expect(await lookupQrImport(viewer, id)).toEqual({ status: 'available' })
    expect(await listQrImports(viewer)).toEqual([])
    expect(await getQrImport(viewer, id)).toBeNull()
    expect(await indexedDB.databases()).toEqual([])
    await recoverInterruptedSessions()
    const db = await connect()
    await createSession(db, history.session, history.minutes)
    expect(await lookupQrImport(db, id)).toEqual({ status: 'local-session' })
    await expect(saveQrImport(db, transfer(), receivedAt)).rejects.toMatchObject({
      name: 'VersionError',
    })
    expect(await indexedDB.databases()).toEqual([{ name: db.name, version: 1 }])
  })

  it('adds only the QR stores and preserves every original field, key and index', async () => {
    const old = await connect()
    await createSession(old, history.session, history.minutes)
    const original = await getSession(old, id)
    const changed = vi.fn<() => void>()
    old.addEventListener('versionchange', changed)
    await migrateQrImportStorage()
    expect(changed).toHaveBeenCalledOnce()
    const db = await connect()
    expect(db.version).toBe(2)
    const tx = db.transaction(Array.from(db.objectStoreNames))
    expect(tx.objectStore('minutes').keyPath).toEqual(['sessionId', 'minuteStart'])
    expect(tx.objectStore('sessions').keyPath).toBe('sessionId')
    expect(tx.objectStore('sessions').index('startedAt').keyPath).toBe('startedAt')
    expect(tx.objectStore('qrImports').index('savedAt').unique).toBe(false)
    expect(tx.objectStore('qrImportDetails').keyPath).toBe('sessionId')
    await expect(rawOpen(1)).rejects.toMatchObject({ name: 'VersionError' })
    expect(await getSession(db, id)).toStrictEqual(original)
  })

  it('recovers a migrated running session and deletes only its local records', async () => {
    const old = await connect()
    const running = {
      ...history.session,
      status: 'running',
      endedAt: null,
      endReason: null,
    } as const
    await createSession(old, running, history.minutes)
    old.close()
    await migrateQrImportStorage()

    const writer = await connect()
    const qr = { ...transfer(), sessionId: 'separate-qr' }
    expect((await saveQrImport(writer, qr, receivedAt)).status).toBe('saved')
    writer.close()
    await recoverInterruptedSessions()

    const viewer = await openMeasurementHistory('existing')
    if (!viewer) throw new Error('Missing migrated database')
    connections.push(viewer)
    const [recovered] = await listSessions(viewer)
    expect(recovered).toMatchObject({
      sessionId: id,
      revision: running.revision + 1,
      status: 'interrupted',
      endReason: 'unexpected-close',
      endedAt: null,
      checkpointAt: running.checkpointAt,
    })
    expect((await getSession(viewer, id))?.minutes).toStrictEqual(history.minutes)
    await deleteSession(recovered!)
    expect(await getSession(viewer, id)).toBeNull()
    expect((await getQrImport(viewer, qr.sessionId))?.transfer).toStrictEqual(qr)
  })

  it.each(['busy', 'unsupported'])('never requests an upgrade with %s lock', async (reason) => {
    if (reason === 'busy') locks.held.add('people-flow-counter:measurement-history')
    else vi.stubGlobal('navigator', {})
    const open = vi.spyOn(indexedDB, 'open')
    await expect(migrateQrImportStorage()).rejects.toMatchObject({
      name: reason === 'busy' ? 'BlockedError' : 'NotSupportedError',
    })
    expect(open).not.toHaveBeenCalled()
  })

  it('refuses an upgrade delivered at the deadline before the timer callback runs', async () => {
    const db = await connect()
    await createSession(db, history.session, history.minutes)
    const original = await getSession(db, id)
    db.close()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const pending = migrateQrImportStorage()
    clock.mockReturnValue(5000)
    await expect(pending).rejects.toMatchObject({ name: 'BlockedError' })
    const retained = await connect()
    expect(retained.version).toBe(1)
    expect(await getSession(retained, id)).toEqual(original)
    expect(locks.held.size).toBe(0)
  })

  it('closes a late successful existing-only connection', async () => {
    const old = await connect()
    old.close()
    const open = vi.spyOn(indexedDB, 'open')
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const pending = openExistingQrDatabase()
    clock.mockReturnValue(5001)
    await expect(pending).rejects.toMatchObject({ name: 'BlockedError' })
    const late = open.mock.results[0]!.value.result as IDBDatabase
    expect(() => late.transaction('sessions')).toThrow(
      expect.objectContaining({ name: 'InvalidStateError' }),
    )
  })

  it('admits just one concurrent migration under the measurement lock', async () => {
    const old = await connect()
    old.close()
    const open = vi.spyOn(indexedDB, 'open')
    const first = migrateQrImportStorage()
    await expect(migrateQrImportStorage()).rejects.toMatchObject({ name: 'BlockedError' })
    await first
    expect(open).toHaveBeenCalledTimes(1)
    expect((await connect()).version).toBe(2)
  })

  it('releases the lock and aborts a queued upgrade even if no blocked event arrives', async () => {
    const old = await connect()
    old.onversionchange = null
    // Queue a real upgrade behind an older blocked request. The second request receives no events.
    const first = indexedDB.open(old.name, 2)
    first.onupgradeneeded = () => first.transaction!.abort()
    await new Promise<void>((resolve) => {
      first.onblocked = () => resolve()
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const outcome = migrateQrImportStorage().catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(5000)
      expect(await outcome).toMatchObject({ name: 'BlockedError' })
      expect(locks.held.size).toBe(0)
    } finally {
      vi.useRealTimers()
      old.close()
    }
    expect((await connect()).version).toBe(1)
  })

  it('aborts a late upgrade after reporting blocked', async () => {
    const db = await connect()
    db.onversionchange = null
    await expect(migrateQrImportStorage()).rejects.toMatchObject({ name: 'BlockedError' })
    db.close()
    // This open queues behind the blocked request.
    expect((await connect()).version).toBe(1)
    await migrateQrImportStorage()
    expect((await connect()).version).toBe(2)
  })

  it('rolls back a failure after the first new store has been created', async () => {
    const old = await connect()
    await createSession(old, history.session, history.minutes)
    const original = await getSession(old, id)
    old.close()
    const create = FakeDatabase.prototype.createObjectStore
    vi.spyOn(FakeDatabase.prototype, 'createObjectStore').mockImplementation(function (
      this: IDBDatabase,
      name,
      options,
    ) {
      if (name === 'qrImportDetails') throw new DOMException('No space', 'QuotaExceededError')
      return create.call(this, name, options)
    })
    await expect(migrateQrImportStorage()).rejects.toMatchObject({ name: 'QuotaExceededError' })
    const retained = await connect()
    expect(retained.version).toBe(1)
    expect(Array.from(retained.objectStoreNames)).toEqual(['minutes', 'sessions'])
    expect(await getSession(retained, id)).toStrictEqual(original)
  })
  it('aborts malformed v1 without repairing it and refuses an unknown upper DB', async () => {
    const old = await rawOpen(1, (db) => {
      db.createObjectStore('minutes', { keyPath: 'bad' })
      db.createObjectStore('sessions', { keyPath: 'sessionId' }).createIndex(
        'startedAt',
        'startedAt',
      )
    })
    old.close()
    await expect(migrateQrImportStorage()).rejects.toMatchObject({ name: 'DataError' })
    const retained = await rawOpen(1)
    expect(Array.from(retained.objectStoreNames)).toEqual(['minutes', 'sessions'])
    expect(retained.transaction('minutes').objectStore('minutes').keyPath).toBe('bad')
    retained.close()
    const future = await rawOpen(3)
    future.close()
    await expect(openMeasurementHistory('existing')).rejects.toMatchObject({ name: 'VersionError' })
    await expect(migrateQrImportStorage()).rejects.toMatchObject({ name: 'VersionError' })
    expect((await indexedDB.databases())[0]?.version).toBe(3)
  })
})

describe('QR import storage', () => {
  let db: IDBDatabase
  beforeEach(async () => {
    await migrateQrImportStorage()
    db = await connect()
  })
  async function saved(data = transfer()) {
    const result = await saveQrImport(db, data, receivedAt)
    if (result.status !== 'saved') throw Error('Expected new import')
    return result.header
  }

  it.each([1, 5, 15, 60] as const)(
    'round-trips only the allowed fields in original order at %i minutes',
    async (width) => {
      const data = transfer(width)
      const rich = {
        ...data,
        sourceKind: 'demo',
        intervals: data.intervals.map((r) => ({ ...r, frameHash: 'secret' })),
      }
      const header = await saved(rich)
      db.close()
      db = await connect()
      const { intervals, ...fields } = data
      expect(header).toStrictEqual({
        ...fields,
        receivedAt,
        savedAt: expect.any(Number),
        entryId: expect.any(String),
        recordSchemaVersion: 1,
        originKind: 'qr-import',
        intervalCount: intervals.length,
      })
      expect(await getQrImport(db, id)).toStrictEqual({ header, transfer: data })
      expect(await saveQrImport(db, data, 0)).toStrictEqual({ status: 'already-saved', header })
      expect(await listQrImports(db)).toStrictEqual([header])
      expect(await getSession(db, id)).toBeNull()
    },
  )
  it.each([
    ['America/New_York', '2024-03-10T06:59:30.123Z'],
    ['America/New_York', '2024-11-03T05:59:30.123Z'],
    ['Africa/Monrovia', '1972-01-07T00:44:45.123Z'],
    ['Asia/Tokyo', '2026-06-01T14:59:30.123Z'],
  ])('preserves partial ranges and offset transitions in %s at %s', async (zone, start) => {
    const src = qrHistory(2 / 60, start, zone)
    const data = transfer(60, src)
    await saved(data)
    expect((await getQrImport(db, id))?.transfer).toStrictEqual(data)
    expect((await saveQrImport(db, transfer(1, src), receivedAt)).status).toBe(
      'different-granularity',
    )
  })

  it.each([1, 60] as const)(
    'compares common headers, coarse totals and revisions when %i minutes arrived first',
    async (width) => {
      const data = transfer(width),
        other = transfer(width === 1 ? 60 : 1)
      const header = await saved(data)
      expect((await saveQrImport(db, other, 0)).status).toBe('different-granularity')
      expect(
        (await saveQrImport(db, { ...other, revision: 0, totalOut: other.totalOut }, 0)).status,
      ).toBe('different-revision')
      for (const different of [other, data]) {
        const intervals = different.intervals.map((r, i) =>
          i === 0 ? { ...r, observedMs: r.observedMs === 0 ? 1 : 0 } : r,
        )
        expect((await saveQrImport(db, { ...different, intervals }, 0)).status).toBe(
          'content-conflict',
        )
      }
      expect((await saveQrImport(db, { ...other, timeZone: 'UTC', revision: 0 }, 0)).status).toBe(
        'content-conflict',
      )
      expect(await getQrImport(db, id)).toStrictEqual({ header, transfer: data })
    },
  )

  it('serializes two concurrent imports and keeps a single parent/detail pair', async () => {
    const other = await connect()
    const outcomes = await Promise.all(
      [db, other].map((c) => saveQrImport(c, transfer(), receivedAt)),
    )
    expect(outcomes.map((x) => x.status)).toEqual(['saved', 'already-saved'])
    expect(await listQrImports(other)).toHaveLength(1)
    expect((await lookupQrImport(other, id)).status).toBe('qr-import')
  })
  it('commits a concurrent QR import before the local create', async () => {
    const other = await connect()
    const [qr, local] = await Promise.allSettled([
      saveQrImport(db, transfer(), receivedAt),
      createSession(other, history.session, history.minutes),
    ])
    expect(qr).toMatchObject({ status: 'fulfilled', value: { status: 'saved' } })
    expect(local).toMatchObject({ status: 'rejected', reason: expect.any(QrSessionConflict) })
    expect(await getSession(other, id)).toBeNull()
  })
  it('commits a concurrent local create before the QR import', async () => {
    const other = await connect()
    const [, qr] = await Promise.all([
      createSession(other, history.session, history.minutes),
      saveQrImport(db, transfer(), receivedAt),
    ])
    expect(qr.status).toBe('local-session')
    expect(await getQrImport(db, id)).toBeNull()
    expect((await getSession(other, id))?.minutes).toStrictEqual(history.minutes)
  })
  it('serializes delete then save and refuses stale confirmations', async () => {
    const old = await saved()
    const other = await connect()
    const [removed, registered] = await Promise.all([
      deleteQrImport(db, old),
      saveQrImport(other, transfer(), receivedAt),
    ])
    expect([removed, registered.status]).toEqual(['deleted', 'saved'])
    expect(await deleteQrImport(other, old)).toBe('changed')
    const current = await getQrImport(db, id)
    expect(current?.header.entryId).not.toBe(old.entryId)
    expect(current?.transfer).toStrictEqual(transfer())
    expect(await deleteQrImport(db, { ...current!.header, revision: -1 })).toBe('changed')
  })
  it('serializes duplicate save then delete across connections', async () => {
    const old = await saved()
    const other = await connect()
    const [duplicate, removed] = await Promise.all([
      saveQrImport(other, transfer(), receivedAt),
      deleteQrImport(db, old),
    ])
    expect([duplicate.status, removed]).toEqual(['already-saved', 'deleted'])
    expect(await getQrImport(db, id)).toBeNull()
    expect(await deleteQrImport(db, old)).toBe('missing')
  })
  it.each(['quota', 'abort'])(
    'rolls back both adds and permits a manual retry after %s',
    async (mode) => {
      const add = IDBObjectStore.prototype.add
      const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
        this: IDBObjectStore,
        value,
      ) {
        if (this.name === 'qrImportDetails' && mode === 'quota')
          throw new DOMException('quota', 'QuotaExceededError')
        const req = add.call(this, value)
        if (this.name === 'qrImportDetails') req.onsuccess = () => this.transaction.abort()
        return req
      })
      await expect(saveQrImport(db, transfer(), receivedAt)).rejects.toMatchObject({
        name: mode === 'quota' ? 'QuotaExceededError' : 'AbortError',
      })
      expect(await getQrImport(db, id)).toBeNull()
      spy.mockRestore()
      await saved()
    },
  )
  it('rolls back a partial delete', async () => {
    const header = await saved()
    const del = IDBObjectStore.prototype.delete
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      if (this.name === 'qrImportDetails') throw new DOMException('quota', 'QuotaExceededError')
      return del.call(this, key)
    })
    await expect(deleteQrImport(db, header)).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(await getQrImport(db, id)).toStrictEqual({ header, transfer: transfer() })
  })
  it.each(['minutes', 'qrImports', 'qrImportDetails'])('rejects orphaned %s', async (name) => {
    await transact(db, [name], 'readwrite', (tx) => {
      tx.objectStore(name).add({ sessionId: id, minuteStart: 0 })
    })
    await expect(saveQrImport(db, transfer(), receivedAt)).rejects.toMatchObject({
      name: 'DataError',
    })
    await expect(lookupQrImport(db, id)).rejects.toMatchObject({ name: 'DataError' })
  })
  it.each(['qrImports', 'qrImportDetails'])(
    'reserves an orphan key in %s against local creation',
    async (name) => {
      await transact(db, [name], 'readwrite', (tx) => {
        tx.objectStore(name).add({ sessionId: id })
      })
      await expect(getQrImport(db, id)).rejects.toMatchObject({ name: 'DataError' })
      await expect(createSession(db, history.session, history.minutes)).rejects.toBeInstanceOf(
        QrSessionConflict,
      )
    },
  )

  it.each([
    { recordSchemaVersion: 2 },
    { formatVersion: 3 },
    { entryId: 'different' },
    { savedAt: undefined },
    { intervalCount: 0 },
  ])('preserves an invalid stored header %j', async (patch) => {
    const name =
      'recordSchemaVersion' in patch || 'formatVersion' in patch ? 'VersionError' : 'DataError'
    const h = await saved()
    await transact(db, ['qrImports'], 'readwrite', (tx) => {
      tx.objectStore('qrImports').put({ ...h, ...patch })
    })
    await expect(saveQrImport(db, transfer(), receivedAt)).rejects.toMatchObject({ name })
    await expect(getQrImport(db, id)).rejects.toMatchObject({ name })
    await expect(deleteQrImport(db, h)).rejects.toMatchObject({ name })
    await expect(listQrImports(db)).rejects.toMatchObject({ name })
  })
  it.each([
    { recordSchemaVersion: 2 },
    { entryId: crypto.randomUUID() },
    { intervals: [] },
    { intervals: transfer().intervals.map((r) => ({ ...r, utcOffset: '+99:00' })) },
  ])('rejects corrupt detail or unsupported detail schema without deleting it', async (patch) => {
    const header = await saved()
    const corrupt = {
      sessionId: id,
      entryId: header.entryId,
      recordSchemaVersion: 1,
      intervals: transfer().intervals,
      ...patch,
    }
    await transact(db, ['qrImportDetails'], 'readwrite', (tx) => {
      tx.objectStore('qrImportDetails').put(corrupt)
    })
    const name = 'recordSchemaVersion' in patch ? 'VersionError' : 'DataError'
    await expect(deleteQrImport(db, header)).rejects.toMatchObject({ name })
    await expect(saveQrImport(db, transfer(), 0)).rejects.toMatchObject({ name })
    const retained = await transact(db, ['qrImportDetails'], 'readonly', (tx, receive, result) =>
      receive(tx.objectStore('qrImportDetails').get(id), result),
    )
    expect(retained).toStrictEqual(corrupt)
  })
  it('rejects malformed input before starting a write', async () => {
    const data = transfer(),
      row = data.intervals[0]!
    const tx = vi.spyOn(db, 'transaction')
    for (const patch of [
      { formatVersion: 2 },
      { intervalMinutes: 7 },
      { totalIn: 0 },
      { revision: 1.5 },
      { timeZone: '+01' },
      { status: 'running' },
      { endedAt: null },
      { intervals: [] },
      { intervals: [...data.intervals].reverse() },
      ...[
        { startUtcMs: 0 },
        { endUtcMs: 0 },
        { localStart: '' },
        { utcOffset: '?' },
        { observedMs: -1 },
        { measuredMs: 0 },
        { in: -1 },
      ].map((p) => ({ intervals: [{ ...row, ...p }, ...data.intervals.slice(1)] })),
    ]) {
      await expect(
        saveQrImport(db, { ...data, ...patch } as typeof data, receivedAt),
      ).rejects.toMatchObject({ name: 'formatVersion' in patch ? 'VersionError' : 'DataError' })
    }
    expect(tx).not.toHaveBeenCalled()
  })
  it('preserves separate IDs including whitespace and zero-length interrupted results', async () => {
    const data = {
      ...transfer(1, qrHistory(0)),
      status: 'interrupted' as const,
      endReason: 'unexpected-close' as const,
      endedAt: null,
    }
    await saved({ ...data, sessionId: ' a ' })
    await saved({ ...data, sessionId: 'a' })
    expect((await getQrImport(db, ' a '))?.transfer).toStrictEqual({ ...data, sessionId: ' a ' })
    expect(await listQrImports(db)).toHaveLength(2)
  })
  it('restores maximum safe counts, revision and zero observation', async () => {
    const data = transfer(1, qrHistory(1 / 3600))
    const max = Number.MAX_SAFE_INTEGER
    const extreme = {
      ...data,
      totalIn: max,
      totalOut: max,
      revision: max,
      intervals: [{ ...data.intervals[0]!, in: max, out: max, observedMs: 0 }],
    }
    await saved(extreme)
    expect((await getQrImport(db, id))?.transfer).toStrictEqual(extreme)
  })
  it('round-trips, compares and atomically deletes a minute payload near the 4 MiB wire limit', async () => {
    const count = 149000
    const duration = count * 60000
    const tuple = '[60000,30000,1,2,"+00:00"]'
    const rows = Array<string>(count).fill(tuple).join(',')
    const wire = `[1,"large",1,1,"UTC",0,${duration},${duration},"completed","user-finish",${count},${count * 2},[${rows}]]`
    expect(wire.length).toBeGreaterThan(0.95 * maxQrJsonBytes)
    expect(wire.length).toBeLessThanOrEqual(maxQrJsonBytes)
    const data = unpackMeasurementQr(wire)
    const header = await saved(data)
    const restored = await getQrImport(db, data.sessionId)
    expect(restored?.transfer.intervals).toHaveLength(count)
    expect(restored?.transfer.intervals[count - 1]).toStrictEqual(data.intervals[count - 1])
    expect((await saveQrImport(db, data, 0)).status).toBe('already-saved')
    expect(await deleteQrImport(db, header)).toBe('deleted')
    // A one-sided deletion would be reported as corruption by the fresh reader.
    expect(await getQrImport(await connect(), data.sessionId)).toBeNull()
  }, 30000)
  it('round-trips a 24-hour minute transfer and pages headers without fetching details', async () => {
    const data = transfer(1, qrHistory(24))
    expect(data.intervals).toHaveLength(1441)
    await saved(data)
    expect((await getQrImport(db, id))?.transfer).toStrictEqual(data)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    await saved({ ...data, sessionId: 'later' })
    const get = vi.spyOn(IDBObjectStore.prototype, 'get')
    expect((await listQrImports(db, 1, 1)).map((h) => h.sessionId)).toEqual([id])
    expect(get).not.toHaveBeenCalled()
  })
})
