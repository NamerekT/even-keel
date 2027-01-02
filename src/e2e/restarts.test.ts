import { chmodSync, existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commitAndMerge, Gate, lingers, parked } from './agent.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'
import { CUT_OFF_REPLY } from '../sessions/cutoff.js'

describe('the chain through a restart end to end', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  const resumes = () => run.agent.calls.filter((call) => call.kind === 'resume')
  const chainOf = (project: string) => run.service.dispatcher.state.active.find((each) => each.project === project)
  const stops = () => run.agent.calls.filter((call) => call.kind === 'stop').map((call) => call.sessionId)
  const lampOf = (sessionId: string) => run.service.sessions.find((view) => view.sessionId === sessionId)?.lamp

  it('closes a task merged while the service was down and goes on to the next one', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    const gate = new Gate()
    run.agent.script('ABC-1', parked(gate, commitAndMerge('ABC-1.txt')))
    run.agent.script('ABC-2', commitAndMerge('ABC-2.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')
    const session = launches()[0]!

    await run.restart(async () => {
      gate.open()
      await gate.passed
      await run.agent.settled()
      expect(run.git('log', '--format=%s', 'main')).toContain('[ABC-1] Work')
      expect(run.board.status('ABC-1')).not.toBe('Done')
    })

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    await run.until(() => !existsSync(session.cwd) && !run.git('branch', '--list', 'abc-1*').includes('abc-1'), 'the worktree and branch of ABC-1 removed')
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done')
    expect(launches().map((call) => call.task)).toEqual(['ABC-1', 'ABC-2'])
    expect(resumes()).toEqual([])
  })

  it('keeps its chain through a restart and leaves the working session alone', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    const gate = new Gate()
    run.agent.script('ABC-1', parked(gate, commitAndMerge('ABC-1.txt')))
    run.agent.script('ABC-2', commitAndMerge('ABC-2.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')

    await run.restart()
    await run.pass(60_000)
    expect(run.agent.calls.map((call) => call.kind)).toEqual(['launch'])

    gate.open()
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done')
    expect(launches().map((call) => call.task)).toEqual(['ABC-1', 'ABC-2'])
    expect(resumes()).toEqual([])
  })

  it('takes a Start pressed before the accounts are read and goes on once they are', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    await run.start()
    const accounts = new Gate()
    await run.restart(() => (run.agent.signIns = accounts))

    await run.post('chain/start', { project: PROJECT_ID })
    await run.pass(10_000)
    expect(chainOf(PROJECT_ID)).toMatchObject({ paused: true, error: { code: 'account.reading' } })
    expect(launches()).toEqual([])

    accounts.open()
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
  })

  it('does not pause a working chain while the accounts are still being read after a restart', async () => {
    run.board.add('ABC-1')
    const gate = new Gate()
    run.agent.script('ABC-1', parked(gate, commitAndMerge('ABC-1.txt')))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')

    const accounts = new Gate()
    await run.restart(() => (run.agent.signIns = accounts))
    await run.pass(60_000)
    expect(chainOf(PROJECT_ID)).toMatchObject({ paused: false, error: null })

    accounts.open()
    gate.open()
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
  })

  it('stops the session of a task done before the first read of the sessions after a restart, then removes its folder', async () => {
    run.board.add('ABC-1')
    const gate = new Gate()
    run.agent.script('ABC-1', parked(gate, commitAndMerge('ABC-1.txt')))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')
    const session = launches()[0]!

    const listing = new Gate()
    await run.restart(() => (run.agent.listing = listing))
    gate.open()
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    await run.pass(60_000)
    expect(existsSync(session.cwd)).toBe(true)

    run.agent.listing = null
    listing.open()
    await run.until(() => !existsSync(session.cwd), 'the worktree of ABC-1 removed')
    expect(run.agent.calls.filter((call) => call.kind === 'stop').map((call) => call.sessionId)).toEqual([session.sessionId])
    expect(run.service.dispatcher.state.leftovers).toEqual({})
  })

  it('stops the session of a task done right after a restart only once its turn ends, then removes its folder', async () => {
    run.board.add('ABC-1')
    const restarted = new Gate()
    const checked = new Gate()
    run.agent.script('ABC-1', parked(restarted, lingers(commitAndMerge('ABC-1.txt'), checked)))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')
    const session = launches()[0]!

    await run.restart()
    restarted.open()
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    await run.pass(60_000)
    expect(stops()).toEqual([])
    expect(existsSync(session.cwd)).toBe(true)

    checked.open()
    await run.until(() => !existsSync(session.cwd), 'the worktree of ABC-1 removed')
    expect(stops()).toEqual([session.sessionId])
    await run.until(() => lampOf(session.sessionId) === 'finished', 'the session of ABC-1 finished')
    expect(run.service.dispatcher.state.leftovers).toEqual({})
  })

  it('asked to stop before the first read of the sessions after a restart, waits out the turn (BTN-1610)', async () => {
    run.board.add('ABC-1')
    const gate = new Gate()
    run.agent.script('ABC-1', async (turn) => {
      turn.show({ text: 'Working', context: 120_000 })
      await turn.park(gate)
      return { say: 'Stopped here' }
    })
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')
    const { sessionId } = launches()[0]!
    const lane = () => run.service.dispatcher.state.active.find((chain) => chain.project === PROJECT_ID)

    // The halt's `vi.clearAllTimers` rewinds the fake clock to the start; set two minutes on, the session is no fresh launch.
    const downAt = Date.now()
    const listing = new Gate()
    await run.restart(() => {
      run.agent.listing = listing
      vi.setSystemTime(downAt + 2 * 60_000)
    })
    await run.post('chain/stopAfter', { project: PROJECT_ID, on: true })
    await run.pass(60_000)
    expect(run.service.machineLink.port.sessionsRead()).toBe(false)
    expect(lane()).toMatchObject({ current: { task: 'ABC-1', sessionId }, stopAfter: true })

    run.agent.listing = null
    listing.open()
    await run.until(() => run.service.machineLink.port.sessionsRead(), 'the sessions read')
    await run.pass(30_000)
    expect(lane()).toMatchObject({ current: { task: 'ABC-1', sessionId }, stopAfter: true })

    gate.open()
    await run.until(() => lane() === undefined, 'the lane stopped after the turn')
    expect(run.service.dispatcher.state.released[PROJECT_ID]).toEqual(['ABC-1'])
    expect(stops()).toEqual([])
  })

  // A read-only parent stands in for a process holding the folder; Windows ignores the mode.
  it.skipIf(process.platform === 'win32')('removes a worktree folder a cleanup after Done left held once a restart lets it go (BTN-925)', async () => {
    run.board.add('ABC-1')
    let worktrees = ''
    run.agent.script('ABC-1', async (turn) => {
      const merged = await commitAndMerge('ABC-1.txt')(turn)
      worktrees = dirname(turn.cwd)
      chmodSync(worktrees, 0o555)
      return merged
    })
    await run.start()
    await run.startChain(PROJECT_ID)
    try {
      await run.until(() => run.log.some((line) => line.includes('of ABC-1 is held, it will be tried again')), 'the folder of ABC-1 left held')
      const { cwd } = launches()[0]!
      expect(existsSync(cwd)).toBe(true)

      await run.restart(() => chmodSync(worktrees, 0o755))
      await run.until(() => !existsSync(cwd), 'the held folder of ABC-1 removed after the restart')
      expect(run.service.dispatcher.state.leftovers).toEqual({})
    } finally {
      if (worktrees !== '') chmodSync(worktrees, 0o755)
    }
  })

  it('shows a turn the restart killed as cut off, touches it not, and goes on from the chat (BTN-1966)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', parked(new Gate(), commitAndMerge('lost.txt')), commitAndMerge('ABC-1.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')
    const { sessionId } = launches()[0]!
    await run.until(() => lampOf(sessionId) === 'working', 'ABC-1 at work')

    await run.restart(() => run.agent.dies(sessionId))
    const view = () => run.service.sessions.find((each) => each.sessionId === sessionId)
    await run.until(() => view()?.cutOff === true, 'the cut off turn seen after the restart')
    expect(view()?.lamp).toBe('waiting')
    await run.pass(10 * 60_000)
    expect(run.agent.calls.map((call) => call.kind)).toEqual(['launch'])
    expect(view()?.cutOff).toBe(true)

    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId, ask: null, answers: {}, text: CUT_OFF_REPLY })
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()).toEqual([expect.objectContaining({ sessionId, prompt: expect.stringContaining(CUT_OFF_REPLY) })])
    expect(launches()).toHaveLength(1)
  })

  // A copy left running past the stop had its folder removed under the thread's native copy, which aborted the process.
  it('ends the copy of the state database under way before the service is down, and sweeps the attachments at the next start', async () => {
    await run.start()
    const backups = run.service.backups
    backups.copyNow()
    expect(backups.view().running).toBe(true)

    const orphan = join(run.service.attachmentsDir, 'a'.repeat(64))
    await run.restart(() => {
      mkdirSync(dirname(orphan), { recursive: true })
      writeFileSync(orphan, 'orphan')
      utimesSync(orphan, new Date('2026-09-01T00:00:00Z'), new Date('2026-09-01T00:00:00Z'))
    })
    expect(backups.view().running).toBe(false)
    // An attachment's bytes no task points at go with the sweep at the start, long before the hourly one.
    await run.until(() => !existsSync(orphan), 'the orphan swept at the start', { limitMs: 60_000 })
  })

  describe('with "Continue a broken-off turn" on (BTN-1970)', () => {
    /** ABC-1's first turn dies with the service; its second commits and merges. */
    const cutOff = async (): Promise<string> => {
      run.project.continueCutOff = true
      run.board.add('ABC-1')
      run.agent.script('ABC-1', parked(new Gate(), commitAndMerge('lost.txt')), commitAndMerge('ABC-1.txt'))
      await run.start()
      await run.startChain(PROJECT_ID)
      await run.until(() => launches().length === 1, 'ABC-1 launched')
      const { sessionId } = launches()[0]!
      await run.until(() => lampOf(sessionId) === 'working', 'ABC-1 at work')
      await run.restart(() => run.agent.dies(sessionId))
      await run.until(() => run.service.sessions.find((each) => each.sessionId === sessionId)?.cutOff === true, 'the cut off turn seen after the restart')
      return sessionId
    }

    it('continues the turn three minutes after it was seen cut off', async () => {
      const sessionId = await cutOff()
      await run.pass(2 * 60_000)
      expect(resumes()).toEqual([])

      await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
      expect(resumes()).toEqual([expect.objectContaining({ sessionId, prompt: expect.stringContaining(CUT_OFF_REPLY) })])
      expect(launches()).toHaveLength(1)
    })

    it('sends nothing once the user answered first', async () => {
      const sessionId = await cutOff()
      await run.pass(60_000)
      await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId, ask: null, answers: {}, text: 'Go on.' })
      await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
      await run.pass(10 * 60_000)
      expect(resumes()).toEqual([expect.objectContaining({ sessionId, prompt: expect.stringContaining('Go on.') })])
    })
  })
})
