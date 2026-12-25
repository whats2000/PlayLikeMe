import { createI18n } from 'vue-i18n'
import { load, save } from '../domain/prefs'
import en from './locales/en.json'
import ja from './locales/ja.json'
import ko from './locales/ko.json'
import zhCN from './locales/zh-CN.json'
import zhTW from './locales/zh-TW.json'

export const LOCALES = ['en', 'zh-TW', 'zh-CN', 'ja', 'ko'] as const
export type Locale = (typeof LOCALES)[number]

/** The languages the settings menu offers, each named in its own script (never translated);
 * `lang` is the tag the name is written in, so it is shaped with that script's fonts. */
export const LANGUAGES: readonly { id: Locale; name: string; lang: string }[] = [
  { id: 'en', name: 'English', lang: 'en' },
  { id: 'zh-TW', name: '繁體中文', lang: 'zh-Hant' },
  { id: 'zh-CN', name: '简体中文', lang: 'zh-Hans' },
  { id: 'ja', name: '日本語', lang: 'ja' },
  { id: 'ko', name: '한국어', lang: 'ko' },
]

export const isLocale = (x: unknown): x is Locale => typeof x === 'string' && (LOCALES as readonly string[]).includes(x)

// Pick the first browser language we ship. Chinese goes by script: Traditional (zh-Hant, or a
// region that writes it: TW, HK, MO) -> zh-TW; any other Chinese -> zh-CN. Nothing shipped -> en.
export function detectLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const parts = tag.toLowerCase().split(/[-_]/)
    const lang = parts[0]
    if (lang === 'zh') {
      if (parts.includes('hans')) return 'zh-CN'
      return parts.some((p) => p === 'hant' || p === 'tw' || p === 'hk' || p === 'mo') ? 'zh-TW' : 'zh-CN'
    }
    if (lang === 'ja') return 'ja'
    if (lang === 'ko') return 'ko'
    if (lang === 'en') return 'en'
  }
  return 'en'
}

/** The panel's preference key: localStorage `plm.locale` (see domain/prefs). */
const KEY = 'locale'

const browserLanguages = (): readonly string[] =>
  typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]

/** The language to start in: the saved choice when it is one we ship, else the browser's. */
export function initialLocale(languages: readonly string[] = browserLanguages()): Locale {
  return load<Locale | null>(KEY, null, (x): x is Locale | null => isLocale(x)) ?? detectLocale(languages)
}

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale(),
  fallbackLocale: 'en',
  messages: { en, 'zh-TW': zhTW, 'zh-CN': zhCN, ja, ko },
})

export const t = i18n.global.t

export const currentLocale = (): Locale => i18n.global.locale.value as Locale

/** Switch every panel word at once (no reload) and the page's `lang`; `persist` remembers it. */
export function setLocale(l: Locale, persist = true): void {
  i18n.global.locale.value = l
  if (typeof document !== 'undefined') document.documentElement.lang = l
  if (persist) save(KEY, l)
}
