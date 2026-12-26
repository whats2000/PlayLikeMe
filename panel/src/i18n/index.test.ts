import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import en from './locales/en.json'
import ja from './locales/ja.json'
import ko from './locales/ko.json'
import zhCN from './locales/zh-CN.json'
import zhTW from './locales/zh-TW.json'
import { detectLocale, i18n, initialLocale, LANGUAGES, LOCALES, setLocale } from '.'

describe('detectLocale', () => {
  it.each([
    [['zh-TW'], 'zh-TW'],
    [['zh-HK'], 'zh-TW'],
    [['zh-MO'], 'zh-TW'],
    [['zh-Hant'], 'zh-TW'],
    [['zh-Hant-TW'], 'zh-TW'],
    [['zh-CN'], 'zh-CN'],
    [['zh-SG'], 'zh-CN'],
    [['zh'], 'zh-CN'],
    [['zh-Hans'], 'zh-CN'],
    [['zh-Hans-HK'], 'zh-CN'],
    [['ja-JP'], 'ja'],
    [['ja'], 'ja'],
    [['ko-KR'], 'ko'],
    [['ko'], 'ko'],
    [['en-GB'], 'en'],
    [['fr-FR'], 'en'],
    [['fr-FR', 'ja-JP'], 'ja'],
    [['de', 'zh-HK', 'en'], 'zh-TW'],
    [[], 'en'],
  ])('%j -> %s', (langs, want) => {
    expect(detectLocale(langs)).toBe(want)
  })
})

describe('the remembered locale', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    localStorage.clear()
    i18n.global.locale.value = 'en'
  })

  it('nothing saved: the browser languages decide', () => {
    expect(initialLocale(['ja-JP'])).toBe('ja')
    expect(initialLocale(['fr-FR'])).toBe('en')
  })

  it('a saved choice wins over the browser', () => {
    localStorage.setItem('plm.locale', JSON.stringify('zh-CN'))
    expect(initialLocale(['ja-JP'])).toBe('zh-CN')
  })

  it.each(['"fr"', '"EN"', '42', 'null', 'not json', '{"a":1}'])('an unknown or corrupt saved value (%s) is ignored', (raw) => {
    localStorage.setItem('plm.locale', raw)
    expect(initialLocale(['zh-HK'])).toBe('zh-TW')
  })

  it('setLocale switches the words, the page language and saves the choice', () => {
    setLocale('ja')
    expect(i18n.global.locale.value).toBe('ja')
    expect(document.documentElement.lang).toBe('ja')
    expect(JSON.parse(localStorage.getItem('plm.locale')!)).toBe('ja')
    expect(initialLocale(['en'])).toBe('ja')
    setLocale('zh-TW')
    expect(document.documentElement.lang).toBe('zh-TW')
    expect(i18n.global.t('region.timeline')).toBe('時間軸')
  })

  it('setLocale can apply without saving (start-up)', () => {
    setLocale('zh-CN', false)
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(localStorage.getItem('plm.locale')).toBeNull()
  })
})

describe('the language list', () => {
  it('lists every locale once, each named in its own script', () => {
    expect(LANGUAGES.map((l) => l.id)).toEqual([...LOCALES])
    expect(LANGUAGES.map((l) => l.name)).toEqual(['English', '繁體中文', '简体中文', '日本語', '한국어'])
    expect(LANGUAGES.map((l) => l.lang)).toEqual(['en', 'zh-Hant', 'zh-Hans', 'ja', 'ko'])
  })
})

describe('locale files', () => {
  const keys = (o: Record<string, unknown>, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`])).sort()
  it.each([
    ['zh-TW', zhTW],
    ['zh-CN', zhCN],
    ['ja', ja],
    ['ko', ko],
  ])('%s has exactly the keys of en', (_, m) => {
    expect(keys(m)).toEqual(keys(en))
  })

  it('the language heading always carries the English word; the settings tip is in its own language alone', () => {
    for (const m of [en, zhTW, zhCN, ja, ko]) expect(m.settings.language).toMatch(/Language/)
    for (const m of [zhTW, zhCN, ja, ko]) expect(m.settings.tip).not.toMatch(/[A-Za-z]/)
    expect(zhTW.settings.tip).toBe('設定')
    expect(zhTW.settings.language).toBe('語言 · Language')
  })
})
