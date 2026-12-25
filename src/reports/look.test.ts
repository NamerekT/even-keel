import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../account/model.js'
import { limitWaits, reportWaits, workingNow, type LookState } from './look.js'

const NOW = new Date('2026-12-14T10:30:00.000Z')
const AT = '2026-12-14T10:00:00.000Z'

const session = (over: object = {}) => ({
  task: 'ABC-1',
  sessionId: 's1',
  agent: 'claude',
  account: 'john@example.com',
  lamp: 'waiting',
  checkpoint: false,
  waitingFor: null,
  startupDialog: null,
  asking: false,
  ask: null,
  apiError: null,
  apiErrorKind: null,
  startedAt: AT,
  lastActivityAt: AT,
  feed: [{ at: AT, kind: 'text', text: 'Keep the cache?' }],
  ...over,
})
const lane = (over: object = {}) => ({ project: 'p1', current: { task: 'ABC-1', sessionId: 's1', since: AT }, paused: false, error: null, ...over })
const task = (id: string, over: object = {}) => ({ id, project: 'p1', title: `Title of ${id}`, question: false, status: { name: 'Todo', category: 'ToDo' }, ...over })
const state = (over: object = {}): LookState =>
  ({ chain: { active: [], skipped: {}, landings: {} }, sessions: [], tasks: [task('ABC-1'), task('ABC-2')], trackers: [], unattended: false, ...over }) as unknown as LookState
const chain = (over: object = {}) => ({ active: [], skipped: {}, landings: {}, ...over })

describe('who waits for a person', () => {
  it('names a question of the current session as it was asked, with its chat to answer in', () => {
    const asks = session({ asking: true, ask: { id: 'q', questions: [{ question: 'Which one?' }] } })
    expect(reportWaits(state({ chain: chain({ active: [lane()] }), sessions: [asks] }), 'p1', NOW)).toEqual([
      { task: 'ABC-1', title: 'Title of ABC-1', why: 'asks', text: 'Which one?', chat: true },
    ])
  })

  it('takes a session that ended its turn with a question in words', () => {
    const waits = reportWaits(state({ chain: chain({ active: [lane()] }), sessions: [session()] }), 'p1', NOW)
    expect(waits).toMatchObject([{ task: 'ABC-1', why: 'asks', text: 'Keep the cache?', chat: true }])
  })

  it('takes a skipped task while its session stands, and not one skipped with no session', () => {
    const skipped = { p1: ['ABC-1', 'ABC-2'] }
    expect(reportWaits(state({ chain: chain({ skipped }), sessions: [session()] }), 'p1', NOW)).toMatchObject([{ task: 'ABC-1', why: 'skipped', chat: true }])
    expect(reportWaits(state({ chain: chain({ skipped }), sessions: [session({ lamp: 'finished' })] }), 'p1', NOW)).toEqual([])
  })

  it('takes an open task with the question label once, with no chat to open, and leaves other projects out', () => {
    const tasks = [task('ABC-2', { question: true }), task('ABC-3', { question: true, status: { name: 'Done', category: 'Won' } }), task('XYZ-1', { question: true, project: 'p2' })]
    expect(reportWaits(state({ tasks }), 'p1', NOW)).toEqual([{ task: 'ABC-2', title: 'Title of ABC-2', why: 'question', text: null, chat: false }])
    const both = state({ tasks: [task('ABC-1', { question: true })], chain: chain({ active: [lane()] }), sessions: [session()] })
    expect(reportWaits(both, 'p1', NOW).map(({ why }) => why)).toEqual(['asks'])
  })
})

describe('what works now', () => {
  const sessions = [session({ lamp: 'working' }), session({ task: 'ABC-2', sessionId: 's2' }), session({ task: 'chat-1', sessionId: 's3', lamp: 'working' }), session({ task: 'ABC-4', sessionId: 's5', copyOf: 's4', lamp: 'working' })]
  const launches = [{ project: 'p1', task: 'ABC-1', sessionId: 's1' }, { project: 'p1', task: 'ABC-2', sessionId: 's2' }, { project: 'p2', task: 'ABC-4', sessionId: 's4' }]

  it('takes the working sessions the chain launched, a copy by the one it is of, and no chat', () => {
    expect(workingNow(sessions as never, launches as never, () => '', new Set())).toEqual([
      { project: 'p1', task: 'ABC-1', machine: '' },
      { project: 'p2', task: 'ABC-4', machine: '' },
    ])
  })

  it('leaves out a session asleep until its own alarm (BTN-2462)', () => {
    expect(workingNow([session({ lamp: 'working', wake: { at: AT } })] as never, launches as never, () => '', new Set())).toEqual([])
  })

  it('leaves out what a machine off the link last said', () => {
    expect(workingNow(sessions as never, launches as never, (id) => (id === 's1' ? 'm2' : ''), new Set(['m2']))).toEqual([{ project: 'p2', task: 'ABC-4', machine: '' }])
  })
})

describe('the waits for a limit', () => {
  const entry = (over: object = {}) => ({ key: 'main', agent: 'claude', status: { email: 'john@example.com' }, limits: null, ...over }) as unknown as AccountEntry
  const accounts = (machine: string) => (machine === '' ? [entry(), entry({ key: 'spare', status: { email: 'jane@example.com' } })] : [entry({ key: 'x', status: { email: 'max@example.com' } })])
  const waits = (over: object, account = 'spare', sessions: object[] = []) =>
    limitWaits(state({ chain: chain({ active: [lane(over)] }), sessions }), { machineOf: (id) => id ?? '', accounts, choice: () => account })

  it('is of the account the session runs on, or the one the next would start on', () => {
    expect(waits({ limitUntil: AT }, 'spare', [session({ lamp: 'limit' })])).toEqual([{ project: 'p1', machine: '', account: 'claude:john@example.com' }])
    expect(waits({ modelWeek: { model: 'Fable' }, current: null })).toEqual([{ project: 'p1', machine: '', account: 'claude:jane@example.com' }])
  })

  it('reads the account of a lane on another machine there', () => {
    expect(waits({ machine: 'm2', limitUntil: AT }, 'spare', [session({ account: 'max@example.com' })])).toEqual([{ project: 'p1', machine: 'm2', account: 'claude:max@example.com' }])
  })

  it('is none of a paused chain or of one with no limit', () => {
    expect(waits({ limitUntil: AT, paused: true })).toEqual([])
    expect(waits({})).toEqual([])
  })
})
