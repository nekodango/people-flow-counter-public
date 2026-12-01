import { createI18n } from 'vue-i18n'

import { en } from './locales/en'
import { ja, type MessageSchema } from './locales/ja'

export type SupportedLocale = 'ja' | 'en'
export type { MessageSchema }

export const FALLBACK_LOCALE: SupportedLocale = 'en'
export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['ja', 'en']

export const messages: Record<SupportedLocale, MessageSchema> = {
  ja,
  en,
}

function createMessageSnapshot(): Record<SupportedLocale, MessageSchema> {
  return JSON.parse(JSON.stringify(messages)) as Record<SupportedLocale, MessageSchema>
}

export const datetimeFormats = {
  ja: {
    measurement: {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    },
  },
  en: {
    measurement: {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h12',
    },
  },
} as const

export function resolveSupportedLocale(languages: readonly string[]): SupportedLocale {
  for (const language of languages) {
    const baseLanguage = language.trim().toLowerCase().replace(/_/g, '-').split('-')[0]
    if (baseLanguage === 'ja' || baseLanguage === 'en') return baseLanguage
  }

  return FALLBACK_LOCALE
}

export interface BrowserLanguagePreferences {
  readonly languages?: readonly string[]
  readonly language?: string
}

export function resolveBrowserLocale({
  languages = [],
  language = '',
}: BrowserLanguagePreferences): SupportedLocale {
  const preferredLanguages = languages.length > 0 ? languages : language ? [language] : []
  return resolveSupportedLocale(preferredLanguages)
}

export function isSupportedLocale(value: string): value is SupportedLocale {
  return SUPPORTED_LOCALES.some((locale) => locale === value)
}

export function syncDocumentLanguage(
  locale: SupportedLocale,
  documentElement: { lang: string } = document.documentElement,
): void {
  documentElement.lang = locale
}

export function createAppI18n(locale: SupportedLocale) {
  return createI18n<[MessageSchema], SupportedLocale, false>({
    legacy: false,
    globalInjection: false,
    locale,
    fallbackLocale: FALLBACK_LOCALE,
    messages: createMessageSnapshot(),
    datetimeFormats,
  })
}
