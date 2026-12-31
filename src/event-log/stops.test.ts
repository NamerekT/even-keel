import { describe, expect, it } from 'vitest'
import { RolloutFold } from '../codex/rollout.js'
import { foldEvents } from '../copilot/transcript.js'
import { notice } from '../notice/notice.js'
import { foldSession } from '../opencode/transcript.js'
import type { TranscriptSummary } from '../sessions/feed.js'
import { TranscriptFold } from '../sessions/transcript.js'
import { launchDraft, observe, watchedOf, type EventMemory, type WatchInput } from './watch.js'
import { STOP_QUIET_MS } from './stops.js'

const START = Date.parse('2026-12-14T10:00:00.000Z')
const iso = (seconds: number) => new Date(START + seconds * 1000).toISOString()
const QUIET = STOP_QUIET_MS / 1000

const QUESTION = 'Two ways are open: keep the cache or drop it.\n\nWhich one do I take?'
const FLAT = 'Two ways are open: keep the cache or drop it. Which one do I take?'

const text = (seconds: number, said: string) => ({ at: iso(seconds), kind: 'text', text: said })
const prompt = (seconds: number, said = 'go on') => ({ at: iso(seconds), kind: 'prompt', text: said })

/** A session whose turn ended with a question in words ten seconds after the start. */
const session = (over: object = {}) => ({
  task: 'ABC-1',
  sessionId: 's1',
  lamp: 'waiting',
  checkpoint: false,
  waitingFor: null,
  startupDialog: null,
  asking: false,
  ask: null,
  apiError: null,
  apiErrorKind: null,
  startedAt: iso(0),
  lastActivityAt: iso(10),
  feed: [prompt(1), text(10, QUESTION)],
  ...over,
})
const current = (over: object = {}) => ({ task: 'ABC-1', sessionId: 's1', since: iso(0), ...over })
const lane = (over: object = {}) => ({ project: 'p1', current: current(), paused: false, error: null, ...over })

interface Parts {
  lanes?: object[]
  sessions?: object[]
  landings?: object
  unattended?: boolean
  trackers?: object[]
}

const input = ({ lanes = [lane()], sessions = [session()], landings, unattended = false, trackers = [] }: Parts = {}): WatchInput =>
  ({
    config: { shared: { ci: { guard: true, kinds: [] } }, projects: {}, feeds: {} },
    chain: { active: lanes, projects: {}, leftovers: {}, skipped: {}, ...(landings !== undefined && { landings }) },
    ci: {},
    mainCi: {},
    fixes: {},
    sessions,
    tasks: [{ id: 'ABC-1', project: 'p1' }],
    forwards: {},
    works: {},
    cliVersions: [],
    packages: { gateway: null, projects: {} },
    account: { accounts: [], pool: [] },
    configError: null,
    trackers,
    unattended,
  }) as unknown as WatchInput

const LATE = 10 + QUIET
const waits = (state: WatchInput, seconds = LATE) =>
  [...watchedOf(state, undefined, new Date(START + seconds * 1000)).conditions.values()].filter((draft) => draft.notice.code === 'eventLog.waits')

describe('a task session that stopped and waits (BTN-2137)', () => {
  it('is a warning that opens its chat, with the beginning of its last message', () => {
    expect(waits(input())).toEqual([
      { level: 'warning', notice: notice('eventLog.waits', { task: 'ABC-1', session: 's1', at: iso(10), text: FLAT }), place: { view: 'ask', project: 'p1', task: 'ABC-1' } },
    ])
    const long = waits(input({ sessions: [session({ feed: [text(10, 'word '.repeat(100))] })] }))[0]!.notice.params as { text: string }
    expect(long.text.length).toBeLessThanOrEqual(200)
    expect(long.text.endsWith('…')).toBe(true)
  })

  it('comes after two quiet minutes, and says when to look again', () => {
    expect(waits(input(), LATE - 1)).toEqual([])
    const before = watchedOf(input(), undefined, new Date(START + 60_000))
    expect(before.due).toBe(START + LATE * 1000)
    expect(watchedOf(input(), undefined, new Date(START + LATE * 1000)).due).toBeNull()
  })

  it('counts the quiet from the moment the chain took the task or resumed the session too', () => {
    expect(waits(input({ lanes: [lane({ current: current({ since: iso(60) }) })] }))).toEqual([])
    expect(waits(input({ lanes: [lane({ current: current({ resumedAt: iso(60) }) })] }))).toEqual([])
  })

  it('looks at every lane, another machine\'s too, and at no session out of the chain', () => {
    const second = { task: 'ABC-2', sessionId: 's2' }
    const lanes = [lane(), lane({ machine: 'm2', current: current(second) })]
    const sessions = [session(), session(second), session({ task: 'ABC-3', sessionId: 's3' }), session({ task: 'chat-1b425b210792', sessionId: 's4' })]
    expect(waits(input({ lanes, sessions })).map((draft) => (draft.notice.params as { task: string }).task)).toEqual(['ABC-1', 'ABC-2'])
  })

  it.each([
    ['works on', { lamp: 'working' }],
    ['waits for its background command', { lamp: 'working', background: { since: iso(10) } }],
    ['is on the limit', { lamp: 'limit', apiErrorKind: 'limit' }],
    ['is refused for a while', { apiErrorKind: 'transient', apiError: 'Overloaded' }],
    ['is refused its model, which holds the chain', { apiErrorKind: 'model', apiError: 'No such model' }],
    ['has finished', { lamp: 'finished' }],
    ['ended with CHECKPOINT', { checkpoint: true }],
    ['ended with NO CHANGES, TASK DONE or PULL REQUEST', { marked: true }],
    ['has an open question card', { asking: true, ask: { id: 'q1', questions: [] } }],
    ['asks for a permission', { waitingFor: 'permission prompt' }],
    ['stands at a startup dialog', { startupDialog: 'trust' }],
    ['has not begun its first turn', { feed: [] }],
  ])('says nothing of a session that %s', (_, over) => {
    expect(waits(input({ sessions: [session(over)] }))).toEqual([])
  })

  it('speaks of a session whose CHANGE MACHINE moved nothing: a person has to answer it (BTN-2513)', () => {
    const stays = { at: iso(10), why: notice('chain.staysWork', { task: 'ABC-1', to: 'Windows' }), choice: null }
    expect(waits(input({ lanes: [lane({ current: current({ stays }) })], sessions: [session({ marked: true })] }))).toHaveLength(1)
  })

  it('says nothing while the chain is paused, on the limit, or launches the session', () => {
    const limit = { kind: 'session', acted: null }
    for (const over of [{ paused: true }, { limitUntil: iso(900) }, { modelWeek: { model: 'Fable', until: null } }, { current: null }, { current: current({ sessionId: null }) }, { current: current({ limit }) }]) {
      expect(waits(input({ lanes: [lane(over)] }))).toEqual([])
    }
  })

  it('says nothing while the merge is taken in or its close was refused, and speaks of a turn checked with no merge', () => {
    expect(waits(input({ landings: { p1: [{ task: 'ABC-1', underway: true }] } }))).toEqual([])
    const merge = (state: string) => input({ lanes: [lane({ current: current({ merge: { session: 's1', state, at: iso(20), lastReply: iso(10) } }) })] })
    expect(waits(merge('merged'))).toEqual([])
    expect(waits(merge('unmerged'))).toHaveLength(1)
    const refused = [{ title: 'T', completionFailures: { p1: [notice('tracker.completeRefused', { task: 'ABC-1' } as never)] } }]
    expect(waits(input({ trackers: refused }))).toEqual([])
  })

  it('speaks of an error nothing else tells of, with its words', () => {
    const failed = session({ lamp: 'error', apiErrorKind: 'error', apiError: 'Request failed' })
    expect(waits(input({ sessions: [failed] }))[0]?.notice.params).toMatchObject({ text: 'Request failed', failed: true })
    // A job the CLI gave up on stops with no error line of its own.
    expect(waits(input({ sessions: [session({ lamp: 'error' })] }))[0]?.notice.params).toMatchObject({ failed: true })
    expect(waits(input())[0]?.notice.params).not.toHaveProperty('failed')
  })

  it('leaves a task to the skip in unattended mode, and speaks of a fix of main, which holds the chain there', () => {
    expect(waits(input({ unattended: true }))).toEqual([])
    const fix = { task: 'ABC-FIX', sessionId: 's1' }
    const held = input({ unattended: true, lanes: [lane({ current: current(fix) })], sessions: [session(fix)] })
    expect(waits(held)).toMatchObject([{ place: { view: 'ask', project: 'p1', task: 'ABC-FIX' } }])
    const carry = { task: 'ABC-CARRY', sessionId: 's1' }
    expect(waits(input({ unattended: true, lanes: [lane({ current: current(carry) })], sessions: [session(carry)] }))).toEqual([])
  })

  describe('one entry a stop', () => {
    const look = (memory: EventMemory | null, state: WatchInput, seconds: number) => {
      const now = new Date(START + seconds * 1000)
      const step = observe(memory, watchedOf(state, undefined, now), now)
      return { memory: step.memory, said: step.drafts.filter((draft) => draft.notice.code === 'eventLog.waits').length }
    }

    it('writes a stop once, though the chain was paused and went on, and the next stop again', () => {
      const first = look(null, input(), 60)
      const told = look(first.memory, input(), LATE)
      expect(told.said).toBe(1)
      const paused = look(look(told.memory, input({ lanes: [lane({ paused: true })] }), 300).memory, input({ lanes: [lane({ paused: true })] }), 900)
      expect(paused.said).toBe(0)
      const resumed = look(paused.memory, input(), 1000)
      expect(resumed.said).toBe(0)
      const working = look(resumed.memory, input({ sessions: [session({ lamp: 'working', feed: [text(10, QUESTION), prompt(1100)], lastActivityAt: iso(1100) })] }), 1101)
      const again = input({ sessions: [session({ feed: [text(10, QUESTION), prompt(1100), text(1200, 'And the second?')], lastActivityAt: iso(1200) })] })
      expect(look(working.memory, again, 1200 + QUIET).said).toBe(1)
    })

    it('writes a stop first seen in a paused chain once the chain goes on', () => {
      const paused = look(null, input({ lanes: [lane({ paused: true })] }), LATE)
      expect(look(paused.memory, input(), LATE + 60).said).toBe(1)
    })

    it('does not take a late line of the transcript after the turn for a new stop', () => {
      const told = look(look(null, input(), 60).memory, input(), LATE)
      const late = input({ sessions: [session({ lastActivityAt: iso(400) })] })
      const quiet = look(told.memory, late, 401)
      expect(look(look(quiet.memory, late, 450).memory, late, 400 + QUIET).said).toBe(0)
    })
  })
})

describe('a task unattended mode skipped (BTN-2139)', () => {
  const entry = { at: iso(700), project: 'p1', task: 'ABC-1', sessionId: 's1', reason: 'skip', unanswered: true } as const
  const place = { view: 'ask', project: 'p1', task: 'ABC-1' }
  const skipped = (over: object = {}) => launchDraft(entry, session(over) as never)?.notice.params

  it('is a warning that opens its chat, with the beginning of the last message', () => {
    expect(launchDraft(entry, session() as never)).toEqual({ level: 'warning', notice: notice('eventLog.skipped', { task: 'ABC-1', session: 's1', at: iso(10), text: FLAT }), place })
  })

  it('says the question of an open card, the last words of a session that ended, and nothing more of one not read', () => {
    expect(skipped({ asking: true, ask: { id: 'q1', questions: [{ question: 'Keep the old format?' }] } })).toMatchObject({ text: 'Keep the old format?' })
    expect(skipped({ lamp: 'finished' })).toEqual({ task: 'ABC-1', session: 's1', text: FLAT })
    expect(launchDraft(entry)).toEqual({ level: 'warning', notice: notice('eventLog.skipped', { task: 'ABC-1', session: 's1', text: '' }), place })
  })

  it('says that the session stopped on an error, unless a card of it asks (BTN-2731)', () => {
    const failed = { lamp: 'error', apiErrorKind: 'error', apiError: 'Request failed' }
    expect(skipped(failed)).toMatchObject({ text: 'Request failed', failed: true })
    expect(skipped({ ...failed, asking: true, ask: { id: 'q1', questions: [{ question: 'Keep the old format?' }] } })).not.toHaveProperty('failed')
  })

  it('is not written for a skip a person pressed', () => {
    expect(launchDraft({ ...entry, unanswered: undefined }, session() as never)).toBeNull()
  })
})

describe('the stop on every agent (BTN-2137)', () => {
  const claude = () => {
    const fold = new TranscriptFold(30)
    fold.push(JSON.stringify({ type: 'user', timestamp: iso(1), message: { role: 'user', content: 'ABC-1' } }))
    const message = { id: 'm1', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: QUESTION }], usage: { input_tokens: 1, output_tokens: 1 } }
    fold.push(JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: iso(10), message }))
    return fold.summary()
  }
  const codex = () => {
    const fold = new RolloutFold(30, false)
    const event = (seconds: number, payload: object) => fold.push(JSON.stringify({ timestamp: iso(seconds), type: 'event_msg', payload }))
    event(1, { type: 'task_started' })
    event(1, { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'ABC-1', text_elements: [] }] } })
    event(10, { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: QUESTION }], phase: 'final_answer' } })
    event(10, { type: 'task_complete', last_agent_message: QUESTION })
    return fold.summary()
  }
  const opencode = () => {
    const message = (id: string, seconds: number, data: object) => ({ id, at: START + seconds * 1000, data: JSON.stringify(data) })
    const part = (id: string, owner: string, seconds: number, said: string) => ({ id, message: owner, at: START + seconds * 1000, data: JSON.stringify({ type: 'text', text: said }) })
    const step = { role: 'assistant', path: { cwd: '/work', root: '/work' }, providerID: 'opencode', modelID: 'big-pickle', tokens: { input: 10 }, finish: 'stop' }
    return foldSession([message('m1', 1, { role: 'user' }), message('m2', 10, step)], [part('p1', 'm1', 1, 'ABC-1'), part('p2', 'm2', 10, QUESTION)])
  }
  const copilot = () => {
    const event = (seconds: number, type: string, data: object) => JSON.stringify({ type, data, id: `e${seconds}`, timestamp: iso(seconds), parentId: null })
    return foldEvents(
      [event(0, 'session.start', { sessionId: 's1', context: { cwd: '/work' } }), event(1, 'user.message', { content: 'ABC-1' }), event(10, 'assistant.message', { messageId: 'm1', content: QUESTION, toolRequests: [] })].join('\n'),
    )
  }

  it.each<[string, () => TranscriptSummary]>([
    ['claude', claude],
    ['codex', codex],
    ['opencode', opencode],
    ['copilot', copilot],
  ])('tells a question in words on %s', (agent, read) => {
    const summary = read()
    const told = waits(input({ sessions: [session({ agent, feed: summary.feed, lastActivityAt: summary.lastActivityAt })] }), LATE + 1)
    expect(told).toHaveLength(1)
    expect(told[0]!.notice.params).toMatchObject({ task: 'ABC-1', text: FLAT })
  })
})
