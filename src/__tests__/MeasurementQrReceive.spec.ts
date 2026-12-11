import { webcrypto } from 'node:crypto'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import * as codec from '@/domain/measurementQrCodec'
import { aggregateMeasurementIntervals } from '@/domain/measurementIntervalAggregation'
import { qrHistory } from '@/presentation/measurementQrFixture'
import * as imports from '@/storage/measurementQrImport'
import { migrateQrImportStorage, openMeasurementHistory } from '@/storage/measurementDatabase'
import { stubMeasurementLocks } from './testMeasurementLocks'
import { afterEach, expect, it, vi } from 'vitest'
import MeasurementQrImportHistory from '@/components/MeasurementQrImportHistory.vue'
import MeasurementQrReceive from '@/components/MeasurementQrReceive.vue'
import { scanMeasurementQr } from '@/presentation/measurementQrCamera'
import { createTestI18n } from './testI18n'

vi.mock('@/presentation/measurementQrCamera', () => ({
  scanMeasurementQr: vi.fn<typeof scanMeasurementQr>(),
}))
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function receiver() {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  const locks = stubMeasurementLocks()
  vi.stubGlobal('navigator', {
    locks: { request: locks.request },
    mediaDevices: { getUserMedia: vi.fn<MediaDevices['getUserMedia']>() },
  })
  return mount(MeasurementQrReceive, {
    props: { blocked: false },
    global: { plugins: [createTestI18n('en')] },
  })
}

it('preserves accepted frames when the measurement camera takes priority', async () => {
  const wrapper = receiver()
  await wrapper.get('button').trigger('click')
  const scanner = vi.mocked(scanMeasurementQr)
  await vi.waitFor(() => expect(scanner).toHaveBeenCalledOnce())
  const [, signal, scan] = scanner.mock.calls[0]!
  scan('PFC1:' + '0'.repeat(64) + ':0002:0002:00')
  await wrapper.setProps({ blocked: true })
  expect(signal.aborted).toBe(true)
  expect(wrapper.get('button').attributes('disabled')).toBeDefined()
  expect(wrapper.get('[role="status"]').text()).toContain('Received 1 of 2')
  await wrapper.setProps({ blocked: false })
  await wrapper.get('button').trigger('click')
  await vi.waitFor(() => expect(scanner).toHaveBeenCalledTimes(2))
  expect(scanner.mock.calls[1]![1].aborted).toBe(false)
  expect(wrapper.get('[role="status"]').text()).toContain('Received 1 of 2')
})

it('reports invalid input and failed integrity verification, then allows a fresh scan', async () => {
  const wrapper = receiver()
  const scanner = vi.mocked(scanMeasurementQr)
  await wrapper.get('button').trigger('click')
  await vi.waitFor(() => expect(scanner).toHaveBeenCalledOnce())
  const [, signal, scan] = scanner.mock.calls[0]!
  scan('unrelated QR')
  await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain('not a valid PFC1'))
  scan('PFC1:' + '0'.repeat(64) + ':0001:0001:00')
  await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain('SHA-256 mismatch'))
  expect(signal.aborted).toBe(true)
  expect(wrapper.find('dl').exists()).toBe(false)
  expect(wrapper.get('button').text()).toBe('Start over')
  await wrapper.get('button').trigger('click')
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(wrapper.get('[role="status"]').text()).toContain('Received 0')
  await wrapper.get('button').trigger('click')
  await vi.waitFor(() => expect(scanner).toHaveBeenCalledTimes(2))
})

const original = qrHistory(1)
const transfer = { formatVersion: 1 as const, ...aggregateMeasurementIntervals(original, 15) }
async function restored() {
  const view = receiver()
  vi.spyOn(codec, 'decodeMeasurementQr').mockResolvedValue(transfer)
  await view.get('button').trigger('click')
  await vi.waitFor(() => expect(scanMeasurementQr).toHaveBeenCalled())
  vi.mocked(scanMeasurementQr).mock.lastCall![2]('PFC1:' + '0'.repeat(64) + ':0001:0001:00')
  await vi.waitFor(() => expect(view.find('.qr-save').exists()).toBe(true))
  return view
}

it('requires confirmation, preserves receipt time across quota failure and prevents double submission', async () => {
  const view = await restored()
  expect(await indexedDB.databases()).toEqual([])
  const save = vi
    .spyOn(imports, 'saveQrImport')
    .mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
  const action = () => view.findAll('.qr-save button').slice(-1)[0]!
  await view.setProps({ blocked: true })
  expect(action().attributes('disabled')).toBeDefined()
  await view.setProps({ blocked: false })
  await action().trigger('click')
  await vi.waitFor(() => expect(view.text()).toContain('old tabs'))
  expect(await indexedDB.databases()).toEqual([])
  await action().trigger('click')
  await vi.waitFor(() => expect(view.text()).toContain('Storage is full'))
  expect(view.find('tbody tr').exists()).toBe(true)
  const button = action().element as HTMLButtonElement
  button.click()
  button.click()
  await vi.waitFor(() => expect(view.text()).toContain('Result saved.'))
  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[0]![2]).toBe(save.mock.calls[1]![2])
  const db = await openMeasurementHistory('existing')
  expect(await imports.listQrImports(db)).toHaveLength(1)
  db?.close()
})

it.each([
  ['already-saved', 'same result is already saved'],
  ['different-granularity', 'saved at another interval'],
  ['different-revision', 'Another revision'],
  ['content-conflict', 'contents conflict'],
  ['local-session', 'original measurement'],
] as const)('shows the transaction outcome %s after an available lookup', async (status, text) => {
  const view = await restored()
  await migrateQrImportStorage()
  const db = await openMeasurementHistory()
  const saved = await imports.saveQrImport(db, transfer, 1)
  db.close()
  if (saved.status !== 'saved') throw new Error('fixture unavailable')
  vi.spyOn(imports, 'saveQrImport').mockResolvedValue(
    status === 'local-session' ? { status } : { status, header: saved.header },
  )
  await view.get('.qr-save button').trigger('click')
  await vi.waitFor(() => expect(view.get('.qr-save').text()).toContain(text))
})

it('drops a pending lookup when the receiver is reset', async () => {
  let finish!: (v: { status: 'local-session' }) => void
  const lookup = vi.spyOn(imports, 'lookupQrImport').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  const view = await restored()
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce())
  await view
    .findAll('button')
    .find((b) => b.text() === 'Start over')!
    .trigger('click')
  await view.get('button').trigger('click')
  await vi.waitFor(() => expect(scanMeasurementQr).toHaveBeenCalledTimes(2))
  vi.mocked(scanMeasurementQr).mock.lastCall![2]('PFC1:' + '0'.repeat(64) + ':0001:0001:00')
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
  finish({ status: 'local-session' })
  await vi.waitFor(() => expect(view.get('.qr-save').text()).toContain('not saved'))
  expect(view.text()).not.toContain('original measurement')
})

it.each([
  ['locks', 'Web Locks support'],
  ['busy', 'close old tabs'],
] as const)('keeps v1 when first save cannot obtain a lock (%s)', async (reason, message) => {
  const view = await restored()
  const original = await openMeasurementHistory()
  original.close()
  if (reason === 'locks') vi.stubGlobal('navigator', {})
  else stubMeasurementLocks().held.add('people-flow-counter:measurement-history')
  await view.get('.qr-save button').trigger('click')
  await vi.waitFor(() => expect(view.text()).toContain('Confirm and save'))
  await view.findAll('.qr-save button')[1]!.trigger('click')
  await vi.waitFor(() => expect(view.get('.qr-save [role="status"]').text()).toContain(message))
  expect(await indexedDB.databases()).toEqual([{ name: 'people-flow-counter', version: 1 }])
})

it('discards a delayed save notification after closing the scanner', async () => {
  const view = await restored()
  await migrateQrImportStorage()
  let complete!: (v: { status: 'local-session' }) => void
  const save = vi.spyOn(imports, 'saveQrImport').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  await view.get('.qr-save button').trigger('click')
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(view.text()).toContain('Saving…')
  view.unmount()
  const fresh = receiver()
  complete({ status: 'local-session' })
  await Promise.resolve()
  expect(fresh.find('.qr-save').exists()).toBe(false)
  expect(fresh.text()).not.toContain('original measurement')
})

it('refreshes an open list when a real save completes after the scanner closes', async () => {
  const view = await restored()
  await migrateQrImportStorage()
  const list = mount(MeasurementQrImportHistory, {
    props: { blocked: false },
    global: { plugins: [createTestI18n('en')] },
  })
  await vi.waitFor(() => expect(list.text()).toContain('No QR results'))
  const save = imports.saveQrImport
  vi.spyOn(imports, 'saveQrImport').mockImplementationOnce((...args) => {
    const pending = save(...args)
    view.unmount()
    return pending
  })
  await view.get('.qr-save button').trigger('click')
  await vi.waitFor(() => expect(list.findAll('li')).toHaveLength(1))
  expect(list.text()).toContain('QR import')
})
