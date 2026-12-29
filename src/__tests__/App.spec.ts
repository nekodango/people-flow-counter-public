import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from '../App.vue'
import privacyNotice from '../../PRIVACY.md?raw'
import CameraView from '@/components/CameraView.vue'
import CounterPanel from '@/components/CounterPanel.vue'
import CountingLineControls from '@/components/CountingLineControls.vue'
import CountingLineOverlay from '@/components/CountingLineOverlay.vue'
import PoseOverlay from '@/components/PoseOverlay.vue'
import type { SupportedLocale } from '@/i18n'
import { createTestI18nGlobal } from './testI18n'

function mountApp(locale: SupportedLocale = 'ja', attachTo?: string | Element) {
  return mount(App, {
    ...(attachTo ? { attachTo } : {}),
    global: createTestI18nGlobal(locale),
  })
}

describe('App', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  it('shows the Online Beta header and stopped Camera, Counter, and line controls', () => {
    const wrapper = mountApp()
    const cameraPanel = wrapper.get('.camera-panel')

    expect(wrapper.get('h1').text()).toBe('People Flow Counter')
    expect(wrapper.get('header').text()).toContain('Online Beta')
    expect(cameraPanel.text()).toContain('Cameraは開始されていません')
    expect(cameraPanel.text()).toContain('IN')
    expect(cameraPanel.text()).toContain('OUT')
    expect(cameraPanel.text()).toContain('通過合計')
    expect(cameraPanel.text()).toContain('IN / OUT方向を反転')
    expect(cameraPanel.text()).toContain('判定線設定')
    expect(cameraPanel.text()).toContain('Camera開始')
    expect(cameraPanel.text()).toContain('計測を開始')
    expect(cameraPanel.text()).not.toContain('Camera停止')
    expect(wrapper.findComponent(CameraView).exists()).toBe(true)
  })

  it.each([
    ['ja', 'プライバシー'],
    ['en', 'Privacy'],
  ] as const)(
    'opens the complete notice with %s first before camera start',
    async (locale, label) => {
      const wrapper = mountApp(locale)
      const link = wrapper.get<HTMLAnchorElement>('header a')
      const notice = wrapper.get(link.element.hash)

      expect(link.text()).toBe(label)
      expect(wrapper.get('header').text()).toContain('Online Beta')
      expect(wrapper.text()).not.toMatch(/Phase\s+\d/i)
      expect(wrapper.get('.camera-start-button').isVisible()).toBe(true)
      expect(notice.get<HTMLAnchorElement>('a').element.hash).toBe(`#${link.element.id}`)
      const languages = () => notice.findAll('article').map((article) => article.attributes('lang'))
      const other = locale === 'ja' ? 'en' : 'ja'
      expect(languages()).toEqual([locale, other])

      await wrapper.get('.locale-selector select').setValue(other)
      expect(languages()).toEqual([other, locale])
      wrapper.unmount()
    },
  )

  it('renders the headings, paragraphs, lists and inline markup from PRIVACY.md', () => {
    const wrapper = mountApp('en') // The canonical file starts with English.
    const notice = wrapper.get('#privacy')
    const blocks = notice.findAll('article h2, article h3, article p')
    const sourceLines = privacyNotice.trim().split(/\r?\n/).filter(Boolean)
    expect(blocks.map((block) => block.element.textContent)).toEqual(
      sourceLines.map((line) =>
        line
          .replace(/^(?:#{1,3}|-) /, '')
          .replace(/\*\*|`/g, '')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
      ),
    )
    expect(notice.findAll('article h2')).toHaveLength(2)
    expect(notice.findAll('ul > li')).toHaveLength(
      sourceLines.filter((s) => s.startsWith('- ')).length,
    )
    for (const article of notice.findAll('article')) {
      expect(article.find('h3').exists()).toBe(true)
      expect(article.get('code').text()).toBe('tfhub.dev')
      expect(article.get('a[href="./THIRD_PARTY_NOTICES.html"]').text()).toBeTruthy()
    }
    expect(notice.get('[lang="ja"] strong').text()).toBe('アプリ配信元')
    expect(notice.get('[lang="en"] strong').text()).toBe('Start camera')
    expect(notice.get('a[href="#日本語"]').text()).toBe(notice.get('#日本語 h2').text())
    wrapper.unmount()
  })

  it('starts with detection rendering on, Skeleton off, and Debug closed', () => {
    const wrapper = mountApp()
    const overlay = wrapper.getComponent(PoseOverlay)

    expect(wrapper.get<HTMLDetailsElement>('details').element.open).toBe(false)
    expect(overlay.props('showDetectionOverlay')).toBe(true)
    expect(overlay.props('showSkeleton')).toBe(false)
    expect(overlay.props('showDebugOverlay')).toBe(false)
    expect(wrapper.find('.pose-status-panel').exists()).toBe(false)
    expect(wrapper.find('.event-log').exists()).toBe(false)
  })

  it('presents a code-first Camera error as the existing Japanese alert', async () => {
    const originalSecureContext = Object.getOwnPropertyDescriptor(window, 'isSecureContext')
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false })

    const wrapper = mountApp()
    await wrapper.get('.camera-start-button').trigger('click')
    await flushPromises()

    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toBe('Cameraを利用するにはHTTPSまたはlocalhostでページを開いてください。')

    wrapper.unmount()
    if (originalSecureContext) {
      Object.defineProperty(window, 'isSecureContext', originalSecureContext)
    } else {
      Reflect.deleteProperty(window, 'isSecureContext')
    }
  })

  it('shows Debug details only while details is open without changing detection rendering', async () => {
    const wrapper = mountApp()
    const details = wrapper.get<HTMLDetailsElement>('details')

    details.element.open = true
    await details.trigger('toggle')
    expect(wrapper.getComponent(PoseOverlay).props('showDebugOverlay')).toBe(true)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(true)
    expect(wrapper.find('.event-log').exists()).toBe(true)
    expect(wrapper.get('.performance-diagnostics').text()).toContain('Adaptive Performance')
    expect(wrapper.get('.performance-summary').text()).toContain('Active QualityHigh (256)')
    expect(wrapper.get('.performance-summary').text()).toContain('Performance Phasewarming')
    expect(wrapper.get('.performance-summary').text()).toContain('Inference FPS0.0')
    expect(wrapper.get('.performance-summary').text()).not.toContain('Recommended Quality')
    expect(wrapper.get('.performance-summary').text()).not.toContain('Downshift Reason')
    expect(wrapper.get('.performance-summary').text()).not.toContain('Reconfiguration Error')

    const detailedDiagnostics = wrapper.get<HTMLDetailsElement>('.performance-diagnostic-details')
    expect(detailedDiagnostics.element.open).toBe(false)
    expect(detailedDiagnostics.text()).toContain('Inference Time0.0 ms')
    expect(detailedDiagnostics.text()).toContain('Valid Samples0')
    expect(detailedDiagnostics.text()).toContain('Gap >400ms Count0')
    expect(detailedDiagnostics.text()).toContain('Gap >500ms Count0')
    expect(detailedDiagnostics.text()).toContain('Recommended QualityHigh (256)')
    expect(detailedDiagnostics.text()).toContain('Recommendation Reasonwarming-up')
    expect(detailedDiagnostics.text()).toContain('Detection Readyno')
    expect(wrapper.get('.performance-summary').text()).toContain('Reconfiguration Statehigh')

    details.element.open = false
    await details.trigger('toggle')
    expect(wrapper.getComponent(PoseOverlay).props('showDebugOverlay')).toBe(false)
    expect(wrapper.getComponent(PoseOverlay).props('showDetectionOverlay')).toBe(true)
    expect(wrapper.find('.event-log').exists()).toBe(false)
  })

  it('places the stopped Camera start action before Counter and line controls in the DOM', () => {
    const wrapper = mountApp()
    const cameraColumn = wrapper.get('.camera-column').element
    const startButton = wrapper.get('.camera-start-button').element
    const counter = wrapper.getComponent(CounterPanel).element
    const lineControls = wrapper.getComponent(CountingLineControls).element

    expect(cameraColumn.contains(startButton)).toBe(true)
    expect(
      startButton.compareDocumentPosition(counter) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      counter.compareDocumentPosition(lineControls) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
  })

  it('disables Counter Reset while the count is zero', () => {
    const wrapper = mountApp()

    expect(wrapper.get<HTMLButtonElement>('.reset-button').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('.measurement-session-button').element.disabled).toBe(
      true,
    )
  })

  it('reverses the IN direction from line controls in both Counter and Normal line overlay', async () => {
    const wrapper = mountApp()
    const reverseButton = wrapper
      .getComponent(CountingLineControls)
      .get('.reverse-direction-button')

    await reverseButton.trigger('click')

    expect(wrapper.getComponent(CounterPanel).props('inDirection')).toBe('B_TO_A')
    expect(wrapper.getComponent(CountingLineOverlay).props('inDirection')).toBe('B_TO_A')
  })

  it('keeps Debug last in the DOM', () => {
    const wrapper = mountApp()
    const lineControls = wrapper.getComponent(CountingLineControls).element
    const debug = wrapper.get('.debug-details').element

    expect(lineControls.compareDocumentPosition(debug) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    )
  })

  it('renders representative normal, Debug, and error presentation in English', async () => {
    const originalSecureContext = Object.getOwnPropertyDescriptor(window, 'isSecureContext')
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false })
    const wrapper = mountApp('en')

    expect(wrapper.get('.camera-start-button').text()).toBe('Start camera')
    expect(wrapper.getComponent(CounterPanel).text()).toContain('Start measurement')
    expect(wrapper.getComponent(CountingLineControls).text()).toContain('Set counting line')

    const details = wrapper.get<HTMLDetailsElement>('details')
    details.element.open = true
    await details.trigger('toggle')
    expect(details.get('summary').text()).toBe('Details / Debug')
    expect(details.text()).toContain('People detected')

    await wrapper.get('.camera-start-button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Open this page over HTTPS or localhost to use the camera.',
    )

    wrapper.unmount()
    if (originalSecureContext) {
      Object.defineProperty(window, 'isSecureContext', originalSecureContext)
    } else {
      Reflect.deleteProperty(window, 'isSecureContext')
    }
  })

  it('switches ja to en to ja through the native selector and synchronizes HTML lang', async () => {
    const wrapper = mountApp('ja', document.body)
    const selector = wrapper.get<HTMLSelectElement>('.locale-selector select')

    expect(wrapper.get('.locale-selector span').text()).toBe('言語')
    expect(selector.findAll('option').map((option) => option.text())).toEqual(['日本語', 'English'])
    expect(document.documentElement.lang).toBe('ja')
    selector.element.focus()

    await selector.setValue('en')
    expect(document.documentElement.lang).toBe('en')
    expect(wrapper.get('.locale-selector span').text()).toBe('Language')
    expect(wrapper.get('.camera-start-button').text()).toBe('Start camera')
    expect(document.activeElement).toBe(selector.element)

    await selector.setValue('ja')
    expect(document.documentElement.lang).toBe('ja')
    expect(wrapper.get('.locale-selector span').text()).toBe('言語')
    expect(wrapper.get('.camera-start-button').text()).toBe('Camera開始')
    expect(document.activeElement).toBe(selector.element)
    wrapper.unmount()
  })
})
