import { describe, expect, it } from 'vitest'
import { isEmpty, markColumns, matches, parseFilter } from './logFilter'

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

  it('marks every term in each column, a term running across two columns lit in both', () => {
    const cols = ['1.5s', '#12', 'menu list menu']
    // terms are matched in the row as read: the columns joined by one space
    expect(markColumns(cols, parseFilter('MENU,#12 men'))).toEqual([
      [{ text: '1.5s', hit: false }],
      [{ text: '#12', hit: true }],
      [{ text: 'menu', hit: true }, { text: ' list ', hit: false }, { text: 'menu', hit: true }],
    ])
    // excluded terms are never lit; nothing to light leaves the columns whole
    expect(markColumns(cols, parseFilter('!list'))).toEqual(cols.map((c) => [{ text: c, hit: false }]))
    expect(markColumns(['', 'x'], parseFilter('x'))).toEqual([[], [{ text: 'x', hit: true }]])
  })
})
