import { expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { turnEnds } from './turnEnds.js'
import type { FeedEntry } from './toolGroups.js'

const line = (kind: FeedLine['kind'], extra: Partial<FeedLine> = {}): FeedEntry => ({ kind: 'line', line: { at: '2026-01-01T10:00:00Z', kind, text: 'x', ...extra } })
const tools: FeedEntry = { kind: 'tools', calls: [] }
const gap: FeedEntry = { kind: 'gap', at: '2026-01-01T10:00:00Z' }

it("marks each turn's last text of the agent, the one before the user's next message (BTN-1954)", () => {
  const entries = [line('prompt'), line('text'), tools, line('text'), tools, gap, line('prompt'), line('text'), line('answer'), line('text')]
  expect([...turnEnds(entries, true)]).toEqual([3, 7, 9])
})

it('leaves the last turn open while the session works in it', () => {
  const entries = [line('prompt'), line('text'), line('prompt'), line('text'), tools]
  expect([...turnEnds(entries, false)]).toEqual([1])
  expect([...turnEnds(entries, true)]).toEqual([1, 3])
})

it('ends a turn before another session’s message that began the next one, not before one taken mid-turn (BTN-2216)', () => {
  const entries = [line('prompt'), line('text'), line('peer', { midTurn: true }), line('text'), line('peer'), line('text')]
  expect([...turnEnds(entries, false)]).toEqual([3])
})

it("never marks a question, a session's files or a turn without text", () => {
  const entries = [line('prompt'), tools, line('prompt'), line('text'), line('text', { ask: { id: 'q' } as FeedLine['ask'] }), line('prompt'), line('text', { share: {} as FeedLine['share'], tool: 't' })]
  expect([...turnEnds(entries, true)]).toEqual([3])
})
