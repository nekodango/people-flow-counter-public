import { createApp } from 'vue'
import App from './App.vue'
import { createAppI18n, resolveBrowserLocale, syncDocumentLanguage } from './i18n'

const initialLocale = resolveBrowserLocale({
  languages: navigator.languages,
  language: navigator.language,
})
const i18n = createAppI18n(initialLocale)
syncDocumentLanguage(initialLocale)
createApp(App).use(i18n).mount('#app')
