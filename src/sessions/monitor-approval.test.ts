import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { SessionView } from '../state.js'
import type { AgentEntry } from './agents.js'
import { Approvals } from './approvals.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

const SESSION = 'session-1'
const INTERVAL_MS = 3_000
const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

/** A busy session under the monitor and the approvals, wired as the service wires them. */
function rig() {
  const summary = new TranscriptFold().summary()
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const entry: AgentEntry = { sessionId: SESSION, cwd: '/repo', kind: 'bg', name: 'ABC-1', startedAt: Date.now(), pid: 4242, state: 'working', status: 'busy' }
  const seen: SessionView[][] = []
  const approvals: Approvals = new Approvals({ language: () => 'en', unattended: () => false, onCall: () => monitor?.refresh() })
  const sessions = vi.fn(async () => [{ ...entry }])
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions, tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: INTERVAL_MS,
    approval: (sessionId, waiting) => approvals.ask(sessionId, waiting),
    onAgents: (list) => approvals.settle(new Set(list.filter((agent) => agent.status === 'waiting').map((agent) => agent.sessionId))),
    onChange: (views) => seen.push(views), onError: (error) => { throw error },
  })
  const poll = () => approvals.poll(SESSION, 'Bash', { command: 'npm publish' }, 0)
  return { entry, seen, sessions, poll, monitor }
}

it("shows a call at its hook's first poll, between two reads of the sessions (BTN-2132)", async () => {
  const { seen, sessions, poll, monitor } = rig()
  monitor.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(seen.at(-1)![0]).toMatchObject({ lamp: 'working', ask: null })
  poll()
  expect(sessions).toHaveBeenCalledTimes(1)
  expect(seen).toHaveLength(2)
  expect(seen[1]![0]).toMatchObject({ lamp: 'waiting', asking: true, waitingFor: 'permission prompt', ask: { permission: { tool: 'Bash' } } })
  poll()
  expect(seen).toHaveLength(2)
})

it('keeps the call through a read whose status lags, and drops it once the session goes on', async () => {
  const { entry, poll, monitor } = rig()
  monitor.start()
  await vi.advanceTimersByTimeAsync(0)
  poll()
  await vi.advanceTimersByTimeAsync(INTERVAL_MS)
  expect(monitor.views()[0]?.ask).not.toBeNull()
  Object.assign(entry, { status: 'waiting', state: 'blocked' })
  poll()
  await vi.advanceTimersByTimeAsync(INTERVAL_MS)
  expect(monitor.views()[0]?.ask).not.toBeNull()
  Object.assign(entry, { status: 'busy', state: 'working' })
  poll()
  await vi.advanceTimersByTimeAsync(INTERVAL_MS)
  expect(monitor.views()[0]).toMatchObject({ lamp: 'working', ask: null, waitingFor: null })
})

it('tells no views before the first read is over: the other sessions are not known yet', async () => {
  const { seen, sessions, poll, monitor } = rig()
  let listed = () => {}
  const listing = new Promise<void>((resolve) => (listed = resolve))
  const answer = sessions.getMockImplementation()!
  sessions.mockImplementationOnce(async () => (await listing, answer()))
  monitor.start()
  await vi.advanceTimersByTimeAsync(0)
  poll()
  expect(seen).toEqual([])
  listed()
  await vi.advanceTimersByTimeAsync(0)
  expect(seen).toHaveLength(1)
  expect(seen[0]![0]).toMatchObject({ lamp: 'waiting', asking: true })
})
