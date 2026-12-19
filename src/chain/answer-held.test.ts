import { describe, expect, it } from 'vitest'
import { fail, notice, noticeOf } from '../notice/notice.js'
import { done, setup, task, type SetupOptions } from './dispatcher.fixture.js'
import { emptyChainState, type ChainState } from './dispatcher.js'
import type { HandoffSession } from './relay.js'

const handoff = (sessionId: string, changes: Partial<HandoffSession> = {}): HandoffSession => ({
  sessionId,
  agentId: sessionId.slice(0, 8),
  account: 'global',
  cwd: 'D:/work/abc',
  workdir: 'D:/work/abc/.claude/worktrees/abc-1',
  branch: 'abc-1/task',
  transcript: null,
  lastReplyAt: '2026-09-26T11:40:00.000Z',
  recent: [],
  lastMessage: 'Which of the two layouts?',
  checkpoint: null,
  ...changes,
})

/** Unattended, ABC-1 asked and was skipped; the chain runs ABC-2, whose session works. */
async function skipped(options: SetupOptions = {}) {
  const state: ChainState = {
    ...emptyChainState(),
    active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: 'asking', since: '2026-09-26T11:00:00.000Z' }, paused: false, error: null }],
  }
  const context = setup({ state, live: { 'ABC-1': 'asking' }, unattended: true, ...options })
  context.handoffs['ABC-1'] = handoff('asking')
  context.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
  await context.dispatcher.idle()
  context.live['ABC-2'] = 'session-1'
  context.handoffs['ABC-2'] = handoff('session-1')
  context.busy.add('ABC-2')
  expect(context.dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
  expect(context.dispatcher.state.active[0]?.current?.task).toBe('ABC-2')
  return context
}

type Context = Awaited<ReturnType<typeof skipped>>

const say = (context: Context, text = 'Take the first', ask: string | null = null, sessionId = 'asking') =>
  context.dispatcher.answer('ABC', 'ABC-1', sessionId, ask, `${text}\n`, { text, files: [] })

/** ABC-2 is done: the chain goes on to its next task. */
async function next(context: Context) {
  context.busy.delete('ABC-2')
  delete context.live['ABC-2']
  context.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', done)])
  await context.dispatcher.idle()
}

const refusal = (act: () => unknown): string | undefined => {
  try {
    act()
  } catch (error) {
    return noticeOf(error).code
  }
  return undefined
}

describe('An answer to a skipped task while its chain runs another one (BTN-2187)', () => {
  it('is kept and takes the skip off, and the session at rest is not touched', async () => {
    const context = await skipped()
    expect(await say(context)).toBe(true)
    await context.dispatcher.idle()

    const { state } = context.dispatcher
    expect(state.skipped).toEqual({})
    expect(state.shelved.ABC).toMatchObject([{ task: 'ABC-1', sessionId: 'asking', reason: 'skip', answer: { sessionId: 'asking', ask: null, prompt: 'Take the first\n', text: 'Take the first' } }])
    expect(context.relays).toEqual([])
    expect(state.active[0]?.current?.task).toBe('ABC-2')
    expect(context.dispatcher.heldAnswers()).toEqual({ ABC: { 'ABC-1': { at: '2026-09-26T12:00:00.000Z', text: 'Take the first' } } })
  })

  it('goes to the same session once the chain is back at the task', async () => {
    const context = await skipped()
    await say(context)
    await next(context)

    expect(context.relays).toEqual([{ kind: 'reply', task: 'ABC-1', sessionId: 'asking', prompt: 'Take the first\n' }])
    expect(context.launched).toEqual(['ABC/ABC-2'])
    expect(context.dispatcher.state.active[0]?.current).toMatchObject({ task: 'ABC-1', sessionId: 'asking' })
    expect(context.dispatcher.state.shelved).toEqual({})
    expect(context.dispatcher.heldAnswers()).toEqual({})
    expect(context.journal.at(-1)).toMatchObject({ task: 'ABC-1', reason: 'answer', previous: 'asking' })
  })

  it('is kept for a question of the model too, and answers that question', async () => {
    const context = await skipped({ asked: { 'ABC-1': 'ask-1' }, waiting: new Set(['ABC-1']) })
    expect(context.dispatcher.state.shelved).toEqual({})
    expect(await say(context, '- "Layout?" → First', 'ask-1')).toBe(true)
    await next(context)
    expect(context.relays).toMatchObject([{ kind: 'reply', sessionId: 'asking', prompt: '- "Layout?" → First\n' }])
  })

  it('adds a second answer to the first', async () => {
    const context = await skipped()
    await say(context)
    await say(context, 'And keep the footer')
    expect(context.dispatcher.heldAnswers()).toMatchObject({ ABC: { 'ABC-1': { text: 'Take the first\n\nAnd keep the footer' } } })
    await next(context)
    expect(context.relays.map((each) => each.prompt)).toEqual(['Take the first\n\nAnd keep the footer\n'])
  })

  it('goes into the prompt of a new session with the question when the old one is gone', async () => {
    const context = await skipped()
    await say(context)
    delete context.live['ABC-1']
    delete context.handoffs['ABC-1']
    await next(context)

    expect(context.relays).toEqual([])
    expect(context.launched).toEqual(['ABC/ABC-2', 'ABC/ABC-1'])
    expect(context.extras['ABC-1']).toContain('Which of the two layouts?')
    expect(context.extras['ABC-1']).toContain('Take the first')
    expect(context.dispatcher.heldAnswers()).toEqual({})
  })

  it('outlives a launch that found no free slot', async () => {
    const refuse: Record<string, Error> = {}
    const context = await skipped({ refuse })
    await say(context)
    delete context.live['ABC-1']
    delete context.handoffs['ABC-1']
    refuse['ABC-1'] = fail('slot.noneFree', { task: 'ABC-1' }, { items: [notice('slot.dirty', { path: 'D:/work/abc' })] })
    await next(context)
    expect(context.tried.at(-1)).toBe('ABC/ABC-1')
    expect(context.dispatcher.heldAnswers()).toMatchObject({ ABC: { 'ABC-1': { text: 'Take the first' } } })
  })

  it('waits out the limit of the account before the task is taken', async () => {
    const limits = { limitReset: null as string | null }
    const context = await skipped({ limitResetOf: () => limits.limitReset })
    await say(context)
    limits.limitReset = '2026-09-26T15:00:00.000Z'
    await next(context)
    expect(context.relays).toEqual([])
    expect(context.dispatcher.state.active[0]?.current).toBeNull()

    limits.limitReset = null
    context.clock.now = new Date('2026-09-26T15:01:00.000Z')
    await next(context)
    expect(context.relays).toMatchObject([{ kind: 'reply', sessionId: 'asking' }])
  })

  it('waits for the turn of a session that went on by itself', async () => {
    const context = await skipped()
    await say(context)
    context.busy.add('ABC-1')
    await next(context)
    expect(context.relays).toEqual([])
    expect(context.dispatcher.state.active[0]?.current?.task).toBe('ABC-1')
    expect(context.dispatcher.heldAnswers()).toMatchObject({ ABC: { 'ABC-1': {} } })

    context.busy.delete('ABC-1')
    await next(context)
    expect(context.relays).toMatchObject([{ kind: 'reply', prompt: 'Take the first\n' }])
  })

  it('comes back to the chat when the session does not take it, and is not tried again', async () => {
    let tries = 0
    const context = await skipped({ reply: async () => { tries++; throw new Error('claude: no daemon') } })
    await say(context)
    await next(context)
    await next(context)
    expect(tries).toBe(1)
    expect(context.returned).toEqual([{ project: 'ABC', task: 'ABC-1', sessionId: 'asking', text: 'Take the first', files: [] }])
    expect(context.dispatcher.heldAnswers()).toEqual({})
  })

  it('comes back to the chat when the session asks another question by then', async () => {
    const asked: Record<string, string> = {}
    const context = await skipped({ asked })
    await say(context)
    asked['ABC-1'] = 'ask-2'
    context.waiting.add('ABC-1')
    await next(context)
    expect(context.relays).toEqual([])
    expect(context.returned).toMatchObject([{ task: 'ABC-1', text: 'Take the first' }])
  })

  it('outlives Stop, and goes ahead of an answer given after it', async () => {
    const context = await skipped()
    await say(context)
    context.dispatcher.stop('ABC')
    await context.dispatcher.idle()
    expect(context.dispatcher.heldAnswers()).toMatchObject({ ABC: { 'ABC-1': { text: 'Take the first' } } })

    expect(await say(context, 'And keep the footer')).toBe(true)
    expect(context.relays.map((each) => each.prompt)).toEqual(['Take the first\n\nAnd keep the footer\n'])
    expect(context.dispatcher.heldAnswers()).toEqual({})
  })

  it('outlives a restart of the service', async () => {
    const context = await skipped()
    await say(context)
    const again = setup({ state: structuredClone(context.dispatcher.state), live: { 'ABC-1': 'asking' } })
    again.handoffs['ABC-1'] = handoff('asking')
    again.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', done)])
    await again.dispatcher.idle()
    expect(again.relays).toMatchObject([{ kind: 'reply', sessionId: 'asking', prompt: 'Take the first\n' }])
  })

  it('is kept through another skip of the task', async () => {
    const context = await skipped()
    await say(context)
    context.dispatcher.skip('ABC', 'ABC-1')
    await next(context)
    expect(context.relays).toEqual([])
    expect(context.dispatcher.heldAnswers()).toMatchObject({ ABC: { 'ABC-1': { text: 'Take the first' } } })
  })

  it('is forgotten with a task done elsewhere', async () => {
    const context = await skipped()
    await say(context)
    context.dispatcher.setReleased('ABC', [task('ABC-1', done)])
    await context.dispatcher.idle()
    expect(context.finished).toContain('ABC/ABC-1')
    expect(context.dispatcher.state.shelved).toEqual({})
  })

  it('is refused by another session, question or a running turn', async () => {
    const context = await skipped()
    expect(refusal(() => say(context, 'x', null, 'older'))).toBe('answer.moved')
    expect(refusal(() => say(context, 'x', 'ask-0'))).toBe('answer.moved')
    context.busy.add('ABC-1')
    expect(refusal(() => say(context))).toBe('answer.busy')
  })

  it('stays refused for what only a current task takes: a new session, a reconnect, mail without its words', async () => {
    const { dispatcher } = await skipped()
    expect(refusal(() => dispatcher.renew('ABC', 'ABC-1', 'asking', null, 'x'))).toBe('chain.notCurrent')
    expect(refusal(() => dispatcher.answerable('ABC', 'ABC-1', 'asking', null, false, true))).toBe('chain.notCurrent')
    expect(refusal(() => dispatcher.reconnect('ABC', 'ABC-1', 'asking'))).toBe('chain.notCurrent')
    expect(refusal(() => dispatcher.signedIn('ABC', 'ABC-1', 'asking', 'x', false))).toBe('chain.notCurrent')
    expect(refusal(() => dispatcher.answer('ABC', 'ABC-1', 'asking', null, 'x'))).toBe('chain.notCurrent')
  })
})
