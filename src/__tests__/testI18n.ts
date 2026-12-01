import { createAppI18n, type SupportedLocale } from '@/i18n'

export function createTestI18n(locale: SupportedLocale = 'ja') {
  return createAppI18n(locale)
}

export function createTestI18nGlobal(locale: SupportedLocale = 'ja') {
  return { plugins: [createTestI18n(locale)] }
}
