import { computed, readonly, shallowRef } from 'vue'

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
  readonly addEvents: (events: readonly LineCrossingEvent[]) => void
  readonly getRawCounts: () => MeasurementRawCountsV1
}

export interface MeasurementSessionDependencies {
  readonly counter: MeasurementCounterOperations
  readonly resetLineCrossing: () => void
  readonly createSessionId?: () => string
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
  appVersion = __APP_VERSION__,
}: MeasurementSessionDependencies) {
  const state = shallowRef<MeasurementSessionState>(IDLE_STATE)
  const latestResult = shallowRef<Readonly<MeasurementResultV1> | null>(null)
  const isRunning = computed(() => state.value.status === 'running')

  function start(input: StartMeasurementInput): Readonly<RunningMeasurementSession> {
    if (state.value.status === 'running') {
      throw new MeasurementSessionActionError(
        'already-running',
        'A measurement session is already running',
      )
    }

    const session = createRunningSessionSnapshot(input, createSessionId(), now(), appVersion)

    counter.reset()
    resetLineCrossing()
    state.value = Object.freeze({ status: 'running', session })
    return session
  }

  function recordCrossingEvents(events: readonly LineCrossingEvent[]): void {
    if (state.value.status !== 'running') return
    counter.addEvents(events)
  }

  function finish(reason: MeasurementEndReason): Readonly<MeasurementResultV1> {
    const currentState = state.value
    if (currentState.status !== 'running') {
      throw new MeasurementSessionActionError('not-running', 'No measurement session is running')
    }

    const session = currentState.session
    const result = createMeasurementResultV1({
      sessionId: session.sessionId,
      startedAt: session.startedAt,
      endedAt: now(),
      endReason: reason,
      sourceKind: session.sourceKind,
      rawCounts: counter.getRawCounts(),
      directionMapping: session.directionMapping,
      countingLine: session.countingLine,
      ...(session.siteId === undefined ? {} : { siteId: session.siteId }),
      ...(session.note === undefined ? {} : { note: session.note }),
      appVersion: session.appVersion,
    })

    state.value = IDLE_STATE
    resetLineCrossing()
    latestResult.value = result
    return result
  }

  return {
    state: readonly(state),
    isRunning,
    latestResult: readonly(latestResult),
    start,
    recordCrossingEvents,
    finish,
  }
}
