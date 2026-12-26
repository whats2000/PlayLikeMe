import { describe, expect, it } from 'vitest'
import { keyless, tipHtml } from '../directives/tooltip'
import en from './locales/en.json'
import ja from './locales/ja.json'
import ko from './locales/ko.json'
import zhCN from './locales/zh-CN.json'
import zhTW from './locales/zh-TW.json'

/** words read out, never drawn: the keys in them are plain text */
const SPOKEN = /(^|\.)(aria|textAria)$/
const NAMES = /\b(Esc|Backspace|F\d{1,2}|(?:Ctrl|Shift|Alt)\+\S+|Alt)\b|[←↑↓]/

function* walk(o: object, at = ''): Generator<[string, string]> {
  for (const [k, v] of Object.entries(o)) {
    const key = at ? `${at}.${k}` : k
    if (typeof v === 'string') yield [key, v]
    else yield* walk(v as object, key)
  }
}

describe('the words name keys one way', () => {
  it.each([['zh-TW', zhTW], ['zh-CN', zhCN], ['en', en], ['ja', ja], ['ko', ko]] as const)('%s: every key named on screen is drawn as a chip', (_, words) => {
    const bare = [...walk(words)]
      .filter(([k]) => !SPOKEN.test(k))
      .filter(([, v]) => NAMES.test(tipHtml(v).replace(/<kbd>.*?<\/kbd>/g, '')))
      .map(([k, v]) => `${k}: ${keyless(v)}`)
    expect(bare).toEqual([])
  })
})
