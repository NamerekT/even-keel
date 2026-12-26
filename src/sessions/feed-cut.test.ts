import { describe, expect, it } from 'vitest'
import type { FeedLine } from './feed.js'
import { cutFeed, cutQuery, readCut } from './feed-cut.js'

const at = (n: number) => `2026-01-01T10:${String(n).padStart(2, '0')}:00.000Z`
const say = (n: number): FeedLine => ({ at: at(n), kind: 'text', text: `line ${n}` })
const compact = (n: number): FeedLine => ({ at: at(n), kind: 'compact', text: '' })
/** `c` is a compaction, any other letter a text line. */
const feed = (shape: string): FeedLine[] => [...shape].map((letter, n) => (letter === 'c' ? compact(n) : say(n)))
const texts = (lines: FeedLine[]) => lines.map((line) => line.text || line.kind)

describe('cutFeed', () => {
  it('gives the whole feed of a session with no compaction', () => {
    const lines = feed('aaa')
    expect(cutFeed(lines, { tail: true })).toEqual({ lines, from: 0, older: [] })
  })

  it('starts at the only compaction', () => {
    const found = cutFeed(feed('aacaa'), { tail: true })
    expect(found.from).toBe(2)
    expect(texts(found.lines)).toEqual(['compact', 'line 3', 'line 4'])
  })

  it('starts at the last of several', () => {
    expect(cutFeed(feed('acaacaa'), { tail: true }).from).toBe(4)
  })

  it('gives the compaction alone when it is the last line', () => {
    const found = cutFeed(feed('aac'), { tail: true })
    expect(texts(found.lines)).toEqual(['compact'])
    expect(found.from).toBe(2)
  })

  it('walks back a segment at a time, with no line twice and none lost', () => {
    const lines = feed('aacaacaacaa')
    let part = cutFeed(lines, { tail: true })
    let held = part.lines
    const froms = [part.from]
    while (part.from > 0) {
      part = cutFeed(lines, { before: part.from })
      held = [...part.lines, ...held]
      froms.push(part.from)
    }
    expect(froms).toEqual([8, 5, 2, 0])
    expect(held).toEqual(lines)
  })

  it('goes back through the segments up to a call', () => {
    const lines = feed('acaacaaca')
    lines[2] = { at: at(2), kind: 'tool', text: 'Bash ls', tool: 'call-2' }
    const found = cutFeed(lines, { before: 7, call: 'call-2' })
    expect(found.from).toBe(1)
    expect(found.lines).toEqual(lines.slice(1, 7))
  })

  it('gives nothing for a call that is not before the loaded part', () => {
    expect(cutFeed(feed('acaacaa'), { before: 4, call: 'no-such' })).toMatchObject({ lines: [], from: 4 })
  })

  it('goes back through the segments up to a moment', () => {
    const lines = feed('acaacaaca')
    expect(cutFeed(lines, { before: 7, at: at(2) }).from).toBe(1)
  })

  it('gives everything before when asked for all', () => {
    const lines = feed('acaacaa')
    expect(cutFeed(lines, { before: 4, all: true })).toEqual({ lines: lines.slice(0, 4), from: 0, older: [] })
  })

  it('cuts a copied session at a compaction among the earlier sessions lines too', () => {
    const lines = [say(0), compact(1), { ...say(2), earlier: 'old' }, say(3)]
    expect(cutFeed(lines, { tail: true }).from).toBe(1)
  })

  it('keeps of the older part what the whole chat is read from', () => {
    const lines: FeedLine[] = [
      { at: at(0), kind: 'prompt', text: 'first' },
      say(1),
      { at: at(2), kind: 'tool', text: 'Read a.ts', tool: 'read' },
      { at: at(3), kind: 'tool', text: 'Bash npm test', tool: 'shell', detail: 'npm test', ended: { failed: true } },
      { at: at(4), kind: 'failed', text: 'boom', tool: 'shell' },
      { at: at(5), kind: 'tool', text: 'Read s.png', tool: 'shot' },
      { at: at(6), kind: 'image', text: 's.png', tool: 'shot', images: 1 },
      { at: at(7), kind: 'tool', text: 'SendUserFile', tool: 'share', share: { files: ['a.md'] } },
      { at: at(8), kind: 'tool', text: 'AskUserQuestion', tool: 'ask', ask: { id: 'q', questions: [] } as never },
      { at: at(9), kind: 'answer', text: 'yes' },
      { at: at(10), kind: 'tool', text: 'Edit a.ts', tool: 'edit' },
      compact(11),
      say(12),
    ]
    const found = cutFeed(lines, { tail: true })
    expect(found.older.map((each) => each.tool ?? each.kind)).toEqual(['prompt', 'shell', 'shell', 'shot', 'shot', 'share', 'ask', 'answer'])
  })
})

describe('the cut in the address', () => {
  it.each([{ tail: true as const }, { before: 7 }, { before: 7, call: 'toolu 1' }, { before: 7, at: at(3) }, { before: 7, all: true as const }])('reads back %o', (cut) => {
    expect(readCut(new URLSearchParams(cutQuery(cut)))).toEqual(cut)
  })

  it('is none for a plain read', () => {
    expect(readCut(new URLSearchParams('after=3'))).toBeUndefined()
  })
})
