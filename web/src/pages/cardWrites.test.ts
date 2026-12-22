import { describe, expect, it } from 'vitest'
import { counted, writeKey } from './cardWrites.js'

describe("a card's writes, each for its own control (BTN-2233)", () => {
  it('names an edit by its field and any other write by its route', () => {
    expect(writeKey('builtin/edit', { task: 'ABC-1', field: 'milestone' })).toBe('milestone')
    expect(writeKey('builtin/labels', { task: 'ABC-1', add: ['UI'] })).toBe('builtin/labels')
  })

  it('counts the writes of one key and drops the key with its last one', () => {
    const one = counted({}, 'title', 1)
    const two = counted(one, 'title', 1)
    expect(counted(two, 'title', -1)).toEqual({ title: 1 })
    expect(counted(one, 'title', -1)).toEqual({})
  })

  it('keeps the other keys', () => {
    expect(counted({ title: 1, 'builtin/labels': 1 }, 'title', -1)).toEqual({ 'builtin/labels': 1 })
  })
})
