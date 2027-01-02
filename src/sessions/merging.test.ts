import { describe, expect, it } from 'vitest'
import type { MergeFact } from '../chain/model.js'
import type { ActiveChainView, EvenKeelState, SessionView } from '../state.js'
import { MERGE_CHECK_MS, mergingTasks } from './merging.js'

const ENDED = '2026-11-28T16:05:10.000Z'
const now = (ms: number) => new Date(Date.parse(ENDED) + ms)

const session = (over: Partial<SessionView> = {}): SessionView =>
  ({ task: 'ABC-1', sessionId: 's1', lamp: 'waiting', startedAt: '2026-11-28T15:30:00.000Z', lastActivityAt: ENDED, ...over }) as SessionView

const lane = (merge?: MergeFact, sessionId = 's1'): ActiveChainView => ({
  project: 'ABC',
  current: { task: 'ABC-1', sessionId, since: '2026-11-28T15:30:00.000Z', ...(merge !== undefined && { merge }) },
  paused: false,
  error: null,
})

const fact = (state: MergeFact['state'], at: string, sessionId = 's1'): MergeFact => ({ session: sessionId, state, at, lastReply: ENDED })

function source(lanes: ActiveChainView[], sessions: SessionView[], landings: NonNullable<EvenKeelState['chain']['landings']> = {}) {
  return { chain: { active: lanes, landings }, sessions } as Pick<EvenKeelState, 'chain' | 'sessions'>
}

describe('mergingTasks (BTN-1834)', () => {
  it('takes an ended turn not checked yet as merging, until the check is overdue', () => {
    const state = source([lane()], [session()])
    expect(mergingTasks(state, now(5_000))).toEqual(new Set(['ABC-1']))
    expect(mergingTasks(state, now(MERGE_CHECK_MS - 1))).toEqual(new Set(['ABC-1']))
    expect(mergingTasks(state, now(MERGE_CHECK_MS))).toEqual(new Set())
  })

  it('keeps a merged task merging past the wait until it closes', () => {
    const state = source([lane(fact('merged', '2026-11-28T16:05:21.000Z'))], [session()])
    expect(mergingTasks(state, now(10 * MERGE_CHECK_MS))).toEqual(new Set(['ABC-1']))
  })

  it('lets a checked turn without a merge be a question at once', () => {
    const state = source([lane(fact('unmerged', '2026-11-28T16:05:12.000Z'))], [session()])
    expect(mergingTasks(state, now(3_000))).toEqual(new Set())
  })

  it('takes a turn a restart broke off as a question before any check (BTN-2829)', () => {
    const state = source([lane()], [session({ cutOff: true })])
    expect(mergingTasks(state, now(5_000))).toEqual(new Set())
  })

  it('keeps a broken-off turn found merged merging: the process may have died after the merge (BTN-2829)', () => {
    const state = source([lane(fact('merged', '2026-11-28T16:05:21.000Z'))], [session({ cutOff: true })])
    expect(mergingTasks(state, now(25_000))).toEqual(new Set(['ABC-1']))
  })

  it('takes a check older than the last turn as no check: the new turn waits for its own', () => {
    const older = '2026-11-28T16:01:00.000Z'
    expect(mergingTasks(source([lane(fact('unmerged', older))], [session()]), now(3_000))).toEqual(new Set(['ABC-1']))
    expect(mergingTasks(source([lane(fact('merged', older))], [session()]), now(MERGE_CHECK_MS))).toEqual(new Set())
  })

  it('reads a check of another session of the task as none', () => {
    const state = source([lane(fact('unmerged', '2026-11-28T16:05:12.000Z', 's0'))], [session()])
    expect(mergingTasks(state, now(3_000))).toEqual(new Set(['ABC-1']))
  })

  it('counts from the start a session that never wrote', () => {
    const state = source([lane()], [session({ lastActivityAt: null, startedAt: ENDED })])
    expect(mergingTasks(state, now(MERGE_CHECK_MS - 1))).toEqual(new Set(['ABC-1']))
  })

  it('leaves out a session that is not its lane current one, and a lane without a session', () => {
    expect(mergingTasks(source([lane(undefined, 's2')], [session()]), now(3_000))).toEqual(new Set())
    expect(mergingTasks(source([{ ...lane(), current: null }], [session()]), now(3_000))).toEqual(new Set())
    expect(mergingTasks(source([lane()], []), now(3_000))).toEqual(new Set())
  })

  it('takes a landing under way as merging whatever the lane says', () => {
    const state = source([lane(fact('unmerged', '2026-11-28T16:05:12.000Z'))], [session()], { ABC: [{ task: 'ABC-1', underway: true }, { task: 'ABC-2', resolving: true }] })
    expect(mergingTasks(state, now(3_000))).toEqual(new Set(['ABC-1']))
  })
})
