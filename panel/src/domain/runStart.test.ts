import { afterEach, describe, expect, it } from 'vitest'
import type { Target } from '../api/contract'
import * as prefs from './prefs'
import { hostOf, isRemembered, loadLaunch, parsePort, preselect, runLabel, saveLaunch, stepMode } from './runStart'

const tab = (id: string, url: string, title = id): Target => ({ id, title, url })

afterEach(() => localStorage.clear())

describe('stepMode', () => {
  it('moves to the neighbour and stops at both ends', () => {
    expect(stepMode('observe', 1)).toBe('safe')
    expect(stepMode('safe', 1)).toBe('live')
    expect(stepMode('live', 1)).toBe('live')
    expect(stepMode('safe', -1)).toBe('observe')
  })

  it('never wraps from the first segment onto live', () => {
    expect(stepMode('observe', -1)).toBe('observe')
  })
})

describe('isRemembered', () => {
  it('only observe and safe are remembered modes', () => {
    expect(isRemembered('observe')).toBe(true)
    expect(isRemembered('safe')).toBe(true)
    expect(isRemembered('live')).toBe(false)
    expect(isRemembered(null)).toBe(false)
    expect(isRemembered(3)).toBe(false)
  })
})

describe('hostOf', () => {
  it('is the URL host, or the text itself when it is not a URL', () => {
    expect(hostOf('https://app.example.test:8443/play?x=1')).toBe('app.example.test:8443')
    expect(hostOf('about:blank')).toBe('about:blank')
    expect(hostOf('not a url')).toBe('not a url')
  })
})

describe('preselect', () => {
  const tabs = [tab('A', 'https://one.test/a'), tab('B', 'https://two.test/b')]

  it('the last-used tab by id, else by host, else the first; none without tabs', () => {
    expect(preselect(tabs, { id: 'B', url: 'https://x.test' })).toBe('B')
    expect(preselect(tabs, { id: 'gone', url: 'https://two.test/other' })).toBe('B')
    expect(preselect(tabs, { id: 'gone', url: 'https://three.test' })).toBe('A')
    expect(preselect(tabs, null)).toBe('A')
    expect(preselect([], { id: 'A', url: '' })).toBeNull()
  })
})

describe('runLabel', () => {
  it('names a run by what follows the scenario id', () => {
    expect(runLabel('toy', 'toy-0012')).toBe('#0012')
    expect(runLabel('toy', 'other-7')).toBe('#other-7')
  })
})

describe('the launch record', () => {
  it('is kept for the run it names, and a corrupt one is ignored', () => {
    saveLaunch({ run: 'toy-0003', mode: 'safe', tab: 'Example', v: 4 })
    expect(loadLaunch('toy-0003')).toEqual({ run: 'toy-0003', mode: 'safe', tab: 'Example', v: 4 })
    expect(loadLaunch('toy-0004')).toBeNull()
    prefs.save('runStart.launch', { run: 'toy-0003', mode: 'fast' })
    expect(loadLaunch('toy-0003')).toBeNull()
  })
})

describe('parsePort', () => {
  it('takes a whole number from 1024 to 65535, spaces around it allowed', () => {
    expect(parsePort('9333')).toBe(9333)
    expect(parsePort('  59997 ')).toBe(59997)
    expect(parsePort('1024')).toBe(1024)
    expect(parsePort('65535')).toBe(65535)
  })

  it.each(['', ' ', 'abc', '80', '1023', '65536', '9333.5', '-9333', '+9333', '1e4', '9 333', '0x2000', '９３３３'])(
    'refuses %j',
    (s) => expect(parsePort(s)).toBeNull(),
  )
})
