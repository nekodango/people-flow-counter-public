import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import CounterPanel from '@/components/CounterPanel.vue'
import { createMeasurementResultV1 } from '@/domain/measurementResult'
import type { MeasurementEndReason } from '@/types/measurement'
import { createTestI18nGlobal } from './testI18n'

function createResult(endReason: MeasurementEndReason = 'user-finish') {
  return createMeasurementResultV1({
    sessionId: `counter-panel-${endReason}`,
    startedAt: '2026-08-30T05:10:20.123Z',
    endedAt: '2026-08-30T05:40:20.123Z',
    endReason,
    sourceKind: 'camera',
    rawCounts: { aToB: 5, bToA: 3 },
    directionMapping: { inDirection: 'A_TO_B' },
    countingLine: {
      start: { x: 0.2, y: 0.5 },
      end: { x: 0.8, y: 0.5 },
    },
    appVersion: '0.1.0',
  })
}

function mountPanel(inCount = 0, outCount = 0) {
  return mount(CounterPanel, {
    attachTo: document.body,
    global: createTestI18nGlobal(),
    props: {
      inCount,
      outCount,
      total: inCount + outCount,
      inDirection: 'A_TO_B',
    },
  })
}

describe('CounterPanel', () => {
  it('shows IN, OUT, and passage total as text', () => {
    const wrapper = mountPanel(12, 9)

    expect(wrapper.text()).toContain('IN')
    expect(wrapper.text()).toContain('12')
    expect(wrapper.text()).toContain('OUT')
    expect(wrapper.text()).toContain('9')
    expect(wrapper.text()).toContain('通過合計')
    expect(wrapper.text()).toContain('21')
    wrapper.unmount()
  })

  it.each([
    [10, 106],
    [100, 999],
    [1000, 1234],
    [12345, 54321],
    [123456, 654321],
  ])('renders the full counts after updating IN to %i and OUT to %i', async (inCount, outCount) => {
    const wrapper = mountPanel()
    const total = inCount + outCount
    await wrapper.setProps({ inCount, outCount, total })

    for (const [selector, count] of [
      ['.counter-card--in', inCount],
      ['.counter-card--out', outCount],
      ['.counter-total', total],
    ] as const) {
      const value = wrapper.get<HTMLElement>(selector + ' strong')
      expect(value.text()).toBe(String(count))
      expect(value.element.style.getPropertyValue('--digits')).toBe(String(count).length.toString())
    }
    wrapper.unmount()
  })

  it('disables Reset while the total is zero', () => {
    const wrapper = mountPanel()
    const resetButton = wrapper.get<HTMLButtonElement>('.reset-button')

    expect(resetButton.element.disabled).toBe(true)
    wrapper.unmount()
  })

  it('uses one accessible primary action for Start and direct Finish without a dialog', async () => {
    const wrapper = mount(CounterPanel, {
      global: createTestI18nGlobal(),
      props: {
        inCount: 2,
        outCount: 1,
        total: 3,
        inDirection: 'A_TO_B',
        sessionStartDisabled: false,
      },
    })
    const sessionButton = wrapper.get<HTMLButtonElement>('.measurement-session-button')

    expect(sessionButton.text()).toBe('計測を開始')
    expect(sessionButton.element.disabled).toBe(false)
    await sessionButton.trigger('click')
    expect(wrapper.emitted('start-session')).toHaveLength(1)

    const buttonElement = sessionButton.element
    await wrapper.setProps({ sessionRunning: true, counterResetDisabled: true })

    expect(wrapper.get('.measurement-session-button').element).toBe(buttonElement)
    expect(wrapper.get('.measurement-session-button').text()).toBe('計測を終了')
    expect(wrapper.get<HTMLButtonElement>('.reset-button').element.disabled).toBe(true)
    expect(wrapper.find('dialog').exists()).toBe(false)
    const status = wrapper.get('.measurement-session-status')
    expect(status.text()).toBe('計測中')
    expect(status.attributes('role')).toBe('status')
    expect(status.attributes('aria-live')).toBe('polite')
    expect(status.attributes('aria-atomic')).toBe('true')

    await wrapper.get('.measurement-session-button').trigger('click')
    expect(wrapper.emitted('finish-session')).toHaveLength(1)
  })

  it.each([
    ['page-hidden', '画面が非表示になったため計測を終了しました'],
    ['source-lost', 'カメラ入力が停止したため計測を終了しました'],
  ] as const)(
    'presents the %s auto-finish reason in the single status region',
    (reason, message) => {
      const latestResult = createResult(reason)
      const wrapper = mount(CounterPanel, {
        global: createTestI18nGlobal(),
        props: {
          inCount: 0,
          outCount: 0,
          total: 0,
          inDirection: 'A_TO_B',
          latestResult,
        },
      })

      expect(wrapper.get('.measurement-session-status').text()).toBe(message)
      expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
    },
  )

  it('shows a compact static Result review and hides technical fields', () => {
    const wrapper = mount(CounterPanel, {
      global: createTestI18nGlobal(),
      props: {
        inCount: 5,
        outCount: 3,
        total: 8,
        inDirection: 'A_TO_B',
        latestResult: createResult(),
      },
    })
    const review = wrapper.get('.measurement-result-review')

    expect(review.get('h3').text()).toBe('直前の計測結果')
    expect(review.get('.measurement-result-counts').text()).toContain('IN 5')
    expect(review.get('.measurement-result-counts').text()).toContain('OUT 3')
    expect(review.get('.measurement-result-end-reason').text()).toBe('終了理由操作による終了')
    expect(review.get('.measurement-result-source-kind').text()).toBe('入力カメラ')
    expect(review.attributes('aria-live')).toBeUndefined()
    expect(review.text()).not.toContain('A_TO_B')
    expect(review.text()).not.toContain('schemaVersion')
    expect(review.text()).not.toContain('0.1.0')
    expect(review.find('button').exists()).toBe(false)
  })

  it('temporarily hides the previous Result while running without deleting the prop', async () => {
    const latestResult = createResult()
    const wrapper = mount(CounterPanel, {
      global: createTestI18nGlobal(),
      props: {
        inCount: 0,
        outCount: 0,
        total: 0,
        inDirection: 'A_TO_B',
        latestResult,
      },
    })

    expect(wrapper.find('.measurement-result-review').exists()).toBe(true)
    await wrapper.setProps({ sessionRunning: true })
    expect(wrapper.find('.measurement-result-review').exists()).toBe(false)
    expect(wrapper.props('latestResult')).toBe(latestResult)
    await wrapper.setProps({ sessionRunning: false })
    expect(wrapper.get('.measurement-result-counts').text()).toContain('IN 5')
  })

  it('does not contain the direction reversal control', () => {
    const wrapper = mountPanel(2, 1)

    expect(wrapper.text()).not.toContain('IN / OUT方向を反転')
    expect(wrapper.get('.reset-button').text()).toBe('Counter Reset')
    wrapper.unmount()
  })

  it('opens confirmation with initial focus on Cancel and restores Reset focus on cancel', async () => {
    const wrapper = mountPanel(1, 0)
    const resetButton = wrapper.get<HTMLButtonElement>('.reset-button')

    await resetButton.trigger('click')
    await nextTick()

    expect(wrapper.find('dialog').exists()).toBe(true)
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
    expect(document.activeElement?.textContent?.trim()).toBe('キャンセル')

    await wrapper.get<HTMLButtonElement>('dialog button').trigger('click')
    await nextTick()

    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(resetButton.element)
    expect(wrapper.emitted('reset')).toBeUndefined()
    wrapper.unmount()
  })

  it('uses native showModal and reports dialog state without a Counter live region', async () => {
    const originalShowModal = HTMLDialogElement.prototype.showModal
    const showModal = vi.fn<(this: HTMLDialogElement) => void>(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value: showModal,
    })
    const wrapper = mountPanel(1, 0)

    await wrapper.get('.reset-button').trigger('click')

    expect(showModal).toHaveBeenCalledOnce()
    expect(wrapper.emitted('reset-dialog-open-change')).toEqual([[true]])
    expect(wrapper.get('.counter-values').attributes('aria-live')).toBeUndefined()

    await wrapper.get('dialog button').trigger('click')
    expect(wrapper.emitted('reset-dialog-open-change')).toEqual([[true], [false]])
    wrapper.unmount()
    if (originalShowModal) {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
        configurable: true,
        value: originalShowModal,
      })
    } else {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    }
  })

  it('emits Reset only after confirmation', async () => {
    const wrapper = mountPanel(1, 1)
    const resetButton = wrapper.get<HTMLButtonElement>('.reset-button')
    await resetButton.trigger('click')

    const buttons = wrapper.findAll('dialog button')
    await buttons[1]?.trigger('click')

    expect(wrapper.emitted('reset')).toHaveLength(1)
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(resetButton.element)
    wrapper.unmount()
  })

  it('cancels the confirmation with Escape', async () => {
    const wrapper = mountPanel(1, 0)
    const resetButton = wrapper.get<HTMLButtonElement>('.reset-button')
    await resetButton.trigger('click')

    await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
    await nextTick()

    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.emitted('reset')).toBeUndefined()
    expect(document.activeElement).toBe(resetButton.element)
    wrapper.unmount()
  })

  it('renders Session, Result, auto-finish, and dialog presentation in English', async () => {
    const wrapper = mount(CounterPanel, {
      attachTo: document.body,
      global: createTestI18nGlobal('en'),
      props: {
        inCount: 5,
        outCount: 3,
        total: 8,
        inDirection: 'A_TO_B',
        sessionStartDisabled: false,
        latestResult: createResult('page-hidden'),
      },
    })

    expect(wrapper.get('.measurement-session-button').text()).toBe('Start measurement')
    expect(wrapper.get('.counter-total').text()).toContain('Total crossings')
    expect(wrapper.get('.measurement-session-status').text()).toBe(
      'Measurement ended because the page was hidden',
    )
    expect(wrapper.get('.measurement-result-review h3').text()).toBe('Previous measurement result')
    expect(wrapper.get('.measurement-result-end-reason dd').text()).toBe('Page hidden')
    expect(wrapper.get('.measurement-result-source-kind dd').text()).toBe('Camera')
    expect(wrapper.get('.measurement-result-started-at dd').text()).toMatch(/Aug/)

    await wrapper.setProps({ sessionRunning: true, counterResetDisabled: true })
    expect(wrapper.get('.measurement-session-button').text()).toBe('Finish measurement')
    expect(wrapper.get('.measurement-session-status').text()).toBe('Measuring')
    expect(wrapper.get('.measurement-lock-helper').text()).toContain(
      'cannot be changed while measuring',
    )
    await wrapper.setProps({ sessionRunning: false, counterResetDisabled: false })

    await wrapper.get('.reset-button').trigger('click')
    expect(wrapper.get('#reset-dialog-title').text()).toBe('Reset Counter')
    expect(wrapper.get('#reset-dialog-description').text()).toBe('Reset the counts to zero?')
    expect(wrapper.get('dialog button').text()).toBe('Cancel')
    wrapper.unmount()
  })
})
