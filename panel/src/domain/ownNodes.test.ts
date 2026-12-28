import { describe, expect, it } from 'vitest'
import { ownNodes, shortNode } from './ownNodes'

describe('the nodes a scenario brings itself', () => {
  it('are the local ones, each once, in the order they are met', () => {
    const state = {
      identify: [{ node: 'detect.template', params: {} }],
      perceive: [{ node: 'local.next_move', params: { board: 'board' } }],
      events: [{ conditions: [{ node: 'local.solved', params: {} }], actions: [{ node: 'local.next_move', params: {} }] }],
    }
    expect(ownNodes(state)).toEqual(['local.next_move', 'local.solved'])
  })
  it('are found inside another node too', () => {
    expect(ownNodes({ node: 'logic.any', params: { of: [{ node: 'vision.colour' }, { node: 'local.blinking', params: {} }] } })).toEqual(['local.blinking'])
  })
  it('are none in a value that only reads like one, or in nothing', () => {
    expect(ownNodes({ node: 'memory.set', params: { value: 'local.next_move' } })).toEqual([])
    expect(ownNodes(null)).toEqual([])
    expect(ownNodes(undefined)).toEqual([])
  })
  it('are named without their folder', () => {
    expect(shortNode('local.next_move')).toBe('next_move')
  })
})
