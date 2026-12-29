import { describe, expect, it } from 'vitest'
import { canvasMenu, codeMenu, EDIT_TIP, type MenuTarget } from './menu'

const targets: [1 | 2, MenuTarget][] = [
  [1, 'state'],
  [1, 'lane'],
  [1, 'group'],
  [1, 'empty'],
  [2, 'node'],
  [2, 'group'],
  [2, 'empty'],
]

describe('canvas menu', () => {
  it('view-only menu has no enabled edit item', () => {
    for (const [level, target] of targets) {
      const items = canvasMenu({ level, target, minimap: false })
      const edits = items.filter((x) => x.edit)
      expect(edits.length, `${level}/${target}`).toBeGreaterThan(0)
      for (const x of edits) {
        expect(x.locked, `${level}/${target} ${x.id}`).toBe(true)
        expect(x.tip).toBe(EDIT_TIP)
      }
      // view actions are not locked
      expect(items.filter((x) => !x.edit && !x.sep).every((x) => !x.locked)).toBe(true)
    }
  })

  it('add and delete are listed, and disabled alike', () => {
    const all = targets.flatMap(([level, target]) => canvasMenu({ level, target, minimap: false }))
    const add = all.filter((x) => x.id.startsWith('add'))
    const del = all.filter((x) => x.id.startsWith('delete'))
    expect(add.length).toBeGreaterThan(0)
    expect(del.length).toBeGreaterThan(0)
    for (const x of [...add, ...del]) expect(x.locked).toBe(true)
  })

  it('a state offers Enter; level 2 offers going back up', () => {
    expect(canvasMenu({ level: 1, target: 'state', minimap: false }).find((x) => x.id === 'enter')?.key).toBe('Enter')
    for (const t of ['node', 'empty'] as const)
      expect(canvasMenu({ level: 2, target: t, minimap: false }).find((x) => x.id === 'back')?.key).toBe('Backspace')
  })

  it('what runs the scenario\'s own code offers to see it: after 進入 on a state, first elsewhere', () => {
    const ids = (level: 1 | 2, target: MenuTarget, codes?: string[]) => canvasMenu({ level, target, minimap: false, codes }).map((x) => x.id)
    expect(ids(1, 'state', ['local.a']).slice(0, 3)).toEqual(['enter', 'code:local.a', 'collapse'])
    expect(ids(1, 'lane', ['local.a'])[0]).toBe('code:local.a')
    expect(ids(2, 'node', ['local.a'])[0]).toBe('code:local.a')
    expect(ids(1, 'state').some((x) => x.startsWith('code:'))).toBe(false)
    // one says only what it does; several say which
    const see = (codes: string[]) => canvasMenu({ level: 1, target: 'lane', minimap: false, codes }).filter((x) => x.id.startsWith('code:'))
    expect(see(['local.a']).map((x) => [x.label, x.note, x.icon])).toEqual([['trust.see', undefined, 'code']])
    expect(see(['local.a', 'local.b']).map((x) => [x.label, x.note])).toEqual([['trust.see', 'a'], ['trust.see', 'b']])
  })
  it('the menu under a </> with several behind it: each by its name, with its file once that is known', () => {
    const file = (n: string) => (n === 'local.a' ? 'nodes/first.py' : undefined)
    expect(codeMenu(['local.a', 'local.b'], file).map((x) => [x.id, x.name, x.note])).toEqual([['code:local.a', 'a', 'first.py'], ['code:local.b', 'b', undefined]])
  })

  it('a node evaluated at the step keeps its preview: that item is disabled with its reason', () => {
    const it = canvasMenu({ level: 2, target: 'node', minimap: false, evaluated: true }).find((x) => x.id === 'preview')!
    expect(it.disabled).toBe(true)
    expect(it.tip).toBe('menu.previewMust')
  })

  it('the empty level-1 canvas offers fold all and unfold all after fit, as the demo menu', () => {
    expect(canvasMenu({ level: 1, target: 'empty', minimap: false }).map((x) => x.id)).toEqual([
      'addNode',
      'addGroup',
      'paste',
      'sep',
      'fit',
      'foldAll',
      'unfoldAll',
      'reset',
      'minimap',
    ])
  })

  it('every view item carries an icon; editing items carry none (only the lock)', () => {
    for (const [level, target] of targets)
      for (const evaluated of [false, true])
        for (const x of canvasMenu({ level, target, minimap: false, evaluated })) {
          if (x.sep) continue
          if (x.edit) expect(x.icon, `${level}/${target} ${x.id}`).toBeUndefined()
          else expect(x.icon, `${level}/${target} ${x.id}`).toBeTruthy()
        }
  })

  it('the empty level-2 canvas offers reset layout for this level: greyed until something moved, with its tip', () => {
    const ids = canvasMenu({ level: 2, target: 'empty', minimap: false }).map((x) => x.id)
    expect(ids).toEqual(['addNode', 'addEvent', 'paste', 'sep', 'fit', 'back', 'reset', 'minimap'])
    const none = canvasMenu({ level: 2, target: 'empty', minimap: false, moved: false }).find((x) => x.id === 'reset')!
    expect(none).toMatchObject({ disabled: true, tip: 'canvas.resetL2None', icon: 'reset' })
    const some = canvasMenu({ level: 2, target: 'empty', minimap: false, moved: true }).find((x) => x.id === 'reset')!
    expect(some.disabled).toBeFalsy()
    expect(some.tip).toBe('canvas.resetL2Tip')
  })
})

describe('canvas menu: a node collapses from it (the demo menu)', () => {
  it('a level-1 state lists Collapse after Enter and before fit; collapsed it reads Expand', () => {
    const ids = canvasMenu({ level: 1, target: 'state', minimap: false }).map((x) => x.id)
    expect(ids.slice(0, 3)).toEqual(['enter', 'collapse', 'fit'])
    const open = canvasMenu({ level: 1, target: 'state', minimap: false, collapsed: false }).find((x) => x.id === 'collapse')!
    expect(open).toMatchObject({ label: 'menu.collapse', icon: 'minus' })
    expect(open.disabled).toBeFalsy()
    const shut = canvasMenu({ level: 1, target: 'state', minimap: false, collapsed: true }).find((x) => x.id === 'collapse')!
    expect(shut).toMatchObject({ label: 'menu.expand', icon: 'minus' })
  })
  it('an any-time event lists it first, before fit', () => {
    expect(canvasMenu({ level: 1, target: 'lane', minimap: false }).map((x) => x.id).slice(0, 2)).toEqual(['collapse', 'fit'])
  })
  it('level 2 keeps the demo node menu: its preview item, no collapse', () => {
    expect(canvasMenu({ level: 2, target: 'node', minimap: false }).map((x) => x.id)).not.toContain('collapse')
  })
})
