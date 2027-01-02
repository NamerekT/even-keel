import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import type { AgentEntry } from './agents.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

const SESSION = 'session-1'
const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }
const entry = (patch: Partial<AgentEntry>): AgentEntry => ({ id: SESSION, sessionId: SESSION, cwd: '/repo', kind: 'bg', name: 'ABC-1', startedAt: Date.now(), state: 'working', status: 'idle', pid: 4242, ...patch })
/** A turn of an agent with no daemon that is over: no process, the session rests. */
const resting = () => entry({ pid: undefined, resting: true })

let agents: AgentEntry[]
/** Holds the next read of the sessions open, with the list as it stood when the read began. */
let slow: Promise<void> | undefined
let fold: TranscriptFold
let monitor: SessionMonitor
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime('2026-01-01T10:00:00Z')
  agents = [entry({})]
  slow = undefined
  fold = new TranscriptFold()
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary: () => fold.summary() }
  const sessions = async () => {
    const read = agents
    await slow
    return read
  }
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions, tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 10,
    contextWindow: () => 250_000, onAgents: () => {}, onChange: () => {}, onError: () => {},
  })
  monitor.start()
})
afterEach(async () => {
  await monitor.stop()
  vi.useRealTimers()
})

const poll = () => vi.advanceTimersByTimeAsync(30)
const turning = () => monitor.holds.turning(SESSION, null)
const resume = () => monitor.holds.during(SESSION, async () => SESSION)

/** A whole turn as Claude Code writes it, begun and ended now. */
function turn(): void {
  const timestamp = new Date().toISOString()
  fold.push(JSON.stringify({ type: 'user', timestamp, message: { role: 'user', content: 'Answer OK' } }))
  fold.push(JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp, durationMs: 1000 }))
}

describe('a resumed turn that ends between two polls (BTN-2870)', () => {
  it('is over once its agent lists the session as resting', async () => {
    await poll()
    await resume()
    agents = [resting()]
    await poll()
    expect(turning()).toBe(false)
  })

  it('is over once the transcript closed a turn begun after the resume', async () => {
    await poll()
    await resume()
    await vi.advanceTimersByTimeAsync(1000)
    turn()
    await poll()
    expect(turning()).toBe(false)
  })

  // The daemon's lag (BTN-307): the session is listed idle and the transcript ends with the turn before the resume.
  it('goes on while nothing shows the turn of the resume', async () => {
    turn()
    await vi.advanceTimersByTimeAsync(1000)
    await resume()
    await poll()
    expect(turning()).toBe(true)
  })

  it('is not read from a list taken before the resume returned', async () => {
    agents = [resting()]
    await poll()
    let read: () => void = () => {}
    slow = new Promise<void>((resolve) => (read = resolve))
    await poll()
    await resume()
    agents = [entry({ status: 'busy' })]
    slow = undefined
    read()
    await vi.advanceTimersByTimeAsync(0)
    expect(turning()).toBe(true)
  })
})
