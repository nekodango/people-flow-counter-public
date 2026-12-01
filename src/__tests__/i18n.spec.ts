import { describe, expect, it, vi } from 'vitest'

import {
  FALLBACK_LOCALE,
  SUPPORTED_LOCALES,
  createAppI18n,
  datetimeFormats,
  isSupportedLocale,
  resolveBrowserLocale,
  resolveSupportedLocale,
  syncDocumentLanguage,
} from '@/i18n'
import { en } from '@/i18n/locales/en'
import { ja } from '@/i18n/locales/ja'
import { createTestI18n } from './testI18n'

function leafKeys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, nestedValue]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof nestedValue === 'string' ? [path] : leafKeys(nestedValue as object, path)
  })
}

describe('resolveSupportedLocale', () => {
  it.each([
    [['ja-JP'], 'ja'],
    [['ja'], 'ja'],
    [['en-US'], 'en'],
    [['en-GB'], 'en'],
    [['fr-FR'], 'en'],
    [['fr-FR', 'ja-JP', 'en-US'], 'ja'],
    [['fr-FR', 'en-US'], 'en'],
    [[], 'en'],
    [['JA-jp'], 'ja'],
    [['EN_us'], 'en'],
  ] as const)('resolves %j to %s', (languages, expected) => {
    expect(resolveSupportedLocale(languages)).toBe(expected)
  })
})

describe('production locale activation boundary', () => {
  it.each([
    [{ languages: ['ja-JP', 'en-US'], language: 'ja-JP' }, 'ja'],
    [{ languages: ['en-US', 'ja-JP'], language: 'en-US' }, 'en'],
    [{ languages: ['fr-FR', 'ja-JP'], language: 'fr-FR' }, 'ja'],
    [{ languages: ['fr-FR', 'de-DE'], language: 'fr-FR' }, 'en'],
    [{ languages: [], language: 'ja-JP' }, 'ja'],
    [{ languages: [], language: 'fr-FR' }, 'en'],
  ] as const)('resolves browser preferences %j to %s', (preferences, expected) => {
    expect(resolveBrowserLocale(preferences)).toBe(expected)
  })

  it('synchronizes only the document language presentation attribute', () => {
    const documentElement = { lang: 'ja' }

    syncDocumentLanguage('en', documentElement)
    expect(documentElement.lang).toBe('en')
    syncDocumentLanguage('ja', documentElement)
    expect(documentElement.lang).toBe('ja')
  })

  it('recognizes only the bundled supported locales', () => {
    expect(SUPPORTED_LOCALES).toEqual(['ja', 'en'])
    expect(isSupportedLocale('ja')).toBe(true)
    expect(isSupportedLocale('en')).toBe(true)
    expect(isSupportedLocale('ja-JP')).toBe(false)
    expect(isSupportedLocale('fr')).toBe(false)
  })
})

describe('translation catalogs', () => {
  it('provides matching Japanese and English leaf key sets', () => {
    expect(leafKeys(ja).sort()).toEqual(leafKeys(en).sort())
  })

  it('contains representative Japanese and English translations', () => {
    expect(ja.camera.start).toBe('Camera開始')
    expect(en.camera.start).toBe('Start camera')
    expect(ja.measurement.result.reason.pageHidden).toBe('画面非表示')
    expect(en.measurement.result.reason.pageHidden).toBe('Page hidden')
  })

  it('keeps IN, OUT, and language autonyms stable in both catalogs', () => {
    expect(ja.counter.in).toBe('IN')
    expect(en.counter.in).toBe('IN')
    expect(ja.counter.out).toBe('OUT')
    expect(en.counter.out).toBe('OUT')
    expect(ja.locale.names).toEqual({ ja: '日本語', en: 'English' })
    expect(en.locale.names).toEqual({ ja: '日本語', en: 'English' })
  })
})

describe('Vue I18n foundation', () => {
  it('creates an explicitly selected Composition API locale with English fallback', () => {
    const instance = createAppI18n('ja')

    expect(instance.mode).toBe('composition')
    expect(instance.global.locale.value).toBe('ja')
    expect(instance.global.fallbackLocale.value).toBe(FALLBACK_LOCALE)
  })

  it('translates with an explicit Japanese locale', () => {
    const instance = createTestI18n('ja')

    expect(instance.global.t('measurement.start')).toBe('計測を開始')
  })

  it('translates with an explicit English locale', () => {
    const instance = createTestI18n('en')

    expect(instance.global.t('measurement.start')).toBe('Start measurement')
  })

  it('falls back to English when a Japanese message is missing', () => {
    const instance = createTestI18n('ja')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    try {
      instance.global.setLocaleMessage('ja', {
        ...ja,
        common: {},
      } as unknown as typeof ja)

      expect(instance.global.t('common.cancel')).toBe('Cancel')
    } finally {
      warning.mockRestore()
    }
  })

  it('creates isolated locale state for each test instance', () => {
    const first = createTestI18n('ja')
    const second = createTestI18n('ja')

    first.global.locale.value = 'en'

    expect(first.global.t('common.cancel')).toBe('Cancel')
    expect(second.global.locale.value).toBe('ja')
    expect(second.global.t('common.cancel')).toBe('キャンセル')
  })

  it('defines future measurement datetime formats without selecting a timezone', () => {
    expect(datetimeFormats.ja.measurement).toMatchObject({
      month: '2-digit',
      hourCycle: 'h23',
    })
    expect(datetimeFormats.en.measurement).toMatchObject({
      month: 'short',
      hourCycle: 'h12',
    })
    expect(datetimeFormats.ja.measurement).not.toHaveProperty('timeZone')
    expect(datetimeFormats.en.measurement).not.toHaveProperty('timeZone')
  })
})
