import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { AgentEntry } from '../sessions/agents.js'
import type { SessionMonitor } from '../sessions/monitor.js'
import { TranscriptFold } from '../sessions/transcript.js'
import { assembleHomeOf } from './machine-bootstrap.js'
import { wireMonitor } from './session-monitor.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('keeps polling quietly once the account folder of a followed session is removed (EKR-174)', async () => {
  const global: AccountHome = { key: 'global', dir: '/accounts/global', global: true, agent: 'claude' }
  const removed: AccountHome = { key: 'removed', dir: '/accounts/removed', global: false, agent: 'opencode' }
  let homes = [global, removed]
  const summary = new TranscriptFold().summary()
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const entry: AgentEntry = {
    sessionId: 'session-1', cwd: '/repo', kind: 'sdk', name: 'ABC-1', model: 'opus', account: 'removed',
    startedAt: Date.now(), resting: true, status: 'idle',
  }
  const agent = { sessions: async (home: AccountHome) => (home.key === 'removed' ? [entry] : []), tail: () => tail, contextWindow: async () => 200_000 }
  const homeRegistry = { list: () => homes, find: (key: string) => homes.find((home) => home.key === key) }
  const changed = vi.fn()
  const ctx = {
    homes: homeRegistry,
    homeOf: assembleHomeOf({ homes: homeRegistry } as never),
    agentOf: () => agent,
    account: { emailOf: () => null, apiKey: () => false, longToken: () => undefined, view: { loginBlock: null } },
    spendsByKey: () => false,
    configStore: { current: { projects: { p: '/repo' }, keys: { p: 'ABC' }, trackers: {}, trackerProjects: {}, feeds: {} } },
    chatSessions: { chatOf: () => undefined },
    contextWindows: { peek: () => 200_000 },
    approvals: { ask: () => null, settle: () => {} },
    SESSION_POLL_MS: 10,
    keySpend: { observe: () => {} },
    stopLingering: async () => {},
    journal: [],
    writes: { add: () => {} },
    tell: { record: async () => {} },
    machineChanged: () => {},
    logStartupDialogs: () => {},
    sessions: [],
    agents: [],
  }
  Object.defineProperty(ctx, 'sessions', { get: () => [], set: changed })
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  monitor = wireMonitor(ctx as never)
  monitor.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(monitor.tasks()).toEqual(['ABC-1'])
  homes = [global]
  const before = changed.mock.calls.length
  for (let poll = 0; poll < 5; poll++) await vi.advanceTimersByTimeAsync(10)
  expect(errors.mock.calls.length).toBeLessThanOrEqual(1)
  // The tick goes on: the session is seen gone, not frozen as present.
  expect(changed.mock.calls.length).toBeGreaterThan(before)
  expect(monitor.views()).toEqual([expect.objectContaining({ task: 'ABC-1', contextWindow: null })])
})
