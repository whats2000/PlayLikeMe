import { createI18n } from 'vue-i18n'
import en from './locales/en.json'
import ja from './locales/ja.json'
import zhCN from './locales/zh-CN.json'
import zhTW from './locales/zh-TW.json'

export const LOCALES = ['en', 'zh-TW', 'zh-CN', 'ja'] as const
export type Locale = (typeof LOCALES)[number]

// Pick the first browser language we ship, matching on the full tag and then
// on the language part (zh-Hant-TW -> zh-TW is handled by the region check).
export function detectLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const exact = LOCALES.find((l) => l.toLowerCase() === tag.toLowerCase())
    if (exact) return exact
    const lower = tag.toLowerCase()
    if (lower.startsWith('zh')) {
      return /hant|tw|hk|mo/.test(lower) ? 'zh-TW' : 'zh-CN'
    }
    const lang = LOCALES.find((l) => l === lower.split('-')[0])
    if (lang) return lang
  }
  return 'en'
}

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(typeof navigator === 'undefined' ? [] : navigator.languages),
  fallbackLocale: 'en',
  messages: { en, 'zh-TW': zhTW, 'zh-CN': zhCN, ja },
})

export const t = i18n.global.t
