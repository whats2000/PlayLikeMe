import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { buildHandoff, numberRuns, TRANSITION, type HandoffContext } from './handoff'

function ctx(p: Partial<HandoffContext> = {}): HandoffContext {
  return {
    said: 'why does it stop here?',
    scenario: { id: 'toy', version: 3 },
    run: { id: 'toy-0001', mode: 'observe', status: 'stopped' },
    place: { level: null, selection: ['state:menu'] },
    step: { seq: 12, state: 'menu', fired: ['start'], frameRef: 'toy-0001/000012.png', frameState: 'kept' },
    judgements: [],
    marks: [],
    ...p,
  }
}

const TITLES_TW = ['作者說', '腳本與版本', '執行狀態', '位置', '這一步', '可讀的圖片']

beforeEach(() => {
  i18n.global.locale.value = 'zh-TW'
})
afterEach(() => {
  i18n.global.locale.value = 'en'
})

describe('buildHandoff', () => {
  it('handoff sections are in fixed order', () => {
    const { prompt } = buildHandoff(ctx())
    const at = TITLES_TW.map((x) => prompt.indexOf(`${x}：`))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    // what the author typed is said first, and the step is named by its number
    expect(prompt).toContain('作者說：why does it stop here?')
    expect(prompt).toContain('#12')
    expect(prompt).toContain('toy-0001/000012.png')
  })

  it('section titles go through i18n', () => {
    i18n.global.locale.value = 'en'
    const { prompt } = buildHandoff(ctx())
    const at = ['Author said', 'Scenario and version', 'Run status', 'Where', 'This step', 'Readable images'].map((x) => prompt.indexOf(`${x}:`))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
  })

  it('cleared step says no image to attach', () => {
    const { prompt } = buildHandoff(ctx({ step: { seq: 5, state: 'list', fired: [], frameRef: null, frameState: 'cleared' } }))
    expect(prompt).toContain('畫面已清除，沒有圖片可附')
    expect(prompt).not.toContain('.png')
  })

  it('a none step says there was no frame', () => {
    const { prompt } = buildHandoff(ctx({ step: { seq: 1, state: 'menu', fired: [], frameRef: null, frameState: 'none' } }))
    expect(prompt).toContain('沒有畫面，沒有圖片可附')
  })

  it('a step whose ref is missing never invents a link', () => {
    const { prompt } = buildHandoff(ctx({ step: { seq: 2, state: 'menu', fired: [], frameRef: null, frameState: 'kept' } }))
    expect(prompt).toContain('沒有畫面，沒有圖片可附')
  })

  it('judgements travel with the author\'s words, transition included', () => {
    const { prompt, context, note } = buildHandoff(
      ctx({ said: '', judgements: [{ seq: 4, as: 'list', was: 'menu' }, { seq: 9, as: TRANSITION, was: null }] }),
    )
    const said = prompt.slice(prompt.indexOf('作者說：'), prompt.indexOf('腳本與版本：'))
    expect(said).toContain('第 #4 步這張是：list（面板認成：menu）')
    expect(said).toContain('第 #9 步這張是：過場（正常）')
    expect((context as { judgements: unknown[] }).judgements).toHaveLength(2)
    // the daemon wants a note: with no words, the judgements are it
    expect(note).toContain('#4')
  })

  it('a scenario with no run says so and still builds', () => {
    const h = buildHandoff(ctx({ run: null, step: null }))
    expect(h.prompt).toContain('執行狀態：')
    expect(h.prompt).toContain('這一步：')
    expect(h.scenario).toBe('toy')
  })

  it('names the review and the incident when there is one', () => {
    const h = buildHandoff(ctx({ review: { draft: 2, at: 1, total: 3, seen: 2 }, incident: 'inc-1' }))
    expect(h.prompt).toContain('審閱中：草稿 2 · 第 1/3 處 · 已看 2/3')
    expect(h.prompt).toContain('inc-1')
    expect(h.incident).toBe('inc-1')
  })

  it('the context is what was summarised, without the words', () => {
    const h = buildHandoff(ctx())
    expect(h.context).toMatchObject({ scenario: { id: 'toy', version: 3 }, step: { seq: 12 }, place: { selection: ['state:menu'] } })
    expect(h.note).toBe('why does it stop here?')
  })
})

describe('numberRuns', () => {
  it('splits text into runs that keep every number whole and give back the text', () => {
    const text = '#12 · 開始後 1m54s · 0.98 / 0.85 → toy-0001/000012.png'
    const runs = numberRuns(text)
    expect(runs.map((r) => r.text).join('')).toBe(text)
    expect(runs.filter((r) => r.num).map((r) => r.text)).toEqual(['12', '1', '54', '0.98', '0.85', '0001', '000012'])
  })
})
