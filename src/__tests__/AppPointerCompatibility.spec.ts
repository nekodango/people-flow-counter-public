import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import App from '@/App.vue'
import CameraView from '@/components/CameraView.vue'
import CounterPanel from '@/components/CounterPanel.vue'
import { createTestI18nGlobal } from './testI18n'

function mountApp(options: { attachTo?: string | Element } = {}) {
  return mount(App, { ...options, global: createTestI18nGlobal() })
}

describe('App Pointer compatibility', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers one passive capture pointerup no-op and removes the same handler', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const addEventListener = vi.spyOn(document, 'addEventListener')
    const removeEventListener = vi.spyOn(document, 'removeEventListener')
    const wrapper = mountApp({ attachTo: document.body })

    const registrations = addEventListener.mock.calls.filter(([type]) => type === 'pointerup')
    expect(registrations).toHaveLength(1)
    const handler = registrations[0]?.[1]
    expect(handler).toBeTypeOf('function')
    expect(registrations[0]?.[2]).toEqual({ capture: true, passive: true })

    const cameraView = wrapper.getComponent(CameraView).vm.$
    const counterTotal = wrapper.getComponent(CounterPanel).props('total')
    const bubbleListener = vi.fn<(event: Event) => void>()
    document.addEventListener('pointerup', bubbleListener)
    const event = new Event('pointerup', { bubbles: true, cancelable: true })
    wrapper.get('.camera-start-button').element.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(bubbleListener).toHaveBeenCalledOnce()
    expect(wrapper.getComponent(CameraView).vm.$).toBe(cameraView)
    expect(wrapper.getComponent(CounterPanel).props('total')).toBe(counterTotal)

    document.removeEventListener('pointerup', bubbleListener)
    wrapper.unmount()

    expect(removeEventListener).toHaveBeenCalledWith('pointerup', handler, true)
  })

  it('adds one App visibility listener beside Pose handling and removes the same references', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const addEventListener = vi.spyOn(document, 'addEventListener')
    const removeEventListener = vi.spyOn(document, 'removeEventListener')
    const wrapper = mountApp()

    const registrations = addEventListener.mock.calls.filter(
      ([type]) => type === 'visibilitychange',
    )
    expect(registrations).toHaveLength(2)
    const handlers = registrations.map(([, handler]) => handler)
    expect(new Set(handlers).size).toBe(2)

    wrapper.unmount()

    for (const handler of handlers) {
      expect(removeEventListener).toHaveBeenCalledWith('visibilitychange', handler)
    }
  })
})
