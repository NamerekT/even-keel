import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }
const entry = (sessionId: string): AgentEntry => ({ id: sessionId, sessionId, cwd: '/repo', kind: 'bg', name: 'ABC-1', startedAt: Date.now(), state: 'working', status: 'busy', pid: 4242 })

const onChange = vi.fn()
let agents: AgentEntry[] = []
let monitor: SessionMonitor
beforeEach(() => {
  vi.useFakeTimers()
  const summary = new TranscriptFold().summary()
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  agents = [entry('old')]
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => agents, tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow: () => 250_000, onAgents: () => {}, onChange, onError: () => {},
  })
  monitor.start()
})
afterEach(async () => {
  await monitor.stop()
  vi.useRealTimers()
})

const poll = () => vi.advanceTimersByTimeAsync(30)

it('names the session a resume copied, from the first poll that shows the copy, before the resume returns (EKR-238)', async () => {
  await poll()
  expect(monitor.views()[0]).not.toHaveProperty('copyOf')
  let finish: (id: string) => void = () => {}
  const resumed = monitor.holds.during('old', () => new Promise<string>((resolve) => (finish = resolve)))
  agents = [entry('copy')]
  await poll()
  expect(monitor.views()[0]).toMatchObject({ sessionId: 'copy', copyOf: 'old' })
  finish('copy')
  await resumed
  await poll()
  expect(monitor.views()[0]).toMatchObject({ sessionId: 'copy', copyOf: 'old' })
})

it('names it when only the end of the resume tells the copy', async () => {
  await poll()
  await monitor.holds.during('old', async () => 'copy')
  agents = [entry('copy')]
  await poll()
  expect(monitor.views()[0]).toMatchObject({ sessionId: 'copy', copyOf: 'old' })
})

it('tells that a session starts as its old process is stopped, not at the next poll (BTN-2239)', async () => {
  await poll()
  expect(monitor.views()[0]).not.toHaveProperty('starting')
  onChange.mockClear()
  let finish: (id: string) => void = () => {}
  const resumed = monitor.holds.during('old', () => new Promise<string>((resolve) => (finish = resolve)))
  monitor.holds.starts('old')
  expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ sessionId: 'old', starting: true })])
  finish('old')
  await resumed
  await poll()
  expect(monitor.views()[0]).not.toHaveProperty('starting')
})

it('a session that took the place of another without a resume is no copy: a handoff starts the talk anew', async () => {
  await poll()
  agents = [entry('next')]
  await poll()
  expect(monitor.views()[0]?.sessionId).toBe('next')
  expect(monitor.views()[0]).not.toHaveProperty('copyOf')
})
