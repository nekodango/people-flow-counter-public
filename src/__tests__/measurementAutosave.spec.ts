// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMeasurementSession } from '@/composables/useMeasurementSession'
import { usePeopleCounter } from '@/composables/usePeopleCounter'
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
  it.each([
    ['production', undefined],
    ['production', 'true'],
    ['autosave-test', undefined],
    ['autosave-test', 'false'],
  ])('does not access IndexedDB with mode %s and flag %s', (mode, flag) => {
    vi.stubEnv('MODE', mode)
    vi.stubEnv('VITE_MEASUREMENT_AUTOSAVE', flag)
    const access = vi.spyOn(globalThis, 'indexedDB', 'get')
    const session = measurement()
    session.start(input)
    tick()
    session.recordCrossingEvents([crossing('A_TO_B')])
    expect(session.finish('user-finish').derivedCounts.in).toBe(1)
    expect(access).not.toHaveBeenCalled()
    expect(session.resultSaveState.value).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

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
        tick(delay - 1)
        expect(vi.getTimerCount()).toBe(1)
        expect(write).toHaveBeenCalledTimes(attempts)
        tick(1)
        attempts++
        await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(attempts), frozenClock)
      }
      expect(vi.getTimerCount()).toBe(0)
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

  it('releases a running measurement on unmount while leaving its committed checkpoint readable', async () => {
    const scope = effectScope()
    const session = scope.run(measurement)!
    const open = vi.spyOn(history, 'openMeasurementHistory')
    const { sessionId } = session.start(input)
    tick()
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
    expect((await read(sessionId))?.session).toMatchObject({
      status: 'running',
      checkpointAt: startMs + 5000,
    })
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
