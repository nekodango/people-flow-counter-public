import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import MeasurementQrCsv from '@/components/MeasurementQrCsv.vue'
import * as csv from '@/domain/measurementQrCsv'
import MeasurementQrImportHistory from '@/components/MeasurementQrImportHistory.vue'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'
import { migrateQrImportStorage, openMeasurementHistory } from '@/storage/measurementDatabase'
import * as storage from '@/storage/measurementQrImport'
import { stubMeasurementLocks } from './testMeasurementLocks'
import { createTestI18nGlobal } from './testI18n'

const transfer = { formatVersion: 1 as const, ...aggregateMeasurementIntervals(qrHistory(4), 1) }
let db: IDBDatabase
enableAutoUnmount(afterEach)
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  stubMeasurementLocks()
  await migrateQrImportStorage()
  db = await openMeasurementHistory()
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true
    },
  })
})
afterEach(() => {
  db.close()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  document.body.replaceChildren()
})
function viewer(locale: 'ja' | 'en' = 'en') {
  return mount(MeasurementQrImportHistory, {
    props: { blocked: false },
    global: createTestI18nGlobal(locale),
    attachTo: document.body,
  })
}
function button(view: VueWrapper, label: string) {
  const result = view.findAll('button').find((b) => b.text() === label)
  if (!result) throw new Error('Missing button: ' + label)
  return result
}
async function showDetail(view: VueWrapper) {
  await vi.waitFor(() => expect(view.find('li').exists()).toBe(true))
  await view.get('li button').trigger('click')
  await vi.waitFor(() => expect(view.find('tbody').exists()).toBe(true))
}

function batchSelection(view: VueWrapper) {
  return view.getComponent(MeasurementQrCsv).props('selection')!
}

async function deleteFirst(view: VueWrapper) {
  await showDetail(view)
  await button(view, 'Delete QR result').trigger('click')
  await button(view, 'Delete').trigger('click')
}

it('pages only headers on demand, reads selected details and displays 60 received rows per page', async () => {
  const small = { ...aggregateMeasurementIntervals(qrHistory(0), 1), formatVersion: 1 as const }
  for (let i = 0; i < 20; i++) await storage.saveQrImport(db, { ...small, sessionId: String(i) }, i)
  await storage.saveQrImport(db, transfer, 1)
  const list = vi.spyOn(storage, 'listQrImports')
  const get = vi.spyOn(storage, 'getQrImport')
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li')).toHaveLength(20))
  expect(list.mock.calls[0]?.slice(1)).toEqual([0, 21])
  expect(get).not.toHaveBeenCalled()
  await button(view, 'Next page').trigger('click')
  await vi.waitFor(() => expect(view.findAll('li')).toHaveLength(1))
  await button(view, 'Previous page').trigger('click')
  await showDetail(view)
  expect(view.text()).toContain('4373')
  expect(view.findAll('tbody tr')).toHaveLength(60)
  for (let i = 0; i < 4; i++) await button(view, 'Next page').trigger('click')
  expect(view.findAll('tbody tr')).toHaveLength(1)
})

it.each(['deleted', 'missing', 'changed', 'failed'] as const)(
  'checks the confirmation generation before deletion (%s)',
  async (status) => {
    const saved = await storage.saveQrImport(db, transfer, 1)
    if (saved.status !== 'saved') throw new Error('fixture')
    const view = viewer()
    await vi.waitFor(() => expect(view.find('li input').exists()).toBe(true))
    await view.get('li input').setValue(true)
    const original = batchSelection(view)
    await showDetail(view)
    await view.setProps({ blocked: true })
    expect(button(view, 'Delete QR result').attributes('disabled')).toBeDefined()
    await view.setProps({ blocked: false })
    await button(view, 'Delete QR result').trigger('click')
    expect(document.activeElement).toBe(button(view, 'Cancel').element)
    expect(view.get('dialog').text()).toContain('4373')
    await button(view, 'Cancel').trigger('click')
    expect(await storage.listQrImports(db)).toHaveLength(1)
    await button(view, 'Back to list').trigger('click')
    await vi.waitFor(() => expect(view.find('li input:checked').exists()).toBe(true))
    expect(batchSelection(view)).toEqual(original)
    await showDetail(view)
    await button(view, 'Delete QR result').trigger('click')
    if (status === 'changed' || status === 'missing') await storage.deleteQrImport(db, saved.header)
    if (status === 'changed') await storage.saveQrImport(db, transfer, 2)
    if (status === 'failed')
      vi.spyOn(storage, 'deleteQrImport').mockRejectedValueOnce(new Error('abort'))
    await button(view, 'Delete').trigger('click')
    const message = {
      changed: 'registered this result again',
      missing: 'already been deleted',
      deleted: 'QR result deleted',
      failed: 'Could not delete',
    }
    await vi.waitFor(() => expect(view.text()).toContain(message[status]))
    expect(await storage.listQrImports(db)).toHaveLength(
      status === 'failed' || status === 'changed' ? 1 : 0,
    )
    await vi.waitFor(() =>
      expect(view.findAll('tbody tr')).toHaveLength(status === 'failed' ? 60 : 0),
    )
    if (status === 'failed') await button(view, 'Back to list').trigger('click')
    await vi.waitFor(() => expect(view.find('.selection-summary').exists()).toBe(true))
    expect(batchSelection(view)).toEqual(status === 'deleted' ? [] : original)
    expect(view.find('li [role="alert"]').exists()).toBe(status === 'changed')
  },
)

it('removes only the deleted selection and requires a fresh CSV for the remaining two', async () => {
  vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
  for (const sessionId of ['a', 'b', 'c'])
    await storage.saveQrImport(db, { ...transfer, sessionId }, 1)
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(3))
  const boxes = view.findAll('li input')
  for (const i of [2, 0, 1]) await boxes[i]!.setValue(true)
  const [first, removed, last] = batchSelection(view)
  expect(view.get('.selection-summary').text()).toContain('Selected measurements · 3 / 50')
  const action = 'Export selected measurements to CSV'
  await button(view, action).trigger('click')
  await button(view, 'Prepare CSV').trigger('click')
  await vi.waitFor(() => expect(view.get('.snapshot').text()).toContain('Measurements 3'))
  const oldSave = button(view, 'Save CSV').element
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click')
  await deleteFirst(view)
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(2))
  expect(await storage.getQrImport(db, removed!.sessionId)).toBeNull()
  const summary = view.get('.selection-summary').text()
  expect(summary).toContain('Selected measurements · 2 / 50')
  expect(summary).toContain('Total intervals · 482 / 50,000')
  expect(summary).toContain('Selected on other pages · 0')
  expect(batchSelection(view)).toEqual([first, last])
  expect(view.findAll('li input:checked')).toHaveLength(2)
  expect(view.get('[role="status"]').text()).toContain('removed from the CSV selection')
  expect(button(view, action).attributes('disabled')).toBeUndefined()
  expect(view.find('.csv select').exists()).toBe(false)
  oldSave.dispatchEvent(new MouseEvent('click'))
  expect(download).not.toHaveBeenCalled()
  await button(view, action).trigger('click')
  expect(view.find('.csv .save').exists()).toBe(false)
  await button(view, 'Prepare CSV').trigger('click')
  await vi.waitFor(() => expect(view.get('.snapshot').text()).toContain('Measurements 2'))
  expect(view.get('.snapshot').text()).toContain('Data rows 2')
  expect(view.get<HTMLButtonElement>('.csv .save').element.disabled).toBe(false)
  expect(download).not.toHaveBeenCalled()
})

it('announces the last deselection in Japanese and disables empty batch actions', async () => {
  await storage.saveQrImport(db, transfer, 1)
  const view = viewer('ja')
  await vi.waitFor(() => expect(view.find('li input').exists()).toBe(true))
  await view.get('li input').setValue(true)
  await showDetail(view)
  const live = view.get('[role="status"]').element
  const notices: string[] = []
  const observer = new MutationObserver(() => {
    if (!view.find('dialog[open]').exists()) notices.push(live.textContent!)
  })
  observer.observe(live, { childList: true })
  await button(view, 'QR受信結果を削除').trigger('click')
  await button(view, '削除する').trigger('click')
  await vi.waitFor(() =>
    expect(view.get('.selection-summary').text()).toContain('選択件数 · 0 / 50'),
  )
  observer.disconnect()
  expect(live.isConnected).toBe(true)
  expect(notices).toEqual([expect.stringContaining('CSV出力の選択から1件外しました')])
  expect(view.text()).toContain('合計区間数 · 0 / 50,000')
  expect(view.text()).toContain('他ページ選択数 · 0')
  expect(view.text()).not.toContain('一括出力を終了')
  for (const label of ['全解除', '選んだ計測をCSVに出力'])
    expect(button(view, label).attributes('disabled')).toBeDefined()
})

it('keeps the selection when deleting an unselected result', async () => {
  for (const sessionId of ['unselected-a', 'unselected-b'])
    await storage.saveQrImport(db, { ...transfer, sessionId }, 1)
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(2))
  await view.findAll('li input')[1]!.setValue(true)
  const original = batchSelection(view)
  await deleteFirst(view)
  await vi.waitFor(() => expect(view.findAll('li input:checked')).toHaveLength(1))
  expect(batchSelection(view)).toEqual(original)
  expect(view.get('[role="status"]').text()).toBe('QR result deleted.')
})

it.each(['entryId', 'revision'] as const)(
  'does not remove or replace a stale selection when deleting a different %s',
  async (field) => {
    vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
    const saved = await storage.saveQrImport(db, transfer, 1)
    if (saved.status !== 'saved') throw new Error('fixture')
    const view = viewer()
    await vi.waitFor(() => expect(view.find('li input').exists()).toBe(true))
    await view.get('li input').setValue(true)
    const original = batchSelection(view)[0]!
    if (field === 'entryId') {
      await storage.deleteQrImport(db, saved.header)
      await storage.saveQrImport(db, transfer, 2)
    } else {
      // Isolate the revision check with the same session and entry IDs.
      const tx = db.transaction('qrImports', 'readwrite')
      tx.objectStore('qrImports').put({ ...saved.header, revision: original.revision + 1 })
      await new Promise<void>((resolve) => {
        tx.oncomplete = () => resolve()
      })
    }
    await button(view, 'Refresh').trigger('click')
    await vi.waitFor(() => expect(view.get('li [role="alert"]').text()).toContain('select again'))
    expect(batchSelection(view)[0]).toBe(original)
    await showDetail(view)
    const actual = view.getComponent(MeasurementQrCsv).props('header')!
    expect(actual.sessionId).toBe(original.sessionId)
    expect(actual[field]).not.toBe(original[field])
    await button(view, 'Delete QR result').trigger('click')
    await button(view, 'Delete').trigger('click')
    await vi.waitFor(() => expect(view.text()).toContain('Selected on other pages · 1'))
    expect(view.get('[role="status"]').text()).toBe('QR result deleted.')
    expect(batchSelection(view)[0]).toBe(original)
    await button(view, 'Export selected measurements to CSV').trigger('click')
    await button(view, 'Prepare CSV').trigger('click')
    await vi.waitFor(() =>
      expect(view.text()).toContain('Refresh the list, clear the selection, reselect'),
    )
    expect(view.find('.csv .save').exists()).toBe(false)
  },
)

it('ignores a successful deletion response after navigation to another list generation', async () => {
  await storage.saveQrImport(db, transfer, 1)
  const view = viewer()
  await vi.waitFor(() => expect(view.find('li input').exists()).toBe(true))
  await view.get('li input').setValue(true)
  const original = batchSelection(view)
  const remove = storage.deleteQrImport
  let release!: () => void
  vi.spyOn(storage, 'deleteQrImport').mockImplementationOnce(async (...args) => {
    const result = await remove(...args)
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return result
  })
  await deleteFirst(view)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  await button(view, 'Back to list').trigger('click')
  release()
  await vi.waitFor(() => expect(view.text()).toContain('Selected on other pages · 1'))
  expect(view.find('dialog').exists()).toBe(false)
  expect(view.get('[role="status"]').text()).toBe('')
  expect(batchSelection(view)).toEqual(original)
})

it('retains off-page keys and ignores a late digest for the deleted selection', async () => {
  vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
  const small = {
    ...aggregateMeasurementIntervals(qrHistory(5 / 3600), 1),
    formatVersion: 1 as const,
  }
  for (let i = 0; i < 23; i++)
    await storage.saveQrImport(db, { ...small, sessionId: 'across-' + i }, 1)
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(20))
  await view.get('li input').setValue(true)
  await button(view, 'Next page').trigger('click')
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(3))
  const boxes = view.findAll('li input')
  let late!: (key: string) => void
  const hash = vi.spyOn(csv, 'qrSessionKey').mockReturnValueOnce(
    new Promise((resolve) => {
      late = resolve
    }),
  )
  await boxes[0]!.setValue(true)
  await boxes[2]!.setValue(true)
  const [onFirst, target, onSecond] = batchSelection(view)
  const firstKey = (await csv.qrSessionKey(onFirst!.sessionId)).slice(0, 16)
  const secondKey = (await csv.qrSessionKey(onSecond!.sessionId)).slice(0, 16)
  await vi.waitFor(() => expect(view.text()).toContain(firstKey))
  await deleteFirst(view)
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(20))
  expect(batchSelection(view)).toEqual([onFirst, onSecond])
  expect(view.text()).toContain('Total intervals · 2 / 50,000')
  expect(view.text()).toContain('Selected on other pages · 1')
  expect(view.text()).toContain(secondKey)
  expect(view.findAll('li input:checked')).toHaveLength(1)

  // Re-import the same ID. Its own digest must win even if the earlier one arrives first.
  await storage.saveQrImport(db, { ...small, sessionId: target!.sessionId }, 2)
  await button(view, 'Refresh').trigger('click')
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(20))
  expect(batchSelection(view)).toEqual([onFirst, onSecond])
  let fresh!: (key: string) => void
  hash.mockReturnValueOnce(
    new Promise((resolve) => {
      fresh = resolve
    }),
  )
  await view.get('li input').setValue(true)
  expect(batchSelection(view)[2]!.sessionId).toBe(target!.sessionId)
  expect(batchSelection(view)[2]!.entryId).not.toBe(target!.entryId)
  await button(view, 'Next page').trigger('click')
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(3))
  late('sid_old_response')
  await flushPromises()
  expect(view.text()).not.toContain('sid_old_response')
  fresh('sid_new_response')
  await vi.waitFor(() => expect(view.text()).toContain('sid_new_response'))
  expect(view.text()).toContain(firstKey)
  expect(view.text()).toContain('Selected on other pages · 2')
})

it('shows 15-minute data in Japanese and refuses a corrupt detail', async () => {
  const coarse = { ...aggregateMeasurementIntervals(qrHistory(4), 15), formatVersion: 1 as const }
  await storage.saveQrImport(db, coarse, 1)
  const view = viewer('ja')
  await showDetail(view)
  expect(view.text()).toContain('QR取込')
  expect(view.findAll('tbody tr')).toHaveLength(coarse.intervals.length)
  const tx = db.transaction('qrImportDetails', 'readwrite')
  tx.objectStore('qrImportDetails').delete(coarse.sessionId)
  await new Promise<void>((resolve) => {
    tx.oncomplete = () => resolve()
  })
  await view.findAll('button')[1]!.trigger('click')
  await vi.waitFor(() => expect(view.get('[role="alert"]').text()).toContain('検証できません'))
  expect(view.find('tbody').exists()).toBe(false)
  expect(view.find('dialog').exists()).toBe(false)
})

it('drops the prepared copy when refreshing, switching the initial ID or confirming deletion', async () => {
  const { webcrypto } = await import('node:crypto')
  vi.stubGlobal('crypto', webcrypto)
  await storage.saveQrImport(db, transfer, 1)
  const other = { ...transfer, sessionId: 'another-fixture' }
  await storage.saveQrImport(db, other, 2)
  const view = viewer()
  await view.setProps({ initialId: transfer.sessionId })
  async function prepare() {
    await vi.waitFor(() =>
      expect(button(view, 'Export this measurement to CSV').attributes('disabled')).toBeUndefined(),
    )
    await button(view, 'Export this measurement to CSV').trigger('click')
    await button(view, 'Prepare CSV').trigger('click')
    await vi.waitFor(() => expect(button(view, 'Save CSV').exists()).toBe(true))
  }
  await prepare()
  await button(view, 'Refresh').trigger('click')
  expect(view.text()).not.toContain('Save CSV')
  await prepare()
  await view.get('.csv .matching-key summary').trigger('click')
  expect(view.get<HTMLDetailsElement>('.csv details.matching-key').element.open).toBe(true)
  const oldKey = view.get('.csv .matching-key code').text()
  await view.setProps({ initialId: other.sessionId })
  expect(view.text()).not.toContain(oldKey)
  expect(view.text()).not.toContain('Save CSV')
  await prepare()
  await view.get('.csv .matching-key summary').trigger('click')
  expect(view.get<HTMLDetailsElement>('.csv details.matching-key').element.open).toBe(true)
  expect(view.get('.csv .matching-key code').text()).not.toBe(oldKey)
  await button(view, 'Delete QR result').trigger('click')
  expect(view.find('.csv').exists()).toBe(false)
  await button(view, 'Cancel').trigger('click')
  expect(view.text()).not.toContain('Save CSV')
})

it('hides stale rows during refresh and resets selection on a new history view', async () => {
  await storage.saveQrImport(db, transfer, 123)
  const view = viewer()
  await vi.waitFor(() => expect(view.find('li input').exists()).toBe(true))
  await view.get('li input').setValue(true)
  expect(view.text()).toContain('Selected measurements · 1')
  let reject!: (e: Error) => void
  vi.spyOn(storage, 'listQrImports').mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        reject = no
      }),
  )
  await button(view, 'Refresh').trigger('click')
  expect(view.find('li input').exists()).toBe(false)
  expect(view.find('.csv').exists()).toBe(false)
  await vi.waitFor(() => expect(reject).toBeTypeOf('function'))
  reject(new Error('fixture'))
  await vi.waitFor(() => expect(view.find('[role="alert"]').exists()).toBe(true))
  expect(view.find('.csv').exists()).toBe(false)
  await button(view, 'Refresh').trigger('click')
  await vi.waitFor(() => expect(view.text()).toContain('Selected measurements · 1'))
  await view.setProps({ initialId: transfer.sessionId })
  await vi.waitFor(() => expect(view.find('tbody').exists()).toBe(true))
  await button(view, 'Back to list').trigger('click')
  await vi.waitFor(() => expect(view.text()).toContain('Selected measurements · 0'))
  await view.get('li input').setValue(true)
  view.unmount()
  const reopened = viewer()
  await vi.waitFor(() => expect(reopened.text()).toContain('Selected measurements · 0'))
})

it('requires measurement totals when all selected saved QR results have no intervals', async () => {
  vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
  const source = { ...aggregateMeasurementIntervals(qrHistory(0), 1), formatVersion: 1 as const }
  for (const sessionId of ['zero-a', 'zero-b'])
    await storage.saveQrImport(db, { ...source, sessionId }, 1)
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(2))
  for (const choice of view.findAll('li input')) await choice.setValue(true)
  await button(view, 'Export selected measurements to CSV').trigger('click')
  await view.get('.csv select').setValue('intervals')
  await button(view, 'Prepare CSV').trigger('click')
  await vi.waitFor(() => expect(view.text()).toContain('There are no intervals'))
  expect(view.findAll('button').map((b) => b.text())).not.toContain('Save CSV')
  await view.get('.csv select').setValue('sessions')
  await button(view, 'Prepare CSV').trigger('click')
  await vi.waitFor(() => expect(view.find('.csv .records > summary').exists()).toBe(true))
  await view.get('.csv .records > summary').trigger('click')
  expect(view.get<HTMLDetailsElement>('.csv details.records').element.open).toBe(true)
  expect(view.findAll('.csv ol li')).toHaveLength(2)
  expect(view.get('.csv').text()).toContain('Data rows 2')
})

it.each(['ja', 'en'] as const)(
  'shows the same Tokyo start across midnight in the list, off-page action and confirmation (%s)',
  async (locale) => {
    vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
    const history = qrHistory(5 / 3600, '2026-12-08T15:37:12.345Z', 'Asia/Tokyo')
    const source = { ...aggregateMeasurementIntervals(history, 1), formatVersion: 1 as const }
    for (let i = 0; i < 21; i++)
      await storage.saveQrImport(db, { ...source, sessionId: 'clock-' + i }, 1)
    const view = viewer(locale)
    const ja = locale === 'ja'
    await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(20))
    const started = view.get('li dd').text()
    expect(started).toContain(ja ? '2026/12/09 00時37分12秒' : 'Dec 9, 2026, 12:37:12 AM')
    expect(started).toContain('GMT+09:00')
    await view.get('li input').setValue(true)
    await button(view, ja ? '次のページ' : 'Next page').trigger('click')
    await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(1))
    const remove = view
      .findAll('button')
      .find((b) => b.text().startsWith(ja ? '選択を解除' : 'Deselect'))
    expect(remove?.text()).toContain(started)
    await button(
      view,
      ja ? '選んだ計測をCSVに出力' : 'Export selected measurements to CSV',
    ).trigger('click')
    await button(view, ja ? 'CSVを準備' : 'Prepare CSV').trigger('click')
    await vi.waitFor(() => expect(view.find('.csv .records > summary').exists()).toBe(true))
    await view.get('.csv .records > summary').trigger('click')
    expect(view.get<HTMLDetailsElement>('.csv details.records').element.open).toBe(true)
    expect(view.get('.csv ol dd').text()).toBe(started)
  },
)

it('protects all 50 selections across pages and rejects a forced 51st change before hashing', async () => {
  vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
  const empty = { ...aggregateMeasurementIntervals(qrHistory(0), 1), formatVersion: 1 as const }
  for (let i = 0; i < 51; i++)
    await storage.saveQrImport(db, { ...empty, sessionId: 'empty-' + i }, 1)
  const hash = vi.spyOn(csv, 'qrSessionKey')
  const view = viewer()
  const choices = () => view.findAll<HTMLInputElement>('li input')
  const selection = () => view.getComponent(MeasurementQrCsv).props('selection')!
  const waitForPage = (size: number) =>
    vi.waitFor(() => expect(choices()).toHaveLength(size), { interval: 10 })

  // Dispatch every change, but flush Vue once per group until the 49/50 boundary.
  for (let page = 0; page < 2; page++) {
    await waitForPage(20)
    await Promise.all(choices().map((input) => input.setValue(true)))
    expect(selection()).toHaveLength((page + 1) * 20)
    expect(choices().every((input) => input.element.checked)).toBe(true)
    await button(view, 'Next page').trigger('click')
  }
  await waitForPage(11)
  const last = choices()
  await Promise.all(last.slice(0, 9).map((input) => input.setValue(true)))
  expect(view.text()).toContain('Selected measurements · 49 / 50')
  expect(last[10]!.element.disabled).toBe(false)
  await last[9]!.setValue(true)
  const firstFifty = selection()
  expect(firstFifty).toHaveLength(50)
  expect(view.text()).toContain('Selected measurements · 50 / 50')
  expect(view.text()).toContain('Total intervals · 0 / 50,000')
  expect(view.text()).toContain('Selected on other pages · 40')
  expect(view.text()).toContain('Deselect one measurement')
  expect(button(view, 'Export selected measurements to CSV').element.hasAttribute('disabled')).toBe(
    false,
  )
  const extra = last[10]!.element
  expect(extra.disabled).toBe(true)
  extra.checked = true
  extra.dispatchEvent(new Event('change', { bubbles: true }))
  expect(extra.checked).toBe(false)
  expect(selection()).toEqual(firstFifty)
  expect(hash).toHaveBeenCalledTimes(50)
  expect(view.findAll('button').filter((b) => b.text().startsWith('Deselect ·'))).toHaveLength(40)
  await last[9]!.setValue(false)
  expect(extra.disabled).toBe(false)
  await last[10]!.setValue(true)
  expect(selection()).toHaveLength(50)
  expect(selection().slice(0, 49)).toEqual(firstFifty.slice(0, 49))
  expect(selection()[49]!.sessionId).not.toBe(firstFifty[49]!.sessionId)
  await button(view, 'Previous page').trigger('click')
  await waitForPage(20)
  expect(choices().every((input) => input.element.checked && !input.element.disabled)).toBe(true)
  await view
    .findAll('button')
    .find((b) => b.text().startsWith('Deselect'))!
    .trigger('click')
  expect(selection()).toHaveLength(49)
  await button(view, 'Clear selection').trigger('click')
  expect(selection()).toHaveLength(0)
  expect(choices().every((input) => !input.element.checked)).toBe(true)
})

it.each(['ja', 'en'] as const)(
  'checks individual and total interval limits using headers only (%s)',
  async (locale) => {
    const saved = await storage.saveQrImport(db, transfer, 1)
    if (saved.status !== 'saved') throw new Error('fixture')
    // Only the list headers are needed. The storage suite exercises actual 50,000-row transfers.
    const headers = [49_999, 1, 1, 50_001].map((intervalCount, i) => ({
      ...saved.header,
      sessionId: 'limits-' + i,
      entryId: crypto.randomUUID(),
      intervalCount,
    }))
    vi.spyOn(storage, 'listQrImports').mockResolvedValue(headers)
    const read = vi.spyOn(storage, 'getQrImport')
    const view = viewer(locale)
    await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(4))
    const boxes = view.findAll('li input')
    const action = () => view.get<HTMLButtonElement>('.csv button').element
    await boxes[0]!.setValue(true)
    expect(view.text()).toContain('49,999 / 50,000')
    expect(action().disabled).toBe(false)
    await boxes[1]!.setValue(true)
    expect(view.text()).toContain('50,000 / 50,000')
    expect(action().disabled).toBe(false)
    await boxes[2]!.setValue(true)
    expect(view.text()).toContain('50,001 / 50,000')
    expect(view.text()).toContain(
      locale === 'ja' ? '合計区間数が上限' : 'Total interval limit exceeded',
    )
    expect(action().disabled).toBe(true)
    await boxes[2]!.setValue(false)
    expect(action().disabled).toBe(false)
    await button(view, locale === 'ja' ? '全解除' : 'Clear selection').trigger('click')
    await boxes[3]!.setValue(true)
    expect(view.text()).toContain(
      locale === 'ja' ? '単件の上限（50,000区間）' : 'individual limit of 50,000 intervals',
    )
    expect(action().disabled).toBe(true)
    expect(read).not.toHaveBeenCalled()
  },
)

async function prepareWithTap(clientX: number, clientY: number, mixed = false) {
  vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
  const second = mixed ? aggregateMeasurementIntervals(qrHistory(0), 1) : transfer
  await storage.saveQrImport(db, transfer, 1)
  await storage.saveQrImport(db, { ...second, formatVersion: 1, sessionId: 'second' }, 2)
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(2))
  for (const choice of view.findAll('li input')) await choice.setValue(true)
  await button(view, 'Export selected measurements to CSV').trigger('click')
  if (mixed) await view.get('.csv select').setValue('intervals')
  return tapPrepare(view, clientX, clientY)
}

async function tapPrepare(view: VueWrapper, clientX: number, clientY: number) {
  const click = (el: Element, detail: number, x = clientX) =>
    el.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, detail, clientX: x, clientY }),
    )
  click(button(view, 'Prepare CSV').element, 1)
  await vi.waitFor(() => expect(view.find('.csv .save').exists()).toBe(true))
  return { view, click }
}

it('keeps the prepared batch on a repeat tap but allows keyboard activation of Finish', async () => {
  const { view, click } = await prepareWithTap(80, 606)
  const finish = button(view, 'Finish batch export').element
  click(finish, 2)
  await view.vm.$nextTick()
  expect(view.text()).toContain('Selected measurements · 2')
  expect(view.find('.csv .save').exists()).toBe(true)
  click(finish, 0)
  await view.vm.$nextTick()
  expect(view.text()).toContain('Selected measurements · 0')
})

it.each([
  ['label', 80],
  ['checkbox', 26],
] as const)('blocks accidental consent on the %s but allows a distinct tap', async (target, x) => {
  const { view, click } = await prepareWithTap(x, 412, true)
  const consent = view.get<HTMLInputElement>('.csv input')
  const control = target === 'label' ? view.get('.csv label:has(input)').element : consent.element
  click(control, 2)
  await view.vm.$nextTick()
  expect(consent.element.checked).toBe(false)
  expect(view.get<HTMLButtonElement>('.csv .save').element.disabled).toBe(true)
  click(control, 1, x + 24)
  await view.vm.$nextTick()
  expect(consent.element.checked).toBe(true)
  expect(view.get<HTMLButtonElement>('.csv .save').element.disabled).toBe(false)
})

it('protects an off-page selection from a Prepare retap but allows keyboard deselection', async () => {
  vi.stubGlobal('crypto', (await import('node:crypto')).webcrypto)
  for (let i = 0; i < 21; i++)
    await storage.saveQrImport(db, { ...transfer, sessionId: 'page-' + i }, i)
  const view = viewer()
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(20))
  await view.get('li input').setValue(true)
  await button(view, 'Next page').trigger('click')
  await vi.waitFor(() => expect(view.findAll('li input')).toHaveLength(1))
  await view.get('li input').setValue(true)
  await button(view, 'Export selected measurements to CSV').trigger('click')
  const { click } = await tapPrepare(view, 80, 640)
  const selection = () => view.getComponent(MeasurementQrCsv).props('selection')!
  const original = selection()
  const key = await csv.qrSessionKey(original[0]!.sessionId)
  const remove = view.findAll('button').find((b) => b.text().startsWith('Deselect ·'))!
  expect(remove.text()).toContain(key.slice(0, 16))
  click(remove.element, 2)
  await view.vm.$nextTick()
  expect(selection()).toHaveLength(2)
  expect(selection()).toEqual(original)
  expect(view.get('.selection-summary').text()).toContain('Selected on other pages · 1')
  expect(view.get('.snapshot').text()).toContain('Measurements 2')
  expect(view.get('.records').text()).toContain(key)
  expect(view.find('.csv .save').exists()).toBe(true)
  click(remove.element, 0)
  await view.vm.$nextTick()
  expect(selection()).toEqual(original.slice(1))
  expect(view.get('.selection-summary').text()).toContain('Selected on other pages · 0')
  expect(view.find('.csv .save').exists()).toBe(false)
})
