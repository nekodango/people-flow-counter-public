import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import CameraControls from '@/components/CameraControls.vue'
import type { SupportedLocale } from '@/i18n'
import { createTestI18nGlobal } from './testI18n'

function mountControls(controlsDisabled = false, locale: SupportedLocale = 'ja') {
  return mount(CameraControls, {
    global: createTestI18nGlobal(locale),
    props: {
      devices: [
        { deviceId: 'camera-1', label: 'Front Camera' },
        { deviceId: 'camera-2', label: 'Rear Camera' },
      ],
      selectedDeviceId: 'camera-1',
      facingMode: 'user',
      showDetectionOverlay: true,
      cameraSettingsOpen: true,
      controlsDisabled,
      stopDisabled: false,
    },
  })
}

describe('CameraControls', () => {
  it('renders labelled Camera controls in selector, direction, stop order', () => {
    const wrapper = mountControls()
    const selector = wrapper.get('select').element
    const front = wrapper.get('[aria-label="Front Cameraに切り替える"]').element
    const rear = wrapper.get('[aria-label="Rear Cameraに切り替える"]').element
    const stop = wrapper.get('.camera-stop-button').element

    expect(wrapper.get('.field').text()).toContain('Camera選択')
    expect(selector.compareDocumentPosition(front) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(front.compareDocumentPosition(rear) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(rear.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  })

  it('emits controlled Camera operations', async () => {
    const wrapper = mountControls()

    await wrapper.get('select').setValue('camera-2')
    await wrapper.get('[aria-label="Rear Cameraに切り替える"]').trigger('click')
    await wrapper.get('.camera-stop-button').trigger('click')

    expect(wrapper.emitted('device-change')).toEqual([['camera-2']])
    expect(wrapper.emitted('facing-mode-change')).toEqual([['environment']])
    expect(wrapper.emitted('stop')).toHaveLength(1)
  })

  it('exposes detection rendering as an independent checked control', async () => {
    const wrapper = mountControls()
    const toggle = wrapper.get<HTMLInputElement>('.detection-overlay-toggle input')

    expect(toggle.element.checked).toBe(true)
    await toggle.setValue(false)

    expect(wrapper.emitted('detection-overlay-change')).toEqual([[false]])
    expect(wrapper.emitted('stop')).toBeUndefined()
  })

  it('keeps detection outside the controlled Camera settings disclosure', async () => {
    const wrapper = mountControls()
    const disclosure = wrapper.get<HTMLButtonElement>('.camera-settings-toggle')

    expect(disclosure.attributes('aria-expanded')).toBe('true')
    expect(disclosure.attributes('aria-controls')).toBe('camera-settings-panel')
    expect(wrapper.find('#camera-settings-panel').exists()).toBe(true)

    await disclosure.trigger('click')
    expect(wrapper.emitted('settings-open-change')).toEqual([[false]])

    await wrapper.setProps({ cameraSettingsOpen: false })
    expect(wrapper.get('.camera-settings-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('#camera-settings-panel').exists()).toBe(false)
    expect(wrapper.find('.detection-overlay-toggle').exists()).toBe(true)

    await wrapper.get('.camera-settings-toggle').trigger('click')
    expect(wrapper.emitted('settings-open-change')).toEqual([[false], [true]])
  })

  it('disables selector and direction controls while leaving Stop independently controlled', () => {
    const wrapper = mountControls(true)

    expect(wrapper.get<HTMLSelectElement>('select').element.disabled).toBe(true)
    expect(wrapper.get<HTMLFieldSetElement>('fieldset').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.camera-stop-button').element.disabled).toBe(false)
  })

  it('renders representative controls and accessible labels in English', () => {
    const wrapper = mountControls(false, 'en')

    expect(wrapper.get('h3').text()).toBe('Camera controls')
    expect(wrapper.get('.camera-settings-toggle').text()).toContain('Camera settings')
    expect(wrapper.get('.camera-stop-button').text()).toBe('Stop camera')
    expect(wrapper.get('[aria-label="Switch to the front camera"]').attributes('aria-label')).toBe(
      'Switch to the front camera',
    )
    expect(wrapper.get('[aria-label="Switch to the rear camera"]').attributes('aria-label')).toBe(
      'Switch to the rear camera',
    )
  })
})
