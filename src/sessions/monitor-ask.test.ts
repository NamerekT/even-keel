import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { Ask } from './ask.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

const ASK: Ask = { id: 'c1', questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] }
const BUSY: Partial<AgentEntry> = { pid: process.pid, status: 'busy', state: 'working' }
const RESTING: Partial<AgentEntry> = { status: 'idle', state: 'done', resting: true }

async function viewOf(runsOn: 'claude' | 'codex', entry: Partial<AgentEntry>) {
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: runsOn }
  const summary = { ...new TranscriptFold().summary(), asking: true, ask: ASK }
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const agent: AgentEntry = { sessionId: 'session-1', cwd: '/repo', kind: 'background', name: 'ABC-1', startedAt: Date.now(), ...entry }
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => [agent], tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow: () => 250_000, onAgents: () => {}, onChange: () => {}, onError: () => {},
  })
  monitor.start()
  await vi.advanceTimersByTimeAsync(10)
  return monitor.views()[0]
}

it('keeps a question asked through ask_user back until its turn is over (BTN-2138)', async () => {
  expect(await viewOf('codex', BUSY)).toMatchObject({ asking: false, ask: null })
  await monitor!.stop()
  expect(await viewOf('codex', RESTING)).toMatchObject({ asking: true, ask: ASK, lamp: 'waiting' })
})

it("shows Claude's own question at once: its turn waits inside the call", async () => {
  expect(await viewOf('claude', BUSY)).toMatchObject({ asking: true, ask: ASK })
})
