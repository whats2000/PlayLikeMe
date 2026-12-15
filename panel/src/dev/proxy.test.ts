import { describe, expect, it } from 'vitest'
import { speakAsDaemon } from './proxy'

const DAEMON = 'http://127.0.0.1:47690'

function outgoing(origin?: string) {
  const headers: Record<string, string> = {}
  if (origin) headers.origin = origin
  return {
    headers,
    getHeader: (n: string) => headers[n],
    setHeader: (n: string, v: string) => {
      headers[n] = v
    },
  }
}

const incoming = (h: Record<string, string>) => ({ headers: h })

describe('dev proxy', () => {
  const hook = speakAsDaemon(DAEMON, 'tok')

  it('speaks as the daemon for the dev server own origin', () => {
    for (const own of ['http://localhost:5173', 'http://127.0.0.1:5180']) {
      const host = own.slice('http://'.length)
      const out = outgoing(own)
      hook(out, incoming({ origin: own, host }))
      expect(out.headers.origin).toBe(DAEMON)
      expect(out.headers.authorization).toBe('Bearer tok')
    }
  })

  it('passes a foreign origin through unchanged and without the token', () => {
    const out = outgoing('https://evil.example')
    hook(out, incoming({ origin: 'https://evil.example', host: 'localhost:5173' }))
    expect(out.headers.origin).toBe('https://evil.example')
    expect(out.headers.authorization).toBeUndefined()
  })

  it('does not trust a loopback origin on another port', () => {
    const out = outgoing('http://localhost:3000')
    hook(out, incoming({ origin: 'http://localhost:3000', host: 'localhost:5173' }))
    expect(out.headers.origin).toBe('http://localhost:3000')
    expect(out.headers.authorization).toBeUndefined()
  })

  it('does not trust a rebound host that matches its origin', () => {
    const out = outgoing('http://evil.example:5173')
    hook(out, incoming({ origin: 'http://evil.example:5173', host: 'evil.example:5173' }))
    expect(out.headers.authorization).toBeUndefined()
  })

  it('gives the token to a same-origin request with no Origin header', () => {
    const out = outgoing()
    hook(out, incoming({ host: 'localhost:5173', 'sec-fetch-site': 'same-origin' }))
    expect(out.headers.authorization).toBe('Bearer tok')
  })

  it('keeps the token from a cross-site request with no Origin header', () => {
    const out = outgoing()
    hook(out, incoming({ host: 'localhost:5173', 'sec-fetch-site': 'cross-site' }))
    expect(out.headers.authorization).toBeUndefined()
  })

  it('adds no token when none is set', () => {
    const out = outgoing('http://localhost:5173')
    speakAsDaemon(DAEMON, undefined)(out, incoming({ origin: 'http://localhost:5173', host: 'localhost:5173' }))
    expect(out.headers.origin).toBe(DAEMON)
    expect(out.headers.authorization).toBeUndefined()
  })
})
