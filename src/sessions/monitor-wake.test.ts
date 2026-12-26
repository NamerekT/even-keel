import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { AgentEntry } from './agents.js'
import type { Alarm } from './alarms.js'
import { SessionMonitor } from './monitor.js'
import type { TranscriptSummary } from './transcript.js'
import { TranscriptFold } from './transcript.js'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 11, 25, 16, 39)
const iso = (minutes: number) => new Date(NOW + minutes * MINUTE).toISOString()

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers({ now: NOW }))
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

const cron = (at: number, changes: Partial<Alarm> = {}): Alarm => ({ tool: 'cron', setAt: iso(-1), at: iso(at), ...changes })
const wakeup = (at: number, setAt = -1): Alarm => ({ tool: 'wakeup', setAt: iso(setAt), at: iso(at) })

async function asleep(over: Partial<TranscriptSummary> = {}, entry: Partial<AgentEntry> = {}) {
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }
  const summary = { ...new TranscriptFold().summary(), alarms: [cron(12)], ownReplyAt: iso(-1), ...over }
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const agent: AgentEntry = {
    sessionId: 'session-1', cwd: '/repo', kind: 'background', name: 'ABC-1', pid: 2147483647, status: 'idle', state: 'working',
    startedAt: NOW - 60 * MINUTE, processStartedAt: NOW - 60 * MINUTE, ...entry,
  }
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => [agent], tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow: () => 250_000, onAgents: () => {}, onChange: () => {}, onError: () => {},
  })
  monitor.start()
  await vi.advanceTimersByTimeAsync(10)
  const current = monitor
  return { view: () => current.views()[0], handoff: () => current.handoff('ABC-1') }
}

describe('a session asleep until its own alarm (BTN-2462)', () => {
  it('is at work, not waiting for an answer, and names the time', async () => {
    const { view, handoff } = await asleep()
    expect(view()).toMatchObject({ lamp: 'working', asking: false, wake: { at: iso(12) } })
    expect(handoff()?.wake).toEqual({ at: iso(12) })
  })

  it('names the nearest alarm that is still to come', async () => {
    const { view } = await asleep({ alarms: [cron(-3), cron(8), wakeup(30)] })
    expect(view()?.wake).toEqual({ at: iso(8) })
  })

  it('gives the chain where the turns of a loop are counted from', async () => {
    const { handoff } = await asleep({ alarms: [cron(4, { recurring: true })], ownReplyAt: iso(-20) })
    expect(handoff()?.wake).toEqual({ at: iso(4), loopSince: iso(-20) })
  })

  it('waits for a person two minutes after a time that brought no turn', async () => {
    const { view, handoff } = await asleep()
    // The clock jumps: the monitor polls every 10 ms here, and walking through the minutes takes seconds.
    vi.setSystemTime(NOW + 13 * MINUTE)
    await vi.advanceTimersByTimeAsync(10)
    expect(view()?.lamp).toBe('working')
    vi.setSystemTime(NOW + 14 * MINUTE)
    await vi.advanceTimersByTimeAsync(10)
    expect(view()?.lamp).toBe('waiting')
    expect(view()?.wake).toBeUndefined()
    expect(handoff()?.wake).toBeUndefined()
  })

  it('forgets a wakeup when the process was started anew, and keeps a cron the resume brings back', async () => {
    const reborn = { processStartedAt: NOW - 0.5 * MINUTE }
    expect((await asleep({ alarms: [wakeup(12)] }, reborn)).view()?.lamp).toBe('waiting')
    await monitor?.stop()
    expect((await asleep({ alarms: [cron(12)] }, reborn)).view()?.lamp).toBe('working')
  })

  const ask = { id: 'q1', questions: [{ question: 'Which one?', header: 'Layout', multiSelect: false, options: [] }] }
  it.each<[string, Partial<TranscriptSummary>, Partial<AgentEntry>, string]>([
    ['a question of the session', { ask: ask as never }, {}, 'waiting'],
    ['an approval it waits for', {}, { status: 'waiting', waitingFor: 'permission' }, 'waiting'],
    ['a limit', { apiError: { kind: 'limit', text: 'limit', at: iso(0) } }, {}, 'limit'],
    ['a checkpoint', { checkpoint: 'note' }, {}, 'waiting'],
    ['NO CHANGES', { noChanges: 'done in dev' }, {}, 'waiting'],
    ['CHANGE MACHINE', { changeMachine: { to: 'Windows', why: 'the installer' } }, {}, 'waiting'],
    ['a pull request', { pullRequest: { url: 'https://example.com/1' } as never }, {}, 'waiting'],
    ['a process that is gone', {}, { pid: undefined, status: undefined, state: 'done' }, 'finished'],
  ])('gives way to %s', async (_name, summary, entry, lamp) => {
    const { view, handoff } = await asleep(summary, entry)
    expect(view()?.lamp).toBe(lamp)
    expect(view()?.wake).toBeUndefined()
    expect(handoff()?.wake).toBeUndefined()
  })

  it('is just at work in the middle of a turn', async () => {
    const { view, handoff } = await asleep({}, { status: 'busy' })
    expect(view()?.lamp).toBe('working')
    expect(view()?.wake).toBeUndefined()
    expect(handoff()?.wake).toBeUndefined()
  })
})
