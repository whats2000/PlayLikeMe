import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toy from '../api/__fixtures__/toy-run.json'
import { api } from '../api/client'
import type { ScenarioCode, ScenarioStatus, UiRun } from '../api/contract'
import { i18n } from '../i18n'
import { useCode } from './code'
import { useConnection } from './connection'
import { useInspector } from './inspector'
import { useLayout } from './layout'
import { useReview } from './review'
import { useRun } from './run'
import { useToasts } from './toasts'

const FILES: ScenarioCode = {
  files: [
    { path: 'nodes/__init__.py', text: 'from .next_move import NextMove\n' },
    { path: 'nodes/next_move.py', text: '# one\n# two\nclass NextMove: ...\n' },
    { path: 'nodes/solved.py', text: 'class Solved: ...\n' },
  ],
  nodes: [
    { node: 'local.next_move', file: 'nodes/next_move.py', from: 3, to: 3 },
    { node: 'local.solved', file: 'nodes/solved.py', from: 1, to: 1 },
  ],
}
const entry = (x: Partial<ScenarioStatus> = {}) => ({ id: 'toy', run: null, run_status: null, source: null, trusted: true, code: true, ...x }) as ScenarioStatus

/** the toy run with a node of the scenario's own in its first state */
function doc(id = 'toy', version: number | null = 3): UiRun {
  const d = structuredClone(toy) as unknown as UiRun
  Object.assign(d.scenario, { id, version, ref: version === null ? 'live' : `v${version}` })
  d.scenario.states[0]!.perceive.push({ node: 'local.next_move', params: {}, template: null, as: 'move', irreversible: false })
  return d
}
function setup(d = doc(), status = [entry()]) {
  setActivePinia(createPinia())
  const run = useRun()
  run.doc = d
  const conn = useConnection()
  conn.state = 'online'
  conn.status = status
  conn.live = { toy: { live: 5, going_live: null, pinned: null } }
  return { run, conn, code: useCode(), toasts: useToasts(), layout: useLayout(), ins: useInspector() }
}
const spy = () => vi.spyOn(api, 'scenarioCode').mockImplementation(async () => structuredClone(FILES))
let read: ReturnType<typeof spy>
beforeEach(() => {
  i18n.global.locale.value = 'en'
  read = spy()
})
afterEach(() => void vi.restoreAllMocks())

describe('the version read', () => {
  it('is the one the canvas shows, read ahead once', async () => {
    const { code } = setup()
    expect(code.ref).toBe('v3')
    await flushPromises()
    expect(read).toHaveBeenCalledExactlyOnceWith('toy', 'v3')
    await code.openNode('local.next_move')
    await code.open()
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('is the live one by its number where the canvas shows "live"', async () => {
    const { code, conn } = setup(doc('toy', null))
    expect(code.ref).toBe('v5')
    conn.live = {}
    expect(code.ref).toBe('live')
  })
  it('is not read for a scenario with no node of its own', async () => {
    setup(structuredClone(toy) as unknown as UiRun)
    await flushPromises()
    expect(read).not.toHaveBeenCalled()
  })
})

describe('an engine that knows no code', () => {
  it('says nothing of it: no marks, nothing asked', async () => {
    const { code } = setup(doc(), [{ ...entry(), code: undefined }])
    await flushPromises()
    expect(code.marked).toBe(false)
    expect(read).not.toHaveBeenCalled()
  })
  it('a known one marks the nodes, whether the live version still has code or not', () => {
    const { code, conn } = setup()
    expect(code.marked).toBe(true)
    conn.status = [entry({ code: false })]
    expect(code.marked).toBe(true)
  })
})

describe('opening', () => {
  it('opens the first file that does the work, not the one that lists them', async () => {
    const { code } = setup()
    await code.open()
    expect(code.shown).toMatchObject({ id: 'toy', ref: 'v3', file: 'nodes/next_move.py' })
    expect(code.shown?.from).toBeUndefined()
    expect(code.shown?.files.map((f) => f.path)).toEqual(FILES.files.map((f) => f.path))
  })
  it('opens a node at its lines', async () => {
    const { code } = setup()
    await code.openNode('local.solved')
    expect(code.shown).toMatchObject({ file: 'nodes/solved.py', from: 1, to: 1 })
  })
  it('opens the first file for a node whose place is not known', async () => {
    const { code } = setup()
    await code.openNode('local.gone')
    expect(code.shown).toMatchObject({ file: 'nodes/next_move.py' })
    expect(code.shown?.from).toBeUndefined()
  })
  it('opens lines a mark names, in the version they were read in', async () => {
    const { code } = setup()
    expect(await code.openLines({ ref: 'draft/2', file: 'nodes/solved.py', from: 1, to: 1 })).toBe(true)
    expect(read).toHaveBeenLastCalledWith('toy', 'draft/2')
    expect(code.shown).toMatchObject({ ref: 'draft/2', file: 'nodes/solved.py', from: 1, to: 1 })
    expect(await code.openLines({ ref: 'v3', file: 'nodes/not_there.py', from: 1, to: 1 })).toBe(false)
  })
  it('another file is a tab away, with nothing selected in it', async () => {
    const { code } = setup()
    await code.openNode('local.next_move')
    code.turn('nodes/solved.py')
    expect(code.shown).toMatchObject({ ref: 'v3', file: 'nodes/solved.py' })
    expect(code.shown?.from).toBeUndefined()
  })
  it('gives the canvas its room back: the inspector is not maximised over it, nor the report', async () => {
    const { code, layout, ins } = setup()
    layout.maximised = true
    ins.flyOpen = true
    await code.open()
    expect(layout.maximised).toBe(false)
    expect(layout.inspectorOpen).toBe(true)
    expect(ins.flyOpen).toBe(false)
  })
  it('says why when the code cannot be read, and opens nothing', async () => {
    const { code, toasts } = setup()
    await flushPromises()
    read.mockRejectedValue(new Error('no such version'))
    await code.openLines({ ref: 'v1', file: 'nodes/solved.py', from: 1, to: 1 })
    expect(code.shown).toBeNull()
    expect(toasts.items.map((x) => x.text)).toEqual(['The code could not be read: no such version'])
  })
  it('says nothing of a failure to read ahead, and reads again when asked', async () => {
    read.mockRejectedValueOnce(new Error('busy'))
    const { code, toasts } = setup()
    await flushPromises()
    expect(toasts.items).toEqual([])
    await code.openNode('local.next_move')
    expect(code.shown).toMatchObject({ file: 'nodes/next_move.py' })
  })
  it('the last thing asked for is what opens', async () => {
    const { code } = setup()
    await flushPromises()
    let slow!: () => void
    read.mockImplementationOnce(() => new Promise((y) => (slow = () => y(structuredClone(FILES)))))
    const first = code.openLines({ ref: 'draft/2', file: 'nodes/solved.py', from: 1, to: 1 })
    await code.openNode('local.next_move')
    slow()
    await first
    expect(code.shown).toMatchObject({ ref: 'v3', file: 'nodes/next_move.py' })
  })
  it('a draft is read again each time: its files change', async () => {
    const { code } = setup()
    await code.openLines({ ref: 'draft/2', file: 'nodes/solved.py', from: 1, to: 1 })
    await code.openLines({ ref: 'draft/2', file: 'nodes/solved.py', from: 1, to: 1 })
    expect(read.mock.calls.filter((c) => c[1] === 'draft/2')).toHaveLength(2)
  })
})

describe('while it is open', () => {
  it('another scenario covers it, and it is there again on the way back', async () => {
    const { code, run } = setup(doc(), [entry(), entry({ id: 'coins', code: false })])
    await code.openNode('local.solved')
    run.doc = { ...(structuredClone(toy) as unknown as UiRun), scenario: { ...doc().scenario, id: 'coins' } }
    await nextTick()
    expect(code.shown).toBeNull()
    run.doc = doc()
    await flushPromises()
    expect(code.shown).toMatchObject({ file: 'nodes/solved.py', from: 1 })
  })
  it('follows the canvas to another version, in the same file', async () => {
    const { code, run } = setup()
    await code.openNode('local.solved')
    run.doc = doc('toy', 4)
    await flushPromises()
    expect(code.shown).toMatchObject({ ref: 'v4', file: 'nodes/solved.py' })
    // its lines may be others there
    expect(code.shown?.from).toBeUndefined()
  })
  it('a draft being read stays on that draft', async () => {
    const { code, run } = setup()
    await code.openLines({ ref: 'draft/2', file: 'nodes/solved.py', from: 1, to: 1 })
    run.doc = doc('toy', 4)
    await flushPromises()
    expect(code.shown?.ref).toBe('draft/2')
  })
  it('a draft\'s file goes when its review moves on, or ends', async () => {
    const { code } = setup()
    const review = useReview()
    review.number = 2
    await code.openFile('draft/2', 'nodes/solved.py')
    review.at = 1
    await nextTick()
    expect(code.shown).toBeNull()
    await code.openFile('draft/2', 'nodes/solved.py')
    review.number = null
    await nextTick()
    expect(code.shown).toBeNull()
    // the canvas' own version has nothing to do with it
    await code.open()
    review.number = 3
    await nextTick()
    expect(code.shown).not.toBeNull()
  })
  it('closes', async () => {
    const { code } = setup()
    await code.open()
    code.close()
    expect(code.shown).toBeNull()
  })
  it('a scenario deleted takes it along', async () => {
    const { code, conn, run } = setup(doc(), [entry(), entry({ id: 'coins', code: false })])
    await code.open()
    conn.status = [entry({ id: 'coins', code: false })]
    await nextTick()
    run.doc = doc()
    await nextTick()
    expect(code.shown).toBeNull()
  })
})

it('knows which file a node is in once the code is read', async () => {
  const { code } = setup()
  expect(code.where('local.solved')).toBeNull()
  await flushPromises()
  expect(code.where('local.solved')).toMatchObject({ file: 'nodes/solved.py' })
})
