import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { followCopy } from './copiedFeed.js'

const line = (minute: number, text: string, kind: FeedLine['kind'] = 'text'): FeedLine => ({ kind, at: `2026-12-22T01:0${minute}:00.000Z`, text })
const held = [line(1, 'One'), line(2, 'Two'), line(3, 'Compacted', 'compact'), line(4, 'Four')]

describe('followCopy (EKR-238)', () => {
  it('adds only what the copy has past the lines on screen, which stay the same objects', () => {
    const next = followCopy(held, [...held.map((each) => ({ ...each })), line(5, 'Go on', 'prompt')])!
    expect(next.map((each) => each.text)).toEqual(['One', 'Two', 'Compacted', 'Four', 'Go on'])
    held.forEach((each, index) => expect(next[index]).toBe(each))
  })

  it('keeps the lines a copy made after a compaction no longer has, whatever the order of those it kept', () => {
    const next = followCopy(held, [line(3, 'Compacted', 'compact'), line(2, 'Two'), line(4, 'Four'), line(5, 'Go on', 'prompt')])!
    expect(next.map((each) => each.text)).toEqual(['One', 'Two', 'Compacted', 'Four', 'Go on'])
  })

  it('waits while the history is only partly written, and not for ever', () => {
    expect(followCopy(held, [])).toBeNull()
    expect(followCopy(held, held.slice(0, 2))).toBeNull()
    expect(followCopy(held, held.slice(0, 2), true)).toEqual(held)
  })

  it('takes a copy that shares no line with the feed as it is', () => {
    const other = [line(6, 'Six')]
    expect(followCopy(held, other)).toEqual(other)
    expect(followCopy([], other)).toEqual(other)
  })
})
