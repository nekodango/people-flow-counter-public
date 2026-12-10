import { withMeasurementHistoryLock } from './measurementHistoryLock'

export const HISTORY_STORES = ['sessions', 'minutes']
export const QR_STORES = ['qrImports', 'qrImportDetails']
export const ALL_STORES = [...HISTORY_STORES, ...QR_STORES]

function checkStore(tx: IDBTransaction, name: string, key: string | string[], index?: string) {
  if (!tx.db.objectStoreNames.contains(name))
    throw new DOMException('Missing store: ' + name, 'DataError')
  const store = tx.objectStore(name)
  if (
    store.autoIncrement ||
    JSON.stringify(store.keyPath) !== JSON.stringify(key) ||
    store.indexNames.length !== (index ? 1 : 0)
  )
    throw new DOMException('Unexpected store structure: ' + name, 'DataError')
  if (index) {
    if (!store.indexNames.contains(index))
      throw new DOMException('Missing index: ' + index, 'DataError')
    const i = store.index(index)
    if (i.keyPath !== index || i.unique || i.multiEntry)
      throw new DOMException('Unexpected index: ' + index, 'DataError')
  }
}

function checkSchema(tx: IDBTransaction, version: number) {
  if (tx.db.objectStoreNames.length !== (version === 1 ? 2 : 4))
    throw new DOMException('Unexpected database stores', 'DataError')
  checkStore(tx, 'sessions', 'sessionId', 'startedAt')
  checkStore(tx, 'minutes', ['sessionId', 'minuteStart'])
  if (version === 2) {
    checkStore(tx, 'qrImports', 'sessionId', 'savedAt')
    checkStore(tx, 'qrImportDetails', 'sessionId')
  }
}

function openDatabase(
  mode: 'normal' | 'existing' | 'upgrade',
  boundedWait = false,
): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) throw new DOMException('IndexedDB unavailable', 'NotSupportedError')
    // Unversioned open creates v1 on an empty site and never upgrades an existing DB.
    const request =
      mode === 'upgrade'
        ? indexedDB.open('people-flow-counter', 2)
        : indexedDB.open('people-flow-counter')
    let blocked = false
    let missing = false
    let failure: unknown
    // A queued request may not reach onblocked until an older tab processes versionchange.
    // Mark it blocked before releasing the migration lock so a late upgrade always aborts.
    const waitMs = 5000
    let deadline = boundedWait ? performance.now() + waitMs : undefined
    const timer = boundedWait ? setTimeout(stopWaiting, waitMs) : undefined
    function stopWaiting() {
      clearTimeout(timer)
      blocked = true
      reject(new DOMException('Close other history connections and retry', 'BlockedError'))
    }
    function finishWaiting() {
      clearTimeout(timer)
      // IndexedDB events and timer callbacks use different task queues.
      if (deadline !== undefined && performance.now() >= deadline) stopWaiting()
      deadline = undefined
    }
    request.onblocked = stopWaiting
    request.onupgradeneeded = ({ oldVersion }) => {
      finishWaiting()
      const tx = request.transaction!
      const db = request.result
      missing = mode === 'existing' && oldVersion === 0
      if (blocked || missing) {
        tx.abort()
        return
      }
      try {
        if (oldVersion === 0) {
          db.createObjectStore('sessions', { keyPath: 'sessionId' }).createIndex(
            'startedAt',
            'startedAt',
          )
          db.createObjectStore('minutes', { keyPath: ['sessionId', 'minuteStart'] })
        }
        checkSchema(tx, 1)
        if (mode === 'upgrade') {
          db.createObjectStore('qrImports', { keyPath: 'sessionId' }).createIndex(
            'savedAt',
            'savedAt',
          )
          db.createObjectStore('qrImportDetails', { keyPath: 'sessionId' })
          checkSchema(tx, 2)
        }
      } catch (error) {
        failure = error
        tx.abort()
      }
    }
    request.onerror = () => {
      clearTimeout(timer)
      if (missing && request.error?.name === 'AbortError') resolve(null)
      else reject(failure ?? request.error)
    }
    request.onsuccess = () => {
      finishWaiting()
      const db = request.result
      db.onversionchange = () => db.close()
      if (blocked) {
        db.close()
        return
      }
      try {
        if (db.version > 2) throw new DOMException('Unsupported database version', 'VersionError')
        if (db.version === 2) {
          if (db.objectStoreNames.length !== ALL_STORES.length)
            throw new DOMException('Unexpected v2 stores', 'DataError')
          checkSchema(db.transaction(Array.from(db.objectStoreNames)), 2)
        }
        resolve(db)
      } catch (error) {
        db.close()
        reject(error)
      }
    }
  })
}

export function openMeasurementHistory(): Promise<IDBDatabase>
export function openMeasurementHistory(mode: 'existing'): Promise<IDBDatabase | null>
export function openMeasurementHistory(mode?: 'existing') {
  return openDatabase(mode === 'existing' ? 'existing' : 'normal')
}

export function openExistingQrDatabase() {
  return openDatabase('existing', true)
}

/** Only the confirmed first QR save calls this migration. */
export async function migrateQrImportStorage(): Promise<void> {
  if (!globalThis.navigator?.locks)
    throw new DOMException('Web Locks unavailable', 'NotSupportedError')
  const acquired = await withMeasurementHistoryLock(async () => {
    const db = await openDatabase('upgrade', true)
    db!.close()
  })
  if (!acquired) throw new DOMException('Measurement lock held', 'BlockedError')
}

export type Receive = <T>(request: IDBRequest<T>, handle: (value: T) => void) => void

/** Run dependent requests in the active IDB event, and publish the result only after commit. */
export function transact<T = void>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  schedule: (tx: IDBTransaction, receive: Receive, result: (value: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (db.version > 2) throw new DOMException('Unsupported database version', 'VersionError')
    const tx = db.transaction(stores, mode)
    let result: T
    let failure: unknown
    function run(action: () => void) {
      try {
        action()
      } catch (error) {
        failure = error
        tx.abort()
      }
    }
    const receive: Receive = (request, handle) => {
      request.onsuccess = () => run(() => handle(request.result))
    }
    tx.onerror = (event) => {
      const error = (event.target as IDBRequest).error
      // Abort explicitly even if a connection-level error listener cancels the default action.
      // Pending requests also emit AbortError after an abort has already started.
      if (error && error.name !== 'AbortError') {
        event.preventDefault()
        failure = error
        tx.abort()
      }
    }
    tx.onabort = () =>
      reject(failure ?? tx.error ?? new DOMException('History transaction aborted', 'AbortError'))
    tx.oncomplete = () => resolve(result)
    run(() =>
      schedule(tx, receive, (value) => {
        result = value
      }),
    )
  })
}
