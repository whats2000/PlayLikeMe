import { describe, expect, it } from 'vitest'
import toyRun from './__fixtures__/toy-run.json'
import { ContractError, parseUiRun } from './parse'

const clone = () => structuredClone(toyRun) as Record<string, any>

describe('parseUiRun', () => {
  it('parses the toy run fixture', () => {
    expect(parseUiRun(toyRun).run!.steps.length).toBeGreaterThan(0)
  })

  it('names the missing field', () => {
    const doc = clone()
    delete doc.run.frame_ranges
    expect(() => parseUiRun(doc)).toThrow(ContractError)
    expect(() => parseUiRun(doc)).toThrow(/run\.frame_ranges/)
  })

  it('names a mistyped nested field with its index', () => {
    const doc = clone()
    doc.run.steps[1].seq = 'one'
    expect(() => parseUiRun(doc)).toThrow(/run\.steps\[1\]\.seq/)
  })

  it('accepts a scenario with no runs', () => {
    const doc = clone()
    doc.run = null
    expect(parseUiRun(doc).run).toBeNull()
  })

  it('rejects a document that is not an object', () => {
    expect(() => parseUiRun([])).toThrow(/^document: expected an object/)
  })
})
