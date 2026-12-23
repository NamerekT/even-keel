import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { holdClosing, holdsOf } from '../notify/holds.js'
import { commitAndMerge, ends } from './agent.fixture.js'
import { ACCOUNT, CODEX_ACCOUNT, Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe("a session's question end to end", { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  const resumes = () => run.agent.calls.filter((call) => call.kind === 'resume')

  it('puts the question on the tracker and resumes the same session with the answer of a reply comment', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ ask: 'Keep the old format?' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)

    await run.until(() => run.board.commentsOf('ABC-1').length === 1, 'the question posted on the board')
    expect(run.board.commentsOf('ABC-1')[0]).toContain('Keep the old format?')
    await run.pass(60_000)
    expect(resumes()).toEqual([])

    run.board.reply('ABC-1', '2')
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    const session = launches()[0]!
    expect(resumes()).toEqual([expect.objectContaining({ sessionId: session.sessionId, prompt: expect.stringContaining('No') })])
    expect(launches()).toHaveLength(1)
  })

  it('passes on the file a tracker writes after its reply comment with the reply, not the reply alone (BTN-1020)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ ask: 'Keep the old format?' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.commentsOf('ABC-1').length === 1, 'the question posted on the board')

    const comment = run.board.reply('ABC-1', 'Yes, the log shows why')
    const reads = run.board.commentReads
    await run.until(() => run.board.commentReads > reads, 'the reply read without its file')
    run.board.attach(comment, 'build.log', 'line one\n')
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()).toEqual([expect.objectContaining({ prompt: expect.stringContaining('build.log') })])
    expect(resumes()[0]!.prompt).toContain('Yes, the log shows why')
  })

  it('keeps a question open through a restart and resumes the same session with the answer from the chat', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ ask: 'Keep the old format?' }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the question seen')

    await run.restart()
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the question seen after the restart')
    await run.pass(60_000)
    expect(run.agent.calls.map((call) => call.kind)).toEqual(['launch'])

    const session = run.agent.sessionsOf('ABC-1')[0]!
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session.sessionId, ask: session.ask!.id, answers: { 'Keep the old format?': 'Yes' }, text: '' })
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()).toEqual([expect.objectContaining({ sessionId: session.sessionId, prompt: expect.stringContaining('Yes') })])
    expect(launches()).toHaveLength(1)
  })

  it('keeps the question a Codex session asked through ask_user: posted once, open after a restart, answered into the same session (BTN-2138)', async () => {
    run.codex = true
    run.config.provider = 'codex'
    run.config.accounts = { claude: ACCOUNT, codex: CODEX_ACCOUNT }
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ ask: 'Which parts?', options: ['Server', 'Page', 'Docs'], also: ['Rename the file?'], turnOver: true }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    const view = () => run.service.sessions.find((each) => each.task === 'ABC-1')
    await run.until(() => run.board.commentsOf('ABC-1').length === 1, 'the question posted on the board')
    expect(run.board.commentsOf('ABC-1')[0]).toContain('Which parts?')
    expect(view()).toMatchObject({ lamp: 'waiting', asking: true })

    await run.restart()
    await run.until(() => view()?.ask != null, 'the question seen after the restart')
    await run.pass(3 * 60_000, 10_000)
    expect(run.agent.calls.map((call) => [call.kind, call.provider])).toEqual([['launch', 'codex']])
    expect(run.board.commentsOf('ABC-1')).toHaveLength(1)

    const { sessionId, ask } = view()!
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId, ask: ask!.id, answers: { 'Which parts?': 'Server, Docs', 'Rename the file?': 'To notes.md' }, text: '' })
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()).toEqual([expect.objectContaining({ sessionId, provider: 'codex', prompt: expect.stringMatching(/Which parts\?.*Server, Docs[^]*Rename the file\?.*To notes\.md/) })])
    expect(launches()).toHaveLength(1)
  })

  it('names the question left unanswered when the answer from the chat after a restart gives one of two (BTN-1778)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ ask: 'Keep the old format?', also: ['Rename the file?'] }), commitAndMerge())
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the questions seen')

    await run.restart()
    await run.until(() => run.service.sessions.some((view) => view.ask !== null), 'the questions seen after the restart')
    const session = run.agent.sessionsOf('ABC-1')[0]!
    expect(session.ask!.questions).toHaveLength(2)
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session.sessionId, ask: session.ask!.id, answers: { 'Keep the old format?': 'Yes' }, text: '' })
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(resumes()).toHaveLength(1)
    expect(resumes()[0]!.prompt).toContain('"Keep the old format?"')
    expect(resumes()[0]!.prompt).toContain('- "Rename the file?"')
  })

  it('tells once of each stop of a session that asks in words, and the answer from the chat closes it (BTN-2137)', async () => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', ends({ say: 'Two ways are open. Which one do I take?' }), ends({ say: 'And the name?' }), commitAndMerge())
    const state = () => run.service.getState()
    const told = () => state().eventLog.filter((entry) => entry.notice.code === 'eventLog.waits')
    const closing = (stop: ReturnType<typeof told>[number]) => {
      const { session, at } = stop.notice.params as { session: string; at: string }
      return holdClosing({ kind: 'stop', project: PROJECT_ID, session, at }, holdsOf(state()), new Set())
    }
    const answer = (text: string) =>
      run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: launches()[0]!.sessionId, ask: null, answers: {}, text })
    await run.start()
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.sessions.some((view) => view.lamp === 'waiting'), 'the session at rest')
    await run.pass(60_000)
    expect(told()).toEqual([])

    await run.until(() => told().length === 1, 'the stop in the event log')
    const first = told()[0]!
    expect(first).toMatchObject({ level: 'warning', notice: { params: { task: 'ABC-1', text: 'Two ways are open. Which one do I take?' } } })
    expect(closing(first)).toBeNull()

    await answer('The first one')
    await run.until(() => closing(first) !== null, 'the first stop closed')
    expect(closing(first)).toEqual({ how: 'answered' })
    await run.until(() => told().length === 2, 'the second stop in the event log')
    expect(told().map((entry) => entry.notice.params)).toContainEqual(expect.objectContaining({ text: 'And the name?' }))

    await answer('Any')
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    await run.pass(3 * 60_000, 10_000)
    expect(told()).toHaveLength(2)
    expect(launches()).toHaveLength(1)
    expect(resumes()).toHaveLength(2)
  })

  it('tells of a task unattended mode skipped, not of one skipped by hand, until its session is answered (BTN-2139)', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2')
    // No merge after the answer: the clock may run far ahead before its reply is seen, and a task closed by then is no longer skipped.
    run.agent.script('ABC-1', ends({ say: 'Which one do I take?' }), ends({ say: 'Taken' }))
    run.agent.script('ABC-2', ends({ say: 'And here?' }))
    const state = () => run.service.getState()
    const told = () => state().eventLog.filter((entry) => entry.notice.code === 'eventLog.skipped')
    await run.start()
    await run.post('chain/unattended', { on: true })
    await run.startChain(PROJECT_ID)
    // Unattended mode skips after ten quiet minutes.
    await run.until(() => launches().some((call) => call.task === 'ABC-2'), 'ABC-2 launched after the skip', { step: 5_000, limitMs: 15 * 60_000 })
    await run.until(() => told().length === 1, 'the skip in the event log')
    const first = told()[0]!
    expect(first).toMatchObject({ level: 'warning', notice: { params: { task: 'ABC-1', text: 'Which one do I take?' } } })
    await run.until(() => run.agent.sessionsOf('ABC-2')[0]?.state === 'done', 'the turn of ABC-2 ended')
    await run.post('chain/skip', { project: PROJECT_ID, task: 'ABC-2' })
    await run.pass(60_000)
    expect(told()).toHaveLength(1)

    const { task, session, at } = first.notice.params as { task: string; session: string; at: string }
    const closing = () => holdClosing({ kind: 'skip', project: PROJECT_ID, task, session, at }, holdsOf(state()), new Set([PROJECT_ID]))
    expect(closing()).toBeNull()
    await run.post('session/answer', { project: PROJECT_ID, task: 'ABC-1', sessionId: session, ask: null, answers: {}, text: 'The first one' })
    await run.until(() => closing() !== null, 'the skip closed')
    expect(closing()).toEqual({ how: 'answered' })
  })

  it('keeps the answer to a skipped task while another one runs and gives it to the same session after that (BTN-2187)', async () => {
    run.board.add('ABC-1')
    run.board.add('ABC-2')
    run.agent.script('ABC-1', ends({ say: 'Which one do I take?' }), commitAndMerge('first.txt'))
    run.agent.script('ABC-2', ends({ say: 'And here?' }), commitAndMerge('second.txt'))
    const kept = () => run.service.getState().chain.answers?.[PROJECT_ID]?.['ABC-1']
    const answer = (task: string, text: string) =>
      run.post('session/answer', { project: PROJECT_ID, task, sessionId: run.agent.sessionsOf(task)[0]!.sessionId, ask: null, answers: {}, text })
    await run.start()
    await run.post('chain/unattended', { on: true })
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().some((call) => call.task === 'ABC-2'), 'ABC-2 launched after the skip', { step: 5_000, limitMs: 15 * 60_000 })
    await run.until(() => run.agent.sessionsOf('ABC-2')[0]?.state === 'done', 'the turn of ABC-2 ended')

    await answer('ABC-1', 'The first one')
    expect(kept()).toMatchObject({ text: 'The first one' })
    await run.pass(60_000)
    expect(resumes()).toEqual([])

    await answer('ABC-2', 'Any')
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done')
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done')
    expect(kept()).toBeUndefined()
    expect(resumes().map((call) => call.task)).toEqual(['ABC-2', 'ABC-1'])
    expect(resumes()[1]).toMatchObject({ sessionId: run.agent.sessionsOf('ABC-1')[0]!.sessionId, prompt: expect.stringContaining('The first one') })
    expect(launches().map((call) => call.task)).toEqual(['ABC-1', 'ABC-2'])
  })
})
