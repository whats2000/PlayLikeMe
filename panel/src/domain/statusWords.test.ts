import { describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { incidentWords, pauseWords, reasonOf, statusWords } from './statusWords'

const t = i18n.global.t as unknown as (k: string, a?: Record<string, unknown>) => string

describe('statusWords', () => {
  it('a wait run past its limit is failed, with the timeout as its reason', () => {
    i18n.global.locale.value = 'en'
    expect(statusWords({ kind: 'failed', reason: '', wait: { state: 'list', elapsedMs: 2500, limitMs: 2000 } }, t)).toMatchObject({
      tx: 'Failed',
      why: 'wait ran past its limit',
    })
  })
  it('a waiting run says what for and how long of its limit', () => {
    i18n.global.locale.value = 'en'
    expect(statusWords({ kind: 'waiting', reason: '', wait: { state: 'list', elapsedMs: 1200, limitMs: 2000 } }, t)).toMatchObject({
      tx: 'Waiting for list',
      why: '1.2s / 2s',
    })
  })
  it('a known logged reason is worded; an unknown one is kept as it is', () => {
    i18n.global.locale.value = 'en'
    expect(statusWords({ kind: 'stopped', reason: 'stopped by the user' }, t).why).toBe('stopped by you')
    expect(statusWords({ kind: 'failed', reason: '分頁關了' }, t).why).toBe('分頁關了')
    // the daemon's own English sentence: the tip has it, and the agent gets it whole
    expect(statusWords({ kind: 'failed', reason: 'the tab closed' }, t)).toMatchObject({ why: 'reason in the tip', raw: 'the tab closed' })
  })

  describe('a reason the daemon sent in every language', () => {
    const reasons = { en: 'You are using the game tab. The scenario waits until you have left it alone for 60 s.', 'zh-TW': '你正在操作遊戲分頁，腳本會等你停止操作 60 秒後再繼續。', 'zh-CN': '你正在操作游戏标签页。', ja: 'ゲームのタブを操作中です。' }
    const held = { kind: 'held', yielded: true, reason: reasons.en, reasons } as const
    it('the tip text is the one of the panel language, the line still says reason in the tip', () => {
      i18n.global.locale.value = 'zh-TW'
      expect(reasonOf(held, t, 'zh-TW')).toEqual({ t: t('status.whyMore'), raw: reasons['zh-TW'] })
      expect(reasonOf(held, t, 'ja').raw).toBe(reasons.ja)
      expect(reasonOf(held, t, 'zh-CN').raw).toBe(reasons['zh-CN'])
      i18n.global.locale.value = 'en'
      expect(reasonOf(held, t, 'en')).toEqual({ t: 'reason in the tip', raw: reasons.en })
    })
    it('a paused run with a pause kind keeps its kind words and takes the language for the tip', () => {
      i18n.global.locale.value = 'en'
      const r = reasonOf({ kind: 'paused', pauseKind: 'unknown_state', reason: 'x', reasons }, t, 'zh-TW')
      expect(r.raw).toBe(reasons['zh-TW'])
      expect(r.t).toBe(t('status.kind.unknown_state'))
    })
    it('falls back to the English reason: no locale, a locale the daemon did not send, an older daemon', () => {
      i18n.global.locale.value = 'en'
      expect(reasonOf(held, t).raw).toBe(reasons.en)
      expect(reasonOf({ ...held, reasons: { en: reasons.en } }, t, 'ja').raw).toBe(reasons.en)
      expect(reasonOf({ kind: 'held', yielded: true, reason: reasons.en }, t, 'ja').raw).toBe(reasons.en)
    })
    it('statusWords carries the locale through', () => {
      expect(statusWords(held, t, 'ja').raw).toBe(reasons.ja)
    })
  })
})

describe('incidentWords: what an incident was, short, for a tip', () => {
  const english = 'The game showed a screen this scenario does not know, and 8 recovery attempts did not bring back a known one.'
  it('says the kind in panel words, in an English panel too', () => {
    expect(incidentWords({ kind: 'unknown_state', reason: english }, t, 'en')).toBe('cannot tell the screen')
    i18n.global.locale.value = 'zh-TW'
    expect(incidentWords({ kind: 'unknown_state', reason: english }, t, 'zh-TW')).toBe('認不出畫面')
    expect(incidentWords({ kind: 'transition_timeout', reason: 'x' }, t, 'zh-TW')).toBe('等太久')
    i18n.global.locale.value = 'en'
  })
  it('a kind with no words of its own is said as the pause is', () => {
    expect(incidentWords({ kind: 'stuck', reason: english }, t, 'en')).toBe(english)
    expect(incidentWords({ reason: '分頁關了' }, t, 'zh-TW')).toBe('分頁關了')
  })
})

describe('pauseWords: why a step paused, for the inspector alert', () => {
  const english = 'The game showed a screen this scenario does not know, and 8 recovery attempts did not bring back a known one.'
  const reasons = { en: english, 'zh-TW': '遊戲出現腳本不認得的畫面，嘗試恢復 8 次仍回不到已知畫面。', ja: '不明な画面です。' }
  const pause = { kind: 'unknown_state', reason: english, reasons }
  it('says the sentence of the panel language when the daemon sent it, with nothing for a tip', () => {
    expect(pauseWords(pause, t, 'zh-TW')).toEqual({ t: reasons['zh-TW'], raw: '' })
    expect(pauseWords(pause, t, 'ja')).toEqual({ t: reasons.ja, raw: '' })
  })
  it('an English panel says the English sentence', () => {
    expect(pauseWords(pause, t, 'en')).toEqual({ t: english, raw: '' })
    expect(pauseWords({ kind: 'unknown_state', reason: english }, t, 'en')).toEqual({ t: english, raw: '' })
  })
  it('without the language (an older log, an incident) it says the kind in panel words and tips the English', () => {
    i18n.global.locale.value = 'zh-TW'
    expect(pauseWords({ kind: 'unknown_state', reason: english }, t, 'zh-TW')).toEqual({ t: '認不出畫面', raw: english })
    expect(pauseWords({ kind: 'transition_timeout', reason: 'x', reasons: { en: 'x' } }, t, 'zh-TW')).toEqual({ t: '等太久', raw: 'x' })
    expect(pauseWords({ kind: 'node_error', reason: 'x', reasons: null }, t, 'zh-TW').t).toBe('出錯')
    // a kind with no words of its own: "reason in the tip"
    expect(pauseWords({ kind: 'stuck', reason: english }, t, 'zh-TW')).toEqual({ t: '原因見提示', raw: english })
    expect(pauseWords({ reason: english }, t, 'ja')).toEqual({ t: t('status.whyMore'), raw: english })
    i18n.global.locale.value = 'en'
  })
  it('a reason that is already not English stays as it is', () => {
    expect(pauseWords({ kind: 'stuck', reason: '分頁關了' }, t, 'zh-TW')).toEqual({ t: '分頁關了', raw: '' })
  })
})
