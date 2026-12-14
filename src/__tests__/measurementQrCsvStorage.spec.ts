// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'
import { readSingleQrCsv, singleCsvLimits } from '@/storage/measurementQrCsv'
import * as database from '@/storage/measurementDatabase'
import * as imports from '@/storage/measurementQrImport'
import { stubMeasurementLocks } from './testMeasurementLocks'

let db: IDBDatabase
const signal = new AbortController().signal
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  stubMeasurementLocks()
  await database.migrateQrImportStorage()
  db = await database.openMeasurementHistory()
})
afterEach(() => {
  db.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function fixture(count = 1) {
  const history = qrHistory(count / 60, '2026-12-08T00:00:00Z')
  const transfer = { ...aggregateMeasurementIntervals(history, 1), formatVersion: 1 as const }
  const result = await imports.saveQrImport(db, transfer, 123)
  if (result.status !== 'saved') throw new Error('fixture')
  return { header: result.header, transfer }
}

it.each([1, 59, 60, 61, 241, 1441])('exports all %i intervals and one summary', async (count) => {
  const { header, transfer } = await fixture(count)
  const before = await imports.getQrImport(db, header.sessionId)
  const summary = await readSingleQrCsv('sessions', header, signal)
  expect(summary.rows).toBe(1)
  expect(summary.zeroIntervalRecords).toEqual([])
  const intervals = readSingleQrCsv('intervals', header, signal)
  expect((await intervals).rows).toBe(count)
  expect((await imports.getQrImport(db, header.sessionId))?.transfer).toEqual(transfer)
  expect(await imports.getQrImport(db, header.sessionId)).toEqual(before)
})

for (const format of ['sessions', 'intervals'] as const) {
  it.each(['before', 'after'])(
    'rejects a new entry with identical content (%s full read, ' + format + ')',
    async (when) => {
      const { header, transfer } = await fixture()
      const replace = async () => {
        await imports.deleteQrImport(db, header)
        expect((await imports.saveQrImport(db, transfer, header.receivedAt)).status).toBe('saved')
      }
      if (when === 'before') await replace()
      else {
        const read = imports.getQrImport
        vi.spyOn(imports, 'getQrImport').mockImplementationOnce(async (...args) => {
          const saved = await read(...args)
          await replace()
          return saved
        })
      }
      await expect(readSingleQrCsv(format, header, signal)).rejects.toMatchObject({
        code: 'selection-changed',
      })
    },
  )

  it.each([
    'missing child',
    'missing parent',
    'bad totals',
    'corrupt child',
    'missing both',
    'new timestamp',
  ])('fails closed on %s (' + format + ')', async (change) => {
    const { header, transfer } = await fixture()
    const id = header.sessionId
    await database.transact(db, ['qrImports', 'qrImportDetails'], 'readwrite', (tx) => {
      if (change === 'missing child' || change === 'missing both')
        tx.objectStore('qrImportDetails').delete(id)
      if (change === 'missing parent' || change === 'missing both')
        tx.objectStore('qrImports').delete(id)
      if (change === 'corrupt child')
        tx.objectStore('qrImportDetails').put({
          recordSchemaVersion: 1,
          sessionId: id,
          entryId: header.entryId,
          intervals: [{ ...transfer.intervals[0], observedMs: -1 }],
        })
      if (change === 'bad totals')
        tx.objectStore('qrImports').put({ ...header, totalIn: transfer.totalIn + 1 })
      if (change === 'new timestamp')
        tx.objectStore('qrImports').put({ ...header, receivedAt: 321 })
    })
    await expect(readSingleQrCsv(format, header, signal)).rejects.toThrow(Error)
  })
  it('checks input before full read and counts exact bytes (' + format + ')', async () => {
    const { header } = await fixture(2)
    const read = vi.spyOn(imports, 'getQrImport')
    await expect(
      readSingleQrCsv(format, { ...header, intervalCount: 50_001 }, signal),
    ).rejects.toMatchObject({ code: 'row-limit' })
    await expect(
      readSingleQrCsv(format, header, signal, { ...singleCsvLimits, maxIntervals: 1 }),
    ).rejects.toMatchObject({ code: 'row-limit' })
    expect(read).not.toHaveBeenCalled()
    const { bytes } = await readSingleQrCsv(format, header, signal, {
      ...singleCsvLimits,
      maxIntervals: 2,
    })
    for (const maxBytes of [bytes, bytes + 1])
      expect(
        (await readSingleQrCsv(format, header, signal, { maxBytes, maxIntervals: 3 })).bytes,
      ).toBe(bytes)
    await expect(
      readSingleQrCsv(format, header, signal, { maxBytes: bytes - 1, maxIntervals: 2 }),
    ).rejects.toMatchObject({ code: 'byte-limit' })
  })
}

it.each([1, 2, 3])(
  'leaves an absent or incompatible database untouched (version %i)',
  async (version) => {
    const { header } = await fixture()
    vi.stubGlobal('indexedDB', new IDBFactory())
    if (version)
      await new Promise<void>((resolve) => {
        const req = indexedDB.open('people-flow-counter', version)
        req.onsuccess = () => {
          req.result.close()
          resolve()
        }
      })
    const before = await indexedDB.databases()
    await expect(readSingleQrCsv('sessions', header, signal)).rejects.toThrow(Error)
    expect(await indexedDB.databases()).toEqual(before)
  },
)

it.each(['denied', 'abort', 'versionchange', 'cancel'])('discards output on %s', async (reason) => {
  const { header } = await fixture()
  const task = new AbortController()
  const open = database.openExistingQrDatabase
  vi.spyOn(database, 'openExistingQrDatabase').mockImplementationOnce(async () => {
    if (reason === 'denied') throw new DOMException('', 'SecurityError')
    const conn = (await open())!
    const transaction = conn.transaction.bind(conn)
    vi.spyOn(conn, 'transaction').mockImplementation((stores, mode, options) => {
      const tx = transaction(stores, mode, options)
      if (Array.isArray(stores) && stores.length === 1) {
        if (reason === 'abort') queueMicrotask(() => tx.abort())
        if (reason === 'cancel') task.abort()
        if (reason === 'versionchange') conn.dispatchEvent(new Event('versionchange'))
      }
      return tx
    })
    return conn
  })
  await expect(readSingleQrCsv('sessions', header, task.signal)).rejects.toThrow(Error)
  expect((await imports.getQrImport(db, header.sessionId))?.header).toEqual(header)
})

it('accepts 50,000 real intervals and rejects an oversized file at the actual byte cap', async () => {
  const { header, transfer } = await fixture(50_000)
  const result = await readSingleQrCsv('intervals', header, signal)
  expect(result.rows).toBe(singleCsvLimits.maxIntervals)
  expect(result.bytes).toBeLessThan(singleCsvLimits.maxBytes)
  const larger = await imports.saveQrImport(
    db,
    {
      ...transfer,
      sessionId: 'large-revision',
      revision: Number.MAX_SAFE_INTEGER,
      totalIn: transfer.intervals.length * 1_000_000,
      intervals: transfer.intervals.map((row) => ({ ...row, in: 1_000_000 })),
    },
    123,
  )
  if (larger.status !== 'saved') throw new Error('fixture')
  await expect(readSingleQrCsv('intervals', larger.header, signal)).rejects.toMatchObject({
    code: 'byte-limit',
  })
  expect((await readSingleQrCsv('sessions', larger.header, signal)).rows).toBe(1)
}, 30_000)

it.each(['missing', 'invalid', 'changed'])('rejects %s parent at final read', async (why) => {
  const { header } = await fixture()
  const read = imports.getQrImport
  vi.spyOn(imports, 'getQrImport').mockImplementationOnce(async (...args) => {
    const saved = await read(...args)
    if (why === 'missing') await imports.deleteQrImport(db, header)
    else
      await database.transact(db, ['qrImports'], 'readwrite', (tx) => {
        tx.objectStore('qrImports').put({
          ...header,
          savedAt: why === 'invalid' ? NaN : header.savedAt + 1,
        })
      })
    return saved
  })
  await expect(readSingleQrCsv('sessions', header, signal)).rejects.toThrow(Error)
})

it('keeps the empty summary and requires explicit format selection for zero intervals', async () => {
  const { header } = await fixture(0)
  expect(await readSingleQrCsv('sessions', header, signal)).toMatchObject({
    rows: 1,
    zeroIntervalRecords: [1],
  })
  await expect(readSingleQrCsv('intervals', header, signal)).rejects.toMatchObject({
    code: 'no-intervals',
  })
})

it('times out a queued CSV read once and closes a late connection', async () => {
  const { header } = await fixture()
  db.onversionchange = null
  const upgrade = indexedDB.open(db.name, 3)
  const aborted = new Promise<void>((resolve) => {
    upgrade.onerror = () => resolve()
  })
  upgrade.onupgradeneeded = () => upgrade.transaction!.abort()
  await new Promise<void>((resolve) => {
    upgrade.onblocked = () => resolve()
  })
  const open = vi.spyOn(indexedDB, 'open')
  try {
    await expect(readSingleQrCsv('sessions', header, signal)).rejects.toMatchObject({
      name: 'BlockedError',
    })
    expect(open).toHaveBeenCalledTimes(1)
  } finally {
    db.close()
    await aborted
  }
  const after = await database.openExistingQrDatabase()
  try {
    expect(after?.version).toBe(2)
    expect((await imports.getQrImport(after, header.sessionId))?.header).toEqual(header)
  } finally {
    after?.close()
  }
}, 15_000)

it('accepts a reordered selection and retains a finished snapshot after later deletion', async () => {
  const { header } = await fixture()
  const copy = { ...header }
  // Assign the same header fields in a different insertion order.
  const reordered = Object.assign({ entryId: copy.entryId }, copy)
  const result = await readSingleQrCsv('sessions', reordered, signal)
  await imports.deleteQrImport(db, header)
  expect(result.rows).toBe(1)
  expect(Buffer.concat(result.chunks).length).toBe(result.bytes)
  await expect(readSingleQrCsv('sessions', header, signal)).rejects.toMatchObject({
    code: 'selection-changed',
  })
})
