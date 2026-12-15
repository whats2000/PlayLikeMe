import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { i18n } from '../i18n'
import { buildHandoff, markWhat, numberRuns, TRANSITION, type HandoffContext } from './handoff'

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

  // -- each section's exact content (the plm2-agent ticket's fixed format) --------------------------
  const section = (prompt: string, title: string) => {
    const lines = prompt.split('\n')
    const i = lines.findIndex((l) => l.startsWith(`${title}：`))
    const out = [lines[i]]
    for (let k = i + 1; k < lines.length && lines[k].startsWith('  '); k++) out.push(lines[k])
    return out
  }

  it('執行狀態 is the status sentence with its reason, then the run, its mode, its tab and a past-run flag', () => {
    const { prompt } = buildHandoff(
      ctx({
        run: {
          id: 'toy-0001', label: '#0001', mode: 'safe', modeText: '安全', target: 'Example tab', past: true,
          status: 'running', statusText: '失敗', reason: '等待超過上限',
        },
        incident: 'inc-1',
      }),
    )
    expect(section(prompt, '執行狀態')).toEqual([
      '執行狀態：失敗 · 等待超過上限',
      '  執行：#0001（安全 · Example tab）· 正在看過去的執行',
      '  事故：inc-1',
    ])
  })

  it('這一步 has the time since the start, the deciding rule against its bar and the next state', () => {
    const step = { seq: 12, state: 'menu', fired: ['start'], frameRef: 'f12', frameState: 'kept' as const, at: '1.2s' }
    let p = buildHandoff(ctx({ step: { ...step, decision: { kind: 'fired', event: 'start', score: 1, bar: 0.9, to: 'list' } } })).prompt
    expect(section(p, '這一步')).toEqual(['這一步：#12 · 開始後 1.2s · menu · 觸發「start」 1.00 / 0.9 → list'])
    // nothing fired: the best candidate and how far below its bar it was
    p = buildHandoff(
      ctx({ step: { ...step, state: null, fired: [], decision: { kind: 'best', event: 'close_popup', score: 0.0328, bar: 0.9, to: null } } }),
    ).prompt
    expect(section(p, '這一步')).toEqual(['這一步：#12 · 開始後 1.2s · 未知畫面 · 最高「close_popup」 0.03 / 0.9'])
  })

  it('位置 names the level and the selection by kind', () => {
    const { prompt } = buildHandoff(ctx({ place: { level: 'menu', selection: ['event:menu:start'], named: ['事件「start」'] } }))
    expect(section(prompt, '位置')).toEqual(['位置：第 2 層（menu 的事件） · 選取 事件「start」'])
  })

  it('reviewing: the draft\'s title, reason, check and the change looked at', () => {
    const { prompt } = buildHandoff(
      ctx({
        review: {
          draft: 2, at: 1, total: 3, seen: 2, title: 'raise the bar', why: 'too many misses',
          verify: { checked: 40, identified: 40, changed: 2 }, change: 'menu · recognition · bar 0.8 → 0.9',
        },
      }),
    )
    expect(section(prompt, '腳本與版本')).toEqual([
      '腳本與版本：toy · 上線中 v3',
      '  審閱中：草稿 2 · 第 1/3 處 · 已看 2/3',
      '  標題：raise the bar',
      '  原因：too many misses',
      '  驗證：重跑 40 張畫面，認得 40 張，2 個決定改變',
      '  這一處：menu · recognition · bar 0.8 → 0.9',
    ])
  })

  it('reviewing: the live version it is weighed against, the change\'s path and diff lines, or every change when none is shown', () => {
    const one = buildHandoff(
      ctx({
        review: {
          draft: 2, at: 1, total: 2, seen: 1, live: 3, liveNote: 'longer wait', change: 'menu · bar 0.8 → 0.9',
          path: 'states.menu.identify[0]', raw: [['-', 'threshold: 0.8'], ['+', 'threshold: 0.9']],
        },
      }),
    ).prompt
    expect(section(one, '腳本與版本').slice(1)).toEqual([
      '  審閱中：草稿 2 · 第 1/2 處 · 已看 1/2',
      '  比對：上線中 v3（longer wait）',
      '  這一處：menu · bar 0.8 → 0.9',
      '  路徑：states.menu.identify[0]',
      '    - threshold: 0.8',
      '    + threshold: 0.9',
    ])
    const all = buildHandoff(ctx({ review: { draft: 2, at: 0, total: 2, seen: 0, all: ['menu · bar 0.8 → 0.9', 'scenario · wait 8 → 60'] } })).prompt
    expect(section(all, '腳本與版本').slice(2)).toEqual(['  還沒選一處；全部改動：', '    1. menu · bar 0.8 → 0.9', '    2. scenario · wait 8 → 60'])
  })

  it('可讀的圖片 lists this step\'s frame and every judged step\'s, gone ones said as gone', () => {
    const { prompt } = buildHandoff(
      ctx({
        judgements: [
          { seq: 4, as: 'list', was: 'menu', frameRef: 'f4', frameState: 'kept' },
          { seq: 9, as: TRANSITION, was: null, frameRef: null, frameState: 'cleared' },
          { seq: 12, as: 'result', was: 'menu', frameRef: 'toy-0001/000012.png', frameState: 'kept' },
        ],
      }),
    )
    expect(section(prompt, '可讀的圖片')).toEqual([
      '可讀的圖片：',
      '  #12 的畫面 toy-0001/000012.png',
      '  #4 的畫面 f4',
      '  #9 畫面已清除，沒有圖片可附',
    ])
  })

  it('marks: each @圖片N is said in place as what it points at; the images list them and the screenshot', () => {
    const { prompt, context, note } = buildHandoff(
      ctx({
        said: '整體卡住了\n@圖片1 這個標錯了\n@圖片2 畫面',
        marks: [
          { n: 1, target: { kind: 'node', ref: { kind: 'state', id: 'menu' }, name: 'menu' }, text: '這個標錯了' },
          { n: 2, target: { kind: 'frame', frame: 'toy-0001/000012.png', box: [10, 20, 30, 40] }, text: '畫面' },
          { n: 3, target: { kind: 'dom', ref: 'timeline', name: '時間軸 #12' }, text: '' },
        ],
      }),
    )
    expect(prompt).toContain('@圖片1（狀態「menu」） 這個標錯了')
    expect(prompt).toContain('@圖片2（畫面 toy-0001/000012.png 上的框，畫面像素 [10, 20, 30, 40]） 畫面')
    // a mark the words do not mention is still listed
    expect(prompt).toMatch(/可讀的圖片：[\s\S]*標記 3：時間軸 #12（timeline）/)
    expect(prompt).toMatch(/可讀的圖片：[\s\S]*標記 1：狀態「menu」/)
    expect(prompt).toMatch(/可讀的圖片：[\s\S]*螢幕截圖/)
    // the note keeps the author's own words; the context carries the marks as data
    expect(note).toBe('整體卡住了\n@圖片1 這個標錯了\n@圖片2 畫面')
    expect((context.marks as unknown[]).length).toBe(3)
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

describe('markWhat', () => {
  it('an area on the canvas is said with its level and graph box', () => {
    i18n.global.locale.value = 'en'
    expect(markWhat({ kind: 'area', level: 'state:list', box: [10, 20, 300, 100] })).toBe('area on the canvas (state:list), graph [10, 20, 300, 100]')
  })
  it('a box on a part of the panel names what it surrounds; a step, a frame point and a labelled box say what they are', () => {
    i18n.global.locale.value = 'en'
    expect(markWhat({ kind: 'around', ref: 'breadcrumb', name: 'home', fit: 'edges', d: [-5, -5, 5, 5] })).toBe('box around “home” (breadcrumb)')
    expect(markWhat({ kind: 'around', ref: 'region:inspector', name: 'Inspector', fit: 'corner', d: [50, 260, 50, 20] })).toBe('box in “Inspector” (region:inspector)')
    expect(markWhat({ kind: 'step', ref: '#7', seq: 7, name: 'Timeline #7' })).toBe('timeline step #7')
    expect(markWhat({ kind: 'frame', frame: 'toy-0001/000003.png', box: [92, 42, 16, 16], at: [100, 50] })).toBe('point on frame toy-0001/000003.png at [100, 50]')
    expect(markWhat({ kind: 'frame', frame: 'toy-0001/000003.png', box: [1, 2, 3, 4], label: 'ok' })).toBe('box “ok” on frame toy-0001/000003.png, frame px [1, 2, 3, 4]')
  })
})
