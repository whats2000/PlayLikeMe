import { describe, expect, it } from 'vitest'
import { env } from '../env'
import { EventGroup } from './level2Nodes'

// The approved board writes a disabled event's verdict faint and struck through
// (.p2l-vt.disabled { color: var(--faint); text-decoration: line-through }); the canvas draws that
// verdict as the status on the group's title band.

interface Op {
  op: string
  args: unknown[]
  style: string
}

/** a context that records what is drawn (text is 6 units a character) */
function recorder() {
  const ops: Op[] = []
  const st = { fillStyle: '', strokeStyle: '', font: '', lineWidth: 1, globalAlpha: 1, textAlign: '', textBaseline: '', lineCap: '', lineJoin: '' }
  const rec = (op: string, style: () => string) => (...args: unknown[]) => ops.push({ op, args, style: style() })
  const ctx = new Proxy(st as Record<string, unknown>, {
    get(t, k: string) {
      if (k in t) return t[k]
      if (k === 'measureText') return (s: string) => ({ width: s.length * 6 })
      if (k === 'fillText') return rec('fillText', () => st.fillStyle)
      if (k === 'moveTo' || k === 'lineTo') return rec(k, () => st.strokeStyle)
      if (k === 'stroke') return rec('stroke', () => st.strokeStyle)
      return () => {}
    },
    set(t, k: string, v) {
      t[k] = v
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops }
}

function band(tone: EventGroup['tone']) {
  const gr = new EventGroup('', 'l2:s:e')
  gr.pos = [0, 0]
  gr.size = [400, 120]
  gr.head = '2 · e'
  gr.status = 'Disabled'
  gr.tone = tone
  const { ctx, ops } = recorder()
  gr.draw(null, ctx)
  return ops
}

describe('a disabled event on level 2', () => {
  it('its verdict is drawn faint and struck through', () => {
    const ops = band('disabled')
    const text = ops.find((o) => o.op === 'fillText' && o.args[0] === 'Disabled')!
    expect(text.style).toBe(env.pal.faint)
    const [, x, y] = text.args as [string, number, number]
    // a line through the word: from its start to its end, at its middle, in its colour
    const i = ops.findIndex((o) => o.op === 'moveTo' && Math.abs((o.args[0] as number) - x) < 0.5)
    expect(i).toBeGreaterThan(-1)
    const to = ops[i + 1]
    expect(to.op).toBe('lineTo')
    expect(to.args[0] as number).toBeCloseTo(x + 'Disabled'.length * 6, 1)
    expect(Math.abs((ops[i].args[1] as number) - y)).toBeLessThan(2)
    expect(to.args[1]).toBe(ops[i].args[1])
    expect(ops.slice(i).find((o) => o.op === 'stroke')!.style).toBe(env.pal.faint)
  })

  it('other verdicts are not struck through', () => {
    for (const tone of ['fired', 'blocked', 'not_reached'] as const) {
      const ops = band(tone)
      const text = ops.find((o) => o.op === 'fillText' && o.args[0] === 'Disabled')!
      const x = text.args[1] as number
      expect(ops.some((o) => o.op === 'moveTo' && Math.abs((o.args[0] as number) - x) < 0.5)).toBe(false)
    }
  })
})
