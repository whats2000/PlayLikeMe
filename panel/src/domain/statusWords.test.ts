import { describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { statusWords } from './statusWords'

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
})
