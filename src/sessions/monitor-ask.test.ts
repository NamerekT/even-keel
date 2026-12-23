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

async function viewOf(runsOn: 'claude' | 'codex', entry: Partial<AgentEntry>, asked: () => Ask | null = () => ASK) {
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: runsOn }
  const summary = () => ({ ...new TranscriptFold().summary(), asking: asked() !== null, ask: asked() })
  const tail: SessionTail = { path: undefined, follow: () => {}, read: async () => {}, summary }
  const agent: AgentEntry = { sessionId: 'session-1', cwd: '/repo', kind: 'background', name: 'ABC-1', startedAt: Date.now(), ...entry }
  monitor = new SessionMonitor({
    homes: () => [home], agentOf: () => ({ sessions: async () => [{ ...agent, ...entry }], tail: () => tail }),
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

/** The registry keeps the old turn's record, stopped, until the resume returns, while the new turn already writes the transcript. */
it('keeps a question of the turn a resume brings up back until the session is seen again (BTN-2355)', async () => {
  const entry: Partial<AgentEntry> = { state: 'stopped' }
  let ask: Ask | null = { ...ASK, id: 'c0' }
  expect(await viewOf('codex', entry, () => ask)).toMatchObject({ ask: { id: 'c0' } })
  let finish: (id: string) => void = () => {}
  const resumed = monitor!.holds.during('session-1', () => new Promise<string>((resolve) => (finish = resolve)), 'c0')
  // The question the prompt answers stays until the prompt is in the transcript.
  await vi.advanceTimersByTimeAsync(30)
  expect(monitor!.views()[0]).toMatchObject({ ask: { id: 'c0' } })
  ask = ASK
  await vi.advanceTimersByTimeAsync(30)
  expect(monitor!.views()[0]).toMatchObject({ asking: false, ask: null, lamp: 'working' })
  finish('session-1')
  await resumed
  // The resume is back, the entry still the one read before it.
  expect(monitor!.views()[0]).toMatchObject({ asking: false, ask: null })
  Object.assign(entry, RESTING)
  await vi.advanceTimersByTimeAsync(30)
  expect(monitor!.views()[0]).toMatchObject({ asking: true, ask: ASK, lamp: 'waiting' })
})

it('shows the question again when the resume that was to answer it failed', async () => {
  await viewOf('codex', { state: 'stopped' })
  await monitor!.holds.during('session-1', () => Promise.reject(new Error('no process')), 'c0').catch(() => {})
  await vi.advanceTimersByTimeAsync(30)
  expect(monitor!.views()[0]).toMatchObject({ asking: true, ask: ASK })
})

it("shows Claude's own question at once: its turn waits inside the call", async () => {
  expect(await viewOf('claude', BUSY)).toMatchObject({ asking: true, ask: ASK })
})
