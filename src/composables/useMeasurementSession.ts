import { computed, onScopeDispose, readonly, shallowRef } from 'vue'

import { advanceMinuteAggregation, createMinuteAggregation } from '@/domain/minuteAggregation'
import { recoverInterruptedSessions } from '@/storage/measurementHistory'
import { createAutosaveLockOwner } from '@/storage/measurementHistoryLock'
import { startMeasurementAutosave } from '@/storage/measurementAutosave'
import type { MinuteAggregation } from '@/types/minuteAggregation'
import { createMeasurementResultV1 } from '@/domain/measurementResult'
import {
  createMeasurementConfigurationSnapshot,
  validateMeasurementSessionId,
  validateMeasurementUtcTimestamp,
} from '@/domain/measurementValidation'
import type { LineCrossingEvent } from '@/types/lineCrossing'
import type {
  MeasurementEndReason,
  MeasurementRawCountsV1,
  MeasurementResultV1,
  MeasurementSessionErrorCode,
  MeasurementSessionState,
  RunningMeasurementSession,
  StartMeasurementInput,
} from '@/types/measurement'

export interface MeasurementCounterOperations {
  readonly reset: () => void
  readonly addEvents: (events: readonly LineCrossingEvent[]) => readonly LineCrossingEvent[]
  readonly getRawCounts: () => MeasurementRawCountsV1
}

export interface MeasurementSessionDependencies {
  readonly counter: MeasurementCounterOperations
  readonly resetLineCrossing: () => void
  readonly createSessionId?: () => string
  readonly monotonicNow?: () => number
  readonly now?: () => string
  readonly appVersion?: string
}

export class MeasurementSessionActionError extends Error {
  readonly code: MeasurementSessionErrorCode

  constructor(code: MeasurementSessionErrorCode, message: string) {
    super(message)
    this.name = 'MeasurementSessionActionError'
    this.code = code
  }
}

const IDLE_STATE: MeasurementSessionState = Object.freeze({ status: 'idle' })

function createDefaultSessionId(): string {
  return crypto.randomUUID()
}

function createDefaultTimestamp(): string {
  return new Date().toISOString()
}

function createRunningSessionSnapshot(
  input: StartMeasurementInput,
  sessionId: string,
  startedAt: string,
  appVersion: string,
): Readonly<RunningMeasurementSession> {
  const validatedSessionId = validateMeasurementSessionId(sessionId)
  const validatedStartedAt = validateMeasurementUtcTimestamp(startedAt, 'startedAt').value
  const configuration = createMeasurementConfigurationSnapshot({
    sourceKind: input.sourceKind,
    directionMapping: input.directionMapping,
    countingLine: input.countingLine,
    ...(input.siteId === undefined ? {} : { siteId: input.siteId }),
    ...(input.note === undefined ? {} : { note: input.note }),
    appVersion,
  })

  return Object.freeze({
    sessionId: validatedSessionId,
    startedAt: validatedStartedAt,
    sourceKind: configuration.sourceKind,
    directionMapping: configuration.directionMapping,
    countingLine: configuration.countingLine,
    ...(configuration.siteId === undefined ? {} : { siteId: configuration.siteId }),
    ...(configuration.note === undefined ? {} : { note: configuration.note }),
    appVersion: configuration.appVersion,
  })
}

export function useMeasurementSession({
  counter,
  resetLineCrossing,
  createSessionId = createDefaultSessionId,
  now = createDefaultTimestamp,
  monotonicNow = () => performance.now(),
  appVersion = __APP_VERSION__,
}: MeasurementSessionDependencies) {
  const state = shallowRef<MeasurementSessionState>(IDLE_STATE)
  const latestResult = shallowRef<Readonly<MeasurementResultV1> | null>(null)
  const minuteAggregation = shallowRef<MinuteAggregation | null>(null)
  type Autosave = ReturnType<typeof startMeasurementAutosave>
  // Start recovery once at page setup. Only the writer waits for our own lock to be released.
  const historyEnabled =
    import.meta.env.MODE === 'autosave-test' && import.meta.env.VITE_MEASUREMENT_AUTOSAVE === 'true'
  const lockOwner = historyEnabled
    ? createAutosaveLockOwner(
        recoverInterruptedSessions().catch((error: unknown) => {
          console.error('Could not check for interrupted measurement history', error)
        }),
      )
    : null
  const runningSave = shallowRef<Autosave | null>(null)
  const resultSave = shallowRef<Autosave | null>(null)
  onScopeDispose(() => runningSave.value?.dispose(), true)
  let frameCutoff = -Infinity
  const isRunning = computed(() => state.value.status === 'running')

  function start(input: StartMeasurementInput): Readonly<RunningMeasurementSession> {
    if (state.value.status === 'running') {
      throw new MeasurementSessionActionError(
        'already-running',
        'A measurement session is already running',
      )
    }

    const sessionId = createSessionId()
    const startedAt = now()
    const startMonotonicMs = monotonicNow()
    const session = createRunningSessionSnapshot(input, sessionId, startedAt, appVersion)
    const aggregation = createMinuteAggregation({
      sessionId: session.sessionId,
      startedAt: Date.parse(session.startedAt),
      startMonotonicMs,
      inDirection: session.directionMapping.inDirection,
    })

    counter.reset()
    resetLineCrossing()
    frameCutoff = startMonotonicMs
    minuteAggregation.value = aggregation
    if (lockOwner) {
      runningSave.value = startMeasurementAutosave(
        aggregation,
        session.sourceKind,
        () => {
          const checkpoint = advanceMinuteAggregation(minuteAggregation.value!, {
            checkpointMonotonicMs: monotonicNow(),
          })
          minuteAggregation.value = checkpoint
          return checkpoint
        },
        lockOwner.acquire,
      )
    }
    state.value = Object.freeze({ status: 'running', session })
    return session
  }

  function acceptsFrameTimestamp(timestamp: number): boolean {
    return Number.isFinite(timestamp) && timestamp >= frameCutoff
  }

  function recordCrossingEvents(events: readonly LineCrossingEvent[], observation?: number): void {
    const aggregation = minuteAggregation.value
    if (!isRunning.value || !aggregation) return
    const checkpointMonotonicMs = monotonicNow()
    if (
      observation !== undefined &&
      (!acceptsFrameTimestamp(observation) || observation > checkpointMonotonicMs)
    )
      return
    const acceptedEvents = counter.addEvents(
      events.filter(
        (event) =>
          acceptsFrameTimestamp(event.timestamp) && event.timestamp <= checkpointMonotonicMs,
      ),
    )
    minuteAggregation.value = advanceMinuteAggregation(aggregation, {
      checkpointMonotonicMs,
      acceptedEvents,
      observation,
    })
  }

  function resetObservation(): void {
    if (isRunning.value && minuteAggregation.value) {
      minuteAggregation.value = advanceMinuteAggregation(minuteAggregation.value, {
        checkpointMonotonicMs: monotonicNow(),
        observation: null,
      })
    }
  }

  function finish(reason: MeasurementEndReason): Readonly<MeasurementResultV1> {
    const currentState = state.value
    if (currentState.status !== 'running' || !minuteAggregation.value) {
      throw new MeasurementSessionActionError('not-running', 'No measurement session is running')
    }

    const session = currentState.session
    const finishedAt = monotonicNow()
    const finalAggregation = advanceMinuteAggregation(minuteAggregation.value, {
      checkpointMonotonicMs: finishedAt,
      observation: null,
    })
    const result = createMeasurementResultV1({
      sessionId: session.sessionId,
      startedAt: session.startedAt,
      endedAt: new Date(finalAggregation.checkpointAt).toISOString(),
      endReason: reason,
      sourceKind: session.sourceKind,
      rawCounts: counter.getRawCounts(),
      directionMapping: session.directionMapping,
      countingLine: session.countingLine,
      ...(session.siteId === undefined ? {} : { siteId: session.siteId }),
      ...(session.note === undefined ? {} : { note: session.note }),
      appVersion: session.appVersion,
    })

    minuteAggregation.value = finalAggregation
    if (runningSave.value) {
      runningSave.value.finish(finalAggregation, reason)
      resultSave.value = runningSave.value
      runningSave.value = null
    }
    frameCutoff = finishedAt
    state.value = IDLE_STATE
    resetLineCrossing()
    latestResult.value = result
    return result
  }

  return {
    historyEnabled,
    historyDeletionBlocked: computed(() => isRunning.value || !!lockOwner?.busy.value),
    state: readonly(state),
    isRunning,
    runningSaveState: computed(() => runningSave.value?.state.value ?? null),
    resultSaveState: computed(() => resultSave.value?.state.value ?? null),
    latestResult: readonly(latestResult),
    minuteAggregation: readonly(minuteAggregation),
    acceptsFrameTimestamp,
    resetObservation,
    start,
    recordCrossingEvents,
    finish,
  }
}
