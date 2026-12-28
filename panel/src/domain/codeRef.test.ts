import { describe, expect, it } from 'vitest'
import { baseName, codeLines, codeMark, linesName } from './codeRef'

describe('lines of code as a mark names them', () => {
  it('reads back what it wrote, of a version and of a draft', () => {
    for (const x of [
      { ref: 'v3', file: 'nodes/next_move.py', from: 12, to: 40 },
      { ref: 'draft/2', file: 'nodes/tests/test_a-1.py', from: 7, to: 7 },
    ])
      expect(codeLines(codeMark(x))).toEqual(x)
  })

  it('is null for any other ref', () => {
    for (const x of ['timeline', 'install:toy', 'code:v1', 'code:v1:nodes/a.py', 'rule:states.a.events.b@3']) expect(codeLines(x)).toBeNull()
  })

  it('names the lines without the folder, one line by its number', () => {
    expect(linesName({ file: 'nodes/next_move.py', from: 12, to: 40 })).toBe('next_move.py 12–40')
    expect(linesName({ file: 'nodes/a.py', from: 3, to: 3 })).toBe('a.py 3')
    expect(baseName('requirements.txt')).toBe('requirements.txt')
  })
})
