import { shallowRef } from 'vue'
import { createSession, openMeasurementHistory, updateSession } from '@/storage/measurementHistory'
import type { MeasurementEndReason, MeasurementSourceKind } from '@/types/measurement'
import type { HistorySessionV1 } from '@/types/measurementHistory'
import type { MinuteAggregation } from '@/types/minuteAggregation'

const RETRY_DELAYS_MS = [5_000, 15_000, 30_000]

export interface MeasurementSaveState {
  readonly phase: 'saving' | 'saved' | 'failed'
  readonly savedThrough: number | null
  readonly timeZone: string
}

interface Snapshot {
  aggregation: MinuteAggregation
  reason: MeasurementEndReason | null
}

function startTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return zone && !/^[+-]/.test(zone) ? zone : 'UTC'
  } catch {
    return 'UTC'
  }
}

function historyRecord(
  { aggregation, reason }: Snapshot,
  sourceKind: MeasurementSourceKind,
  timeZone: string,
  revision: number,
): HistorySessionV1 {
  const { sessionId, startedAt, checkpointAt, totalIn, totalOut } = aggregation
  const completed = reason === 'user-finish' || reason === 'source-ended'
  return {
    schemaVersion: 1,
    sessionId,
    startedAt,
    checkpointAt,
    totalIn,
    totalOut,
    sourceKind,
    timeZone,
    revision,
    endReason: reason,
    endedAt: reason === null ? null : checkpointAt,
    status: reason === null ? 'running' : completed ? 'completed' : 'interrupted',
  }
}

/** One writer per measurement. Keep the empty create and only the newest pending snapshot. */
export function startMeasurementAutosave(
  aggregation: MinuteAggregation,
  sourceKind: MeasurementSourceKind,
  takeCheckpoint: () => MinuteAggregation,
) {
  const timeZone = startTimeZone()
  const state = shallowRef<MeasurementSaveState>({ phase: 'saving', savedThrough: null, timeZone })
  const initial: Snapshot = { aggregation, reason: null }
  let latest = initial
  let committed: Snapshot | null = null
  let revision = -1
  let db: IDBDatabase | null = null
  let disposed = false
  let writing = false
  let failures = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function publish(phase: MeasurementSaveState['phase']) {
    state.value = { phase, savedThrough: committed?.aggregation.checkpointAt ?? null, timeZone }
  }

  function closeConnection() {
    db?.close()
    db = null
  }

  async function drain() {
    if (disposed || writing || retryTimer !== undefined || failures > RETRY_DELAYS_MS.length) return
    writing = true
    let attemptedRequest = latest
    if (state.value.phase !== 'failed') publish('saving')
    try {
      // With an open connection an idle writer can start the page-hidden transaction immediately.
      db ??= await openMeasurementHistory()
      while (!disposed && committed !== latest) {
        attemptedRequest = latest
        const target = committed ? attemptedRequest : initial
        const record = historyRecord(target, sourceKind, timeZone, revision + 1)
        if (committed) {
          // Phase A preserves the identity of every untouched minute in subsequent snapshots.
          const previousRows = committed.aggregation.minutes
          const changed = target.aggregation.minutes.filter((row, i) => row !== previousRows[i])
          await updateSession(db, revision, record, changed)
        } else {
          await createSession(db, record)
        }
        committed = target
        revision = record.revision
        failures = 0
        publish(committed === latest ? 'saved' : 'saving')
      }
    } catch {
      closeConnection()
      if (disposed) return
      publish('failed')
      if (attemptedRequest.reason === null && latest.reason !== null) {
        // Finish arrived during this attempt. Release the writer before servicing it.
        // The next attempt serves the final request even if it must create the empty parent first.
        queueMicrotask(() => void drain())
        return
      }
      const delay = RETRY_DELAYS_MS[failures++]
      if (delay !== undefined) {
        retryTimer = setTimeout(() => {
          retryTimer = undefined
          void drain()
        }, delay)
      }
    } finally {
      if (disposed || committed?.reason) closeConnection()
      writing = false
    }
  }

  const interval = setInterval(() => {
    latest = { aggregation: takeCheckpoint(), reason: null }
    void drain()
  }, 5_000)
  void drain()

  function dispose() {
    disposed = true
    clearInterval(interval)
    clearTimeout(retryTimer)
    if (!writing) closeConnection()
  }

  function finish(final: MinuteAggregation, reason: MeasurementEndReason) {
    clearInterval(interval)
    latest = { aggregation: final, reason }
    clearTimeout(retryTimer)
    retryTimer = undefined
    // Give finish its own retry budget, including when a running write still owns the queue.
    failures = 0
    void drain()
  }

  return { state, finish, dispose }
}
