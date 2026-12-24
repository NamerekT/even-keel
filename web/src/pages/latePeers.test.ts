import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/feed.js'
import { withPeers } from './latePeers.js'

const call = (tool: string, extra: Partial<FeedLine> = {}): FeedLine => ({ at: '2026-12-24T10:00:00.000Z', kind: 'tool', text: `SendMessage ${tool}`, tool, ...extra })
const peer = { way: 'to' as const, name: 'Docs', message: 'Hi.' }

describe('withPeers (BTN-2400)', () => {
  it('makes the calls a later read names messages to a session and keeps the rest as they are', () => {
    const lines = [call('a'), call('b'), call('c', { peer })]
    const next = withPeers(lines, { a: peer, c: peer })
    expect(next.map((line) => line.peer)).toEqual([peer, undefined, peer])
    expect(next[1]).toBe(lines[1])
    expect(withPeers(next, { a: peer })).toBe(next)
    expect(withPeers(lines, undefined)).toBe(lines)
  })
})
