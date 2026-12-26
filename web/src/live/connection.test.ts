import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { COMMAND_SETTLE_MS, LiveConnection, REST_MS, type EventStream } from './connection.js'
import { FAKE_SHARED } from './fakeConfig.js'

class FakeStream implements EventStream {
  readyState = 0
  closed = false
  private readonly listeners = new Map<string, ((event: MessageEvent) => void)[]>()
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  close(): void {
    this.closed = true
    this.readyState = 2
  }

  open(): void {
    this.readyState = 1
    this.onopen?.()
  }

  emit(type: string, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new MessageEvent(type, { data: JSON.stringify(data) }))
    }
  }

  fail(readyState: 0 | 2): void {
    this.readyState = readyState
    this.onerror?.()
  }
}

function state(startedAt: string): EvenKeelState {
  return {
    startedAt,
    demo: null,
    platform: 'win32',
    projects: [],
    projectKeys: {},
    projectLabels: {},
    taskPrefixes: {},
    branchDrift: {},
    runs: {},
    config: { shared: FAKE_SHARED, profiles: [], projects: {}, trackers: [], feeds: {}, trackerLocked: [] },
    chain: { active: [], parallel: 1, queue: [], projects: {}, skipped: {}, leftovers: {} },
    tasks: [],
    sessions: [],
    limits: null,
    usage: { state: 'ok', reason: null, since: null },
    account: { active: 'global', accounts: [], login: null, loginBlock: null, apps: [], pool: [], missing: [] },
    trackers: [],
    trackerUrls: { default: null, projects: {}, pages: {} },
    ci: {},
    mainCi: {},
    remotes: {},
    sameRepository: {},
    pullReadiness: {},
    launches: [],
    taskSessions: {},
    fixes: {},
    works: {},
    context: { warn: 50, danger: 80 },
    configError: null,
    packages: { gateway: null, packages: [], projects: {}, keys: [], available: [], marketplace: null, imports: {} },
    secrets: { variables: [], sessionsPending: false },
    profiles: { profiles: [], kinds: [] },
    language: null,
    unattended: false,
    trimTools: true,
    showTests: { home: false, stats: false },
    tally: 'local',
    tallyHealth: { state: 'waiting', lastRunAt: null },
    updates: { current: '0.1.0', available: null, toast: false, notes: [], source: 'git', blocked: null, canRestart: true, previous: null, progress: null, result: null },
    cliVersions: [],
    cliChecks: [],
    mailbox: {},
    changelogs: {},
    forwards: {},
    eventLog: [],
  }
}

describe('LiveConnection', () => {
  let streams: FakeStream[]
  let signedOut: ReturnType<typeof vi.fn<() => Promise<boolean>>>
  let showSignIn: ReturnType<typeof vi.fn<() => void>>
  let live: LiveConnection
  let commands: { name: string; body: Record<string, unknown> }[]
  let answer: () => Promise<number | undefined | void>

  const last = () => streams.at(-1)!

  beforeEach(() => {
    vi.useFakeTimers()
    streams = []
    commands = []
    answer = async () => {}
    signedOut = vi.fn(async () => false)
    showSignIn = vi.fn()
    live = new LiveConnection({
      fetchSession: async () => null,
      fetchTranscript: async () => null,
      fetchCheckpoint: async () => null,
      fetchCall: async () => null,
      fetchTools: async () => null,
      fetchCard: async () => null,
      fetchVocabulary: async () => null,
      checkProject: async () => ({ repo: { root: null, current: null, suggested: null, branches: null, notice: null }, entry: null, yields: [], tracker: null, trusted: null, platform: 'win32', user: 'svc', service: true }),
      sendQuery: async () => null,
      sendFile: async (_task, file) => ({ name: file.name, type: file.type, url: '/f' }),
      fetchStats: async () => ({ state: 'off', reason: 'test' }),
      fetchLeaksInventory: async () => { throw new Error('test') },
      fetchLeakFile: async () => { throw new Error('test') },
      sendCommand: (name, body) => {
        commands.push({ name, body })
        return answer()
      },
      signedOut,
      showSignIn,
      openEvents: () => {
        const stream = new FakeStream()
        streams.push(stream)
        return stream
      },
    })
    live.start()
  })

  afterEach(() => {
    live.stop()
    vi.useRealTimers()
  })

  it('starts connecting with no data', () => {
    expect(live.snapshot()).toEqual({ state: null, link: 'connecting' })
    expect(streams).toHaveLength(1)
  })

  it('loads the first state only through the stream', async () => {
    last().emit('state', state('streamed'))
    expect(live.snapshot()).toEqual({ state: state('streamed'), link: 'live' })
  })

  it('asks whether the page is still signed in when the stream fails, without replacing state', async () => {
    last().emit('state', state('before'))
    last().fail(2)
    await vi.advanceTimersByTimeAsync(0)
    expect(signedOut).toHaveBeenCalledOnce()
    expect(showSignIn).not.toHaveBeenCalled()
    expect(live.snapshot()).toEqual({ state: state('before'), link: 'stale' })
  })

  // A revoked device's stream is closed by the service after a 200: the browser reopens it by itself (BTN-1629).
  it('goes to the sign-in screen at once when a stream the browser reopens by itself finds the page signed out', async () => {
    signedOut.mockResolvedValue(true)
    last().emit('state', state('before'))
    last().fail(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(showSignIn).toHaveBeenCalledOnce()
    expect(streams[0]!.closed).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(streams).toHaveLength(1)
  })

  it('asks once while an answer is pending, however many times the stream fails', async () => {
    let reply!: (out: boolean) => void
    signedOut.mockImplementation(() => new Promise((resolve) => { reply = resolve }))
    last().fail(0)
    last().fail(0)
    expect(signedOut).toHaveBeenCalledOnce()
    reply(false)
    await vi.advanceTimersByTimeAsync(0)
    last().fail(0)
    expect(signedOut).toHaveBeenCalledTimes(2)
  })

  it('keeps the reconnecting banner when the check itself fails: a real loss of the link', async () => {
    signedOut.mockRejectedValue(new TypeError('Failed to fetch'))
    last().emit('state', state('before'))
    last().fail(2)
    await vi.advanceTimersByTimeAsync(0)
    expect(showSignIn).not.toHaveBeenCalled()
    expect(live.snapshot().link).toBe('stale')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(streams).toHaveLength(2)
  })

  // Safari brings a page back from the background with its stream still "open" and no error yet (BTN-1629).
  it('checks the sign-in when the page comes back into view, even while the link looks live', async () => {
    signedOut.mockResolvedValue(true)
    last().open()
    last().emit('state', state('before'))
    live.wake()
    await vi.advanceTimersByTimeAsync(0)
    expect(showSignIn).toHaveBeenCalledOnce()
  })

  it('reopens a stale stream at once when the page comes back into view, and stays on the page while signed in', async () => {
    last().emit('state', state('before'))
    last().fail(2)
    await vi.advanceTimersByTimeAsync(0)
    live.wake()
    await vi.advanceTimersByTimeAsync(0)
    expect(streams).toHaveLength(2)
    expect(signedOut).toHaveBeenCalledTimes(2)
    expect(showSignIn).not.toHaveBeenCalled()
  })

  describe('a phone whose page went to the background (BTN-2109)', () => {
    const links: string[] = []

    beforeEach(() => {
      links.length = 0
      last().emit('state', state('before'))
      live.subscribe(() => links.push(live.snapshot().link))
      live.leave()
    })

    /** Time passes with the hub's pings on the open stream. */
    async function pass(ms: number): Promise<void> {
      for (let left = ms; left > 0; left -= 10_000) {
        last().emit('ping', {})
        await vi.advanceTimersByTimeAsync(Math.min(left, 10_000))
      }
    }

    it('keeps the stream through a short absence', async () => {
      await pass(REST_MS - 1)
      live.wake()
      await pass(REST_MS * 2)
      expect(streams).toHaveLength(1)
      expect(last().closed).toBe(false)
    })

    it('closes the stream after a minute and opens nothing until the return', async () => {
      await pass(REST_MS)
      expect(last().closed).toBe(true)
      live.retryNow()
      await vi.advanceTimersByTimeAsync(30 * REST_MS)
      expect(streams).toHaveLength(1)
      expect(links).toEqual([])
    })

    it('opens the stream at once on the return, the last state on the page with no lost link', async () => {
      await pass(REST_MS)
      live.wake()
      expect(streams).toHaveLength(2)
      expect(live.snapshot()).toEqual({ state: state('before'), link: 'live' })
      last().emit('state', state('after'))
      expect(live.snapshot()).toEqual({ state: state('after'), link: 'live' })
      expect(links).toEqual(['live'])
    })

    it('tells of a lost link after the return when the hub does not answer', async () => {
      await pass(REST_MS)
      live.wake()
      last().fail(2)
      expect(live.snapshot().link).toBe('stale')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(streams).toHaveLength(3)
    })

    it('takes a stream that broke or fell silent in the background for a rest, not a lost link', async () => {
      last().fail(0)
      expect(last().closed).toBe(true)
      live.wake()
      expect(streams).toHaveLength(2)
      last().emit('state', state('after'))
      live.leave()
      await vi.advanceTimersByTimeAsync(REST_MS - 1)
      expect(last().closed).toBe(true)
      live.wake()
      expect(streams).toHaveLength(3)
      expect(links).toEqual(['live'])
    })

    // A frozen tab's timers do not run: the return may come before any of them.
    it('opens a new stream after a long absence whose timers never ran', () => {
      vi.setSystemTime(Date.now() + REST_MS)
      live.wake()
      expect(streams[0]!.closed).toBe(true)
      expect(streams).toHaveLength(2)
      expect(links).toEqual([])
    })

    it('has what came by events alone read again once the fresh state is here, after a rest only', async () => {
      const machines = vi.fn()
      const devices = vi.fn()
      live.onMachines(machines)
      live.onDevices(devices)
      const reports = vi.fn()
      live.onReports(reports)
      last().emit('reports', { projects: ['p-1'] })
      expect(reports).toHaveBeenCalledOnce()
      await pass(REST_MS)
      live.wake()
      expect(machines).not.toHaveBeenCalled()
      last().emit('state', state('after'))
      expect(machines).toHaveBeenCalledOnce()
      expect(devices).toHaveBeenCalledOnce()
      expect(reports).toHaveBeenCalledTimes(2)
      last().emit('state', state('later'))
      expect(machines).toHaveBeenCalledOnce()
    })

    it('does not hold a command on a closed stream', async () => {
      answer = async () => 3
      let done = false
      void live.command('start').then(() => (done = true))
      await vi.advanceTimersByTimeAsync(0)
      expect(done).toBe(false)
      last().fail(2)
      await vi.advanceTimersByTimeAsync(0)
      expect(done).toBe(true)
      await live.command('start')
    })

    it('still asks the sign-in on the return', async () => {
      signedOut.mockResolvedValue(true)
      await pass(REST_MS)
      live.wake()
      await vi.advanceTimersByTimeAsync(0)
      expect(showSignIn).toHaveBeenCalledOnce()
    })
  })

  it('holds the reason a service that started nothing sends, without going stale on its silence', async () => {
    const reason = { code: 'storage.newer', params: { file: 'chain.json', version: 3, known: 2 } }
    last().open()
    last().emit('blocked', reason)
    expect(live.snapshot()).toEqual({ state: null, link: 'live', blocked: reason })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(live.snapshot().link).toBe('live')
  })

  it('stays connecting while the first stream frame is missing', async () => {
    await vi.advanceTimersByTimeAsync(0)
    expect(signedOut).not.toHaveBeenCalled()
    expect(live.snapshot()).toEqual({ state: null, link: 'connecting' })
  })

  it('clears the blocked reason when the recovered service sends its state', async () => {
    last().open()
    last().emit('blocked', { code: 'storage.held', params: { file: 'state/even-keel', pid: 123 } })
    last().fail(0)
    await vi.advanceTimersByTimeAsync(1_000)
    last().open()
    last().emit('state', state('recovered'))
    expect(live.snapshot()).toEqual({ state: state('recovered'), link: 'live' })
  })

  it('notifies subscribers on every change and stops after unsubscribe', () => {
    const seen: string[] = []
    const unsubscribe = live.subscribe(() => seen.push(live.snapshot().link))
    last().emit('state', state('a'))
    last().fail(0)
    unsubscribe()
    last().emit('state', state('b'))
    expect(seen).toEqual(['live', 'stale'])
  })

  it('marks the data stale while the browser retries by itself, and live again once it is back', () => {
    last().emit('state', state('before'))
    last().fail(0)
    expect(live.snapshot()).toEqual({ state: state('before'), link: 'stale' })

    vi.advanceTimersByTime(30_000)
    expect(streams).toHaveLength(1)

    last().emit('state', state('after'))
    expect(live.snapshot()).toEqual({ state: state('after'), link: 'live' })
  })

  it('reopens a closed stream with a growing pause and resets it after success', () => {
    last().fail(2)
    expect(live.snapshot().link).toBe('stale')

    vi.advanceTimersByTime(999)
    expect(streams).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(streams).toHaveLength(2)

    last().fail(2)
    vi.advanceTimersByTime(1_999)
    expect(streams).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(streams).toHaveLength(3)

    last().emit('state', state('back'))
    last().fail(2)
    vi.advanceTimersByTime(1_000)
    expect(streams).toHaveLength(4)
  })

  it('caps the pause between attempts', () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      last().fail(2)
      vi.advanceTimersByTime(10_000)
    }
    expect(streams).toHaveLength(11)
  })

  it('drops a silent stream and opens a new one', () => {
    last().open()
    last().emit('state', state('a'))
    vi.advanceTimersByTime(30_000)
    last().emit('ping', { at: 'now' })
    vi.advanceTimersByTime(44_999)
    expect(live.snapshot().link).toBe('live')
    expect(streams).toHaveLength(1)

    vi.advanceTimersByTime(1)
    expect(live.snapshot().link).toBe('stale')
    expect(streams[0]!.closed).toBe(true)
    expect(streams).toHaveLength(2)
  })

  it('retries at once on demand when stale, and does nothing when live', () => {
    last().emit('state', state('a'))
    live.retryNow()
    expect(streams).toHaveLength(1)

    last().fail(2)
    live.retryNow()
    expect(streams).toHaveLength(2)
    expect(streams[0]!.closed).toBe(true)
    vi.advanceTimersByTime(1_000)
    expect(streams).toHaveLength(2)
  })

  it('ignores late events from a stream it has already replaced', () => {
    const old = last()
    old.fail(2)
    vi.advanceTimersByTime(1_000)
    last().emit('state', state('new'))

    old.emit('state', state('old'))
    old.fail(2)
    expect(live.snapshot()).toEqual({ state: state('new'), link: 'live' })
    vi.advanceTimersByTime(10_000)
    expect(streams).toHaveLength(2)
  })

  it('acknowledges a command without replacing state before the stream patch', async () => {
    last().emit('state', state('before'))
    await live.command('start', { project: 'ABC' })
    expect(commands).toEqual([{ name: 'start', body: { project: 'ABC' } }])
    expect(live.snapshot()).toEqual({ state: state('before'), link: 'live' })
  })

  it('lays a patch over the last state the stream sent, not over a command answer', async () => {
    last().emit('state', state('before'))
    await live.command('start', { project: 'ABC' })
    last().emit('statePatch', { parts: { unattended: true } })
    expect(live.snapshot()).toEqual({ state: { ...state('before'), unattended: true }, link: 'live' })
  })

  it('ignores a patch before the stream sent a whole state', async () => {
    last().emit('statePatch', { parts: { unattended: true } })
    expect(live.snapshot().state).toBeNull()
  })

  it('passes a failed command on to the caller and keeps the state', async () => {
    last().emit('state', state('before'))
    answer = () => Promise.reject(new Error('ABC is not a configured project'))
    await expect(live.command('start', { project: 'ABC' })).rejects.toThrow('not a configured project')
    expect(live.snapshot().state).toEqual(state('before'))
  })

  it('keeps a newer stream frame when an older command finishes later', async () => {
    let finish!: () => void
    answer = () => new Promise<void>((resolve) => { finish = resolve })
    last().emit('state', state('before'))
    const pending = live.command('start', { project: 'ABC' })
    last().emit('statePatch', { parts: { unattended: true } })
    finish()
    await pending
    expect(live.snapshot().state).toEqual({ ...state('before'), unattended: true })
  })

  describe('a command that names the state build serving it (BTN-2066)', () => {
    const watch = (promise: Promise<void>) => {
      const seen = { done: false }
      void promise.then(() => { seen.done = true })
      return seen
    }

    it('finishes only once the stream says a build up to its number went out', async () => {
      last().emit('state', state('before'))
      answer = async () => 3
      const seen = watch(live.command('start', { project: 'ABC' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(false)
      last().emit('stateBuilt', { call: 2 })
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(false)
      last().emit('stateBuilt', { call: 4 })
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(true)
    })

    it('finishes at once when the build mark came before the answer', async () => {
      last().emit('state', state('before'))
      answer = async () => {
        last().emit('stateBuilt', { call: 3 })
        return 3
      }
      await live.command('start', { project: 'ABC' })
    })

    it('lets go after the limit when no mark comes', async () => {
      last().emit('state', state('before'))
      answer = async () => 3
      const seen = watch(live.command('start', { project: 'ABC' }))
      await vi.advanceTimersByTimeAsync(COMMAND_SETTLE_MS - 1)
      expect(seen.done).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(seen.done).toBe(true)
    })

    it('does not wait while the link is not live', async () => {
      answer = async () => 3
      await live.command('start', { project: 'ABC' })
    })

    it('lets go on a whole state', async () => {
      last().emit('state', state('before'))
      answer = async () => 2
      const seen = watch(live.command('start', { project: 'ABC' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(false)
      last().emit('state', state('after'))
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(true)
    })

    it('counts a new stream from the start: a restarted service numbers its builds anew', async () => {
      last().emit('state', state('before'))
      last().emit('stateBuilt', { call: 50 })
      last().fail(2)
      vi.advanceTimersByTime(1_000)
      last().emit('state', state('restarted'))
      answer = async () => 2
      const seen = watch(live.command('start', { project: 'ABC' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(false)
      last().emit('stateBuilt', { call: 2 })
      await vi.advanceTimersByTimeAsync(0)
      expect(seen.done).toBe(true)
    })
  })

  it('replaces the patch base with a complete frame after reconnecting', async () => {
    last().emit('state', state('old'))
    last().fail(2)
    live.retryNow()
    last().emit('statePatch', { parts: { unattended: true } })
    expect(live.snapshot().state).toEqual(state('old'))
    last().emit('state', state('restarted'))
    last().emit('statePatch', { parts: { trimTools: false } })
    expect(live.snapshot().state).toEqual({ ...state('restarted'), trimTools: false })
  })

  it('closes the stream and fires no timers after stop', () => {
    last().fail(2)
    live.stop()
    vi.advanceTimersByTime(60_000)
    expect(streams).toHaveLength(1)
    expect(streams[0]!.closed).toBe(true)
  })

  it('tells the listeners of a session that its transcript changed, and no one else', () => {
    const calls: string[] = []
    const off = live.onTranscript('s-1', () => calls.push('first'))
    live.onTranscript('s-1', () => calls.push('second'))
    live.onTranscript('s-2', () => calls.push('other'))

    last().emit('transcript', { sessionId: 's-1' })
    off()
    last().emit('transcript', { sessionId: 's-1' })

    expect(calls).toEqual(['first', 'second', 'second'])
  })

  it('tells the listeners of the machines that one joined, connected or went away', () => {
    let calls = 0
    const off = live.onMachines(() => calls++)
    last().emit('machines', { changedAt: 1 })
    off()
    last().emit('machines', { changedAt: 2 })
    expect(calls).toBe(1)
  })
})
