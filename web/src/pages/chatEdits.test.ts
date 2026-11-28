import { describe, expect, it } from 'vitest'
import { CHECKOUT_KEY } from '../../../src/git/checkout-key.js'
import { chatEdits } from './chatEdits.js'

const diffs = { p1: { 'ABC-1': { added: 720, removed: 89 }, 'ABC-2': { added: 0, removed: 0 }, [CHECKOUT_KEY]: { added: 52, removed: 1 } } }
const task = { key: 'ABC-1', project: 'p1' }

describe('chatEdits', () => {
  it('counts a task chat by its branch', () => {
    expect(chatEdits(diffs, task)).toEqual({ added: 720, removed: 89, of: 'branch' })
  })

  it('shows nothing for a branch with no change', () => {
    expect(chatEdits(diffs, { key: 'ABC-2', project: 'p1' })).toBeNull()
  })

  it('counts a project chat by what its main checkout has not pushed', () => {
    expect(chatEdits(diffs, { key: 'chat', checkout: 'p1' })).toEqual({ added: 52, removed: 1, of: 'checkout' })
    expect(chatEdits({ p1: { [CHECKOUT_KEY]: { added: 0, removed: 0 } } }, { key: 'chat', checkout: 'p1' })).toBeNull()
  })

  it('shows nothing where no folder is read: a fix, a folder gone, no upstream, an older service', () => {
    expect(chatEdits({ p1: { 'ABC-FIX': { added: 9, removed: 9 } } }, { key: 'ABC-FIX', project: 'p1' })).toBeNull()
    expect(chatEdits(diffs, { key: 'ABC-3', project: 'p1' })).toBeNull()
    expect(chatEdits({ p1: {} }, { key: 'chat', checkout: 'p1' })).toBeNull()
    expect(chatEdits(diffs, { key: 'chat' })).toBeNull()
    expect(chatEdits(undefined, task)).toBeNull()
    expect(chatEdits(diffs, undefined)).toBeNull()
  })
})
