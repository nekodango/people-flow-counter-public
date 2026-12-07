import { vi } from 'vitest'

type RequestLock = (
  name: string,
  options: LockOptions,
  callback: LockGrantedCallback<Promise<boolean>>,
) => Promise<boolean>

/** Only the non-waiting exclusive request used by autosave. */
export function stubMeasurementLocks() {
  const held = new Set<string>()
  const request = vi.fn<RequestLock>(async (name, options, callback) => {
    if (held.has(name)) return callback(null)
    held.add(name)
    try {
      return await callback({ name, mode: options.mode ?? 'exclusive' })
    } finally {
      held.delete(name)
    }
  })
  vi.stubGlobal('navigator', { locks: { request } })
  return { request, held }
}
