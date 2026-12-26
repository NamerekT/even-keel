import { describe, expect, it } from 'vitest'
import { chainMachines } from '../machine/chain-machines.js'
import { systemEntry, type MachineSystems } from '../machine/choice.js'
import { notice, NoticeError, textNotice, type Notice } from '../notice/notice.js'
import { entryNamed } from '../taskmcp/run-machines.js'
import { backlog, setup, task, type SetupOptions } from './dispatcher.fixture.js'
import { emptyChainState, type ChainState } from './dispatcher.js'
import { narrowed } from './machine-change.js'
import type { CurrentTask, PlacingDeps } from './model.js'
import type { HandoffSession } from './relay.js'

const SYSTEMS: MachineSystems = { server: 'linux', pc: 'windows', laptop: 'macos' }
const POOL = Object.entries(SYSTEMS).map(([id, system]) => ({ id, name: `${id}-one`, system }))
const WINDOWS = systemEntry('windows')
const WHY = 'the installer can only be built there'
const AWAY = notice('machine.away', { command: 'finish', task: 'ABC-1' })
const FOLDER = '/work/abc/.claude/worktrees/abc-1'
const refuse = (why: Notice): never => {
  throw new NoticeError(why)
}

const session = (to: string | null, patch: Partial<HandoffSession> = {}): HandoffSession => ({
  sessionId: 'old-session',
  agentId: 'old-sess',
  account: 'global',
  cwd: '/work/abc',
  workdir: FOLDER,
  branch: 'abc-1/task',
  transcript: null,
  lastReplyAt: '2026-09-26T11:50:00.000Z',
  recent: [],
  lastMessage: to === null ? 'What next?' : `CHANGE MACHINE: ${to} — ${WHY}`,
  checkpoint: null,
  ...(to !== null && { changeMachine: { to, why: WHY } }),
  ...patch,
})

const started = (patch: Partial<CurrentTask> = {}): ChainState => ({
  ...emptyChainState(),
  active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: 'old-session', since: '2026-09-26T11:00:00.000Z', ...patch }, paused: false, error: null }],
})

interface World {
  /** The tasks' own machines. */
  own?: Record<string, string[]>
  /** The machines on the link beside the server; `pc` and `laptop` by default. */
  online?: string[]
  components?: Record<string, string[]>
  moved?: string[]
  /** What the task's folder has beyond main; may throw. */
  changes?: () => { ahead: number; files: number }
  state?: ChainState
  options?: SetupOptions
}

/** ABC-1's session on the hub's own Linux `server`, the project's `pc` and `laptop` on the link, through the real `chainMachines`. */
function world({ own = {}, online = ['pc', 'laptop'], components = {}, moved = [], changes = () => ({ ahead: 0, files: 0 }), state = started(), options = {} }: World = {}) {
  const linked = new Set(online)
  const bound: Record<string, string> = { 'ABC-1': 'server' }
  const told: string[] = []
  const looked: string[] = []
  const machines = chainMachines({
    own: () => 'server',
    parallel: () => 1,
    peers: () => [...linked].map((id) => ({ id, capacity: 1 })),
    pool: () => ['server', 'pc', 'laptop'],
    width: () => 1,
    machineOf: (_project, id) => bound[id],
    launched: () => true,
    revoked: () => false,
    connected: (machine) => linked.has(machine),
    agentOf: () => 'claude',
    agents: () => ['claude'],
    pinned: (_project, id) => own[id] ?? components[id],
    systems: () => SYSTEMS,
    bind: (_project, id, machine) => void (bound[id] = machine),
  })
  const placing: PlacingDeps = {
    entryOf: (_project, name) => entryNamed(name, POOL),
    choice: (_project, id) => own[id],
    choose: (_project, id, choice) => void (own[id] = choice),
    systems: () => SYSTEMS,
    moved: (_project, id) => moved.includes(id) || run.journal.some((entry) => entry.reason === 'changeMachine' && entry.task === id),
    told: (_project, id, from, to, why) => void told.push(`${id}: ${from} → ${to.join(', ')}: ${why}`),
  }
  const run = setup({
    state,
    live: { 'ABC-1': 'old-session' },
    machines,
    placing,
    changes: async (_project, workdir) => {
      looked.push(workdir)
      return changes()
    },
    // As the machine's own cleanup: the task's session, folder and binding are gone.
    finish: (id) => {
      delete bound[id]
      delete run.live[id]
      delete run.handoffs[id]
      return { warnings: [], syncError: null }
    },
    ...options,
  })
  const step = async (...tasks: string[]) => {
    run.dispatcher.setTasks('ABC', (tasks.length === 0 ? ['ABC-1', 'ABC-2'] : tasks).map((id) => task(id)))
    await run.dispatcher.idle()
  }
  const current = () => run.dispatcher.state.active[0]?.current
  return { run, own, bound, linked, told, looked, step, current }
}

const lanesOf = ({ run }: ReturnType<typeof world>) => run.dispatcher.state.active.map((chain) => [chain.machine ?? 'server', chain.current?.task ?? null])

/** The session asked and was let be: nothing cleaned up, launched or written to. */
function expectStays(at: ReturnType<typeof world>, code: string) {
  expect(at.current()).toMatchObject({ task: 'ABC-1', sessionId: 'old-session', stays: { why: { code } } })
  expect(at.run.finished).toEqual([])
  expect(at.run.launched).toEqual([])
  expect(at.run.relays).toEqual([])
  expect(at.run.stopped).toEqual([])
  expect(at.run.journal).toEqual([])
  expect(at.told).toEqual([])
}

describe('a session that asks for another machine (BTN-2513)', () => {
  it.each([['a system', 'windows', WINDOWS], ['a machine', 'PC-one', 'pc']])('gives its task to %s, where a new session starts it', async (_what, to, entry) => {
    const at = world()
    at.run.handoffs['ABC-1'] = session(to)
    await at.step()

    expect(at.looked).toEqual([FOLDER])
    expect(at.own['ABC-1']).toEqual([entry])
    expect(at.run.finished).toEqual(['ABC/ABC-1'])
    expect(at.run.launched).toEqual(['ABC/ABC-1'])
    expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
    expect(at.bound).toEqual({ 'ABC-1': 'pc' })
    expect(at.current()).not.toHaveProperty('leaving')
    expect(at.run.journal[0]).toMatchObject({ project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'changeMachine', to: [entry], why: WHY })
    expect(at.told).toEqual([`ABC-1: server → ${entry}: ${WHY}`])
  })

  it('moves it once however many steps pass', async () => {
    const at = world()
    at.run.handoffs['ABC-1'] = session('Windows')
    await at.step()
    await at.step()
    at.run.dispatcher.check()
    await at.run.dispatcher.idle()
    expect(at.run.finished).toHaveLength(1)
    expect(at.run.launched).toEqual(['ABC/ABC-1'])
    expect(at.run.journal.filter((entry) => entry.reason === 'changeMachine')).toHaveLength(1)
  })

  it('leaves though no fitting machine is on the link: it waits, the chain goes on with the next one and the machine takes it once back', async () => {
    const at = world({ online: ['laptop'] })
    at.run.handoffs['ABC-1'] = session('Windows')
    await at.step()
    expect(at.run.finished).toEqual(['ABC/ABC-1'])
    expect(at.run.launched).toEqual(['ABC/ABC-2'])
    expect(lanesOf(at)).toEqual([['server', 'ABC-2']])

    at.linked.add('pc')
    await at.step('ABC-1')
    expect(at.run.launched).toEqual(['ABC/ABC-2', 'ABC/ABC-1'])
    expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
  })

  it('leaves in unattended mode too: it is no question, no skip and no backlog', async () => {
    const state = { ...started(), unattended: true }
    const at = world({ state })
    at.run.handoffs['ABC-1'] = session('Windows')
    await at.step()
    expect(at.run.launched).toEqual(['ABC/ABC-1'])
    expect(at.run.dispatcher.state.skipped['ABC'] ?? []).toEqual([])
    expect(at.run.moves.filter((move) => move.startsWith('skip'))).toEqual([])
  })

  it("overrides its component's machines", async () => {
    const at = world({ components: { 'ABC-1': [systemEntry('linux')] } })
    at.run.handoffs['ABC-1'] = session('Windows')
    await at.step()
    expect(at.own['ABC-1']).toEqual([WINDOWS])
    expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
  })

  it("narrows a person's choice that has the system asked for", async () => {
    const at = world({ own: { 'ABC-1': ['server', WINDOWS] } })
    at.run.handoffs['ABC-1'] = session('Windows')
    await at.step()
    expect(at.own['ABC-1']).toEqual([WINDOWS])
    expect(at.run.finished).toEqual(['ABC/ABC-1'])
  })

  it('leaves once the background command of the ended turn is all that runs', async () => {
    const at = world({ options: { shell: new Set(['ABC-1']) } })
    at.run.handoffs['ABC-1'] = session('Windows')
    await at.step()
    expect(at.run.finished).toEqual(['ABC/ABC-1'])
  })

  it('goes though it waits on a blocker filed meanwhile', async () => {
    const at = world()
    at.run.dispatcher.state.active[0]!.current!.leaving = { to: [WINDOWS] }
    at.run.dispatcher.setTasks('ABC', [task('ABC-2', backlog), task('ABC-1', undefined, 'ABC-2')])
    await at.run.dispatcher.idle()
    expect(at.run.finished).toEqual(['ABC/ABC-1'])
    expect(at.own['ABC-1']).toEqual([WINDOWS])
  })

  describe('stays', () => {
    it.each([['commits', { ahead: 1, files: 0 }], ['files out of a commit', { ahead: 0, files: 2 }]])('with %s in its folder', async (_what, changes) => {
      const at = world({ changes: () => changes })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expectStays(at, 'chain.staysWork')
      expect(at.own).toEqual({})

      await at.step()
      expect(at.looked).toHaveLength(1)
    })

    it('when a person picked other machines for it', async () => {
      const at = world({ own: { 'ABC-1': ['server'] } })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expectStays(at, 'chain.staysChosen')
      expect(at.own['ABC-1']).toEqual(['server'])
    })

    it.each(['Linux', 'server-one'])('when it runs on %s already', async (to) => {
      const at = world()
      at.run.handoffs['ABC-1'] = session(to)
      await at.step()
      expectStays(at, 'chain.staysHere')
    })

    it.each(['Solaris', ''])('when the name "%s" is nothing the hub knows', async (to) => {
      const at = world()
      at.run.handoffs['ABC-1'] = session(to)
      await at.step()
      expectStays(at, 'chain.staysUnknown')
    })

    it('when such a line moved it before', async () => {
      const at = world({ moved: ['ABC-1'] })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expectStays(at, 'chain.staysMoved')
    })

    it('when the new session asks back: the machines are the first line\'s, not a person\'s', async () => {
      const at = world()
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
      at.run.live['ABC-1'] = at.current()!.sessionId!
      at.run.handoffs['ABC-1'] = session('Linux', { sessionId: at.current()!.sessionId!, lastReplyAt: '2026-09-26T12:30:00.000Z' })
      await at.step()
      expect(at.current()).toMatchObject({ stays: { why: { code: 'chain.staysMoved' } } })
      expect(at.run.finished).toHaveLength(1)
    })

    it('not when a stop of the chain cut the first move off: its machines exclude this one already', async () => {
      const at = world({ moved: ['ABC-1'], own: { 'ABC-1': [WINDOWS] } })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
    })

    it('when its folder cannot be checked', async () => {
      const at = world({ changes: () => refuse(textNotice('git is broken')) })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expectStays(at, 'chain.staysUnchecked')
    })

    it.each([['a turn under way', { busy: new Set(['ABC-1']) }], ['no git in the project', { plain: true }]])('without a word on %s', async (_what, options) => {
      const at = world({ options })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(at.current()).toMatchObject({ task: 'ABC-1' })
      expect(at.current()).not.toHaveProperty('stays')
      expect(at.run.finished).toEqual([])
      expect(at.looked).toEqual([])
    })

    it('without a word when the mark is of a session the chain no longer follows', async () => {
      const at = world()
      at.run.handoffs['ABC-1'] = session('Windows', { sessionId: 'other-session' })
      await at.step()
      expect(at.current()).not.toHaveProperty('stays')
      expect(at.run.finished).toEqual([])
    })

    it('forgets the reason once the session is answered', async () => {
      const at = world({ changes: () => ({ ahead: 1, files: 0 }) })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(at.current()).toHaveProperty('stays')
      at.run.handoffs['ABC-1'] = session(null, { lastReplyAt: '2026-09-26T11:58:00.000Z' })
      await at.step()
      expect(at.current()).not.toHaveProperty('stays')
    })

    it("goes by the person's choice made after the refusal, even the second time", async () => {
      const at = world({ moved: ['ABC-1'] })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expectStays(at, 'chain.staysMoved')
      at.own['ABC-1'] = ['laptop']
      await at.step()
      expect(at.own['ABC-1']).toEqual(['laptop'])
      expect(at.run.finished).toEqual(['ABC/ABC-1'])
      expect(lanesOf(at)).toEqual([['laptop', 'ABC-1']])
    })

    it('keeps its work though the person picks another machine', async () => {
      const at = world({ changes: () => ({ ahead: 0, files: 1 }) })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      at.own['ABC-1'] = ['pc']
      await at.step()
      expectStays(at, 'chain.staysWork')
    })
  })

  describe('cut off midway', () => {
    it.each([['before the choice was written', { to: [WINDOWS] }], ['after it', { to: [WINDOWS], chosen: true as const }]])('by a restart %s: the next step sees it through and tells of it once', async (_what, leaving) => {
      const at = world({ state: started({ leaving }), own: 'chosen' in leaving ? { 'ABC-1': [WINDOWS] } : {} })
      await at.step()
      expect(at.own['ABC-1']).toEqual([WINDOWS])
      expect(at.run.finished).toEqual(['ABC/ABC-1'])
      expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
      expect(at.told).toEqual([])
    })

    it("a person's choice made during the move stands", async () => {
      const at = world({ state: started({ leaving: { to: [WINDOWS], chosen: true } }), own: { 'ABC-1': ['laptop'] } })
      await at.step()
      expect(at.own['ABC-1']).toEqual(['laptop'])
      expect(lanesOf(at)).toEqual([['laptop', 'ABC-1']])
    })

    it('by a lost link: the task stays the lane\'s and the cleanup is tried again', async () => {
      let away = true
      const at = world({
        options: {
          finish: (id) => {
            if (away) refuse(AWAY)
            delete at.bound[id]
            delete at.run.live[id]
            delete at.run.handoffs[id]
            return { warnings: [], syncError: null }
          },
        },
      })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(at.current()).toMatchObject({ task: 'ABC-1', leaving: { to: [WINDOWS] } })
      expect(at.run.dispatcher.state.active[0]).toMatchObject({ paused: false })
      expect(at.run.launched).toEqual([])

      away = false
      await at.step()
      expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
      expect(at.told).toHaveLength(1)
    })

    it('by a cleanup that failed: the chain pauses on the task and goes on after Resume', async () => {
      let broken = true
      const at = world({
        options: {
          finish: (id) => {
            if (broken) refuse(textNotice('the folder is held'))
            delete at.bound[id]
            delete at.run.live[id]
            delete at.run.handoffs[id]
            return { warnings: [], syncError: null }
          },
        },
      })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(at.run.dispatcher.state.active[0]).toMatchObject({ paused: true, error: { code: 'chain.machineNotLeft' }, current: { task: 'ABC-1' } })

      broken = false
      at.run.dispatcher.resume('ABC')
      await at.run.dispatcher.idle()
      expect(lanesOf(at)).toEqual([['pc', 'ABC-1']])
    })

    it('by a link lost while the folder is looked at: nothing is decided yet', async () => {
      let away = true
      const at = world({ changes: () => (away ? refuse(AWAY) : { ahead: 0, files: 0 }) })
      at.run.handoffs['ABC-1'] = session('Windows')
      await at.step()
      expect(at.current()).not.toHaveProperty('stays')
      expect(at.run.finished).toEqual([])
      away = false
      await at.step()
      expect(at.run.finished).toEqual(['ABC/ABC-1'])
    })
  })
})

describe('narrowed', () => {
  it.each([
    ['no choice', undefined, WINDOWS, [WINDOWS]],
    ['"any" on purpose', [], WINDOWS, [WINDOWS]],
    ['the entry itself among them', ['server', 'pc'], 'pc', ['pc']],
    ['a machine of a system in the choice', [WINDOWS, 'server'], 'pc', ['pc']],
    ['the named machines of the system asked for', ['server', 'pc'], WINDOWS, ['pc']],
    ['neither', ['server'], WINDOWS, undefined],
  ])('%s', (_what, choice, entry, to) => {
    expect(narrowed(choice, entry, SYSTEMS)).toEqual(to)
  })
})
