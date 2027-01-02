import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import CountingLineOverlay from '@/components/CountingLineOverlay.vue'
import type { LineEditingMode } from '@/composables/useCountingLine'
import type { SupportedLocale } from '@/i18n'
import type { NormalizedLineSegment } from '@/types/lineCrossing'
import { createTestI18nGlobal } from './testI18n'

const ASYMMETRIC_LINE: NormalizedLineSegment = {
  id: 'test-line',
  p1: { x: 0.1, y: 0.4 },
  p2: { x: 0.6, y: 0.4 },
}

function mountOverlay(
  mirrored = false,
  inDirection: 'A_TO_B' | 'B_TO_A' = 'A_TO_B',
  editingMode: LineEditingMode = 'inactive',
  sourceWidth = 1000,
  sourceHeight = 500,
  locale: SupportedLocale = 'ja',
) {
  return mount(CountingLineOverlay, {
    global: createTestI18nGlobal(locale),
    props: {
      line: ASYMMETRIC_LINE,
      sourceWidth,
      sourceHeight,
      mirrored,
      inDirection,
      editingMode,
    },
  })
}

function pointerOptions(overrides: Record<string, unknown> = {}) {
  return {
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    isPrimary: true,
    clientX: 100,
    clientY: 200,
    ...overrides,
  }
}

async function dispatchPointer(
  element: Element,
  name: string,
  overrides: Record<string, unknown> = {},
): Promise<Event> {
  const event = new Event(name, { bubbles: true, cancelable: true })
  const options = pointerOptions(overrides)
  for (const [key, value] of Object.entries(options)) {
    Object.defineProperty(event, key, { configurable: true, value })
  }
  element.dispatchEvent(event)
  await nextTick()
  return event
}

function mockPointerCapture(element: HTMLElement) {
  const setPointerCapture = vi.fn<(pointerId: number) => void>()
  const releasePointerCapture = vi.fn<(pointerId: number) => void>()
  Object.defineProperties(element, {
    setPointerCapture: { configurable: true, value: setPointerCapture },
    hasPointerCapture: {
      configurable: true,
      value: vi.fn<(pointerId: number) => boolean>(() => true),
    },
    releasePointerCapture: { configurable: true, value: releasePointerCapture },
  })
  return { releasePointerCapture, setPointerCapture }
}

describe('CountingLineOverlay', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 1000,
      height: 500,
      x: 0,
      y: 0,
      top: 0,
      right: 1000,
      bottom: 500,
      left: 0,
      toJSON: () => ({}),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('draws the fixed line and visible IN / OUT labels in Normal mode', async () => {
    const wrapper = mountOverlay()
    await nextTick()

    expect(wrapper.find('line.counting-line').exists()).toBe(true)
    expect(wrapper.findAll('text').map((text) => text.text())).toEqual(['OUT', 'IN'])
    expect(wrapper.get('svg').attributes('aria-label')).toContain('AからBがIN')
    expect(wrapper.get('.line-interaction-surface').attributes('style')).toContain(
      'touch-action: auto',
    )
    expect(wrapper.get('.line-interaction-surface').attributes('style')).toContain(
      'pointer-events: none',
    )
    expect(wrapper.get('.line-interaction-surface').classes()).not.toContain(
      'line-interaction-surface--editing',
    )
  })

  it('does not prevent normal Camera scrolling outside editing mode', async () => {
    const wrapper = mountOverlay()
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')

    const event = await dispatchPointer(surface.element, 'pointerdown', { pointerType: 'touch' })

    expect(event.defaultPrevented).toBe(false)
    expect(wrapper.emitted('draft-start')).toBeUndefined()
  })

  it('restores the interaction surface to normal scrolling when editing ends', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get('.line-interaction-surface')

    expect(surface.attributes('style')).toContain('touch-action: none')
    expect(surface.attributes('style')).toContain('pointer-events: auto')
    await wrapper.setProps({ editingMode: 'inactive' })

    expect(surface.attributes('style')).toContain('touch-action: auto')
    expect(surface.classes()).not.toContain('line-interaction-surface--editing')
  })

  it('swaps IN / OUT labels when the display direction is reversed', async () => {
    const wrapper = mountOverlay(false, 'B_TO_A')
    await nextTick()

    expect(wrapper.findAll('text').map((text) => text.text())).toEqual(['IN', 'OUT'])
    expect(wrapper.get('svg').attributes('aria-label')).toContain('BからAがIN')
  })

  it('maps each endpoint for a Front Camera without mirroring the SVG or text', async () => {
    const normal = mountOverlay(false)
    const mirrored = mountOverlay(true)
    await nextTick()

    expect(normal.get('line').attributes('x1')).toBe('100')
    expect(normal.get('line').attributes('x2')).toBe('600')
    expect(mirrored.get('line').attributes('x1')).toBe('900')
    expect(mirrored.get('line').attributes('x2')).toBe('400')
    expect(mirrored.get('svg').attributes('transform')).toBeUndefined()
    expect(mirrored.findAll('text').map((text) => text.text())).toEqual(['OUT', 'IN'])
  })

  it('starts a mouse draft inside Camera content and captures the pointer', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    const capture = mockPointerCapture(surface.element)

    await dispatchPointer(surface.element, 'pointerdown', { clientX: 250, clientY: 100 })

    expect(capture.setPointerCapture).toHaveBeenCalledWith(1)
    expect(wrapper.emitted('draft-start')).toEqual([[{ x: 0.25, y: 0.2 }]])
    expect(surface.classes()).toContain('line-interaction-surface--editing')
    expect(surface.attributes('style')).toContain('touch-action: none')
    expect(wrapper.get('svg').attributes('style')).toBeUndefined()
  })

  it.each(['touch', 'pen'])(
    'uses the same primary Pointer Event path for %s',
    async (pointerType) => {
      const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
      const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
      mockPointerCapture(surface.element)

      const event = await dispatchPointer(surface.element, 'pointerdown', { pointerType })

      expect(wrapper.emitted('draft-start')).toHaveLength(1)
      expect(event.defaultPrevented).toBe(true)
    },
  )

  it('rejects a non-left mouse button and a secondary pointer', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    mockPointerCapture(surface.element)

    await dispatchPointer(surface.element, 'pointerdown', { button: 2 })
    await dispatchPointer(surface.element, 'pointerdown', { pointerId: 2, isPrimary: false })

    expect(wrapper.emitted('draft-start')).toBeUndefined()
  })

  it('rejects a Pointer Down in horizontal letterbox space', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start', 640, 480)
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    mockPointerCapture(surface.element)

    const event = await dispatchPointer(surface.element, 'pointerdown', {
      pointerType: 'touch',
      clientX: 50,
      clientY: 250,
    })

    expect(wrapper.emitted('draft-start')).toBeUndefined()
    expect(event.defaultPrevented).toBe(true)
  })

  it('finishes the active pointer without explicitly releasing normal Pointer Up capture', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    const capture = mockPointerCapture(surface.element)
    await dispatchPointer(surface.element, 'pointerdown', { clientX: 100, clientY: 100 })
    await wrapper.setProps({ editingMode: 'drawing' })

    await dispatchPointer(surface.element, 'pointermove', { pointerId: 2, clientX: 500 })
    const verticalMove = await dispatchPointer(surface.element, 'pointermove', {
      pointerType: 'touch',
      clientX: 1200,
      clientY: -50,
    })
    const pointerUp = await dispatchPointer(surface.element, 'pointerup', {
      clientX: 1200,
      clientY: 600,
    })
    await dispatchPointer(surface.element, 'lostpointercapture')

    expect(wrapper.emitted('draft-update')).toEqual([[{ x: 1, y: 0 }]])
    expect(wrapper.emitted('draft-finish')).toEqual([[{ x: 1, y: 1 }]])
    expect(wrapper.emitted('draft-cancel')).toBeUndefined()
    expect(verticalMove.defaultPrevented).toBe(true)
    expect(pointerUp.defaultPrevented).toBe(true)
    expect(capture.releasePointerCapture).not.toHaveBeenCalled()
  })

  it.each(['pointercancel', 'lostpointercapture'])(
    '%s discards only the active stroke',
    async (name) => {
      const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
      const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
      mockPointerCapture(surface.element)
      await dispatchPointer(surface.element, 'pointerdown')
      await wrapper.setProps({ editingMode: 'drawing' })

      await dispatchPointer(surface.element, name)

      expect(wrapper.emitted('draft-cancel')).toEqual([[]])
    },
  )

  it('releases an active pointer when Camera lifecycle cancels editing', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    const capture = mockPointerCapture(surface.element)
    await dispatchPointer(surface.element, 'pointerdown')
    await wrapper.setProps({ editingMode: 'drawing' })

    await wrapper.setProps({ editingMode: 'inactive' })
    await wrapper.setProps({ editingMode: 'awaiting-start' })
    await dispatchPointer(surface.element, 'pointerdown', { pointerId: 2, clientX: 200 })

    expect(capture.releasePointerCapture).toHaveBeenCalledWith(1)
    expect(wrapper.emitted('draft-start')).toHaveLength(2)
  })

  it('keeps a Front Camera stroke under the touched display position using non-mirror data', async () => {
    const wrapper = mountOverlay(true, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    mockPointerCapture(surface.element)

    await dispatchPointer(surface.element, 'pointerdown', { clientX: 100, clientY: 250 })

    expect(wrapper.emitted('draft-start')).toEqual([[{ x: 0.9, y: 0.5 }]])

    await wrapper.setProps({
      editingMode: 'preview',
      draftLine: {
        id: 'draft',
        p1: { x: 0.9, y: 0.5 },
        p2: { x: 0.6, y: 0.5 },
      },
    })
    await nextTick()

    expect(wrapper.get('line.draft-line').attributes('x1')).toBe('100')
    expect(wrapper.get('line.draft-line').attributes('x2')).toBe('400')
    expect(wrapper.get('svg').attributes('transform')).toBeUndefined()
  })

  it('discards a draft and explicitly releases capture when the display size changes', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start')
    const surface = wrapper.get<HTMLElement>('.line-interaction-surface')
    const capture = mockPointerCapture(surface.element)
    await dispatchPointer(surface.element, 'pointerdown')
    await wrapper.setProps({
      editingMode: 'drawing',
      draftLine: {
        id: 'draft',
        p1: { x: 0.1, y: 0.2 },
        p2: { x: 0.8, y: 0.7 },
      },
    })
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue({
      width: 500,
      height: 1000,
      x: 0,
      y: 0,
      top: 0,
      right: 500,
      bottom: 1000,
      left: 0,
      toJSON: () => ({}),
    })

    window.dispatchEvent(new Event('resize'))
    await nextTick()

    expect(wrapper.emitted('draft-cancel')).toEqual([['display-size-changed']])
    expect(capture.releasePointerCapture).toHaveBeenCalledWith(1)
  })

  it('localizes the SVG guide and accessible label in English', async () => {
    const wrapper = mountOverlay(false, 'A_TO_B', 'awaiting-start', 1000, 500, 'en')

    expect(wrapper.get('svg').attributes('aria-label')).toBe(
      'Setting counting line. Drag on the video to draw the line.',
    )
    expect(wrapper.get('.editing-guide text').text()).toBe('Drag on the video to draw the line.')
  })
})

it.each(['ja', 'en'] as const)(
  'announces the current line state in %s after zoom',
  async (locale) => {
    const wrapper = mountOverlay(false, 'B_TO_A', 'inactive', 1000, 500, locale)
    const label = () => wrapper.get('svg').attributes('aria-label')
    const ja = locale === 'ja'
    const unset = ja ? '新しい画角の判定線は未設定です。' : 'Set a counting line for the new view.'
    await wrapper.setProps({ hideConfirmed: true })
    expect(label()).toBe(unset)
    for (const editingMode of ['awaiting-start', 'drawing', 'preview'] as const) {
      await wrapper.setProps({ editingMode })
      expect(label()).toContain(ja ? '判定線設定中' : 'Setting counting line')
      expect(label()).not.toContain('IN')
    }
    await wrapper.setProps({ editingMode: 'inactive' })
    expect(label()).toBe(unset)
    await wrapper.setProps({ hideConfirmed: false })
    expect(label()).toContain(ja ? 'BからAがIN' : 'B to A is IN')
    await wrapper.setProps({ inDirection: 'A_TO_B' })
    expect(label()).toContain(ja ? 'AからBがIN' : 'A to B is IN')
    wrapper.unmount()
  },
)
