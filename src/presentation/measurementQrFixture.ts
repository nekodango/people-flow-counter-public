import type { MeasurementHistoryDetail } from '@/types/measurementHistory'
import type { MinuteRow } from '@/types/minuteAggregation'

export const deviceFixtureHours = [1, 4, 8, 24] as const
export type DeviceFixtureHours = (typeof deviceFixtureHours)[number]

export function deviceQrHistory(hours: DeviceFixtureHours): MeasurementHistoryDetail {
  const detail = qrHistory(hours)
  if (hours === 4) return detail

  const sessionId = `${detail.session.sessionId}-${hours}h`
  return {
    session: { ...detail.session, sessionId },
    minutes: detail.minutes.map((row) => ({ ...row, sessionId })),
  }
}

/** Repeatable counts and observation gaps, including partial first/last minutes. */
export function qrHistory(
  hours: number,
  start = '2026-12-08T14:37:12.345Z',
  timeZone = 'Asia/Tokyo',
): MeasurementHistoryDetail {
  const sessionId = '測定-QR-20261208'
  const startedAt = Date.parse(start)
  const checkpointAt = startedAt + hours * 3_600_000
  let seed = 20261208
  function next() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed
  }
  const minutes: MinuteRow[] = []
  let totalIn = 0
  let totalOut = 0
  for (let cursor = startedAt; cursor < checkpointAt;) {
    const minuteStart = cursor - (cursor % 60_000)
    const measuredMs = Math.min(minuteStart + 60_000, checkpointAt) - cursor
    const incoming = (next() >>> 16) % 21
    const outgoing = (next() >>> 16) % 17
    const observedMs = next() % (measuredMs + 1)
    minutes.push({ sessionId, minuteStart, in: incoming, out: outgoing, measuredMs, observedMs })
    totalIn += incoming
    totalOut += outgoing
    cursor += measuredMs
  }
  return {
    session: {
      schemaVersion: 1,
      sessionId,
      revision: 3,
      timeZone,
      startedAt,
      checkpointAt,
      endedAt: checkpointAt,
      status: 'completed',
      endReason: 'user-finish',
      sourceKind: 'camera',
      totalIn,
      totalOut,
      lastSavedAt: checkpointAt + 4321,
    },
    minutes,
  }
}
