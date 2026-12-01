import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import CountingLineControls from '@/components/CountingLineControls.vue'
import type { LineEditingMode } from '@/composables/useCountingLine'
import type { SupportedLocale } from '@/i18n'
import { createTestI18nGlobal } from './testI18n'

function mountControls(
  editingMode: LineEditingMode,
  validationError: string | null = null,
  locale: SupportedLocale = 'ja',
) {
  return mount(CountingLineControls, {
    global: createTestI18nGlobal(locale),
    props: {
      editingMode,
      canEditLine: true,
      countPaused: editingMode !== 'inactive',
      validationError,
    },
  })
}

describe('CountingLineControls', () => {
  it('offers line setting and direction reversal only in normal mode', async () => {
    const wrapper = mountControls('inactive')

    expect(wrapper.text()).toContain('判定ポイント（足元）が判定線を越えるとカウントします。')
    expect(wrapper.find('.cancel-line-button').exists()).toBe(false)
    await wrapper.get('.line-setting-button').trigger('click')
    await wrapper.get('.reverse-direction-button').trigger('click')

    expect(wrapper.emitted('begin')).toHaveLength(1)
    expect(wrapper.emitted('reverse')).toHaveLength(1)
  })

  it('natively disables only line setting and describes the preparation gate', async () => {
    const wrapper = mount(CountingLineControls, {
      global: createTestI18nGlobal(),
      props: {
        editingMode: 'inactive',
        canEditLine: false,
        lineEditingGateReason: 'preparing',
        countPaused: false,
        validationError: null,
      },
    })
    const setting = wrapper.get<HTMLButtonElement>('.line-setting-button')
    const reverse = wrapper.get<HTMLButtonElement>('.reverse-direction-button')
    const description = wrapper.get('.line-setting-gate-description')

    expect(setting.element.disabled).toBe(true)
    expect(setting.attributes('aria-describedby')).toBe('line-setting-gate-description')
    expect(description.attributes('id')).toBe('line-setting-gate-description')
    expect(description.text()).toBe('準備が完了すると判定線を設定できます')
    expect(reverse.element.disabled).toBe(false)

    await reverse.trigger('click')
    expect(wrapper.emitted('reverse')).toHaveLength(1)
  })

  it('natively locks line setting and direction reversal during a Session', async () => {
    const wrapper = mount(CountingLineControls, {
      global: createTestI18nGlobal(),
      props: {
        editingMode: 'inactive',
        canEditLine: true,
        configurationLocked: true,
        countPaused: false,
        validationError: null,
      },
    })

    expect(wrapper.get<HTMLButtonElement>('.line-setting-button').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.reverse-direction-button').element.disabled).toBe(true)
    await wrapper.get('.line-setting-button').trigger('click')
    await wrapper.get('.reverse-direction-button').trigger('click')
    expect(wrapper.emitted('begin')).toBeUndefined()
    expect(wrapper.emitted('reverse')).toBeUndefined()
  })

  it.each(['awaiting-start', 'drawing'] as const)(
    'shows paused editing guidance and Cancel without Confirm in %s mode',
    (editingMode) => {
      const wrapper = mountControls(editingMode)

      expect(wrapper.text()).toContain('判定線設定中')
      expect(wrapper.text()).toContain('カウント一時停止中')
      expect(wrapper.text()).toContain('Camera映像上をドラッグ')
      expect(wrapper.find('.confirm-line-button').exists()).toBe(false)
      expect(wrapper.find('.cancel-line-button').exists()).toBe(true)
      expect(wrapper.find('.line-setting-button').exists()).toBe(false)
      expect(wrapper.find('.reverse-direction-button').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('判定ポイント（足元）が判定線を越えるとカウントします。')
    },
  )

  it('shows Confirm and Cancel in preview mode', async () => {
    const wrapper = mountControls('preview')

    expect(wrapper.text()).toContain('線を確認')
    await wrapper.get('.confirm-line-button').trigger('click')
    await wrapper.get('.cancel-line-button').trigger('click')

    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it('keeps validation errors in the editing controls', () => {
    const wrapper = mountControls('awaiting-start', '線が短すぎます')

    expect(wrapper.get('[role="alert"]').attributes('id')).toBe('line-validation-error')
    expect(wrapper.get('[role="alert"]').text()).toBe('線が短すぎます')
    expect(wrapper.get('section').attributes('aria-describedby')).toContain('line-validation-error')
  })

  it('exposes stable editing status without making the Counter a live region', () => {
    const wrapper = mountControls('preview')
    const status = wrapper.get('[role="status"]')

    expect(status.attributes('aria-live')).toBe('polite')
    expect(status.attributes('aria-atomic')).toBe('true')
    expect(status.text()).toContain('カウント一時停止中')
    expect(status.text()).toContain('線を確認')
    expect(wrapper.get('section').attributes('tabindex')).toBe('-1')
  })

  it('renders representative controls and status in English', () => {
    const inactive = mountControls('inactive', null, 'en')
    expect(inactive.get('h3').text()).toBe('Counting line')
    expect(inactive.get('.line-setting-button').text()).toBe('Set counting line')
    expect(inactive.get('.reverse-direction-button').text()).toBe('Reverse IN / OUT direction')

    const preview = mountControls('preview', null, 'en')
    expect(preview.get('[role="status"]').text()).toContain('Setting counting line')
    expect(preview.get('.confirm-line-button').text()).toBe('Use this line')
    expect(preview.get('.cancel-line-button').text()).toBe('Cancel')
  })
})
