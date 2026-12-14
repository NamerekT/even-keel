import { describe, expect, it, vi } from 'vitest'
import { notice } from '../notice/notice.js'
import { EVENT_LOG_LIMIT, EventLog, type EventStore } from './log.js'
import type { EventEntry } from './model.js'
import { STOP_QUIET_MS } from './stops.js'
import { GRACE_MS, type EventMemory, type WatchInput } from './watch.js'

const quiet: WatchInput = {
  config: { shared: { ci: { guard: true, kinds: [] } }, projects: {}, feeds: {} },
  chain: { active: [], projects: {}, leftovers: {}, skipped: {} },
  ci: {},
  mainCi: {},
  fixes: {},
  sessions: [],
  tasks: [],
  forwards: {},
  works: {},
  cliVersions: [],
  packages: { gateway: null, projects: {} },
  account: { accounts: [], pool: [] },
  configError: null,
  trackers: [],
}
const running = { ...quiet, chain: { ...quiet.chain, active: [{ project: 'p1', current: null, paused: false, error: null }] } } as WatchInput

function store() {
  const saved: EventEntry[] = []
  const pruned: string[] = []
  const memories: EventMemory[] = []
  const calls: EventStore = { save: (entry) => saved.push(entry), prune: (below) => pruned.push(below), remember: (memory) => memories.push(memory) }
  return { calls, saved, pruned, memories }
}

describe('EventLog', () => {
  it('numbers its entries on from the last one loaded, saves each and says it changed', () => {
    const kept = { id: '7', at: '2026-11-05T09:00:00.000Z', level: 'info' as const, notice: notice('eventLog.settings', {}), place: null }
    const { calls, saved } = store()
    let told = 0
    const log = new EventLog({ entries: [kept], memory: null }, calls, () => new Date('2026-11-05T12:00:00.000Z'), () => told++)
    log.add({ level: 'info', notice: notice('eventLog.launch', { task: 'ABC-1' }), place: null })
    expect(log.entries.map((entry) => entry.id)).toEqual(['7', '8'])
    expect(saved).toEqual([{ id: '8', at: '2026-11-05T12:00:00.000Z', level: 'info', notice: notice('eventLog.launch', { task: 'ABC-1' }), place: null }])
    expect(told).toBe(1)
  })

  it('keeps the newest entries only, and has the store drop the older ones', () => {
    expect(EVENT_LOG_LIMIT).toBe(3000)
    const { calls, pruned } = store()
    const log = new EventLog({ entries: [], memory: null }, calls)
    for (let index = 0; index < EVENT_LOG_LIMIT + 2; index++) log.add({ level: 'info', notice: notice('eventLog.settings', {}), place: null })
    expect(log.entries).toHaveLength(EVENT_LOG_LIMIT)
    expect(log.entries[0]!.id).toBe('3')
    expect(pruned.at(-1)).toBe('3')
  })

  it('writes what changed between looks at the state and remembers it only when it changed', () => {
    const { calls, memories } = store()
    const log = new EventLog({ entries: [], memory: null }, calls)
    log.observe(quiet)
    log.observe(quiet)
    expect(memories).toHaveLength(1)
    log.observe(running)
    expect(log.entries.map((entry) => entry.notice.code)).toEqual(['eventLog.chainStarted'])
    expect(memories).toHaveLength(2)
  })

  it('takes what it remembered before a restart as seen at the start, however long ago it was seen', () => {
    const memory = { seen: { 'conflict|p1|p2': '2026-10-01T00:00:00.000Z' }, chains: {} }
    const hold = notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] })
    const log = new EventLog({ entries: [], memory }, store().calls, () => new Date('2026-11-05T12:00:00.000Z'))
    log.observe({ ...quiet, forwards: { p1: { into: 'p2', behind: 1, hold, held: true } } } as WatchInput)
    expect(log.entries).toEqual([])
  })

  it('gives what it remembered before a restart the grace after the start, and a later return an entry', () => {
    const memory = { seen: { 'conflict|p1|p2': '2026-10-01T00:00:00.000Z' }, chains: {} }
    const hold = notice('forward.conflict', { from: 'p1', into: 'p2', files: ['a.ts'] })
    const held = { ...quiet, forwards: { p1: { into: 'p2', behind: 1, hold, held: true } } } as WatchInput
    const start = Date.parse('2026-11-05T12:00:00.000Z')
    let now = start
    const log = new EventLog({ entries: [], memory }, store().calls, () => new Date(now))
    log.observe(quiet)
    now = start + GRACE_MS - 60_000
    log.observe(held)
    expect(log.entries).toEqual([])
    log.observe(quiet)
    now = start + GRACE_MS + 60_000
    log.observe(quiet)
    log.observe(held)
    expect(log.entries.map((entry) => entry.notice.code)).toEqual(['eventLog.conflict'])
  })

  it('asks for a look when the quiet minutes of a stopped session are over, though nothing else changes (BTN-2137)', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-14T10:00:00.000Z') })
    try {
      const at = new Date().toISOString()
      const session = { task: 'ABC-1', sessionId: 's1', lamp: 'waiting', asking: false, ask: null, waitingFor: null, startupDialog: null, apiError: null, apiErrorKind: null, startedAt: at, lastActivityAt: at, feed: [{ at, kind: 'text', text: 'Which one?' }] }
      const active = [{ project: 'p1', current: { task: 'ABC-1', sessionId: 's1', since: at }, paused: false, error: null }]
      const state = { ...quiet, sessions: [session], chain: { ...quiet.chain, active } } as unknown as WatchInput
      const log: EventLog = new EventLog({ entries: [], memory: null }, store().calls, undefined, () => void looks++)
      let looks = 0
      log.observe(state)
      vi.advanceTimersByTime(STOP_QUIET_MS - 1)
      expect(looks).toBe(0)
      vi.advanceTimersByTime(1)
      expect(looks).toBe(1)
      log.observe(state)
      expect(log.entries.map((entry) => entry.notice.code)).toEqual(['eventLog.waits'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells each entry to its listeners, and leaves out the stop of a chain that ran out of tasks (BTN-123)', () => {
    const log = new EventLog({ entries: [], memory: null }, store().calls)
    const heard: string[] = []
    log.listen((entry) => heard.push(entry.notice.code))
    log.observe(quiet)
    log.observe(running)
    log.add({ level: 'info', notice: notice('eventLog.chainEnded', { project: 'p1' }), place: { view: 'project', project: 'p1' } })
    log.observe(quiet)
    log.observe(running)
    log.observe(quiet)
    expect(heard).toEqual(['eventLog.chainStarted', 'eventLog.chainEnded', 'eventLog.chainStarted', 'eventLog.chainStopped'])
  })

  it('writes a change of the settings against the last ones seen, none for the first', () => {
    const log = new EventLog({ entries: [], memory: null }, store().calls)
    log.settingsSeen({ version: 28, projects: [] })
    log.settingsSeen({ version: 28, parallel: 2, projects: [] })
    expect(log.entries.map((entry) => entry.notice.code)).toEqual(['eventLog.settings'])
  })
})
