import { describe, expect, it } from 'vitest'
import type { TabInput } from '../../../src/browser/live.js'
import { changeOf, fieldInputs } from './typing.js'

const wordOf = (inputs: TabInput[]) => inputs.map((each) => (each.kind === 'key' && each.type === 'down' ? each.text : '')).join('')

describe('what was typed into a field of the mirror', () => {
  it.each([
    ['a letter at the end', 'ab', 'abc', 3, { start: 2, end: 2, text: 'c' }],
    ['a letter in the middle', 'ac', 'abc', 2, { start: 1, end: 1, text: 'b' }],
    // The caret tells which of the equal letters is the new one.
    ['one more of the same letter', 'aaa', 'aaaa', 1, { start: 0, end: 0, text: 'a' }],
    ['a corrected word', 'say helo now', 'say hello now', 9, { start: 7, end: 8, text: 'lo' }],
    ['a word put in the place of another', 'my cat', 'my dog', 6, { start: 3, end: 6, text: 'dog' }],
    ['an erased letter', 'abc', 'ac', 1, { start: 1, end: 2, text: '' }],
    ['everything erased', 'abc', '', 0, { start: 0, end: 3, text: '' }],
    ['a face that shares its first half with the last one', '😀', '😁', 2, { start: 0, end: 2, text: '😁' }],
  ])('is %s', (_, before, now, caret, change) => expect(changeOf(before, now, caret)).toEqual(change))

  it('reaches the page as the place of the caret and the text', () => {
    const [caret, ...typed] = fieldInputs(7, 'say helo', 'say hello', 9)
    expect(caret).toEqual({ kind: 'caret', id: 7, start: 7, end: 8 })
    expect(wordOf(typed)).toBe('lo')
    const erased = fieldInputs(7, 'abc', 'ac', 1)
    expect(erased[0]).toEqual({ kind: 'caret', id: 7, start: 1, end: 2 })
    expect(erased.slice(1)).toMatchObject([{ kind: 'key', type: 'down', key: 'Backspace' }, { kind: 'key', type: 'up', key: 'Backspace' }])
    expect(fieldInputs(7, 'abc', 'abc', 3)).toEqual([])
  })

  it('goes without the caret from a field that tells of none', () => {
    expect(wordOf(fieldInputs(7, 'a', 'a word', null))).toBe(' word')
  })
})
