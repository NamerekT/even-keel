import { describe, expect, it } from 'vitest'
import { canceled, done, fakeMachines, setup, task, todo, type SetupOptions } from './dispatcher.fixture.js'
import { emptyChainState } from './dispatcher.js'
import type { HandoffSession } from './relay.js'
import type { FinishOutcome } from '../git/types.js'
import { englishOf, fail, notice, textNotice } from '../notice/notice.js'

const kept = notice('cleanup.worktreeKept', { path: 'C:\\abc\\.claude\\worktrees\\abc-1' })

describe('Dispatcher finishing a done task', () => {
  it('cleans up after the current task once it is done, then launches the next', async () => {
    const { dispatcher, launched, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    expect(finished).toEqual([])

    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.active[0]?.closing).toBeUndefined()
  })

  it('waits until the session of the done task is not mid-turn', async () => {
    const busy = new Set<string>()
    const { dispatcher, launched, finished } = setup({ busy })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    busy.add('ABC-1')
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]).toMatchObject({ current: null, closing: 'ABC-1' })

    busy.clear()
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('does not clean up after a done task before the first read of the sessions since the start', async () => {
    const state = { ...emptyChainState(), active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: 'session-1', since: '2026-10-31T07:54:28.000Z' }, paused: false, error: null }] }
    const options: SetupOptions = { state, sessionsRead: false }
    const { dispatcher, launched, finished } = setup(options)
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(launched).toEqual([])

    options.sessionsRead = true
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it("does not clean up after a done task whose machine has not posted its sessions since the hub's start (BTN-1610)", async () => {
    const state = { ...emptyChainState(), active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: 'session-1', since: '2026-10-31T07:54:28.000Z' }, paused: false, error: null }] }
    const unread = new Set(['ABC-1'])
    const { dispatcher, launched, finished } = setup({ state, unread })
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ current: { task: 'ABC-1' } })

    unread.clear()
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it("does not step a lane whose machine moves to the hub's build, and steps it once the machine is back (BTN-1925)", async () => {
    const state = {
      ...emptyChainState(),
      active: [{ project: 'ABC', machine: 'pc', current: { task: 'ABC-1', sessionId: 'session-1', since: '2026-10-31T07:54:28.000Z' }, paused: false, error: null }],
    }
    const updating = new Set(['pc'])
    const { machines } = fakeMachines({ own: 1, pc: 1 }, { held: { 'ABC-1': 'pc' }, updating })
    const { dispatcher, launched, finished } = setup({ state, machines })
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(launched).toEqual([])
    expect(dispatcher.state.active[0]).toMatchObject({ current: { task: 'ABC-1' }, paused: false, error: null })

    updating.clear()
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('cleans up at once after a done task whose session ended its turn with a background command still running', async () => {
    const shell = new Set<string>()
    const { dispatcher, launched, finished } = setup({ shell })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    shell.add('ABC-1')
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('waits for the session of a done task that waits for an answer', async () => {
    const waiting = new Set<string>()
    const { dispatcher, finished } = setup({ waiting })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    waiting.add('ABC-1')
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(dispatcher.state.active[0]?.closing).toBe('ABC-1')
  })

  describe('in the unattended mode', () => {
    const quiet = (lastReplyAt: string): HandoffSession => ({
      sessionId: 'session-1',
      agentId: 'agent-1',
      account: 'global',
      cwd: 'D:/work/abc',
      workdir: 'D:/work/abc/.claude/worktrees/abc-1',
      branch: 'abc-1/task',
      transcript: null,
      lastReplyAt,
      recent: [],
      lastMessage: null,
      checkpoint: null,
    })

    async function closing(lastReplyAt: string) {
      const busy = new Set<string>()
      const context = setup({ busy, unattended: true })
      context.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
      context.dispatcher.start('ABC')
      await context.dispatcher.idle()
      busy.add('ABC-1')
      context.handoffs['ABC-1'] = quiet(lastReplyAt)
      context.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
      await context.dispatcher.idle()
      return context
    }

    it('stops waiting for a done task whose session has been quiet for ten minutes and leaves its cleanup for later', async () => {
      const { dispatcher, launched, finished } = await closing('2026-09-26T11:50:00.000Z')
      expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
      expect(finished).toEqual([])
      expect(dispatcher.state.released).toEqual({ ABC: ['ABC-1'] })
      expect(dispatcher.state.active[0]?.closing).toBeUndefined()
    })

    it('keeps waiting while the session spoke less than ten minutes ago', async () => {
      const { dispatcher, launched } = await closing('2026-09-26T11:51:00.000Z')
      expect(launched).toEqual(['ABC/ABC-1'])
      expect(dispatcher.state.active[0]?.closing).toBe('ABC-1')
    })
  })

  it('does not clean up after a done task that was reopened before its cleanup, and takes it back', async () => {
    const busy = new Set<string>()
    const live: Record<string, string> = {}
    const { dispatcher, launched, finished } = setup({ busy, live })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    busy.add('ABC-1')
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(dispatcher.state.active[0]?.closing).toBe('ABC-1')

    busy.clear()
    live['ABC-1'] = 'session-1'
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual([])
    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active[0]?.closing).toBeUndefined()
    expect(dispatcher.state.active[0]?.current).toMatchObject({ task: 'ABC-1', sessionId: 'session-1' })
  })

  it('leaves a canceled or vanished task alone', async () => {
    const { dispatcher, finished, launched } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', canceled), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-3')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2', 'ABC/ABC-3'])
    expect(finished).toEqual([])
  })

  it('cleans up after the last task before the chain ends', async () => {
    const { dispatcher, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active).toEqual([])
  })

  it('keeps the warnings of a cleanup and goes on', async () => {
    const { dispatcher, launched } = setup({ finish: () => ({ warnings: [kept], syncError: null }) })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.leftovers).toEqual({
      ABC: [{ task: 'ABC-1', at: '2026-09-26T12:00:00.000Z', notice: kept }],
    })

    dispatcher.dismiss('ABC', 'ABC-1')
    expect(dispatcher.state.leftovers).toEqual({})
  })

  it('adds a warning that came after the cleanup to the task’s leftovers (EKR-99)', () => {
    const { dispatcher } = setup()
    dispatcher.leftover('ABC', 'ABC-1', kept)
    expect(dispatcher.state.leftovers).toEqual({ ABC: [{ task: 'ABC-1', at: '2026-09-26T12:00:00.000Z', notice: kept }] })
  })

  it('keeps a failed git sync as a warning and goes on to the next task', async () => {
    const { dispatcher, launched, finished } = setup({ finish: () => ({ warnings: [kept], syncError: textNotice('sync: merge it by hand') }) })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, error: null, current: { task: 'ABC-2' } })
    expect(dispatcher.state.leftovers).toEqual({
      ABC: [
        { task: 'ABC-1', at: '2026-09-26T12:00:00.000Z', notice: kept },
        { task: 'ABC-1', at: '2026-09-26T12:00:00.000Z', notice: notice('cleanup.syncFailed', {}, { cause: textNotice('sync: merge it by hand') }) },
      ],
    })
  })

  describe('a sync of main that could not reach the remote', () => {
    const offline = notice('sync.fetch', { remote: 'github' }, { detail: 'fatal: Failed to connect to github.com port 443 after 21096 ms' })
    const later = (clock: { now: Date }, ms: number) => (clock.now = new Date(clock.now.getTime() + ms))

    async function closeAbc1(options: Parameters<typeof setup>[0]) {
      const fixture = setup({ finish: () => ({ warnings: [], syncError: offline }), ...options })
      fixture.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
      fixture.dispatcher.start('ABC')
      await fixture.dispatcher.idle()
      fixture.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
      await fixture.dispatcher.idle()
      return fixture
    }

    it('is tried again 30 s later while the chain goes on, and leaves no warning once it goes through', async () => {
      const { dispatcher, launched, synced, clock, log } = await closeAbc1({})
      expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
      expect(dispatcher.state.leftovers).toEqual({})
      expect(synced).toEqual([])

      later(clock, 29_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual([])

      later(clock, 1_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual(['ABC'])
      expect(dispatcher.state.leftovers).toEqual({})
      expect(log.filter((line) => line.startsWith('git: sync of ABC after ABC-1'))).toHaveLength(2)
    })

    it('becomes a warning after the third failed try, 2 min after the second', async () => {
      const { dispatcher, synced, clock, log } = await closeAbc1({ sync: () => offline })
      later(clock, 30_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual(['ABC'])
      expect(dispatcher.state.leftovers).toEqual({})

      later(clock, 119_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual(['ABC'])

      later(clock, 1_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual(['ABC', 'ABC'])
      expect(dispatcher.state.leftovers).toEqual({
        ABC: [{ task: 'ABC-1', at: clock.now.toISOString(), notice: notice('cleanup.syncFailed', {}, { cause: offline }) }],
      })

      later(clock, 600_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual(['ABC', 'ABC'])
      expect(log.filter((line) => line.startsWith('git: sync of ABC after ABC-1'))).toHaveLength(3)
    })

    it('becomes a warning at once when the remote refuses on a later try', async () => {
      const refused = notice('sync.push', { remote: 'github', main: 'main' }, { detail: 'remote: Permission denied' })
      const { dispatcher, synced, clock } = await closeAbc1({ sync: () => refused })
      later(clock, 30_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual(['ABC'])
      expect(dispatcher.state.leftovers).toEqual({
        ABC: [{ task: 'ABC-1', at: clock.now.toISOString(), notice: notice('cleanup.syncFailed', {}, { cause: refused }) }],
      })
    })

    describe('on a machine that went off the link during the cleanup (BTN-995)', () => {
      const lost = notice('machine.lockLost', { command: 'port.finish' })

      it('is tried again on that machine once it is back, however long it was away', async () => {
        const { machines, listed } = fakeMachines({ own: 1, pc: 1 })
        const { dispatcher, synced, clock, log } = await closeAbc1({ machines, finish: () => ({ warnings: [], syncError: lost, machine: 'pc' }) })
        delete listed.pc
        later(clock, 3_600_000)
        dispatcher.check()
        await dispatcher.idle()
        expect(synced).toEqual([])
        expect(dispatcher.state.leftovers).toEqual({})

        listed.pc = 1
        dispatcher.check()
        await dispatcher.idle()
        expect(synced).toEqual(['ABC@pc'])
        expect(dispatcher.state.leftovers).toEqual({})
        expect(log.filter((line) => line.startsWith('git: sync of ABC after ABC-1'))).toHaveLength(2)
      })

      it('becomes a warning once the machine is revoked', async () => {
        const gone = new Set<string>()
        const { machines, listed } = fakeMachines({ own: 1, pc: 1 }, { gone })
        const { dispatcher, synced, clock } = await closeAbc1({ machines, finish: () => ({ warnings: [], syncError: lost, machine: 'pc' }) })
        delete listed.pc
        gone.add('pc')
        later(clock, 30_000)
        dispatcher.check()
        await dispatcher.idle()
        expect(synced).toEqual([])
        expect(dispatcher.state.leftovers).toEqual({
          ABC: [{ task: 'ABC-1', at: clock.now.toISOString(), notice: notice('cleanup.syncFailed', {}, { cause: lost }) }],
        })
      })

      it('stays awaited when the cleanup of a task on another machine syncs main', async () => {
        const { machines } = fakeMachines({ own: 1, pc: 1 })
        let outcome: { warnings: never[]; syncError: typeof lost | null; machine: string } = { warnings: [], syncError: lost, machine: 'pc' }
        const { dispatcher, synced, clock } = await closeAbc1({ machines, finish: () => outcome })
        outcome = { warnings: [], syncError: null, machine: 'own' }
        dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2', done)])
        await dispatcher.idle()
        later(clock, 30_000)
        dispatcher.check()
        await dispatcher.idle()
        expect(synced).toEqual(['ABC@pc'])
      })
    })

    it('is not tried again once the cleanup after the next task syncs main', async () => {
      let syncError: typeof offline | null = offline
      const { dispatcher, synced, clock } = await closeAbc1({ finish: () => ({ warnings: [], syncError }) })
      syncError = null
      dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2', done)])
      await dispatcher.idle()

      later(clock, 30_000)
      dispatcher.check()
      await dispatcher.idle()
      expect(synced).toEqual([])
      expect(dispatcher.state.leftovers).toEqual({})
    })
  })

  describe('a branch on the remote that could not be checked for a network failure (BTN-2585)', () => {
    const where = { branch: 'abc-1/x', remote: 'origin' }
    const offline = notice('cleanup.originUnchecked', where, { detail: 'ssh: connect to host github.com port 22: No route to host' })
    const later = (clock: { now: Date }, ms: number) => (clock.now = new Date(clock.now.getTime() + ms))

    async function closeAbc1(options: Parameters<typeof setup>[0] = {}) {
      const fixture = setup({ finish: (id) => ({ warnings: id === 'ABC-1' ? [offline] : [], syncError: null }), ...options })
      fixture.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
      fixture.dispatcher.start('ABC')
      await fixture.dispatcher.idle()
      fixture.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
      await fixture.dispatcher.idle()
      return fixture
    }

    async function after(fixture: Awaited<ReturnType<typeof closeAbc1>>, ms: number) {
      later(fixture.clock, ms)
      fixture.dispatcher.check()
      await fixture.dispatcher.idle()
    }

    it('is tried again 30 s later while the chain goes on, with no warning once it goes through', async () => {
      const fixture = await closeAbc1()
      expect(fixture.launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
      expect(fixture.dispatcher.state.leftovers).toEqual({})

      await after(fixture, 29_000)
      expect(fixture.dropped).toEqual([])
      await after(fixture, 1_000)
      expect(fixture.dropped).toEqual(['ABC abc-1/x origin'])
      expect(fixture.dispatcher.state.leftovers).toEqual({})
      expect(fixture.log.filter((line) => line.startsWith('git: the branch abc-1/x on origin after ABC-1'))).toHaveLength(2)
      await after(fixture, 600_000)
      expect(fixture.dropped).toHaveLength(1)
    })

    it('becomes a warning after the third failed try', async () => {
      const fixture = await closeAbc1({ dropRemote: () => offline })
      await after(fixture, 30_000)
      expect(fixture.dispatcher.state.leftovers).toEqual({})
      await after(fixture, 120_000)
      expect(fixture.dropped).toHaveLength(2)
      expect(fixture.dispatcher.state.leftovers).toEqual({ ABC: [{ task: 'ABC-1', at: fixture.clock.now.toISOString(), notice: offline }] })
      await after(fixture, 600_000)
      expect(fixture.dropped).toHaveLength(2)
    })

    it('is a warning at once when the remote refuses', async () => {
      const refused = notice('cleanup.originKept', where, { detail: 'remote: Permission denied' })
      const fixture = await closeAbc1({ finish: () => ({ warnings: [refused], syncError: null }) })
      expect(fixture.dispatcher.state.leftovers).toEqual({ ABC: [{ task: 'ABC-1', at: fixture.clock.now.toISOString(), notice: refused }] })
      await after(fixture, 30_000)
      expect(fixture.dropped).toEqual([])
    })

    it('stays awaited when the cleanup of the next task comes first', async () => {
      const fixture = await closeAbc1()
      fixture.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2', done)])
      await fixture.dispatcher.idle()
      await after(fixture, 30_000)
      expect(fixture.dropped).toEqual(['ABC abc-1/x origin'])
    })

    it('is tried after a restart', async () => {
      const first = await closeAbc1()
      const state = structuredClone(first.dispatcher.state)
      const second = setup({ state })
      second.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
      await second.dispatcher.idle()
      await after(second, 3_600_000)
      expect(second.dropped).toEqual(['ABC abc-1/x origin'])
    })
  })

  it('picks up an unfinished cleanup after a restart', async () => {
    const state = { ...emptyChainState(), active: [{ project: 'ABC', current: null, paused: false, error: null, closing: 'ABC-1' }] }
    const { dispatcher, finished, launched } = setup({ state })
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('does not clean up after a done task the chain was not running', async () => {
    const { dispatcher, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', done)])
    await dispatcher.idle()
    expect(finished).toEqual([])
  })
})

describe('Dispatcher finishing a task it let go of', () => {
  it('cleans up after a task that left the chain once it is done', async () => {
    const { dispatcher, launched, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-2')])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.released('ABC')).toEqual(['ABC-1'])

    dispatcher.setReleased('ABC', [task('ABC-1')])
    await dispatcher.idle()
    expect(finished).toEqual([])

    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(dispatcher.released('ABC')).toEqual([])
  })

  it('keeps a task released while the tracker was reading the released tasks before it, and cleans up after it once done', async () => {
    const { dispatcher, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-3')])
    await dispatcher.idle()
    expect(dispatcher.released('ABC')).toEqual(['ABC-1', 'ABC-2'])

    // Asked only about ABC-1: ABC-2 went to the backlog while the answer was on its way (BTN-766).
    dispatcher.setReleased('ABC', [task('ABC-1')], ['ABC-1'])
    await dispatcher.idle()
    expect(dispatcher.released('ABC')).toEqual(['ABC-1', 'ABC-2'])

    dispatcher.setReleased('ABC', [task('ABC-1'), task('ABC-2', done)], ['ABC-1', 'ABC-2'])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-2'])
    expect(dispatcher.released('ABC')).toEqual(['ABC-1'])
  })

  it('waits until the session of the released task is not mid-turn', async () => {
    const busy = new Set<string>()
    const { dispatcher, finished } = setup({ busy })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-1')
    await dispatcher.idle()

    busy.add('ABC-1')
    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual([])

    busy.clear()
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
  })

  it("waits for the released task's machine to post its sessions since the hub's start (BTN-1610)", async () => {
    const unread = new Set<string>()
    const { dispatcher, finished } = setup({ unread })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-1')
    await dispatcher.idle()

    unread.add('ABC-1')
    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual([])

    unread.clear()
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
  })

  it("keeps a released done task whose machine is away for its cleanup there, with no warning (BTN-1627)", async () => {
    let away = false
    const finish = (): FinishOutcome => {
      if (away) throw fail('machine.away', { command: 'finish', task: 'ABC-1' })
      return { warnings: [], syncError: null }
    }
    const { dispatcher, finished } = setup({ finish })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-1')
    await dispatcher.idle()

    away = true
    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(dispatcher.released('ABC')).toEqual(['ABC-1'])
    expect(dispatcher.state.leftovers).toEqual({})

    away = false
    dispatcher.check()
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1', 'ABC/ABC-1'])
    expect(dispatcher.released('ABC')).toEqual([])
  })

  it('records a closed task for the reports at once, and again with its lines once its machine is back (BTN-2430)', async () => {
    let away = true
    const lines = { added: 40, removed: 3, testAdded: 12, testRemoved: 0 }
    const finish = (): FinishOutcome => {
      if (away) throw fail('machine.away', { command: 'finish', task: 'ABC-1' })
      return { warnings: [], syncError: null, lines, machine: 'pc' }
    }
    const { dispatcher, recorded } = setup({ finish })
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(recorded).toEqual([{ task: 'ABC-1', outcome: 'away' }])

    away = false
    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(recorded.at(-1)).toMatchObject({ task: 'ABC-1', outcome: { lines, machine: 'pc' } })
  })

  it("cleans up after a released done task of a revoked machine, its sessions never to be read (BTN-1627)", async () => {
    const gone = new Set<string>()
    const { machines } = fakeMachines({ own: 1, pc: 1 }, { held: { 'ABC-1': 'pc' }, gone, width: { ABC: 2 } })
    const unread = new Set<string>()
    const { dispatcher, finished } = setup({ unread, machines })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-1')
    await dispatcher.idle()

    gone.add('pc')
    unread.add('ABC-1')
    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
    expect(dispatcher.released('ABC')).toEqual([])
  })

  it('cleans up after a released done task whose session runs only its background command', async () => {
    const shell = new Set<string>()
    const { dispatcher, finished } = setup({ shell })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-1')
    await dispatcher.idle()

    shell.add('ABC-1')
    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
  })

  it('cleans up after the current task of a stopped chain', async () => {
    const { dispatcher, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.stop('ABC')
    expect(dispatcher.released('ABC')).toEqual(['ABC-1'])

    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(finished).toEqual(['ABC/ABC-1'])
  })

  it('forgets a released task that is canceled or gone from Huly', async () => {
    const { dispatcher, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-1')
    await dispatcher.idle()
    dispatcher.skip('ABC', 'ABC-2')
    await dispatcher.idle()
    expect(dispatcher.released('ABC')).toEqual(['ABC-1', 'ABC-2'])

    dispatcher.setReleased('ABC', [task('ABC-1', canceled)], ['ABC-1', 'ABC-2'])
    await dispatcher.idle()
    expect(dispatcher.released('ABC')).toEqual([])
    expect(dispatcher.state.released).toEqual({})
    expect(finished).toEqual([])
  })

  it('forgets a released task once the chain takes it again', async () => {
    const { dispatcher, launched, finished } = setup()
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()

    dispatcher.setTasks('ABC', [task('ABC-1', todo, 'ABC-2'), task('ABC-2')])
    await dispatcher.idle()
    expect(dispatcher.released('ABC')).toEqual(['ABC-1'])

    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', done)])
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2', 'ABC/ABC-1'])
    expect(finished).toEqual(['ABC/ABC-2'])
    expect(dispatcher.released('ABC')).toEqual([])
  })

  it('keeps the warnings and a failed sync of its cleanup without pausing the chain', async () => {
    const { dispatcher, launched } = setup({ finish: () => ({ warnings: [kept], syncError: textNotice('sync: merge it by hand') }) })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-2')])
    await dispatcher.idle()

    dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await dispatcher.idle()
    expect(dispatcher.state.active[0]).toMatchObject({ paused: false, current: { task: 'ABC-2' } })
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.leftovers).toEqual({
      ABC: [
        { task: 'ABC-1', at: '2026-09-26T12:00:00.000Z', notice: kept },
        { task: 'ABC-1', at: '2026-09-26T12:00:00.000Z', notice: notice('cleanup.syncFailed', {}, { cause: textNotice('sync: merge it by hand') }) },
      ],
    })
  })
})
