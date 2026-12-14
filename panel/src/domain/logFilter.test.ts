import { describe, expect, it } from 'vitest'
import { hits, isEmpty, matches, parseFilter } from './logFilter'

describe('parseFilter', () => {
  it('filter comma is any and bang excludes', () => {
    const lines = ['0.1s #1 → menu', '0.2s #2 → list', '0.3s #3 → result']
    const either = parseFilter('menu,list')
    expect(either).toEqual({ any: ['menu', 'list'], not: [] })
    expect(lines.filter((l) => matches(l, either))).toEqual(['0.1s #1 → menu', '0.2s #2 → list'])
    const notList = parseFilter('!list')
    expect(notList).toEqual({ any: [], not: ['list'] })
    expect(lines.filter((l) => matches(l, notList))).toEqual(['0.1s #1 → menu', '0.3s #3 → result'])
  })

  it('ignores case, blanks and a bare bang', () => {
    const f = parseFilter(' MENU , , ! ,!Res ')
    expect(f).toEqual({ any: ['menu'], not: ['res'] })
    expect(matches('→ Menu', f)).toBe(true)
    expect(matches('→ menu result', f)).toBe(false)
    expect(isEmpty(parseFilter(' , ! '))).toBe(true)
  })

  it('hits light up every term, merged where they overlap', () => {
    expect(hits('menu list menu', parseFilter('menu,nu l'))).toEqual([[0, 6], [10, 14]])
  })
})
