// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { draftKey } from './chatDraft.js'
import { draftCopies, draftCopyOf, dropDraftCopy, keepDraftCopy, type DraftCopy } from './draftText.js'

const one: DraftCopy = { key: draftKey('p1', 'ABC-1'), task: 'ABC-1', text: 'line\nline', files: ['a.txt'], at: 5 }
const two: DraftCopy = { ...one, key: draftKey('p2', 'ABC-1'), text: 'other' }

beforeEach(() => localStorage.clear())

it('gives a draft its copy back by its project and task', () => {
  keepDraftCopy(one)
  expect(draftCopyOf(one.key)).toEqual(one)
  expect(draftCopyOf(two.key)).toBeNull()
})

it('lists the copies and leaves other keys and broken values out', () => {
  localStorage.setItem('even-keel.other', 'kept')
  localStorage.setItem('even-keel.chatDraftText.p1.BAD', 'plain text')
  keepDraftCopy(one)
  keepDraftCopy(two)
  expect(draftCopies().map((copy) => copy.text).sort()).toEqual(['line\nline', 'other'])
})

it('drops a copy only as it was at the given time', () => {
  keepDraftCopy(one)
  dropDraftCopy(one.key, 4)
  expect(draftCopyOf(one.key)).toEqual(one)
  dropDraftCopy(one.key, 5)
  expect(draftCopyOf(one.key)).toBeNull()
})

it('keeps the older copy of a text that no longer fits, but never one of a message that is gone', () => {
  const store = { ...memory(), setItem: vi.fn(() => { throw new Error('quota') }) }
  store.held.set('even-keel.chatDraftText.p1.ABC-1', JSON.stringify(one))
  keepDraftCopy({ ...one, text: 'longer', at: 6 }, store)
  expect(draftCopyOf(one.key, store)).toEqual(one)
  keepDraftCopy({ ...one, text: '', files: [], at: 7 }, store)
  expect(draftCopyOf(one.key, store)).toBeNull()
})

it('keeps the reply blocks, and the older copy of a draft of blocks alone that no longer fits', () => {
  const block = { id: '1', kind: 'text' as const, quote: 'Point', reply: 'yes' }
  keepDraftCopy({ ...one, blocks: [block] })
  expect(draftCopyOf(one.key)?.blocks).toEqual([block])
  const store = { ...memory(), setItem: vi.fn(() => { throw new Error('quota') }) }
  store.held.set('even-keel.chatDraftText.p1.ABC-1', JSON.stringify(one))
  keepDraftCopy({ ...one, text: '', blocks: [block], at: 6 }, store)
  expect(draftCopyOf(one.key, store)).toEqual(one)
})

it('does without a storage', () => {
  keepDraftCopy(one, null)
  expect(draftCopyOf(one.key, null)).toBeNull()
  expect(draftCopies(null)).toEqual([])
})

function memory() {
  const held = new Map<string, string>()
  return {
    held,
    get length() {
      return held.size
    },
    key: (index: number) => [...held.keys()][index] ?? null,
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  }
}
