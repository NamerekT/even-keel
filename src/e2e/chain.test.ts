import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { lastHandoffNote } from '../chain/handoff-notes.js'
import { readSnapshots } from '../chain/snapshots.js'
import { checkpoint, commitAndMerge, ends, Gate, parked } from './agent.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe('the chain end to end', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  const resumes = () => run.agent.calls.filter((call) => call.kind === 'resume')
  const stops = () => run.agent.calls.filter((call) => call.kind === 'stop').map((call) => call.sessionId)

  it('runs tasks in the order of their blocks, cleaning up after each Done', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    run.board.add('ABC-3', 'ABC-2')
    for (const task of ['ABC-1', 'ABC-2', 'ABC-3']) run.agent.script(task, commitAndMerge(`${task}.txt`))
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.board.status('ABC-3') === 'Done', 'ABC-3 done')
    await run.until(() => !existsSync(run.agent.sessionsOf('ABC-3')[0]!.cwd) && run.git('branch', '--list', 'abc-*') === '', 'the worktree and branch of ABC-3 removed')

    expect(launches().map((call) => call.task)).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
    expect(run.git('log', '--format=%s', 'main').split('\n')).toEqual(expect.arrayContaining(['[ABC-1] Work', '[ABC-2] Work', '[ABC-3] Work']))
    expect(run.git('worktree', 'list').split('\n')).toHaveLength(1)
  })

  it('resumes a session that asked once the user answers from the chat, and it finishes the task', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ ask: 'Keep the old format?' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.agent.sessionsOf('ABC-1')[0]?.ask !== undefined, 'the question asked')
    await run.pass(60_000)
    expect(resumes()).toEqual([])

    const session = run.agent.sessionsOf('ABC-1')[0]!
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session.sessionId, ask: session.ask!.id, answers: { 'Keep the old format?': 'Yes' }, text: '' })

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()).toEqual([expect.objectContaining({ sessionId: session.sessionId, prompt: expect.stringContaining('Yes') })])
    expect(launches()).toHaveLength(1)
  })

  it('waits out a limit and resumes the same session after the reset', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ limit: "You've hit your session limit · resets 9:30am (UTC)" }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.log.some((line) => line.includes('ABC-1') && line.includes('limit')), 'the limit seen')
    await run.until(() => Date.now() >= Date.parse('2026-10-01T09:25:00Z'), 'the clock near the reset', { step: 60_000, limitMs: 30 * 60_000 })
    expect(resumes()).toEqual([])

    await run.until(() => resumes().length === 1, 'the session resumed', { step: 10_000, limitMs: 20 * 60_000 })
    expect(Date.now()).toBeGreaterThanOrEqual(Date.parse('2026-10-01T09:30:00Z'))
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()[0]!.sessionId).toBe(launches()[0]!.sessionId)
    expect(launches()).toHaveLength(1)
  })

  // The reset comes an hour after the last reply, past the 55 minutes the cache counts as warm; the clock gets near it
  // in big steps, which keeps the scenario at ~15 s alone and well inside the timeout next to the rest of the suite.
  it('hands a task over to a new session after a limit that resets once the session cache is cold', { timeout: scaled(120_000) }, async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ limit: "You've hit your session limit · resets 10:00am (UTC)" }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.log.some((line) => line.includes('ABC-1') && line.includes('limit')), 'the limit seen')
    const [first] = launches()

    await run.until(() => Date.now() >= Date.parse('2026-10-01T09:50:00Z'), 'the clock near the reset', { step: 10 * 60_000, limitMs: 60 * 60_000 })
    expect(launches()).toHaveLength(1)
    await run.until(() => launches().length === 2, 'a new session launched', { step: 60_000, limitMs: 30 * 60_000 })
    expect(Date.now()).toBeGreaterThanOrEqual(Date.parse('2026-10-01T10:00:00Z'))
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    const second = launches()[1]!
    expect(resumes()).toEqual([])
    expect(second.cwd).toBe(first!.cwd)
    expect(second.sessionId).not.toBe(first!.sessionId)
    expect(second.prompt).toContain('session limit')
    expect(stops()).toContain(first!.sessionId)
    expect(run.service.launches).toEqual(expect.arrayContaining([expect.objectContaining({ task: 'ABC-1', reason: 'relay', cause: 'limit', previous: first!.sessionId })]))
    expect((await readSnapshots(run.service.db)).map((snapshot) => snapshot.note)).toEqual([null])
  })

  it('hands a task over to a new session in the same folder on a checkpoint, pointing it at the note', async () => {
    run.board.add('ABC-1')
    run.board.tasks.get('ABC-1')!.title = 'Carry this task brief through the hub'
    run.agent.script('ABC-1', checkpoint('.temp/handoff.md', 'Half of it is done.\n'), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    const [first, second] = launches()
    expect(launches()).toHaveLength(2)
    expect(second!.cwd).toBe(first!.cwd)
    expect(second!.sessionId).not.toBe(first!.sessionId)
    expect(second!.prompt).toContain('handoff.md')
    expect(first!.prompt).toContain('Carry this task brief through the hub')
    expect(second!.prompt).toContain('Carry this task brief through the hub')
    expect(run.agent.calls.filter((call) => call.kind === 'stop').map((call) => call.sessionId)).toContain(first!.sessionId)
  })

  it('hands a task over with the note a session gave after an intro, its forgotten mark added by the next turn (BTN-2180)', async () => {
    const note = '# Handoff note\nCompleted the parser.\nNext: npm test.'
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ say: `The parser is committed. I'm checkpointing here.\n\n${note}` }), ends({ say: 'CHECKPOINT:' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1')[0]?.resting === true, 'the note given')
    await run.pass(60_000)
    expect(launches()).toHaveLength(1)
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: launches()[0]!.sessionId, ask: null, answers: {}, text: 'End with the CHECKPOINT: line alone.' })

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(launches()).toHaveLength(2)
    expect(launches()[1]!.prompt).toContain(note)
    expect(launches()[1]!.prompt).not.toContain('checkpointing here')
    expect((await lastHandoffNote(run.service.db, PROJECT_ID, 'ABC-1'))?.note).toBe(note)
    // Tally reads the note from the snapshot (BTN-2549).
    expect((await readSnapshots(run.service.db))[0]).toMatchObject({ note, notePath: null })
  })

  it('hands over past a session that failed before its first answer to what the one before it left', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', checkpoint('.temp/handoff.md', 'Half of it is done.\n'), ends({ fail: 'Invalid API key' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    const failed = () => run.agent.sessionsOf('ABC-1')[1]
    await run.until(() => failed()?.state === 'done', 'the second session failed')
    await run.until(() => run.service.sessions.some((view) => view.sessionId === failed()!.sessionId), 'the failed session seen')

    await run.post('chain/restart', { project: PROJECT_ID, task: 'ABC-1' })

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    const [, second, third] = launches()
    expect(launches()).toHaveLength(3)
    expect(run.agent.calls.filter((call) => call.kind === 'stop').at(-1)?.sessionId).toBe(second!.sessionId)
    expect(third!.cwd).toBe(second!.cwd)
    // The first handoff read the note file and the hub kept it as the first session's note (BTN-1046): its text, not its path.
    expect(third!.prompt).toContain('Handoff note of the previous session')
    expect(third!.prompt).toContain('Half of it is done.')
    expect(third!.prompt).toContain('Invalid API key')
  })

  it('starts a new session in place of one that failed on its launch, once the chain reaches it with another one', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ fail: 'Forbidden: not licensed' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    const failed = () => run.agent.sessionsOf('ABC-1')[0]
    const shown = () => run.service.getState().sessions.find((view) => view.sessionId === failed()!.sessionId)
    await run.until(() => shown()?.apiErrorKind === 'error', 'the failed session seen')
    // On the launch it failed on, the chain waits for the person.
    await run.pass(60_000)
    expect(launches()).toHaveLength(1)

    await run.post('chain/stop', { project: PROJECT_ID })
    await run.post('task/run', { task: 'ABC-1', provider: 'claude', model: 'haiku' })
    await run.until(() => shown()?.relaunch === true, 'the page told a new session is due')
    expect(launches()).toHaveLength(1)
    await run.startChain(PROJECT_ID)

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(launches()).toHaveLength(2)
    expect(launches()[1]).toMatchObject({ task: 'ABC-1', model: 'haiku' })
  })

  it('stops a session the cleanup after Done found mid-turn in the task folder once its turn ends', async () => {
    run.board.add('ABC-1')
    const merge = new Gate()
    const checked = new Gate()
    run.agent.script('ABC-1', parked(merge, commitAndMerge('ABC-1.txt')))
    run.agent.script('hand', parked(checked, ends({ say: 'checked' })))
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'ABC-1 launched')
    const session = launches()[0]!
    const hand = await run.agent.launch({ key: 'script' } as AccountHome, { name: 'hand', cwd: session.cwd, prompt: 'Check the build.' })

    merge.open()
    await run.until(() => stops().includes(session.sessionId), 'the session of ABC-1 stopped')
    await run.pass(60_000)
    expect(stops()).toEqual([session.sessionId])

    checked.open()
    await run.until(() => stops().includes(hand), 'the session left mid-turn stopped')
    expect(stops()).toEqual([session.sessionId, hand])
  })

  it('stops a session whose task went to Done before the monitor listed it, once the monitor lists it (BTN-1880)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    await run.start()
    const listing = new Gate()
    run.agent.listing = listing
    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done before its session is listed')
    const session = launches()[0]!
    await run.until(() => run.git('branch', '--list', 'abc-*') === '', 'the cleanup after Done of ABC-1 run')
    expect(stops()).toEqual([])

    run.agent.listing = null
    listing.open()
    await run.until(() => stops().includes(session.sessionId), 'the session of ABC-1 stopped once listed')
    expect(run.agent.isGone(session.sessionId)).toBe(true)
  })

  it('closes a task that needed no change with the reason as a comment', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    run.agent.script('ABC-1', ends({ noChanges: 'already done in main' }))
    run.agent.script('ABC-2', commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(run.board.commentsOf('ABC-1').join('\n')).toContain('already done in main')
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done')
  })
})
