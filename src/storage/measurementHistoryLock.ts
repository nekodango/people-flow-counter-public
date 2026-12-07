import { computed, ref } from 'vue'

const LOCK_NAME = 'people-flow-counter:measurement-history'

/** Runs work under a fresh exclusive lock. The callback promise defines its lifetime. */
export async function withMeasurementHistoryLock(work: () => Promise<void>): Promise<boolean> {
  const locks = globalThis.navigator?.locks
  if (!locks) return false
  return locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
    if (!lock) return false
    await work()
    return true
  })
}

/** Successive measurements in one tab can overlap while an older final save drains. */
export function createAutosaveLockOwner(previousRequest = Promise.resolve()) {
  const writers = ref(0)
  let acquired: Promise<boolean>
  let releaseLock: () => void

  function leave() {
    if (--writers.value === 0) releaseLock()
  }

  async function acquire(): Promise<(() => void) | null> {
    if (writers.value === 0) {
      const held = new Promise<void>((resolve) => {
        releaseLock = resolve
      })
      acquired = new Promise<boolean>((ready) => {
        // The previous callback may have returned just before another measurement starts.
        // Wait for our own release notification before making a new non-waiting request.
        const request = previousRequest.then(() =>
          withMeasurementHistoryLock(() => {
            ready(true)
            return held
          }),
        )
        previousRequest = request.then(
          (granted) => {
            if (!granted) ready(false)
          },
          () => ready(false),
        )
      })
    }
    writers.value++
    if (await acquired) return leave
    leave()
    return null
  }
  return { acquire, busy: computed(() => writers.value > 0) }
}
