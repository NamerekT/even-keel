import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { launchErrorOf } from '../sessions/launch-error.js'
import type { ApiErrorKind, FeedLine } from '../sessions/feed.js'
import { setup, task, type SetupOptions } from './dispatcher.fixture.js'
import type { LaunchEntry } from './model.js'
import { failedLaunches, startsSession, type FailedLaunchDeps } from './relaunch.js'

const line = (kind: FeedLine['kind'], at: string): FeedLine => ({ kind, at, text: 'x' })
const view = (apiErrorKind: ApiErrorKind | null, feed: FeedLine[] = []) => ({ apiErrorKind, apiErrorAt: '2026-09-26T12:00:00Z', feed })
const entry = (sessionId: string, more: Partial<LaunchEntry> = {}): LaunchEntry => ({ at: '2026-09-26T11:00:00Z', project: 'ABC', task: 'ABC-1', sessionId, ...more })

describe('launchErrorOf', () => {
  it('names a refused model, a refused plan and an unknown error', () => {
    expect(['model', 'plan', 'error'].map((kind) => launchErrorOf(view(kind as ApiErrorKind)))).toEqual(['model', 'plan', 'error'])
  })

  it('leaves a limit, a temporary refusal and a sign-in to their own ways', () => {
    for (const kind of ['limit', 'credit', 'spend', 'transient', 'auth', null] as const) expect(launchErrorOf(view(kind))).toBeUndefined()
  })

  it('is over once somebody wrote to the session after the error', () => {
    expect(launchErrorOf(view('error', [line('prompt', '2026-09-26T11:59:00Z')]))).toBe('error')
    expect(launchErrorOf(view('error', [line('prompt', '2026-09-26T12:01:00Z')]))).toBeUndefined()
  })
})

describe('failedLaunches', () => {
  const made = (options: { kind?: ApiErrorKind; entries?: LaunchEntry[]; signature?: () => string; answers?: () => boolean } = {}) => {
    const deps: FailedLaunchDeps = {
      view: () => view(options.kind ?? 'model'),
      entries: () => options.entries ?? [entry('session-1', { run: 'old' })],
      signature: options.signature ?? (() => 'old'),
      answers: options.answers ?? (() => false),
    }
    const of = failedLaunches(deps)
    return () => of('ABC', 'ABC-1', 'session-1')
  }

  it('asks for a new session once the launch is another', () => {
    expect(made()()).toEqual({ kind: 'model' })
    expect(made({ signature: () => 'new' })()).toEqual({ kind: 'model', why: 'relaunch' })
  })

  it('reads the launch of a resumed session from the entry that started it', () => {
    const entries = [entry('session-0', { run: 'old' }), entry('session-1', { reason: 'resume', previous: 'session-0' })]
    expect(made({ entries, signature: () => 'new' })()?.why).toBe('relaunch')
  })

  it('takes the launch first seen for a session whose entry names none', () => {
    let run = 'old'
    const failed = made({ entries: [entry('session-1')], signature: () => run })
    expect(failed()?.why).toBeUndefined()
    run = 'new'
    expect(failed()?.why).toBe('relaunch')
  })

  it('tries once more on the same launch when the account answers again', () => {
    expect(made({ kind: 'plan', answers: () => true })()?.why).toBe('recovered')
    expect(made({ kind: 'model', answers: () => true })()?.why).toBeUndefined()
    const retried = [entry('session-1', { run: 'old', reason: 'restart', cause: 'recovered', previous: 'session-0' })]
    expect(made({ kind: 'plan', answers: () => true, entries: retried })()?.why).toBeUndefined()
  })
})

describe('startsSession', () => {
  it('holds for a launch and a handover, not for an answer, a resume or a release', () => {
    expect([entry('a'), entry('b', { reason: 'restart', previous: 'a' }), entry('b', { reason: 'relay', previous: 'a' })].map(startsSession)).toEqual([true, true, true])
    expect([entry('a', { reason: 'answer', previous: 'a' }), entry('b', { reason: 'resume', previous: 'a' }), entry('a', { reason: 'skip' }), entry('a', { reason: 'review', previous: 'a' })].map(startsSession)).toEqual([false, false, false, false])
  })
})

describe('a session whose launch failed', () => {
  const handoff = (sessionId: string) => ({
    sessionId, agentId: 'agent-1', account: 'demo', cwd: '/work/demo', workdir: '/work/demo',
    branch: 'abc-1/task', transcript: null, lastReplyAt: null, recent: [], lastMessage: null, checkpoint: null,
  })

  async function running(options: SetupOptions = {}) {
    let failed: { why?: 'relaunch' | 'recovered' } | undefined
    const c = setup({ ...options, failedLaunch: (_project, _task, sessionId) => (sessionId === 'session-1' && failed !== undefined ? { kind: 'model', ...failed } : undefined) })
    c.dispatcher.setTasks('ABC', [task('ABC-1')])
    await c.dispatcher.start('ABC')
    await c.dispatcher.idle()
    c.handoffs['ABC-1'] = handoff('session-1')
    const step = async (next: typeof failed) => {
      failed = next
      c.dispatcher.check()
      await c.dispatcher.idle()
    }
    return { c, step }
  }

  it('gets a new session by itself once the launch changed', async () => {
    const { c, step } = await running()
    await step({ why: 'relaunch' })
    expect(c.relays).toMatchObject([{ kind: 'relay', task: 'ABC-1', sessionId: 'session-1', reason: 'relaunch' }])
    expect(c.journal.at(-1)).toMatchObject({ reason: 'restart', cause: 'relaunch', sessionId: 'session-2', previous: 'session-1' })
    expect(c.dispatcher.state.active[0]).toMatchObject({ paused: false, current: { sessionId: 'session-2' } })
  })

  it('is left alone while the launch is the same', async () => {
    const { c, step } = await running()
    await step({})
    expect(c.relays).toEqual([])
  })

  it('lifts the pause on a refused model', async () => {
    let refused = true
    const { c, step } = await running({ modelRefusal: (_task, sessionId) => (refused && sessionId === 'session-1' ? notice('chain.modelUnavailable', { model: 'openai/denied' }) : undefined) })
    await step({})
    expect(c.dispatcher.state.active[0]).toMatchObject({ paused: true })
    await step({ why: 'relaunch' })
    expect(c.dispatcher.state.active[0]).toMatchObject({ paused: false, error: null, current: { sessionId: 'session-2' } })
  })

  it('waits for the account of the new launch', async () => {
    let reset: string | null = null
    const { c, step } = await running({ limitResetOf: () => reset })
    reset = '2026-09-26T15:00:00Z'
    await step({ why: 'relaunch' })
    expect(c.relays).toEqual([])
    expect(c.dispatcher.state.active[0]).toMatchObject({ limitUntil: '2026-09-26T15:00:00Z', current: { sessionId: 'session-1' } })
  })

  it('is not skipped as quiet by unattended mode', async () => {
    const { c, step } = await running({ unattended: true })
    c.clock.now = new Date('2026-09-26T13:00:00Z')
    await step({})
    expect(c.dispatcher.state.skipped).toEqual({})
    expect(c.dispatcher.state.active[0]?.current?.sessionId).toBe('session-1')
  })

  it('is replaced when a stopped chain comes back to its task', async () => {
    const c = setup({ live: {}, failedLaunch: () => ({ kind: 'model', why: 'relaunch' }) })
    c.dispatcher.setTasks('ABC', [task('ABC-1')])
    c.live['ABC-1'] = 'old-session'
    c.handoffs['ABC-1'] = handoff('old-session')
    await c.dispatcher.start('ABC')
    await c.dispatcher.idle()
    expect(c.launched).toEqual([])
    expect(c.relays).toMatchObject([{ kind: 'relay', sessionId: 'old-session', reason: 'relaunch' }])
  })
})
