import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { TranscriptSummary } from './transcript.js'
import { TranscriptFold } from './transcript.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

const RESTING: Partial<AgentEntry> = { status: 'idle', state: 'working', resting: true }

async function viewOf(entry: Partial<AgentEntry>, over: Partial<TranscriptSummary> = {}) {
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'codex' }
  const summary = { ...new TranscriptFold().summary(), ...over }
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const agent: AgentEntry = { sessionId: 'session-1', cwd: '/repo', kind: 'codex', name: 'ABC-1', startedAt: Date.now(), ...entry }
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => [agent], tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow: () => 250_000, onAgents: () => {}, onChange: () => {}, onError: () => {},
  })
  monitor.start()
  await vi.advanceTimersByTimeAsync(10)
  return monitor.views()[0]
}

it('shows a waiting session whose turn broke off as cut off (BTN-1966)', async () => {
  const view = await viewOf({ ...RESTING, cutOff: true })
  expect(view?.lamp).toBe('waiting')
  expect(view?.cutOff).toBe(true)
})

it('leaves a resting session whose turn ended alone', async () => {
  expect((await viewOf(RESTING))?.cutOff).toBeUndefined()
})

it('leaves a broken-off turn with an error of its own to the error', async () => {
  const view = await viewOf({ ...RESTING, cutOff: true }, { apiError: { kind: 'error', text: 'boom', at: new Date().toISOString() } })
  expect(view?.cutOff).toBeUndefined()
})
