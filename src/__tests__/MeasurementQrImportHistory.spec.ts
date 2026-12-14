import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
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
  const oldKey = view.get('.csv code').text()
  await view.setProps({ initialId: other.sessionId })
  expect(view.text()).not.toContain(oldKey)
  expect(view.text()).not.toContain('Save CSV')
  await prepare()
  expect(view.get('.csv code').text()).not.toBe(oldKey)
  await button(view, 'Delete QR result').trigger('click')
  expect(view.find('.csv').exists()).toBe(false)
  await button(view, 'Cancel').trigger('click')
  expect(view.text()).not.toContain('Save CSV')
})
