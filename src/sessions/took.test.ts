import { describe, expect, it } from 'vitest'
import type { FeedLine } from './feed.js'
import { feedFrom, lateTook, tookOf } from './took.js'

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 0, 1, 12, minute, second)).toISOString()
const call = (id: string, minute: number, took?: number): FeedLine => ({ at: at(minute), kind: 'tool', text: id, tool: id, ...(took === undefined ? {} : { took }) })
const text = (minute: number): FeedLine => ({ at: at(minute), kind: 'text', text: 'x' })

describe('tookOf', () => {
  it('is the ms between two moments, none for a bad time or an end before the start', () => {
    expect(tookOf(at(0), at(1, 35))).toBe(95_000)
    expect(tookOf(at(1), at(0))).toBeUndefined()
    expect(tookOf(at(0), '')).toBeUndefined()
  })
})

describe('lateTook', () => {
  it('gives the times of calls before the read that ended after the reader could get their lines', () => {
    // The reader holds lines 0..2: the test ran from minute 8 to 10, the last line it has is of minute 9; the read
    // ended minutes before that, past the slack.
    const lines = [call('read', 0, 1_000), call('test', 8, 120_000), text(9), text(12)]
    expect(lateTook(lines, 3)).toEqual({ test: 120_000 })
  })

  it('leaves out calls that ended long before the last line the reader holds', () => {
    const lines = [call('read', 0, 1_000), text(10), text(11)]
    expect(lateTook(lines, 2)).toBeUndefined()
  })

  it('leaves out calls still running and the lines from the read on', () => {
    const lines = [call('open', 0), text(1), call('later', 2, 5_000)]
    expect(lateTook(lines, 2)).toBeUndefined()
    expect(lateTook(lines, 0)).toBeUndefined()
  })
})

describe('feedFrom', () => {
  it('slices the lines and adds the late times only when there are any', () => {
    const lines = [call('test', 0, 60_000), text(1)]
    expect(feedFrom(lines, 1)).toEqual({ lines: [text(1)], took: { test: 60_000 } })
    expect(feedFrom(lines, 0)).toEqual({ lines })
  })

  it('adds the late ends of the same calls (BTN-1304)', () => {
    const test = { ...call('test', 0, 60_000), ended: { failed: true, tail: 'Tests  1 failed' } }
    expect(feedFrom([test, call('read', 0, 1_000), text(1)], 2)).toEqual({
      lines: [text(1)],
      took: { test: 60_000, read: 1_000 },
      ended: { test: { failed: true, tail: 'Tests  1 failed' } },
    })
  })

  it('adds the sessions the same calls turned out to write to (BTN-2400)', () => {
    const peer = { way: 'to' as const, name: 'Docs', message: 'Hi.' }
    expect(feedFrom([{ ...call('send', 0, 1_000), peer }, call('read', 0, 1_000), text(1)], 2).peers).toEqual({ send: peer })
  })
})
