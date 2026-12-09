import { webcrypto } from 'node:crypto'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import MeasurementQrReceive from '@/components/MeasurementQrReceive.vue'
import { scanMeasurementQr } from '@/presentation/measurementQrCamera'
import { createTestI18n } from './testI18n'

vi.mock('@/presentation/measurementQrCamera', () => ({
  scanMeasurementQr: vi.fn<typeof scanMeasurementQr>(),
}))
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function receiver() {
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('navigator', {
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
