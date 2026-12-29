import { describe, expect, it } from 'vitest'
import { estimate } from './textWidth'

describe('estimate', () => {
  it('counts a full-width character as a whole em, any other as 0.6 em', () => {
    expect(estimate('abcde', 10)).toBe(30)
    expect(estimate('程式碼關著', 10)).toBe(50)
    expect(estimate('コード', 10)).toBe(30)
    expect(estimate('코드', 10)).toBe(20)
    expect(estimate('在（1）', 10)).toBe(36)
  })
})
