import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils'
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
    await showDetail(view)
    await view.setProps({ blocked: true })
    expect(button(view, 'Delete QR result').attributes('disabled')).toBeDefined()
    await view.setProps({ blocked: false })
    await button(view, 'Delete QR result').trigger('click')
    expect(document.activeElement).toBe(button(view, 'Cancel').element)
    expect(view.get('dialog').text()).toContain('4373')
    await button(view, 'Cancel').trigger('click')
    expect(await storage.listQrImports(db)).toHaveLength(1)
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
  },
)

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
  await view.get('.csv summary').trigger('click')
  expect(view.get<HTMLDetailsElement>('.csv details').element.open).toBe(true)
  const oldKey = view.get('.csv code').text()
  await view.setProps({ initialId: other.sessionId })
  expect(view.text()).not.toContain(oldKey)
  expect(view.text()).not.toContain('Save CSV')
  await prepare()
  await view.get('.csv summary').trigger('click')
  expect(view.get<HTMLDetailsElement>('.csv details').element.open).toBe(true)
  expect(view.get('.csv code').text()).not.toBe(oldKey)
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
  await vi.waitFor(() => expect(view.find('.csv summary').exists()).toBe(true))
  await view.get('.csv summary').trigger('click')
  expect(view.get<HTMLDetailsElement>('.csv details').element.open).toBe(true)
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
    await vi.waitFor(() => expect(view.find('.csv summary').exists()).toBe(true))
    await view.get('.csv summary').trigger('click')
    expect(view.get<HTMLDetailsElement>('.csv details').element.open).toBe(true)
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
  for (let page = 0; page < 2; page++) {
    await vi.waitFor(() => expect(choices()).toHaveLength(20))
    for (const input of choices()) await input.setValue(true)
    await button(view, 'Next page').trigger('click')
  }
  await vi.waitFor(() => expect(choices()).toHaveLength(11))
  const last = choices()
  for (const input of last.slice(0, 9)) await input.setValue(true)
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
  await last[9]!.setValue(false)
  expect(extra.disabled).toBe(false)
  await last[10]!.setValue(true)
  expect(selection()).toHaveLength(50)
  expect(selection().slice(0, 49)).toEqual(firstFifty.slice(0, 49))
  expect(selection()[49]!.sessionId).not.toBe(firstFifty[49]!.sessionId)
  await button(view, 'Previous page').trigger('click')
  await vi.waitFor(() => expect(choices()).toHaveLength(20))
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
