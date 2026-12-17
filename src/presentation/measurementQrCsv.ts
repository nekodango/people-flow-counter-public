import { qrError, qrImportListRevision, qrWriteBusy } from './measurementQrImportUi'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { qrSessionKey, QrCsvError, type QrCsvFormat } from '@/domain/measurementQrCsv'
import { CsvInputLimit, readBatchQrCsv, readSingleQrCsv } from '@/storage/measurementQrCsv'
import type { QrImportHeader } from '@/types/measurementQrImport'

export const qrCsvBusy = ref(false)

async function prepareDownload(
  format: QrCsvFormat,
  target: QrImportHeader | readonly QrImportHeader[],
  signal: AbortSignal,
  progress: (done: number) => void,
) {
  const result =
    'sessionId' in target
      ? await readSingleQrCsv(format, target, signal)
      : await readBatchQrCsv(format, target, signal, undefined, progress)
  const { chunks, bytes, rows, hasLongIntegers, zeroIntervalRecords, records } = result
  signal.throwIfAborted()
  const blob = new Blob([...chunks], { type: 'text/csv;charset=utf-8' })
  if (blob.size !== bytes) throw new Error('Blob size mismatch')
  const preparedAt = new Date().toISOString()
  const name = 'pfc-qr-' + format + '-' + preparedAt.replace(/[-:.]/g, '') + '.csv'
  return {
    format,
    blob,
    name,
    preparedAt,
    bytes,
    rows,
    hasLongIntegers,
    zeroIntervalRecords,
    records,
  }
}

export type PreparedCsv = Awaited<ReturnType<typeof prepareDownload>>

// Each successful handoff owns its URL until the browser has had time to consume it.
export function requestCsvDownload({ blob, name }: PreparedCsv) {
  const link = document.createElement('a')
  if (!('download' in link) || !URL.revokeObjectURL) throw new Error('Download unavailable')
  const url = URL.createObjectURL(blob)
  try {
    link.href = url
    link.download = name
    document.body.append(link)
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  } finally {
    link.remove()
  }
}

export function useQrCsv(
  props: Readonly<{
    header?: QrImportHeader
    selection?: readonly QrImportHeader[]
    blocked: boolean
  }>,
) {
  const key = ref('')
  const keyFailed = ref(false)
  const open = ref(false)
  const format = ref<QrCsvFormat>('sessions')
  const done = ref(0)
  const consent = ref(false)
  const ready = shallowRef<PreparedCsv>()
  const notice = ref<
    | 'oneInput'
    | 'totalInput'
    | 'recordsLimit'
    | 'rowsLimit'
    | 'bytesLimit'
    | 'keyError'
    | 'zero'
    | 'changed'
    | 'failed'
    | 'downloadError'
    | 'requested'
  >()
  const readError = ref('')
  let controller: AbortController | undefined

  function invalidate() {
    if (controller) {
      controller.abort()
      controller = undefined
      qrCsvBusy.value = false
    }
    consent.value = false
    done.value = 0
    ready.value = undefined
    notice.value = undefined
    readError.value = ''
  }
  function close() {
    invalidate()
    open.value = false
    format.value = 'sessions'
  }
  watch(
    () => props.header,
    async (header, _, cleanup) => {
      close()
      key.value = ''
      keyFailed.value = false
      if (!header) return
      let current = true
      cleanup(() => {
        current = false
      })
      try {
        const result = await qrSessionKey(header.sessionId)
        if (current) key.value = result
      } catch {
        if (current) keyFailed.value = true
      }
    },
    { immediate: true, flush: 'sync' },
  )
  watch([() => props.selection, () => props.blocked, qrWriteBusy, qrImportListRevision], close, {
    flush: 'sync',
  })
  watch(format, invalidate, { flush: 'sync' })
  function blocked() {
    return props.blocked || qrWriteBusy.value || document.hidden
  }
  function toggle() {
    if (open.value) close()
    else if ((props.selection?.length || key.value) && !blocked()) {
      invalidate()
      open.value = true
    }
  }
  async function prepare() {
    const target = props.header ?? props.selection
    if (
      !target ||
      !open.value ||
      !(key.value || props.selection?.length) ||
      blocked() ||
      qrCsvBusy.value ||
      ready.value
    )
      return
    invalidate()
    const task = new AbortController()
    controller = task
    qrCsvBusy.value = true
    try {
      const result = await prepareDownload(format.value, target, task.signal, (n) => {
        if (!task.signal.aborted) done.value = n
      })
      if (!task.signal.aborted && !blocked()) ready.value = result
    } catch (e) {
      if (task.signal.aborted) return
      if (e instanceof QrCsvError) {
        if (e.code === 'no-intervals') notice.value = 'zero'
        else if (e instanceof CsvInputLimit) notice.value = e.reason
        else if (e.code === 'record-limit') notice.value = 'recordsLimit'
        else if (e.code === 'row-limit') notice.value = 'rowsLimit'
        else if (e.code === 'byte-limit') notice.value = 'bytesLimit'
        else notice.value = e.code === 'hash-unavailable' ? 'keyError' : 'changed'
      } else {
        const reason = qrError(e, '')
        if (reason === 'invalid') notice.value = 'changed'
        else if (reason) readError.value = reason
        else notice.value = 'failed'
      }
    } finally {
      if (controller === task) {
        controller = undefined
        qrCsvBusy.value = false
      }
    }
  }
  const canSave = computed(() => {
    const copy = ready.value
    return (
      !!copy && (copy.format !== 'intervals' || !copy.zeroIntervalRecords.length || consent.value)
    )
  })
  function save() {
    const copy = ready.value
    if (!copy || blocked() || !canSave.value) return
    invalidate()
    try {
      requestCsvDownload(copy)
      close()
      notice.value = 'requested'
    } catch {
      notice.value = 'downloadError'
    }
  }
  function visibility() {
    if (document.hidden) close()
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', close)
  })
  onBeforeUnmount(() => {
    close()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', close)
  })
  return {
    done,
    consent,
    key,
    keyFailed,
    open,
    format,
    ready,
    notice,
    readError,
    toggle,
    prepare,
    canSave,
    save,
    close,
  }
}
