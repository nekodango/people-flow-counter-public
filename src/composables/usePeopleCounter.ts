import { computed, readonly, ref } from 'vue'

import type { LineCrossingDirection, LineCrossingEvent } from '@/types/lineCrossing'

function createEventKey(event: LineCrossingEvent): string {
  return JSON.stringify([event.lineId, event.trackingId, event.direction, event.crossedAt])
}

export function usePeopleCounter() {
  const aToBCount = ref(0)
  const bToACount = ref(0)
  const inDirection = ref<LineCrossingDirection>('A_TO_B')
  let latestEventTimestamp: number | null = null
  const processedKeysAtLatestTimestamp = new Set<string>()

  const inCount = computed(() =>
    inDirection.value === 'A_TO_B' ? aToBCount.value : bToACount.value,
  )
  const outCount = computed(() =>
    inDirection.value === 'A_TO_B' ? bToACount.value : aToBCount.value,
  )
  const total = computed(() => aToBCount.value + bToACount.value)

  function addEvents(events: readonly LineCrossingEvent[]): LineCrossingEvent[] {
    const accepted: LineCrossingEvent[] = []
    for (const event of events) {
      if (latestEventTimestamp === null || event.timestamp > latestEventTimestamp) {
        latestEventTimestamp = event.timestamp
        processedKeysAtLatestTimestamp.clear()
      } else if (event.timestamp < latestEventTimestamp) {
        continue
      }

      const eventKey = createEventKey(event)
      if (processedKeysAtLatestTimestamp.has(eventKey)) continue
      processedKeysAtLatestTimestamp.add(eventKey)

      if (event.direction === 'A_TO_B') {
        aToBCount.value += 1
      } else {
        bToACount.value += 1
      }
      accepted.push(event)
    }
    return accepted
  }

  function reverseDirection(): void {
    inDirection.value = inDirection.value === 'A_TO_B' ? 'B_TO_A' : 'A_TO_B'
  }

  function resetCounts(): void {
    aToBCount.value = 0
    bToACount.value = 0
    latestEventTimestamp = null
    processedKeysAtLatestTimestamp.clear()
  }

  return {
    aToBCount: readonly(aToBCount),
    bToACount: readonly(bToACount),
    inDirection: readonly(inDirection),
    inCount,
    outCount,
    total,
    addEvents,
    reverseDirection,
    resetCounts,
  }
}
