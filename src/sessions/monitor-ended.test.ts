import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import { TranscriptFold } from './transcript.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

async function viewOf(entry: Partial<AgentEntry>) {
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }
  const summary = new TranscriptFold().summary()
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const agent: AgentEntry = { sessionId: 'session-1', cwd: '/repo', kind: 'bg', name: 'ABC-1', startedAt: Date.now(), ...entry }
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => [agent], tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow: () => 250_000, onAgents: () => {}, onChange: () => {}, onError: () => {},
  })
  monitor.start()
  await vi.advanceTimersByTimeAsync(10)
  return monitor.views()[0]
}

it('marks a failed job without a process as ended, its lamp still error (BTN-1855)', async () => {
  const view = await viewOf({ state: 'failed', status: 'idle' })
  expect(view?.lamp).toBe('error')
  expect(view?.ended).toBe(true)
})

it('does not mark a failed job whose process lives as ended', async () => {
  const view = await viewOf({ state: 'failed', status: 'idle', pid: 4242 })
  expect(view?.lamp).toBe('error')
  expect(view?.ended).toBeUndefined()
})

it('does not mark a live working session as ended', async () => {
  const view = await viewOf({ state: 'working', status: 'busy', pid: 4242 })
  expect(view?.lamp).toBe('working')
  expect(view?.ended).toBeUndefined()
})
