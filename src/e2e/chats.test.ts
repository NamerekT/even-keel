import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { commitAndMerge, Gate, parked, type Turn } from './agent.fixture.js'
import { exampleInstalls, installExample, keyedServer, updateExample } from './keyed-server.fixture.js'
import { ACCOUNT, Harness, PROJECT_ID } from './service.fixture.js'
import type { TurnContext } from '../agent/scripted.js'
import type { ChatCard } from '../chats/model.js'
import { CHAT_CUT_OFF_REPLY } from '../sessions/cutoff.js'
import { scaled } from '../../test/slow-runner.js'

const HOUR = 60 * 60 * 1000

describe('idle project chats end to end', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const callsOf = (id: string, kind: 'launch' | 'resume' | 'stop') => run.agent.calls.filter((call) => call.task === id && call.kind === kind)
  const create = () => run.answer<ChatCard>('chats/create', { project: PROJECT_ID, account: ACCOUNT })
  const send = (id: string, text: string) => run.answer<ChatCard>('chats/send', { id, text })
  const list = async () => (await run.answer<{ chats: ChatCard[] }>('chats/list', { project: PROJECT_ID })).chats
  const stateOf = async (id: string) => (await list()).find((chat) => chat.id === id)?.state
  /** A turn that writes a cache of an hour, as Claude's on a subscription does, and answers `say`. */
  const answered = (say: string): Turn => async (turn) => {
    turn.cache('1h')
    return { say }
  }
  /** Sends `text` to a fresh chat scripted with `turns` and waits for its answer. */
  const chatted = async (text: string, ...turns: Turn[]): Promise<string> => {
    const card = await create()
    run.agent.script(card.id, ...turns)
    await send(card.id, text)
    await run.until(() => callsOf(card.id, 'launch').length === 1, `the session of ${card.id} launched`)
    return card.id
  }

  it('stops the session of a chat whose cache went cold, keeps the chat and resumes the session with the next message', async () => {
    await run.start()
    const id = await chatted('What is in the backlog?', answered('Three tasks.'), answered('The first one.'))
    await run.until(() => run.service.sessions.some((view) => view.task === id && view.lamp !== 'finished'), 'the chat session seen')
    await run.pass(30 * 60 * 1000, 60_000)
    expect(callsOf(id, 'stop')).toEqual([])

    await run.until(() => callsOf(id, 'stop').length === 1, 'the cold chat session stopped', { step: 60_000, limitMs: HOUR })
    expect((await list()).map((chat) => chat.id)).toEqual([id])

    const sessionId = callsOf(id, 'launch')[0]!.sessionId
    await send(id, 'Which one goes first?')
    await run.until(() => callsOf(id, 'resume').length === 1, 'the chat session resumed')
    expect(callsOf(id, 'resume')[0]).toEqual(expect.objectContaining({ sessionId, prompt: expect.stringContaining('Which one goes first?') }))
    expect(callsOf(id, 'launch')).toHaveLength(1)
  })

  it('answers the first message as starting while the machine has not reported the new session yet, not cold (BTN-1338)', async () => {
    await run.start()
    const card = await create()
    run.agent.script(card.id, answered('Three tasks.'))
    const sent = await send(card.id, 'What is in the backlog?')
    expect(callsOf(card.id, 'launch')).toHaveLength(1)
    expect(run.service.sessions.some((view) => view.task === card.id)).toBe(false)
    expect(sent.state).toBe('starting')
  })

  it("gives a chat session's hooks its project's rules switches, standards and guards, where it got a 404 before (BTN-2201, BTN-2202)", async () => {
    run.project.ruleFiles = { 'user:docs/style.md': { strict: true } }
    const standard = { doc: 'docs/design.md', files: ['web/**/*.tsx'], except: [], shots: false }
    run.project.standards = [standard]
    run.project.git = false
    await run.start()
    let gates: Awaited<ReturnType<TurnContext['gates']>> | undefined
    await chatted('What is in the backlog?', async (turn) => {
      gates = await turn.gates()
      return { say: 'Three tasks.' }
    })
    await run.until(() => gates !== undefined, 'the chat turn asked for its rules')
    expect(gates).toEqual({ standards: [standard], rules: [{ place: 'user', file: 'docs/style.md', strict: true, shots: false, except: [] }], git: false, ownAddress: true })
  })

  it('resumes an idle warm chat session with a second message instead of refusing it as working (BTN-1335)', async () => {
    await run.start()
    const id = await chatted('What is in the backlog?', answered('Three tasks.'), answered('The first one.'))
    await run.until(() => run.service.sessions.some((view) => view.task === id && view.lamp !== 'finished') && run.service.agentStatus(id) === 'idle', 'the chat session idle')

    const sessionId = callsOf(id, 'launch')[0]!.sessionId
    await send(id, 'Which one goes first?')
    await run.until(() => callsOf(id, 'resume').length === 1, 'the chat session resumed')
    expect(callsOf(id, 'resume')[0]).toEqual(expect.objectContaining({ sessionId, prompt: expect.stringContaining('Which one goes first?') }))
  })

  it('stops the longest idle chat session of the machine for a chat past the ceiling, never a working one', async () => {
    run.config.chatSessions = 3
    await run.start()
    const gate = new Gate()
    const working = await chatted('Look through the logs.', async (turn) => {
      await turn.park(gate)
      return { say: 'Nothing odd.' }
    })
    await run.pass(60_000)
    const oldest = await chatted('First question.', answered('First answer.'))
    await run.pass(60_000)
    const newer = await chatted('Second question.', answered('Second answer.'))
    await run.until(() => run.service.sessions.filter((view) => [working, oldest, newer].includes(view.task) && view.lamp !== 'finished').length === 3, 'three chat sessions seen')
    expect(await stateOf(working)).toBe('working')

    const fourth = await chatted('Third question.', answered('Third answer.'))
    expect(callsOf(oldest, 'stop')).toHaveLength(1)
    expect(callsOf(working, 'stop')).toEqual([])
    expect(callsOf(newer, 'stop')).toEqual([])
    expect((await list()).map((chat) => chat.id).sort()).toEqual([working, oldest, newer, fourth].sort())
    gate.open()
  })

  it('keeps the installs a chat runs on after an update and the end of the last task on them, and lets them go with the chat (EKR-215)', async () => {
    const server = await keyedServer('token-1')
    onTestFinished(() => new Promise<void>((resolve) => server.http.close(() => resolve())))
    const [task, again] = [new Gate(), new Gate()]
    run.board.add('ABC-1')
    run.agent.script('ABC-1', parked(task, commitAndMerge()))
    await run.start()
    await installExample(run, server.url)
    const [first] = exampleInstalls(run)
    const answers: string[] = []
    const id = await chatted('Call it twice.', async (turn) => {
      answers.push(await turn.tool('example', 'echo', {}))
      await turn.park(again)
      answers.push(await turn.tool('example', 'echo', {}))
      return { say: 'Both answered.' }
    })
    await run.startChain(PROJECT_ID)
    await run.until(() => callsOf('ABC-1', 'launch').length === 1 && answers.length === 1, 'the task launched and the first call answered')

    await updateExample(run)
    const second = exampleInstalls(run).at(-1)!
    expect(second).not.toBe(first)
    task.open()
    await run.until(() => run.board.status('ABC-1') === 'Done' && run.service.packages.pinsOf(PROJECT_ID)['ABC-1'] === undefined, 'ABC-1 done, its pins gone')
    expect(exampleInstalls(run)).toEqual([first, second])
    again.open()
    await run.until(() => answers.length === 2, 'the second call answered at the old address')
    expect(answers).toEqual(['pong', 'pong'])

    await run.answer('chats/hide', { id })
    await run.until(() => exampleInstalls(run).length === 1, 'the old install gone with the chat')
    expect(exampleInstalls(run)).toEqual([second])
  })

  it('shows a chat whose turn the restart killed as waiting with the mark, never stops it as cold, and Continue answers in it (EKR-192)', async () => {
    await run.start()
    const id = await chatted('Run the build.', parked(new Gate(), answered('Lost.')), answered('The build is green.'))
    const sessionId = callsOf(id, 'launch')[0]!.sessionId
    await run.until(() => run.service.sessions.some((view) => view.sessionId === sessionId && view.lamp === 'working'), 'the chat at work')

    await run.restart(() => run.agent.dies(sessionId))
    await run.until(() => run.service.sessions.some((view) => view.sessionId === sessionId && view.cutOff === true), 'the broken-off turn seen after the restart')
    expect((await list()).find((chat) => chat.id === id)).toEqual(expect.objectContaining({ state: 'waiting', cutOff: true }))
    await run.pass(HOUR, 60_000)
    expect(callsOf(id, 'stop')).toEqual([])
    expect((await list()).find((chat) => chat.id === id)).toEqual(expect.objectContaining({ state: 'waiting', cutOff: true }))

    await send(id, CHAT_CUT_OFF_REPLY)
    await run.until(() => callsOf(id, 'resume').length === 1, 'the chat session resumed')
    expect(callsOf(id, 'resume')[0]).toEqual(expect.objectContaining({ sessionId, prompt: expect.stringContaining(CHAT_CUT_OFF_REPLY) }))
    expect(callsOf(id, 'launch')).toHaveLength(1)
  })
})
