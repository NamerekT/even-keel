import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

const HOMES: AccountHome[] = ['one', 'two'].map((key) => ({ key, dir: `/accounts/${key}`, global: false, agent: 'claude' }))

/** Folder `one` holds the session of `ABC-1`, folder `two` of `ABC-2`; a folder in `refused` throws on its listing. */
function twoFolders(over: Partial<AgentEntry> = {}) {
  const entry = (account: string, task: number): AgentEntry => ({
    account, sessionId: `session-${task}`, cwd: '/repo', kind: 'bg', name: `ABC-${task}`, startedAt: Date.now(),
    pid: task, status: 'busy', state: 'working', ...over,
  })
  const sessions = new Map([['one', entry('one', 1)], ['two', entry('two', 2)]])
  const refused = new Set<string>()
  const summary = new TranscriptFold().summary()
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => summary }
  const errors: string[] = []
  const lines: string[] = []
  const listed: { ids: string[]; complete: boolean }[] = []
  const changed: boolean[] = []
  monitor = new SessionMonitor({
    homes: () => HOMES,
    agentOf: () => ({
      sessions: async (home) => {
        if (refused.has(home.key)) throw new Error('the sign-in is due for renewal')
        const session = sessions.get(home.key)
        return session === undefined ? [] : [session]
      },
      tail: () => tail,
    }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 1_000,
    onAgents: (agents, complete) => listed.push({ ids: agents.map((agent) => agent.sessionId), complete }),
    onChange: (_, complete) => changed.push(complete),
    onError: (error) => errors.push((error as Error).message),
    log: (line) => lines.push(line),
  })
  const lamps = () => Object.fromEntries(monitor!.views().map((view) => [view.task, view.lamp]))
  return { sessions, refused, errors, lines, listed, changed, lamps }
}

// EKR-278: a listing refused for minutes, asked every 3 s, filled the log with the same line.
it('logs a refused listing once when it starts and once when the folder is listed again', async () => {
  const run = twoFolders()
  run.refused.add('one').add('two')
  monitor!.start()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(run.errors).toEqual(['claude sessions in one: the sign-in is due for renewal', 'claude sessions in two: the sign-in is due for renewal'])

  run.refused.clear()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(run.errors).toHaveLength(2)
  expect(run.lines).toEqual(['sessions: claude sessions in one are listed again after 6 s', 'sessions: claude sessions in two are listed again after 6 s'])
})

describe('a folder that refuses its listing (EKR-279)', () => {
  it('leaves the other folders updating and keeps its own sessions as last listed', async () => {
    const run = twoFolders()
    monitor!.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(run.lamps()).toEqual({ 'ABC-1': 'working', 'ABC-2': 'working' })

    run.refused.add('two')
    run.sessions.set('one', { ...run.sessions.get('one')!, status: 'idle' })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.lamps()).toEqual({ 'ABC-1': 'waiting', 'ABC-2': 'working' })
    expect(run.listed.at(-1)).toEqual({ ids: ['session-1', 'session-2'], complete: true })
  })

  it('does not age a just launched session of that folder into a finished one', async () => {
    const run = twoFolders({ pid: undefined, status: undefined })
    monitor!.start()
    await vi.advanceTimersByTimeAsync(0)
    run.refused.add('two')
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(run.lamps()).toEqual({ 'ABC-1': 'finished', 'ABC-2': 'working' })
  })

  it('shows the others but calls the read incomplete while it has not been listed since the start', async () => {
    const run = twoFolders()
    run.refused.add('two')
    monitor!.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(run.lamps()).toEqual({ 'ABC-1': 'working' })
    expect(run.listed.at(-1)).toEqual({ ids: ['session-1'], complete: false })
    expect(run.changed).toEqual([false])

    // Listed again with no session: the views stay the same, and the read still has to be told complete.
    run.sessions.delete('two')
    run.refused.clear()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.listed.at(-1)?.complete).toBe(true)
    expect(run.changed).toEqual([false, true])

    // Once every folder has been read, a later refusal takes nothing back.
    run.refused.add('two')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(run.listed.at(-1)?.complete).toBe(true)
  })
})
