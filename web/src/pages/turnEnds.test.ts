import { expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { turnEnds } from './turnEnds.js'
import type { FeedEntry } from './toolGroups.js'

const line = (kind: FeedLine['kind'], extra: Partial<FeedLine> = {}): FeedEntry => ({ kind: 'line', line: { at: '2026-01-01T10:00:00Z', kind, text: 'x', ...extra } })
const tools: FeedEntry = { kind: 'tools', calls: [] }
const gap: FeedEntry = { kind: 'gap', at: '2026-01-01T10:00:00Z' }

it("marks each turn's last text of the agent, the one before the user's next message (BTN-1954)", () => {
  const entries = [line('prompt'), line('text'), tools, line('text'), tools, gap, line('prompt'), line('text'), line('answer'), line('text')]
  expect([...turnEnds(entries, null)]).toEqual([3, 7, 9])
})

it('leaves the last turn open while the session works in it', () => {
  const entries = [line('prompt'), line('text'), line('prompt'), line('text'), tools]
  expect([...turnEnds(entries, { background: null })]).toEqual([1])
  expect([...turnEnds(entries, null)]).toEqual([1, 3])
})

it('closes the last turn of a session that waits for its background command (EKR-154)', () => {
  const entries = [line('prompt'), line('text'), tools]
  expect([...turnEnds(entries, { background: { command: 'npm test' } })]).toEqual([1])
})

it("never marks a question, a session's files or a turn without text", () => {
  const entries = [line('prompt'), tools, line('prompt'), line('text'), line('text', { ask: { id: 'q' } as FeedLine['ask'] }), line('prompt'), line('text', { share: {} as FeedLine['share'], tool: 't' })]
  expect([...turnEnds(entries, null)]).toEqual([3])
})
