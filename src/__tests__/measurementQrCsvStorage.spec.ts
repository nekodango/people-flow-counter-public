// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'
import {
  batchCsvLimits,
  readBatchQrCsv,
  readSingleQrCsv,
  singleCsvLimits,
} from '@/storage/measurementQrCsv'
import * as database from '@/storage/measurementDatabase'
import * as imports from '@/storage/measurementQrImport'
import type { QrImportHeader } from '@/types/measurementQrImport'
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

async function saveCopy(source: Awaited<ReturnType<typeof fixture>>['transfer'], id: string) {
  const result = await imports.saveQrImport(db, { ...source, sessionId: id }, 123)
  if (result.status !== 'saved') throw new Error('fixture')
  return result.header
}

for (const format of ['sessions', 'intervals'] as const) {
  it('does not create an absent database for single or batch ' + format, async () => {
    const { header, transfer } = await fixture()
    const other = await saveCopy(transfer, 'another')
    vi.stubGlobal('indexedDB', new IDBFactory())
    expect(await indexedDB.databases()).toEqual([])
    await expect(readSingleQrCsv(format, header, signal)).rejects.toMatchObject({
      code: 'selection-changed',
    })
    expect(await indexedDB.databases()).toEqual([])
    await expect(readBatchQrCsv(format, [header, other], signal)).rejects.toMatchObject({
      code: 'selection-changed',
    })
    expect(await indexedDB.databases()).toEqual([])
  })

  it.each(['replace first', 'middle child', 'last child', 'middle parent', 'final abort'])(
    'discards the entire batch on %s (' + format + ')',
    async (fault) => {
      const { transfer } = await fixture()
      const headers: QrImportHeader[] = []
      for (const id of ['one', 'two', 'three']) headers.push(await saveCopy(transfer, id))
      const original = imports.getQrImport
      let finalStores: string | Iterable<string> = []
      let count = 0
      const read = vi.spyOn(imports, 'getQrImport').mockImplementation(async (connection, id) => {
        count++
        if (fault === 'middle parent' && count === 2) {
          await database.transact(db, ['qrImports'], 'readwrite', (tx) => {
            tx.objectStore('qrImports').delete(id)
          })
        }
        if ((fault === 'middle child' && count === 2) || (fault === 'last child' && count === 3)) {
          await database.transact(db, ['qrImportDetails'], 'readwrite', (tx) => {
            const store = tx.objectStore('qrImportDetails')
            const request = store.get(id)
            request.onsuccess = () => store.put({ ...request.result, intervals: [{}] })
          })
        }
        const saved = await original(connection, id)
        if (count === 1 && fault === 'replace first') {
          await imports.deleteQrImport(db, saved!.header)
          await saveCopy(transfer, id)
        }
        if (connection && count === 3 && fault === 'final abort') {
          const transaction = connection.transaction.bind(connection)
          vi.spyOn(connection, 'transaction').mockImplementationOnce((stores, mode) => {
            finalStores = stores
            const tx = transaction(stores, mode)
            queueMicrotask(() => tx.abort())
            return tx
          })
        }
        return saved
      })
      await expect(readBatchQrCsv(format, headers, signal)).rejects.toThrow(Error)
      expect(read).toHaveBeenCalledTimes(fault.startsWith('middle') ? 2 : 3)
      expect(finalStores).toEqual(fault === 'final abort' ? ['qrImports'] : [])
    },
  )

  it(
    'enforces independent batch limits before reads, and exact file bytes (' + format + ')',
    async () => {
      const { header, transfer } = await fixture(2)
      const selection = [header, await saveCopy(transfer, 'second')]
      const expectedRows = format === 'sessions' ? 2 : 4
      const rowLimit = format === 'sessions' ? 'maxSessionRows' : 'maxIntervalRows'
      const read = vi.spyOn(imports, 'getQrImport')
      for (const [field, actual] of Object.entries({
        maxRecords: 2,
        maxIntervals: 2,
        maxInputIntervals: 4,
        [rowLimit]: expectedRows,
      })) {
        read.mockClear()
        await expect(
          readBatchQrCsv(format, selection, signal, { ...batchCsvLimits, [field]: actual - 1 }),
        ).rejects.toThrow(Error)
        expect(read).not.toHaveBeenCalled()
        for (const cap of [actual, actual + 1])
          expect(
            (await readBatchQrCsv(format, selection, signal, { ...batchCsvLimits, [field]: cap }))
              .rows,
          ).toBe(expectedRows)
      }
      const { bytes } = await readBatchQrCsv(format, selection, signal)
      for (const cap of [bytes, bytes + 1])
        expect(
          (await readBatchQrCsv(format, selection, signal, { ...batchCsvLimits, maxBytes: cap }))
            .bytes,
        ).toBe(bytes)
      await expect(
        readBatchQrCsv(format, selection, signal, { ...batchCsvLimits, maxBytes: bytes - 1 }),
      ).rejects.toMatchObject({ code: 'byte-limit' })
    },
  )
}

it('accepts 49 and 50 actual selected records and refuses 51', async () => {
  const { transfer } = await fixture(0)
  const headers: QrImportHeader[] = []
  for (let i = 0; i < 51; i++) headers.push(await saveCopy(transfer, 'batch-' + i))
  for (const count of [49, 50])
    expect((await readBatchQrCsv('sessions', headers.slice(0, count), signal)).rows).toBe(count)
  await expect(readBatchQrCsv('sessions', headers, signal)).rejects.toMatchObject({
    code: 'record-limit',
  })
})

it('checks per-key UTC interval counts even when both gates have identical totals', async () => {
  const first = Date.parse('2026-12-09T00:00:00Z')
  const common = aggregateMeasurementIntervals(
    qrHistory(2 / 60, '2026-12-09T00:00:00Z', 'Asia/Tokyo'),
    1,
  )
  const headers: QrImportHeader[] = []
  const keys = [
    'sid_9433ac78689412dbe92d992a91206dbf1c4e9f4b5f8d866b277f5a40994df124',
    'sid_7edaa41c7534a4b0b801987ab09c56317e5b32eb6f8e9ff8dc21df6ccd69a964',
  ]
  for (const [gate, id] of ['test-gate-a', 'test-gate-b'].entries()) {
    const intervals = common.intervals.map((row, i) => ({
      ...row,
      in: i === gate ? 3 : 0,
      out: i === gate ? 0 : 2,
    }))
    headers.push(
      await saveCopy({ ...common, formatVersion: 1, totalIn: 3, totalOut: 2, intervals }, id),
    )
  }
  async function rows(format: 'sessions' | 'intervals') {
    const csv = await readBatchQrCsv(format, headers, signal)
    const [names, ...lines] = Buffer.concat(csv.chunks).toString('utf8').trim().split('\r\n')
    return lines.map((line) =>
      Object.fromEntries(names!.split(',').map((name, i) => [name, line.split(',')[i]])),
    )
  }
  expect(await rows('sessions')).toMatchObject(
    [1, 0].map((gate) => ({
      session_key: keys[gate],
      record_no: String(2 - gate),
      session_in: '3',
      session_out: '2',
    })),
  )
  expect(await rows('intervals')).toMatchObject(
    [1, 0].flatMap((gate) =>
      [0, 1].map((i) => ({
        session_key: keys[gate],
        record_no: String(2 - gate),
        start_utc: new Date(first + i * 60000).toISOString(),
        in_count: gate === i ? '3' : '0',
        out_count: gate === i ? '0' : '2',
      })),
    ),
  )
})

it('counts actual input intervals across measurements before reading either format', async () => {
  const { header } = await fixture(49_998)
  const small = async (n: number) =>
    saveCopy(
      {
        ...aggregateMeasurementIntervals(qrHistory(n / 60, '2026-12-08T00:00:00Z'), 1),
        formatVersion: 1,
      },
      'extra-' + n,
    )
  for (const n of [1, 2]) {
    const selection = [await small(n), header]
    for (const format of ['sessions', 'intervals'] as const)
      expect((await readBatchQrCsv(format, selection, signal)).rows).toBe(
        format === 'sessions' ? 2 : 49_998 + n,
      )
  }
  const over = [await small(3), header]
  const read = vi.spyOn(imports, 'getQrImport')
  for (const format of ['sessions', 'intervals'] as const)
    await expect(readBatchQrCsv(format, over, signal)).rejects.toMatchObject({
      reason: 'totalInput',
    })
  expect(read).not.toHaveBeenCalled()
}, 60_000)

it('keeps zero intervals, interrupted status and significant cumulative digits across saved records', async () => {
  const { header: empty } = await fixture(0)
  const source = {
    ...aggregateMeasurementIntervals(qrHistory(1 / 60, '2026-12-08T00:00:00Z'), 1),
    formatVersion: 1 as const,
  }
  const large = 500_000_000_000_000
  const interrupted = {
    ...source,
    status: 'interrupted' as const,
    endReason: 'source-lost' as const,
    totalIn: large,
    totalOut: 0,
    intervals: source.intervals.map((row) => ({ ...row, in: large, out: 0, observedMs: 0 })),
  }
  const a = await saveCopy(interrupted, 'gate-one')
  const b = await saveCopy(interrupted, 'gate-two')
  const headers = [b, empty, a]
  for (const format of ['sessions', 'intervals'] as const) {
    const result = await readBatchQrCsv(format, headers, signal)
    expect(result.zeroIntervalRecords).toEqual([1])
    expect(result.rows).toBe(format === 'sessions' ? 3 : 2)
    expect(result.hasLongIntegers).toBe(true)
    const csv = Buffer.concat(result.chunks).toString()
    expect(csv).toContain('interrupted,source-lost')
    const numbers = csv
      .trim()
      .split('\r\n')
      .slice(1)
      .map((line) => line.split(',')[1])
    expect(numbers).toEqual(format === 'intervals' ? ['2', '3'] : ['1', '2', '3'])
  }
})

it('uses the inclusive 16 MiB file limit with real encoded rows', async () => {
  const count = batchCsvLimits.maxIntervalRows
  const source = aggregateMeasurementIntervals(qrHistory(count / 60, '2026-12-08T00:00:00Z'), 1)
  const plain = {
    ...source,
    formatVersion: 1 as const,
    revision: 1,
    totalIn: 0,
    totalOut: 0,
    intervals: source.intervals.map((row) => ({ ...row, in: 0, out: 0, observedMs: 0 })),
  }
  const base = await saveCopy(plain, 'size-base')
  const { bytes } = await readBatchQrCsv('intervals', [base], signal)
  async function atSize(target: number) {
    const extra = target - bytes
    const perRow = Math.floor(extra / count)
    // IN and total grow together. Revision supplies the odd digit, observed ms the remainder.
    const incoming = 10 ** Math.floor(perRow / 2)
    const header = await saveCopy(
      {
        ...plain,
        revision: perRow % 2 ? 10 : 1,
        totalIn: count * incoming,
        intervals: plain.intervals.map((row, i) => ({
          ...row,
          in: incoming,
          observedMs: i < extra % count ? 10 : 0,
        })),
      },
      'size-' + target,
    )
    return readBatchQrCsv('intervals', [header], signal)
  }
  for (const target of [batchCsvLimits.maxBytes - 1, batchCsvLimits.maxBytes])
    expect((await atSize(target)).bytes).toBe(target)
  await expect(atSize(batchCsvLimits.maxBytes + 1)).rejects.toMatchObject({ code: 'byte-limit' })
}, 60_000)
