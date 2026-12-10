// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMeasurementSession } from '@/composables/useMeasurementSession'
import { usePeopleCounter } from '@/composables/usePeopleCounter'
import { stubMeasurementLocks } from './testMeasurementLocks'
import { withMeasurementHistoryLock } from '@/storage/measurementHistoryLock'
import { migrateQrImportStorage } from '@/storage/measurementDatabase'
import { saveQrImport, getQrImport } from '@/storage/measurementQrImport'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'
import * as history from '@/storage/measurementHistory'
import type { StartMeasurementInput } from '@/types/measurement'
import type { LineCrossingDirection, LineCrossingEvent } from '@/types/lineCrossing'

const startMs = Date.UTC(2026, 11, 1, 10, 0, 55)
const input: StartMeasurementInput = {
  sourceKind: 'camera',
  directionMapping: { inDirection: 'A_TO_B' },
  countingLine: { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } },
  note: 'memory only',
}

let locks: ReturnType<typeof stubMeasurementLocks>
let elapsed = 0
function tick(ms = 5000) {
  elapsed += ms
  vi.advanceTimersByTime(ms)
}

function crossing(direction: LineCrossingDirection, timestamp = elapsed): LineCrossingEvent {
  return {
    direction,
    timestamp,
    crossedAt: timestamp,
    trackingId: 1,
    lineId: 'line',
    crossingPoint: { x: 0.5, y: 0.5 },
  }
}

function measurement() {
  const counter = usePeopleCounter()
  return useMeasurementSession({
    counter: {
      reset: counter.resetCounts,
      addEvents: counter.addEvents,
      getRawCounts: () => ({ aToB: counter.aToBCount.value, bToA: counter.bToACount.value }),
    },
    resetLineCrossing: () => {},
    monotonicNow: () => elapsed,
    now: () => new Date(startMs + elapsed).toISOString(),
  })
}

const writeOperations = ['createSession', 'updateSession'] as const
// Let fake-indexeddb deliver request events without advancing any retry timer.
const frozenClock = { interval: 0 }

async function finishDuringWrite(operation: (typeof writeOperations)[number]) {
  const session = measurement()
  const create = vi.spyOn(history, 'createSession')
  const update = vi.spyOn(history, 'updateSession')
  const write = operation === 'createSession' ? create : update
  let failWrite!: (error: Error) => void
  write.mockImplementationOnce(
    () =>
      new Promise<void>((_resolve, reject) => {
        failWrite = reject
      }),
  )

  const { sessionId } = session.start(input)
  tick(4900)
  session.recordCrossingEvents([crossing('A_TO_B')], elapsed)
  tick(100)
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce(), frozenClock)
  tick(100)
  session.recordCrossingEvents([crossing('B_TO_A')], elapsed)
  const result = session.finish('user-finish')
  expect(session.latestResult.value).toBe(result)
  expect(result.derivedCounts).toEqual({ in: 1, out: 1, total: 2 })
  expect(session.resultSaveState.value?.phase).toBe('saving')
  expect(create).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledTimes(operation === 'createSession' ? 0 : 1)
  return { session, sessionId, write, failWrite }
}

// Read through a fresh connection as a new page would.
async function read(id: string) {
  const db = await history.openMeasurementHistory()
  try {
    return await history.getSession(db, id)
  } finally {
    db.close()
  }
}

beforeEach(() => {
  elapsed = 0
  locks = stubMeasurementLocks()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  vi.stubEnv('MODE', 'autosave-test')
  vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', 'true')
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('opt-in measurement autosave', () => {
  beforeEach(() => {
    // Exercise the writer's own lock requests, commits and retries after the startup check.
    vi.spyOn(history, 'recoverInterruptedSessions').mockResolvedValue(undefined)
  })

  it.each([
    ['production', undefined],
    ['production', 'true'],
    ['autosave-test', undefined],
    ['autosave-test', 'false'],
  ])('does not request a lock or access IndexedDB with mode %s and flag %s', (mode, flag) => {
    vi.stubEnv('MODE', mode)
    vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', flag)
    const access = vi.spyOn(globalThis, 'indexedDB', 'get')
    const session = measurement()
    session.start(input)
    tick()
    session.recordCrossingEvents([crossing('A_TO_B')])
    expect(session.finish('user-finish').derivedCounts.in).toBe(1)
    expect(history.recoverInterruptedSessions).not.toHaveBeenCalled()
    expect(access).not.toHaveBeenCalled()
    expect(locks.request).not.toHaveBeenCalled()
    expect(session.resultSaveState.value).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('releases the writer lock and keeps the in-memory result after a permanent QR conflict', async () => {
    await migrateQrImportStorage()
    const db = await history.openMeasurementHistory()
    const data = {
      ...aggregateMeasurementIntervals(qrHistory(0), 1),
      formatVersion: 1 as const,
      sessionId: crypto.randomUUID(),
    }
    try {
      await saveQrImport(db, data, startMs)
      const create = vi.spyOn(history, 'createSession')
      vi.spyOn(crypto, 'randomUUID').mockReturnValueOnce(data.sessionId)
      const session = measurement()
      const started = session.start(input)
      expect(started.sessionId).toBe(data.sessionId)
      await vi.waitFor(() =>
        expect(session.runningSaveState.value?.reason).toBe('qr-session-conflict'),
      )
      expect(locks.held.size).toBe(0)
      tick(60000)
      session.recordCrossingEvents([crossing('A_TO_B')])
      expect(session.finish('user-finish').derivedCounts.in).toBe(1)
      tick(60000)
      expect(create).toHaveBeenCalledOnce()
      expect(await read(data.sessionId)).toBeNull()
      expect((await getQrImport(db, data.sessionId))?.transfer).toStrictEqual(data)
    } finally {
      db.close()
    }
  })

  it('can finish a separate local measurement while another connection imports QR data on v2', async () => {
    await migrateQrImportStorage()
    const other = await history.openMeasurementHistory()
    const transfer = {
      ...aggregateMeasurementIntervals(qrHistory(1), 1),
      formatVersion: 1 as const,
    }
    try {
      const qr = saveQrImport(other, transfer, startMs)
      const session = measurement()
      const { sessionId } = session.start(input)
      tick()
      session.finish('user-finish')
      await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
      expect((await qr).status).toBe('saved')
      expect((await read(sessionId))?.session.status).toBe('completed')
      expect((await getQrImport(other, transfer.sessionId))?.transfer).toStrictEqual(transfer)
    } finally {
      other.close()
    }
  })

  it('queues checkpoints and finish before acquisition without opening IndexedDB', async () => {
    let grant!: () => void
    const request = locks.request.getMockImplementation()!
    locks.request.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        grant = resolve
      })
      return request(...args)
    })
    const open = vi.spyOn(history, 'openMeasurementHistory')
    const session = measurement()
    const first = session.start(input)
    await vi.waitFor(() => expect(locks.request).toHaveBeenCalledOnce(), frozenClock)
    tick()
    session.recordCrossingEvents([crossing('A_TO_B')])
    expect(session.finish('page-hidden').derivedCounts.in).toBe(1)
    const second = session.start(input)
    expect(session.resultSaveState.value?.phase).toBe('saving')
    expect(open).not.toHaveBeenCalled()
    grant()
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    expect(locks.request).toHaveBeenCalledOnce()
    expect(await read(first.sessionId)).toMatchObject({
      session: { status: 'interrupted', endReason: 'page-hidden', totalIn: 1 },
    })
    expect((await read(second.sessionId))?.session).toMatchObject({ status: 'running', totalIn: 0 })
    expect(locks.held.size).toBe(1)
    session.finish('user-finish')
    await vi.waitFor(() => expect(locks.held.size).toBe(0))
  })

  it('excludes another tab through the final commit and saves only newly started measurements after release', async () => {
    const owner = measurement()
    const other = measurement()
    const { sessionId } = owner.start(input)
    await vi.waitFor(() => expect(owner.runningSaveState.value?.phase).toBe('saved'))
    expect(locks.request).toHaveBeenCalledWith(
      'people-flow-counter:measurement-history',
      { mode: 'exclusive', ifAvailable: true },
      expect.any(Function),
    )

    let commit!: () => void
    const update = history.updateSession
    vi.spyOn(history, 'updateSession').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        commit = resolve
      })
      return update(...args)
    })
    owner.finish('user-finish')
    expect(owner.resultSaveState.value?.phase).toBe('saving')
    const open = vi.spyOn(history, 'openMeasurementHistory')
    const denied = other.start(input)
    await vi.waitFor(() => expect(other.runningSaveState.value?.phase).toBe('unavailable'))
    expect(open).not.toHaveBeenCalled()
    expect(locks.held.size).toBe(1)
    commit()
    await vi.waitFor(() => expect(locks.held.size).toBe(0))
    expect(owner.resultSaveState.value?.phase).toBe('saved')
    tick(15_000)
    other.recordCrossingEvents([crossing('B_TO_A')])
    expect(other.finish('source-ended').derivedCounts.out).toBe(1)
    expect(other.resultSaveState.value).toMatchObject({ phase: 'unavailable', savedThrough: null })
    expect(open).not.toHaveBeenCalled()
    expect(locks.request).toHaveBeenCalledTimes(2)
    expect(await read(denied.sessionId)).toBeNull()
    expect((await read(sessionId))?.session.status).toBe('completed')

    const fresh = measurement()
    const next = fresh.start(input)
    fresh.finish('user-finish')
    await vi.waitFor(() => expect(fresh.resultSaveState.value?.phase).toBe('saved'))
    expect((await read(next.sessionId))?.session.status).toBe('completed')
  })

  it.each(['unsupported', 'throws', 'rejects'])(
    'keeps the measurement in memory when lock acquisition %s',
    async (mode) => {
      if (mode === 'unsupported') vi.stubGlobal('navigator', {})
      if (mode === 'throws')
        locks.request.mockImplementationOnce(() => {
          throw new Error('denied')
        })
      if (mode === 'rejects') locks.request.mockRejectedValueOnce(new Error('denied'))
      const open = vi.spyOn(history, 'openMeasurementHistory')
      const session = measurement()
      session.start(input)
      await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('unavailable'))
      tick()
      session.recordCrossingEvents([crossing('A_TO_B')])
      expect(session.finish('source-lost').derivedCounts.in).toBe(1)
      expect(session.resultSaveState.value).toMatchObject({
        phase: 'unavailable',
        savedThrough: null,
      })
      expect(open).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('creates an empty session, fills silent minutes and writes only changed rows', async () => {
    const session = measurement()
    const update = vi.spyOn(history, 'updateSession')
    const zone = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    zone.mockReturnValue({ timeZone: 'Asia/Tokyo' } as Intl.ResolvedDateTimeFormatOptions)
    const { sessionId, startedAt } = session.start(input)
    zone.mockRestore()
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    expect(await read(sessionId)).toMatchObject({
      session: {
        revision: 0,
        sessionId,
        startedAt: Date.parse(startedAt),
        checkpointAt: startMs,
        timeZone: 'Asia/Tokyo',
        totalIn: 0,
        totalOut: 0,
        status: 'running',
        endedAt: null,
      },
      minutes: [],
    })

    tick() // exactly on the minute
    await vi.waitFor(() =>
      expect(session.runningSaveState.value?.savedThrough).toBe(startMs + 5000),
    )
    expect((await read(sessionId))?.minutes).toMatchObject([
      { measuredMs: 5000, observedMs: 0, in: 0, out: 0 },
    ])
    tick()
    await vi.waitFor(() =>
      expect(session.runningSaveState.value?.savedThrough).toBe(startMs + 10_000),
    )
    expect(update.mock.lastCall?.[3]).toHaveLength(1)
    expect(update.mock.lastCall?.[3][0]?.minuteStart).toBe(startMs + 5000)
    const result = session.finish('user-finish')
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(update.mock.lastCall?.[3]).toEqual([])
    expect(measurement().latestResult.value).toBeNull()
    expect(await read(sessionId)).toMatchObject({
      session: { revision: 3, endedAt: Date.parse(result.endedAt), timeZone: 'Asia/Tokyo' },
      minutes: [
        { measuredMs: 5000, observedMs: 0, in: 0, out: 0 },
        { measuredMs: 5000, observedMs: 0, in: 0, out: 0 },
      ],
    })
  })

  it('coalesces ticks and finish behind the empty create; the next measurement has its own writer', async () => {
    const session = measurement()
    let releaseWrite!: () => void
    const original = history.createSession
    const create = vi.spyOn(history, 'createSession').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        releaseWrite = resolve
      })
      return original(...args)
    })
    const update = vi.spyOn(history, 'updateSession')
    const first = session.start(input)
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    tick()
    session.recordCrossingEvents([crossing('A_TO_B')])
    tick()
    const result = session.finish('page-hidden')
    expect(result.derivedCounts.in).toBe(1)
    expect(update).not.toHaveBeenCalled()
    const second = session.start(input)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    expect(session.resultSaveState.value?.phase).toBe('saving')
    releaseWrite()
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(update).toHaveBeenCalledTimes(1)
    expect(await read(first.sessionId)).toMatchObject({
      session: { revision: 1, totalIn: 1, status: 'interrupted', endReason: 'page-hidden' },
    })
    expect(await read(second.sessionId)).toMatchObject({
      session: { revision: 0, totalIn: 0, status: 'running' },
      minutes: [],
    })
    session.finish('user-finish')
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
  })

  it('includes delayed observations and crossings from a previously submitted minute', async () => {
    const session = measurement()
    const { sessionId } = session.start(input)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    tick(4800)
    session.recordCrossingEvents([], 4800)
    let releaseWrite!: () => void
    const original = history.updateSession
    const update = vi.spyOn(history, 'updateSession').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        releaseWrite = resolve
      })
      return original(...args)
    })
    tick(200)
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce())
    tick(100)
    session.recordCrossingEvents([crossing('A_TO_B', 4900)], 4900)
    session.recordCrossingEvents([crossing('B_TO_A')], 5100)
    const result = session.finish('inference-failed')
    expect(result.derivedCounts).toEqual({ in: 1, out: 1, total: 2 })
    releaseWrite()
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    const detail = await read(sessionId)
    expect(detail).toMatchObject({
      session: { totalIn: 1, totalOut: 1, status: 'interrupted', endReason: 'inference-failed' },
      minutes: [
        { in: 1, out: 0, measuredMs: 5000, observedMs: 200 },
        { in: 0, out: 1, measuredMs: 101, observedMs: 100 },
      ],
    })
    expect(update.mock.calls.map((call) => call[1])).toEqual([0, 1])
  })

  it.each(writeOperations)(
    'immediately saves the queued finish after an in-flight %s fails',
    async (operation) => {
      const { session, sessionId, write, failWrite } = await finishDuringWrite(operation)
      failWrite(new Error('In-flight write aborted'))

      await vi.waitFor(
        () => expect(session.resultSaveState.value?.phase).toBe('saved'),
        frozenClock,
      )
      expect(write).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
      expect(await read(sessionId)).toMatchObject({
        session: {
          revision: 1,
          status: 'completed',
          endReason: 'user-finish',
          totalIn: 1,
          totalOut: 1,
        },
        minutes: [
          { in: 1, out: 0, measuredMs: 5000, observedMs: 100 },
          { in: 0, out: 1, measuredMs: 101, observedMs: 100 },
        ],
      })
    },
  )

  it.each(writeOperations)(
    'backs off after the immediate final attempt also fails at %s',
    async (operation) => {
      const { session, sessionId, write, failWrite } = await finishDuringWrite(operation)
      write.mockRejectedValue(new Error('Storage remains unavailable'))
      failWrite(new Error('In-flight write aborted'))

      let attempts = 2 // The running write and the immediate final attempt.
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(attempts), frozenClock)
      for (const delay of [5000, 15_000, 30_000]) {
        expect(await withMeasurementHistoryLock(async () => {})).toBe(false)
        tick(delay - 1)
        expect(vi.getTimerCount()).toBe(1)
        expect(write).toHaveBeenCalledTimes(attempts)
        tick(1)
        attempts++
        await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(attempts), frozenClock)
      }
      expect(vi.getTimerCount()).toBe(0)
      expect(await withMeasurementHistoryLock(async () => {})).toBe(true)
      tick(120_000)
      expect(write).toHaveBeenCalledTimes(5)
      expect(session.resultSaveState.value).toMatchObject({
        phase: 'failed',
        savedThrough: operation === 'createSession' ? null : startMs,
      })
      const emptyParent = {
        session: expect.objectContaining({ revision: 0, status: 'running' }),
        minutes: [],
      }
      expect(await read(sessionId)).toEqual(operation === 'createSession' ? null : emptyParent)
    },
  )

  it('retains the committed baseline on final failure and retries the same absolute counts once', async () => {
    const session = measurement()
    const { sessionId } = session.start(input)
    tick(100)
    session.recordCrossingEvents([crossing('A_TO_B')])
    tick(4900)
    await vi.waitFor(() =>
      expect(session.runningSaveState.value?.savedThrough).toBe(startMs + 5000),
    )
    tick(150)
    session.recordCrossingEvents([crossing('B_TO_A')])
    const update = vi.spyOn(history, 'updateSession').mockRejectedValueOnce(new Error('quota'))
    const result = session.finish('source-lost')
    expect(session.resultSaveState.value?.phase).toBe('saving')
    expect(result.derivedCounts).toEqual({ in: 1, out: 1, total: 2 })
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('failed'))
    expect(session.resultSaveState.value?.savedThrough).toBe(startMs + 5000)
    expect((await read(sessionId))?.session).toMatchObject({
      revision: 1,
      status: 'running',
      totalOut: 0,
    })
    tick()
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(update.mock.calls[0]!.slice(1)).toEqual(update.mock.calls[1]!.slice(1))
    expect(await read(sessionId)).toMatchObject({
      session: {
        revision: 2,
        totalIn: 1,
        totalOut: 1,
        status: 'interrupted',
        endReason: 'source-lost',
      },
      minutes: [
        { in: 1, out: 0 },
        { in: 0, out: 1 },
      ],
    })
  })

  it('excludes deletion during a final retry and cannot revive the session after release', async () => {
    const session = measurement()
    const { sessionId } = session.start(input)
    expect(session.historyDeletionBlocked.value).toBe(true)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    const update = vi
      .spyOn(history, 'updateSession')
      .mockRejectedValueOnce(new Error('write failed'))
    tick(1000)
    session.finish('user-finish')
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('failed'), frozenClock)
    const expected = { sessionId, revision: 1, status: 'completed' as const }
    expect(session.historyDeletionBlocked.value).toBe(true)
    const open = vi.spyOn(indexedDB, 'open')
    await expect(history.deleteSession(expected)).rejects.toMatchObject({ reason: 'busy' })
    expect(open).not.toHaveBeenCalled()
    tick(5000)
    await vi.waitFor(() => expect(locks.held.size).toBe(0), frozenClock)
    expect(session.historyDeletionBlocked.value).toBe(false)
    expect((await read(sessionId))?.minutes).toHaveLength(1)
    await history.deleteSession(expected)
    const create = vi.spyOn(history, 'createSession')
    tick(120_000)
    expect(await read(sessionId)).toBeNull()
    expect(update).toHaveBeenCalledTimes(2)
    expect(create).not.toHaveBeenCalled()
  })

  it('keeps a dirty older minute when a failed checkpoint is superseded by the final snapshot', async () => {
    const session = measurement()
    const { sessionId } = session.start(input)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    const update = vi.spyOn(history, 'updateSession').mockRejectedValueOnce(new Error('abort'))
    tick(4500)
    session.recordCrossingEvents([crossing('B_TO_A')])
    tick(500)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('failed'))
    tick(250)
    session.recordCrossingEvents([crossing('A_TO_B')])
    session.finish('user-finish')
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(update.mock.calls.map((call) => call[1])).toEqual([0, 0])
    expect(await read(sessionId)).toMatchObject({
      session: { revision: 1, status: 'completed', totalIn: 1, totalOut: 1 },
      minutes: [
        { in: 0, out: 1 },
        { in: 1, out: 0 },
      ],
    })
    tick(60_000)
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('keeps permanent final failures from changing the next result or recreating the old session', async () => {
    const session = measurement()
    const first = session.start(input)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    const original = history.updateSession
    const update = vi
      .spyOn(history, 'updateSession')
      .mockImplementation((...args) =>
        args[2].sessionId === first.sessionId
          ? Promise.reject(new Error('Persistent write failure'))
          : original(...args),
      )
    session.finish('source-lost')
    const second = session.start(input)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('saved'))
    expect(session.resultSaveState.value?.phase).toBe('failed')
    session.finish('user-finish')
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(await withMeasurementHistoryLock(async () => {})).toBe(false)
    for (const [attempt, wait] of [5000, 15_000, 30_000].entries()) {
      tick(wait)
      // Opening a fresh DB connection on retry uses real IndexedDB request callbacks.
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(3 + attempt))
    }
    tick(120_000)
    expect(update.mock.calls.filter((call) => call[2].sessionId === first.sessionId)).toHaveLength(
      4,
    )
    expect(session.latestResult.value?.sessionId).toBe(second.sessionId)
    expect(session.resultSaveState.value?.phase).toBe('saved')
    expect((await read(first.sessionId))?.session).toMatchObject({ revision: 0, status: 'running' })
    expect((await read(second.sessionId))?.session).toMatchObject({
      revision: 1,
      status: 'completed',
    })
  })

  it('waits for its own release to settle before requesting again in the same tab', async () => {
    const session = measurement()
    const request = locks.request.getMockImplementation()!
    let finishRelease!: () => void
    locks.request.mockImplementationOnce((name, options, callback) =>
      request(name, options, async (lock) => {
        const result = await callback(lock)
        await new Promise<void>((resolve) => {
          finishRelease = resolve
        })
        return result
      }),
    )
    const first = session.start(input)
    session.finish('user-finish')
    await vi.waitFor(() => expect(finishRelease).toBeTypeOf('function'))
    const second = session.start(input)
    session.finish('user-finish')
    await Promise.resolve()
    expect(locks.request).toHaveBeenCalledOnce()
    finishRelease()
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(locks.request).toHaveBeenCalledTimes(2)
    expect((await read(first.sessionId))?.session.status).toBe('completed')
    expect((await read(second.sessionId))?.session.status).toBe('completed')
  })

  it('holds the lock through an in-flight create when the running scope is disposed', async () => {
    const scope = effectScope()
    const session = scope.run(measurement)!
    const create = history.createSession
    let commit!: () => void
    vi.spyOn(history, 'createSession').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        commit = resolve
      })
      return create(...args)
    })
    const { sessionId } = session.start(input)
    await vi.waitFor(() => expect(commit).toBeTypeOf('function'))
    scope.stop()
    expect(await withMeasurementHistoryLock(async () => {})).toBe(false)
    commit()
    await vi.waitFor(() => expect(locks.held.size).toBe(0))
    expect((await read(sessionId))?.session).toMatchObject({ revision: 0, status: 'running' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('releases a running measurement on unmount while leaving its committed checkpoint readable', async () => {
    const scope = effectScope()
    const session = scope.run(measurement)!
    const open = vi.spyOn(history, 'openMeasurementHistory')
    const { sessionId } = session.start(input)
    tick(100)
    session.recordCrossingEvents([crossing('A_TO_B')])
    tick(4900)
    await vi.waitFor(() =>
      expect(session.runningSaveState.value?.savedThrough).toBe(startMs + 5000),
    )
    expect(open).toHaveBeenCalledTimes(1)
    const connection = await open.mock.results[0]!.value
    scope.stop()
    expect(() => connection.transaction('sessions')).toThrow(
      expect.objectContaining({ name: 'InvalidStateError' }),
    )
    tick(60_000)
    expect(open).toHaveBeenCalledTimes(1)
    const checkpoint = await read(sessionId)
    expect(checkpoint).toMatchObject({
      session: { status: 'running', totalIn: 1, checkpointAt: startMs + 5000 },
      minutes: [{ in: 1, measuredMs: 5000 }],
    })
    const nextTab = measurement()
    nextTab.start(input)
    nextTab.finish('user-finish')
    await vi.waitFor(() => expect(nextTab.resultSaveState.value?.phase).toBe('saved'))
    expect(await read(sessionId)).toEqual(checkpoint)
  })

  it('bounds retries while unavailable, keeps counting and gives finish a fresh attempt', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const open = vi.spyOn(history, 'openMeasurementHistory')
    const session = measurement()
    session.start(input)
    await vi.waitFor(() => expect(session.runningSaveState.value?.phase).toBe('failed'))
    for (const wait of [5000, 15_000, 30_000, 90_000]) {
      tick(wait)
      await Promise.resolve()
    }
    expect(open).toHaveBeenCalledTimes(4)
    expect(await withMeasurementHistoryLock(async () => {})).toBe(false)
    expect(session.runningSaveState.value?.savedThrough).toBeNull()
    session.recordCrossingEvents([crossing('A_TO_B')])
    vi.stubGlobal('indexedDB', new IDBFactory())
    const result = session.finish('source-ended')
    expect(result.derivedCounts.in).toBe(1)
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(await read(result.sessionId)).toMatchObject({
      session: { status: 'completed', endReason: 'source-ended', totalIn: 1 },
    })
  })
})

describe('startup history recovery and autosave', () => {
  it('queues a synchronous start and finish until its own recovery lock is released', async () => {
    const request = locks.request.getMockImplementation()!
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    locks.request.mockImplementationOnce((name, options, callback) =>
      request(name, options, async (lock) => {
        await held
        return callback(lock)
      }),
    )

    const open = vi.spyOn(indexedDB, 'open')
    const session = measurement()
    expect(locks.held.size).toBe(1)
    const { sessionId } = session.start(input)
    tick()
    session.recordCrossingEvents([crossing('B_TO_A')])
    expect(session.finish('user-finish').derivedCounts.out).toBe(1)
    expect(session.resultSaveState.value?.phase).toBe('saving')
    await Promise.resolve()
    expect(locks.request).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()

    release()
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(locks.request).toHaveBeenCalledTimes(2)
    expect(locks.held.size).toBe(0)
    expect(await indexedDB.databases()).toEqual([{ name: 'people-flow-counter', version: 1 }])
    expect(await read(sessionId)).toMatchObject({
      session: { status: 'completed', revision: 1, totalOut: 1 },
      minutes: [
        { out: 0, measuredMs: 5000 },
        { out: 1, measuredMs: 1 },
      ],
    })
  })

  it('skips a live writer without opening the DB and recovers at the next safe startup', async () => {
    const recovery = vi.spyOn(history, 'recoverInterruptedSessions')
    const scope = effectScope()
    const owner = scope.run(measurement)!
    const { sessionId } = owner.start(input)
    await vi.waitFor(() => expect(owner.runningSaveState.value?.phase).toBe('saved'))
    const before = await read(sessionId)
    const open = vi.spyOn(indexedDB, 'open')
    measurement()
    await recovery.mock.results[recovery.mock.results.length - 1]!.value
    expect(open).not.toHaveBeenCalled()
    expect(await read(sessionId)).toEqual(before)
    scope.stop()
    await vi.waitFor(() => expect(locks.held.size).toBe(0))
    tick(120_000)
    expect(await read(sessionId)).toEqual(before)
    measurement()
    await recovery.mock.results[recovery.mock.results.length - 1]!.value
    expect(await read(sessionId)).toMatchObject({
      session: { status: 'interrupted', endReason: 'unexpected-close', revision: 1 },
    })
  })

  it.each(['unsupported', 'throws', 'rejects'])(
    'skips DB access when startup lock acquisition %s',
    async (mode) => {
      const open = vi.spyOn(indexedDB, 'open')
      const report = vi.spyOn(console, 'error').mockImplementation(() => {})
      if (mode === 'unsupported') vi.stubGlobal('navigator', {})
      if (mode === 'throws')
        locks.request.mockImplementationOnce(() => {
          throw new Error('denied')
        })
      if (mode === 'rejects') locks.request.mockRejectedValueOnce(new Error('denied'))
      const session = measurement()
      await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(mode === 'unsupported' ? 0 : 1))
      expect(session.isRunning.value).toBe(false)
      expect(open).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('allows a fresh writer to save after the startup database open fails', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new DOMException('Access denied', 'SecurityError')
    })
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = measurement()
    const { sessionId } = session.start(input)
    session.finish('user-finish')
    await vi.waitFor(() => expect(session.resultSaveState.value?.phase).toBe('saved'))
    expect(report).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'SecurityError' }),
    )
    expect((await read(sessionId))?.session.status).toBe('completed')
  })
})
