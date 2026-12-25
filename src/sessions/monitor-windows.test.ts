import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import { SESSION_WINDOWS_KEPT } from '../storage/context-windows.js'
import { TranscriptFold } from './transcript.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor, type SessionMonitorOptions } from './monitor.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

function rig(sessionWindows?: [string, number][], contextWindow: SessionMonitorOptions['contextWindow'] = () => 250_000) {
  const batches: [string, number][][] = []
  let entries: AgentEntry[] = []
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }
  const summary = { ...new TranscriptFold().summary(), model: 'claude-opus-5-5' }
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const error = vi.fn()
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => entries, tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow, onAgents: () => {}, onChange: () => {}, onError: error,
    sessionWindows, onSessionWindows: (windows) => batches.push(windows),
  })
  monitor.start()
  return {
    monitor, batches,
    async poll(count: number, from = 1) {
      await this.see(...Array.from({ length: count }, (_, i) => ({
        sessionId: `session-${from + i}`, cwd: '/repo', kind: 'sdk' as const, name: `ABC-${from + i}`, model: 'opus',
        startedAt: Date.now(), resting: true, status: 'idle' as const,
      })))
    },
    async see(...agents: AgentEntry[]) {
      entries = agents
      await vi.advanceTimersByTimeAsync(10)
      expect(error).not.toHaveBeenCalled()
    },
  }
}

const SETTINGS = '{"autoCompactWindow":400000}'
/** As `claude agents --json --all` lists a job whose process is over: no `pid`, and so no launch flags from its job file. */
const over: AgentEntry = { id: 'job-1', sessionId: 'session-1', cwd: '/repo', kind: 'background', name: 'ABC-1', startedAt: 1, state: 'done' }
const running: AgentEntry = { ...over, state: 'working', status: 'busy', pid: 42, model: 'opus[1m]', settings: SETTINGS }
/** The account's own window is 250k. */
const windowBySettings = (_account: string, _model: string, _task: string, settings?: string) => (settings === SETTINGS ? 400_000 : 250_000)

const MANY = SESSION_WINDOWS_KEPT + 300

it('writes the windows of more sessions than it keeps once, in one batch, and nothing on an unchanged poll', async () => {
  const r = rig()
  await r.poll(MANY)
  expect(r.batches).toHaveLength(1)
  expect(r.batches[0]).toHaveLength(MANY)
  await r.poll(MANY)
  await r.poll(MANY)
  expect(r.batches).toHaveLength(1)
  expect(r.monitor.contextWindowOf('session-1')).toBe(250_000)
})

it('forgets the oldest sessions past the limit only once the page no longer shows them', async () => {
  const r = rig([['gone-1', 100_000], ['gone-2', 100_000]])
  await r.poll(SESSION_WINDOWS_KEPT - 2)
  expect(r.monitor.contextWindowOf('gone-1')).toBe(100_000)
  await r.poll(SESSION_WINDOWS_KEPT - 1)
  expect(r.monitor.contextWindowOf('gone-1')).toBeNull()
  expect(r.monitor.contextWindowOf('gone-2')).toBe(100_000)
  expect(r.monitor.contextWindowOf('session-1')).toBe(250_000)
})

it('keeps the window a session was launched with once its process is over (EKR-266)', async () => {
  const r = rig([], windowBySettings)
  await r.see(running)
  await r.see(over)
  expect(r.monitor.views()[0]?.contextWindow).toBe(400_000)
  expect(r.monitor.contextWindowOf('session-1')).toBe(400_000)
  expect(r.batches).toEqual([[['session-1', 400_000]]])
})

it('keeps the saved window of a session that was over before the start', async () => {
  const r = rig([['session-1', 400_000]], windowBySettings)
  await r.see(over)
  expect(r.monitor.views()[0]?.contextWindow).toBe(400_000)
  expect(r.monitor.contextWindowOf('session-1')).toBe(400_000)
  expect(r.batches).toEqual([])
})

it('asks about the launch model and settings when the process is over before the first answer', async () => {
  let answered = false
  const asked = vi.fn((...args: Parameters<typeof windowBySettings>) => (answered ? windowBySettings(...args) : null))
  const r = rig([], asked)
  await r.see(running)
  await r.see(over)
  answered = true
  await r.see(over)
  expect(asked).toHaveBeenLastCalledWith('global', 'opus[1m]', 'ABC-1', SETTINGS)
  expect(r.monitor.contextWindowOf('session-1')).toBe(400_000)
})

it('takes a new window once the session runs again', async () => {
  const r = rig([['session-1', 400_000]], windowBySettings)
  await r.see(over)
  await r.see({ ...running, settings: undefined })
  expect(r.monitor.contextWindowOf('session-1')).toBe(250_000)
})
