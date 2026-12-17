import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import MeasurementQrCsv from '@/components/MeasurementQrCsv.vue'
import * as domain from '@/domain/measurementQrCsv'
import * as storage from '@/storage/measurementQrCsv'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'
import { qrCsvBusy } from '@/presentation/measurementQrCsv'
import { qrImportListRevision, qrWriteBusy } from '@/presentation/measurementQrImportUi'
import { createTestI18n, createTestI18nGlobal } from './testI18n'

const { intervals, ...fields } = aggregateMeasurementIntervals(qrHistory(1), 1)
const header = {
  ...fields,
  intervalCount: intervals.length,
  entryId: '12345678-1234-4000-8000-000000000001',
  formatVersion: 1,
  recordSchemaVersion: 1,
  originKind: 'qr-import',
  receivedAt: 0,
  savedAt: 1,
} as const
const output = {
  records: [{ header, sessionKey: 'sid_' + 'a'.repeat(64), recordNo: 1 }],
  chunks: [new Uint8Array([1, 2, 3])],
  bytes: 3,
  rows: 1,
  hasLongIntegers: true,
  zeroIntervalRecords: [],
}
const urls = {
  createObjectURL: vi.fn<typeof URL.createObjectURL>(),
  revokeObjectURL: vi.fn<typeof URL.revokeObjectURL>(),
}
enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.spyOn(domain, 'qrSessionKey').mockResolvedValue('sid_' + 'a'.repeat(64))
  vi.spyOn(storage, 'readSingleQrCsv').mockResolvedValue(output)
  vi.stubGlobal('URL', urls)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  qrWriteBusy.value = false
})
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
async function panel() {
  const view = mount(MeasurementQrCsv, {
    props: { header, blocked: false },
    global: createTestI18nGlobal('en'),
  })
  await flushPromises()
  const button = (label: string) => view.findAll('button').find((b) => b.text() === label)!
  await button('Export this measurement to CSV').trigger('click')
  return { view, button }
}

it.each(['single', 'selection'])(
  'shows local download help before preparation (%s)',
  async (source) => {
    const i18n = createTestI18n('ja')
    const batch = vi.spyOn(storage, 'readBatchQrCsv').mockResolvedValue(output)
    const target = source === 'single' ? { header } : { selection: [header] }
    const view = mount(MeasurementQrCsv, {
      props: { ...target, blocked: false },
      global: { plugins: [i18n] },
    })
    await flushPromises()
    await view.get('button[aria-expanded]').trigger('click')
    const guide = view.get<HTMLDetailsElement>('.format + details.destination-help')
    expect(view.find('.destination-help + .review').exists()).toBe(true)
    expect(guide.element.open).toBe(false)
    const summary = guide.get('summary')
    expect(summary.text()).toBe('保存先の確認方法')
    await view.get('select').setValue('intervals')
    await summary.trigger('click')
    expect(guide.element.open).toBe(true)
    for (const text of [
      'ほかのサイト',
      '変更前の設定',
      'このiPhone内',
      'このiPad内',
      '「ファイル」→「ブラウズ」',
      '保存先の項目があれば',
      'ダウンロード前に各ファイルの保存場所を確認する',
      '再準備',
      '端末バックアップ',
    ])
      expect(guide.text()).toContain(text)
    i18n.global.locale.value = 'en'
    await view.vm.$nextTick()
    expect(guide.element.open).toBe(true)
    expect(summary.text()).toBe('How to check where files are saved')
    for (const text of [
      'other sites',
      'Restore them after',
      'On My iPhone',
      'On My iPad',
      'Files → Browse',
      'if shown',
      'Ask where to save each file before downloading',
      'prepare the CSV again',
      'device backups',
    ])
      expect(guide.text()).toContain(text)
    await summary.trigger('click')
    expect(guide.element.open).toBe(false)
    expect(view.get('select').element.value).toBe('intervals')
    expect(view.get('.review').text()).toContain('Prepare CSV')
    expect(view.get('.review .privacy').text()).toContain('sync to the cloud')
    expect(storage.readSingleQrCsv).not.toHaveBeenCalled()
    expect(batch).not.toHaveBeenCalled()
    expect(urls.createObjectURL).not.toHaveBeenCalled()
  },
)

it('guards both clicks synchronously, warns before handoff and gives each URL its own grace period', async () => {
  const { button, view } = await panel()
  vi.useFakeTimers()
  for (let i = 0; i < 2; i++) {
    if (i) await button('Export this measurement to CSV').trigger('click')
    const prepare = button('Prepare CSV').element
    prepare.click()
    prepare.click()
    await flushPromises()
    expect(view.text()).toContain('Excel may round')
    expect(view.text()).not.toContain(header.sessionId)
    expect(urls.createObjectURL).toHaveBeenCalledTimes(i)
    urls.createObjectURL.mockReturnValueOnce('blob:copy' + i)
    const save = button('Save CSV').element
    save.click()
    save.click()
    await flushPromises()
    expect(view.text()).toContain('Download requested')
    expect(document.querySelector('a[download]')).toBeNull()
    vi.advanceTimersByTime(1000)
  }
  window.dispatchEvent(new Event('pagehide'))
  view.unmount()
  expect(urls.revokeObjectURL).not.toHaveBeenCalled()
  vi.advanceTimersByTime(58000)
  expect(urls.revokeObjectURL.mock.calls).toEqual([['blob:copy0']])
  vi.advanceTimersByTime(1000)
  expect(urls.revokeObjectURL.mock.calls).toEqual([['blob:copy0'], ['blob:copy1']])
  expect(storage.readSingleQrCsv).toHaveBeenCalledTimes(2)
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(2)
})

it.each([
  'discard',
  'format',
  'revision',
  'write',
  'blocked',
  'header',
  'hidden',
  'pagehide',
  'unmount',
])('invalidates delayed output on %s', async (why) => {
  const { button, view } = await panel()
  const late = deferred<typeof output>()
  vi.mocked(storage.readSingleQrCsv).mockReturnValueOnce(late.promise)
  await button('Prepare CSV').trigger('click')
  expect(qrCsvBusy.value).toBe(true)
  switch (why) {
    case 'discard':
      await button('Discard').trigger('click')
      break
    case 'format':
      await view.get('select').setValue('intervals')
      break
    case 'revision':
      qrImportListRevision.value++
      break
    case 'write':
      qrWriteBusy.value = true
      break
    case 'blocked':
      await view.setProps({ blocked: true })
      break
    case 'header':
      await view.setProps({ header: { ...header, revision: header.revision + 1 } })
      break
    case 'hidden':
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
      document.dispatchEvent(new Event('visibilitychange'))
      break
    case 'pagehide':
      window.dispatchEvent(new Event('pagehide'))
      break
    case 'unmount':
      view.unmount()
      break
  }
  expect(qrCsvBusy.value).toBe(false)
  late.resolve(output)
  await flushPromises()
  expect(button('Save CSV')).toBeUndefined()
  expect(urls.createObjectURL).not.toHaveBeenCalled()
})

it('ignores stale failure and finally while the next format is preparing', async () => {
  const first = deferred<typeof output>()
  const next = deferred<typeof output>()
  vi.mocked(storage.readSingleQrCsv)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(next.promise)
  const { button, view } = await panel()
  await button('Prepare CSV').trigger('click')
  await view.get('select').setValue('intervals')
  await button('Prepare CSV').trigger('click')
  first.reject(new Error('private'))
  await flushPromises()
  expect(qrCsvBusy.value).toBe(true)
  expect(view.text()).not.toContain('private')
  next.resolve(output)
  await flushPromises()
  expect(button('Save CSV')).toBeDefined()
})

it('clears the old matching key immediately and ignores delayed key completion', async () => {
  const pending = deferred<string>()
  vi.mocked(domain.qrSessionKey)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('private'))
  const { view, button } = await panel()
  await view.setProps({ header: { ...header, sessionId: 'different' } })
  pending.resolve('sid_stale')
  await flushPromises()
  expect(view.text()).not.toContain('sid_stale')
  expect(view.text()).toContain('Could not calculate')
  expect(button('Export this measurement to CSV').element.disabled).toBe(true)
})

it.each(['blob', 'size', 'url', 'click'])(
  'allows preparation again after %s failure',
  async (reason) => {
    const { view, button } = await panel()
    if (reason === 'blob') vi.stubGlobal('Blob', undefined)
    if (reason === 'size')
      vi.mocked(storage.readSingleQrCsv).mockResolvedValueOnce({ ...output, bytes: 4 })
    await button('Prepare CSV').trigger('click')
    await flushPromises()
    if (reason === 'url' || reason === 'click') {
      if (reason === 'url')
        urls.createObjectURL.mockImplementationOnce(() => {
          throw new Error('private')
        })
      else {
        urls.createObjectURL.mockReturnValueOnce('blob:failed')
        vi.mocked(HTMLAnchorElement.prototype.click).mockImplementationOnce(() => {
          throw new Error('private')
        })
      }
      await button('Save CSV').trigger('click')
    }
    expect(view.text()).toContain(
      reason === 'url' || reason === 'click' ? 'Could not request' : 'Could not create',
    )
    expect(view.text()).not.toContain('private')
    expect(button('Save CSV')).toBeUndefined()
    expect(urls.revokeObjectURL.mock.calls).toEqual(reason === 'click' ? [['blob:failed']] : [])
    vi.unstubAllGlobals()
    await button('Prepare CSV').trigger('click')
    await flushPromises()
    expect(button('Save CSV')).toBeDefined()
  },
)

it('explains an empty interval selection and keeps the chosen format', async () => {
  vi.mocked(storage.readSingleQrCsv).mockRejectedValueOnce(new domain.QrCsvError('no-intervals'))
  const { view, button } = await panel()
  await view.get('select').setValue('intervals')
  await button('Prepare CSV').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('There are no intervals')
  expect(view.get('select').element.value).toBe('intervals')
  expect(button('Save CSV')).toBeUndefined()
})

it('requires fresh consent for interval gaps and releases selection-specific output', async () => {
  const other = { ...header, sessionId: 'other' }
  const empty = { ...header, intervalCount: 0 }
  const records = [
    { header: empty, sessionKey: 'sid_empty', recordNo: 1 },
    { header: other, sessionKey: 'sid_live', recordNo: 2 },
  ]
  const read = vi
    .spyOn(storage, 'readBatchQrCsv')
    .mockResolvedValue({ ...output, records, zeroIntervalRecords: [1] })
  const view = mount(MeasurementQrCsv, {
    props: { selection: [empty, other], blocked: false },
    global: createTestI18nGlobal('en'),
  })
  const button = (name: string) => view.findAll('button').find((b) => b.text() === name)!
  await button('Export selected measurements to CSV').trigger('click')
  await view.get('select').setValue('intervals')
  async function prepare() {
    await button('Prepare CSV').trigger('click')
    await flushPromises()
  }
  await prepare()
  const details = view.get<HTMLDetailsElement>('details.records')
  expect(details.element.open).toBe(false)
  expect(view.get('[role="status"]').text()).toBe('CSV ready')
  expect(view.get('.review').text()).toContain('Measurements 2')
  expect(view.text()).toContain('refresh the list')
  expect(view.text()).not.toContain('refresh the details')
  await view.get('.records > summary').trigger('click')
  expect(details.element.open).toBe(true)
  expect(details.findAll('ol li strong').map((item) => item.text())).toEqual([
    'Record no. 1',
    'Record no. 2',
  ])
  for (const key of details.findAll<HTMLDetailsElement>('ol details')) {
    await key.get('summary').trigger('click')
    expect(key.element.open).toBe(true)
  }
  expect(details.findAll('ol li code').map((item) => item.text())).toEqual([
    'sid_empty',
    'sid_live',
  ])
  expect(view.get('.review').text()).toContain('Measurements without intervals (1) · Record no. 1')
  // Dispatch directly past the native disabled state to exercise the handler as well.
  button('Save CSV').element.dispatchEvent(new MouseEvent('click'))
  expect(urls.createObjectURL).not.toHaveBeenCalled()
  expect(button('Save CSV').element.disabled).toBe(true)
  const help = view.get('.destination-help summary')
  await help.trigger('click')
  expect(view.get('input').element.checked).toBe(false)
  expect(button('Save CSV').element.disabled).toBe(true)
  await view.get('input').setValue(true)
  await help.trigger('click')
  expect(view.get('input').element.checked).toBe(true)
  expect(button('Save CSV').element.disabled).toBe(false)
  expect(details.element.open).toBe(true)
  expect(read).toHaveBeenCalledTimes(1)
  await view.get('select').setValue('sessions')
  await view.get('select').setValue('intervals')
  await prepare()
  expect(button('Save CSV').element.disabled).toBe(true)
  await view.get('input').setValue(true)
  await view.setProps({ selection: [other] })
  expect(button('Save CSV')).toBeUndefined()
  expect(urls.createObjectURL).not.toHaveBeenCalled()
  await view.setProps({ selection: [other, empty] })
  for (let i = 0; i < 2; i++) {
    await button('Export selected measurements to CSV').trigger('click')
    await view.get('select').setValue('intervals')
    await prepare()
    expect(button('Save CSV').element.disabled).toBe(true)
    expect(view.get('input').element.checked).toBe(false)
    await view.get('input').setValue(true)
    expect(button('Save CSV').element.disabled).toBe(false)
    if (!i) await button('Discard').trigger('click')
  }
  expect(read).toHaveBeenCalledTimes(4)
  button('Save CSV').element.click()
  expect(urls.createObjectURL).toHaveBeenCalledTimes(1)
})

it.each(['sessions', 'intervals'] as const)(
  'offers no partial file after batch failure (%s)',
  async (format) => {
    const other = { ...header, sessionId: 'other' }
    vi.spyOn(storage, 'readBatchQrCsv').mockRejectedValue(
      new domain.QrCsvError('selection-changed'),
    )
    const view = mount(MeasurementQrCsv, {
      props: { selection: [other, header], blocked: false },
      global: createTestI18nGlobal('en'),
    })
    const button = (name: string) => view.findAll('button').find((b) => b.text() === name)!
    const blob = vi.spyOn(globalThis, 'Blob')
    await button('Export selected measurements to CSV').trigger('click')
    await view.get('select').setValue(format)
    await button('Prepare CSV').trigger('click')
    await flushPromises()
    expect(view.text()).toContain('Could not match')
    expect(button('Save CSV')).toBeUndefined()
    expect(blob).not.toHaveBeenCalled()
    expect(urls.createObjectURL).not.toHaveBeenCalled()
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled()
    expect(document.querySelector('a[download]')).toBeNull()
  },
)

it('blocks a Prepare retap on the help but accepts a deliberate toggle', async () => {
  const { view, button } = await panel()
  const guide = view.get<HTMLDetailsElement>('.destination-help')
  const tap = { detail: 1, clientX: 80, clientY: 350, cancelable: true }
  button('Prepare CSV').element.dispatchEvent(new MouseEvent('click', tap))
  await flushPromises()
  const summary = guide.get('summary').element
  summary.dispatchEvent(new MouseEvent('click', tap))
  expect(guide.element.open).toBe(false)
  summary.dispatchEvent(new MouseEvent('click', { ...tap, clientY: 450 }))
  expect(guide.element.open).toBe(true)
  expect(view.get('.review .warning').text()).toContain('Excel')
  expect(button('Save CSV').element.disabled).toBe(false)
  expect(urls.createObjectURL).not.toHaveBeenCalled()
})

it('ignores a second tap on Prepare but accepts an explicit save synchronously', async () => {
  const { button } = await panel()
  const tap = { detail: 1, clientX: 80, clientY: 350 }
  button('Prepare CSV').element.dispatchEvent(new MouseEvent('click', tap))
  await flushPromises()
  button('Save CSV').element.dispatchEvent(new MouseEvent('click', tap))
  expect(urls.createObjectURL).not.toHaveBeenCalled()
  button('Save CSV').element.dispatchEvent(new MouseEvent('click', { ...tap, clientY: 450 }))
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
})

it.each(['hidden', 'pagehide'])('requires a fresh copy after resuming from %s', async (event) => {
  const { button, view } = await panel()
  await button('Prepare CSV').trigger('click')
  await flushPromises()
  expect(view.get('.snapshot').text()).toContain('sid_aaaaaaaaaaaa…')
  expect(view.get('.review').text()).toContain('sync to the cloud when you reconnect')
  expect(view.text()).toContain('refresh the details')
  if (event === 'hidden') {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
  } else {
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('pageshow'))
  }
  await flushPromises()
  expect(button('Save CSV')).toBeUndefined()
  await button('Export this measurement to CSV').trigger('click')
  expect(button('Save CSV')).toBeUndefined()
  await button('Prepare CSV').trigger('click')
  await flushPromises()
  expect(button('Save CSV')).toBeDefined()
  expect(storage.readSingleQrCsv).toHaveBeenCalledTimes(2)
  expect(urls.createObjectURL).not.toHaveBeenCalled()
})
