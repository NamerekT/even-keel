import { describe, expect, it } from 'vitest'
import { setup, task, type SetupOptions } from './dispatcher.fixture.js'
import { emptyChainState, type ChainState } from './dispatcher.js'
import type { HandoffSession, LimitedSession } from './relay.js'

const session = (lastReplyAt: string | null, changes: Partial<HandoffSession> = {}): HandoffSession => ({
  sessionId: 'old-session',
  agentId: 'old-sess',
  account: 'global',
  cwd: 'D:/work/abc',
  workdir: 'D:/work/abc/.claude/worktrees/abc-1',
  branch: 'abc-1/task',
  transcript: null,
  lastReplyAt,
  recent: [],
  lastMessage: 'Which of the two layouts do you want?',
  checkpoint: null,
  ...changes,
})

const runningState = (since = '2026-09-26T11:00:00.000Z'): ChainState => ({
  ...emptyChainState(),
  active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: 'old-session', since }, paused: false, error: null }],
})

async function running(options: SetupOptions, handoff: HandoffSession | undefined, state = runningState()) {
  const context = setup({ state, unattended: true, ...options })
  if (handoff !== undefined) context.handoffs['ABC-1'] = handoff
  context.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
  await context.dispatcher.idle()
  return context
}

async function again({ dispatcher }: ReturnType<typeof setup>) {
  dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
  await dispatcher.idle()
}

describe('Dispatcher in the unattended mode', () => {
  it('skips the current task whose session ended its turn ten minutes ago and launches the next', async () => {
    const { dispatcher, journal, launched } = await running({}, session('2026-09-26T11:50:00.000Z'))

    expect(dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
    expect(dispatcher.state.released).toEqual({ ABC: ['ABC-1'] })
    expect(journal[0]).toEqual({ at: '2026-09-26T12:00:00.000Z', project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'skip', unanswered: true })
    expect(launched).toEqual(['ABC/ABC-2'])
  })

  it('skips a session that waits for an answer, too', async () => {
    const { dispatcher } = await running({ waiting: new Set(['ABC-1']) }, session('2026-09-26T11:50:00.000Z'))
    expect(dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
  })

  it('waits while the turn ended less than ten minutes ago', async () => {
    const { dispatcher, launched } = await running({}, session('2026-09-26T11:51:00.000Z'))
    expect(dispatcher.state.skipped).toEqual({})
    expect(launched).toEqual([])
  })

  it('counts the ten minutes from when the chain took the task', async () => {
    const { dispatcher } = await running({}, session('2026-09-26T10:00:00.000Z'), runningState('2026-09-26T11:55:00.000Z'))
    expect(dispatcher.state.skipped).toEqual({})
  })

  it('counts them anew from a resume after the usage limit', async () => {
    const state = runningState()
    state.active[0]!.current!.resumedAt = '2026-09-26T11:55:00.000Z'
    const { dispatcher } = await running({}, session('2026-09-26T11:00:00.000Z'), state)
    expect(dispatcher.state.skipped).toEqual({})
  })

  it('is switched from the page and saved with the chain', async () => {
    const { dispatcher, saved, launched } = await running({ unattended: false }, session('2026-09-26T11:00:00.000Z'))
    expect(launched).toEqual([])

    dispatcher.setUnattended(true)
    await dispatcher.idle()
    expect(saved.at(-1)?.unattended).toBe(true)
    expect(dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
    expect(launched).toEqual(['ABC/ABC-2'])

    const count = saved.length
    dispatcher.setUnattended(true)
    expect(saved).toHaveLength(count)
  })

  it('does nothing outside the unattended mode', async () => {
    const { dispatcher } = await running({ unattended: false }, session('2026-09-26T11:00:00.000Z'))
    expect(dispatcher.state.skipped).toEqual({})
    expect(dispatcher.state.active[0]?.current?.task).toBe('ABC-1')
  })

  it('leaves a session in the middle of its turn alone', async () => {
    const { dispatcher } = await running({ busy: new Set(['ABC-1']) }, session('2026-09-26T11:00:00.000Z'))
    expect(dispatcher.state.skipped).toEqual({})
  })

  it('leaves a session on the usage limit to the limit rule', async () => {
    const limited: LimitedSession = { ...session('2026-09-26T11:00:00.000Z'), limit: { at: '2026-09-26T11:00:00.000Z', text: 'limit' } }
    const { dispatcher } = await running({ limited: { 'ABC-1': limited }, account: { id: null, ready: true } }, limited)
    expect(dispatcher.state.skipped).toEqual({})
  })

  it('hands a checkpoint over instead of skipping', async () => {
    const { dispatcher, relays } = await running({}, session('2026-09-26T11:00:00.000Z', { checkpoint: '.temp/handoff.md' }))
    expect(dispatcher.state.skipped).toEqual({})
    expect(relays).toHaveLength(1)
  })

  it('counts them anew from a checkpoint handover, before the new session takes its first turn', async () => {
    const context = await running({}, session('2026-09-26T11:00:00.000Z', { checkpoint: '.temp/handoff.md' }))
    const sessionId = context.dispatcher.state.active[0]!.current!.sessionId!
    context.handoffs['ABC-1'] = session(null, { sessionId, lastMessage: '' })
    context.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await context.dispatcher.idle()
    expect(context.dispatcher.state.skipped).toEqual({})
    expect(context.launched).toEqual([])
  })

  it('ignores a session other than the current one', async () => {
    const { dispatcher } = await running({}, session('2026-09-26T11:00:00.000Z', { sessionId: 'another-session' }))
    expect(dispatcher.state.skipped).toEqual({})
  })

  it('waits as long as the setting says, and by its new value at the next step', async () => {
    const quiet = { quiet: 30, wake: 60 }
    const context = await running({ quiet }, session('2026-09-26T11:50:00.000Z'))
    expect(context.dispatcher.state.skipped).toEqual({})

    quiet.quiet = 5
    await again(context)
    expect(context.dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
  })
})

describe('a session asleep until its own alarm in the unattended mode (BTN-2462)', () => {
  const at = (time: string) => `2026-09-26T${time}:00.000Z`
  const asleep = (lastReplyAt: string, wakeAt: string, loopSince?: string) =>
    session(at(lastReplyAt), { wake: { at: at(wakeAt), ...(loopSince !== undefined && { loopSince: at(loopSince) }) } })

  it('is waited for past the ten quiet minutes', async () => {
    const { dispatcher, launched } = await running({}, asleep('11:45', '12:15'))
    expect(dispatcher.state.skipped).toEqual({})
    expect(launched).toEqual([])
  })

  it('is waited for two minutes past its time and skipped then', async () => {
    const context = await running({}, asleep('11:45', '12:15'))
    context.clock.now = new Date(at('12:16'))
    await again(context)
    expect(context.dispatcher.state.skipped).toEqual({})

    context.clock.now = new Date(at('12:17'))
    await again(context)
    expect(context.dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
    expect(context.launched).toEqual(['ABC/ABC-2'])
  })

  it.each<[string, SetupOptions, string]>([
    ['its time is past the setting', {}, '12:53'],
    ['the setting is shorter', { quiet: { quiet: 10, wake: 20 } }, '12:15'],
    ['the setting is 0', { quiet: { quiet: 10, wake: 0 } }, '12:01'],
  ])('is skipped by the usual wait when %s', async (_name, options, wakeAt) => {
    expect((await running(options, asleep('11:50', wakeAt))).dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
    expect((await running(options, asleep('11:51', wakeAt))).dispatcher.state.skipped).toEqual({})
  })

  it('is waited for up to an hour and what the CLI rounds up', async () => {
    expect((await running({}, asleep('11:45', '12:46'))).dispatcher.state.skipped).toEqual({})
  })

  it('holds the chain in a loop no longer than the setting from the last turn of its own', async () => {
    const runs = { quiet: { quiet: 10, wake: 60 } }
    expect((await running(runs, asleep('11:58', '12:03', '11:10'), runningState(at('11:00')))).dispatcher.state.skipped).toEqual({})
    expect((await running(runs, asleep('11:58', '12:03', '11:00'), runningState(at('10:55')))).dispatcher.state.skipped).toEqual({ ABC: ['ABC-1'] })
  })
})
