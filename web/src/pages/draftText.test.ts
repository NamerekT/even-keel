import { expect, it } from 'vitest'
import { draftKey } from './chatDraft.js'
import { draftTextOf, keepDraftText, matchDraftTexts } from './draftText.js'

/** A `Storage` in memory, as `matchDraftTexts` walks it. */
function memory(): Storage {
  const held = new Map<string, string>()
  return {
    get length() {
      return held.size
    },
    key: (index) => [...held.keys()][index] ?? null,
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
    clear: () => held.clear(),
  }
}

const one = draftKey('p1', 'ABC-1')
const two = draftKey('p2', 'ABC-1')

it('gives a draft its text back by its project and task, empty without one', () => {
  const store = memory()
  keepDraftText(one, 'line\nline', store)
  expect(draftTextOf(one, store)).toBe('line\nline')
  expect(draftTextOf(two, store)).toBe('')
})

it('keeps nothing for an empty text', () => {
  const store = memory()
  keepDraftText(one, 'text', store)
  keepDraftText(one, '', store)
  expect(store.length).toBe(0)
})

it('drops the old copy when the new text does not fit, so no stale text is shown', () => {
  const store = memory()
  keepDraftText(one, 'old', store)
  store.setItem = () => {
    throw new Error('quota')
  }
  keepDraftText(one, 'new', store)
  expect(draftTextOf(one, store)).toBe('')
})

it('matches the copies to the saved drafts: drops the orphans, adds the missing, leaves the rest and other keys alone', () => {
  const store = memory()
  store.setItem('even-keel.other', 'kept')
  keepDraftText(one, 'just typed', store)
  keepDraftText(draftKey('p1', 'GONE'), 'orphan', store)
  keepDraftText(draftKey('p1', 'GONE-2'), 'orphan', store)
  matchDraftTexts([{ key: one, text: 'older' }, { key: two, text: 'before copies' }, { key: draftKey('p1', 'FILES'), text: '' }], store)
  expect(draftTextOf(one, store)).toBe('just typed')
  expect(draftTextOf(two, store)).toBe('before copies')
  expect(store.getItem('even-keel.other')).toBe('kept')
  expect(store.length).toBe(3)
})

it('does without a storage', () => {
  keepDraftText(one, 'text', null)
  matchDraftTexts([], null)
  expect(draftTextOf(one, null)).toBe('')
})
