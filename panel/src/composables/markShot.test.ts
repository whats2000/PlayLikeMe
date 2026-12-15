import { afterEach, describe, expect, it, vi } from 'vitest'
import { markScrolled, unscroll, within } from './markShot'

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('the screenshot keeps scrolled boxes where the author sees them', () => {
  it('markScrolled tags each scrolled box with its offset, and takes the tags off again', () => {
    document.body.innerHTML = '<div id="log" style="overflow:auto"><p>a</p><p>b</p></div><div id="still"></div>'
    const log = document.getElementById('log')!
    log.scrollTop = 40
    log.scrollLeft = 3
    const off = markScrolled(document.body)
    expect(log.dataset.plmScroll).toBe('40,3')
    expect(document.getElementById('still')!.hasAttribute('data-plm-scroll')).toBe(false)
    off()
    expect(log.hasAttribute('data-plm-scroll')).toBe(false)
  })

  it('unscroll moves a tagged box\'s children up by its offset in the drawn copy', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><foreignObject width="100%" height="100%">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" data-plm-scroll="40,3" style="overflow: auto;"><p style="color: red;">a</p><p>b</p></div>' +
      '</foreignObject></svg>'
    const out = new DOMParser().parseFromString(unscroll(svg), 'image/svg+xml')
    const ps = [...out.getElementsByTagName('p')]
    expect(ps).toHaveLength(2)
    for (const p of ps) expect(p.getAttribute('style')).toContain('translate(-3px, -40px)')
    expect(ps[0].getAttribute('style')).toContain('color: red')
    expect(out.querySelector('[data-plm-scroll]')).toBeNull()
  })

  it('within gives up after its time: the handoff is not held by a slow drawing', async () => {
    vi.useFakeTimers()
    const slow = new Promise<string>(() => {})
    const p = within(slow, 5000)
    vi.advanceTimersByTime(5001)
    await expect(p).resolves.toBeNull()
    await expect(within(Promise.resolve('x'), 5000)).resolves.toBe('x')
    await expect(within(Promise.reject(new Error('no')), 5000)).resolves.toBeNull()
  })
})
