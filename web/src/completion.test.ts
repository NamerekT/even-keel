import { afterEach, describe, expect, it, vi } from 'vitest'
import { notice } from '../../src/notice/notice.js'
import { createFakeSource } from './live/fake.js'
import { cardTask, chainBlocks, waitingSessions } from './state.js'
import { completionNotices, completionTasks, landingTasks, moveNotices, quietTasks } from './completion.js'

afterEach(() => vi.useRealTimers())

function fixture() {
  vi.useFakeTimers()
  const state = createFakeSource('?chain=ask').snapshot().state!
  const session = state.sessions.find((each) => each.task === 'ABC-5')!
  session.asking = false
  session.ask = null
  state.sessions = [session]
  const tracker = state.trackers.find((each) => each.projects.includes('ABC'))!
  tracker.completionFailures = { ABC: [notice('tracker.completeRefused', { task: 'ABC-5' }, { detail: 'Due date required' })] }
  return { state, session, tracker }
}

describe('refused merged-task completion', () => {
  it('shows an error lamp on the card and row and removes the false header reply prompt', () => {
    const { state } = fixture()
    expect(cardTask(state, 'ABC')?.lamp).toBe('error')
    expect(chainBlocks(state, 'ABC').find((each) => each.id === 'ABC-5')?.lamp).toBe('error')
    expect(waitingSessions(state.sessions, state.tasks, completionTasks(state))).toEqual([])
    expect(completionNotices(state, 'ABC')).toHaveLength(1)
    expect(completionNotices(state, 'DEMO')).toEqual([])
  })

  it('keeps a real session question visible', () => {
    const { state, session } = fixture()
    session.asking = true
    expect(cardTask(state, 'ABC')?.lamp).toBe('waiting')
    expect(waitingSessions(state.sessions, state.tasks, completionTasks(state))).toEqual([session])
  })

  it('includes feed failures and hides them after the tracker reports the task closed', () => {
    const { state, tracker } = fixture()
    tracker.completionFailures = { 'feed-id': tracker.completionFailures!.ABC! }
    state.config.feeds.ABC = [{ id: 'feed-id' } as NonNullable<typeof state.config.feeds.ABC>[number]]
    expect(completionNotices(state, 'ABC')).toHaveLength(1)
    state.tasks.find((each) => each.id === 'ABC-5')!.status = { name: 'Done', category: 'Won' }
    expect(completionNotices(state, 'ABC')).toEqual([])
    expect(cardTask(state, 'ABC')?.lamp).toBe('done')
  })

  it('takes a done status the rules refuse for a refused close too', () => {
    const { state, tracker } = fixture()
    tracker.completionFailures = { ABC: [notice('statusMove.notDone', { task: 'ABC-5', status: 'Closed', level: 'profile' })] }
    expect(completionNotices(state, 'ABC').map((each) => each.code)).toEqual(['statusMove.notDone'])
    expect(completionTasks(state).has('ABC-5')).toBe(true)
  })
})

describe('a landing under way (BTN-1779)', () => {
  function landing() {
    const made = fixture()
    made.tracker.completionFailures = {}
    made.state.chain.landings = { ABC: [{ task: 'ABC-5', underway: true }] }
    return made
  }

  it('shows the merged task at work, not waiting for an answer, on the card, the row and the header', () => {
    const { state } = landing()
    expect(landingTasks(state)).toEqual(new Set(['ABC-5']))
    expect(cardTask(state, 'ABC')?.lamp).toBe('working')
    const row = chainBlocks(state, 'ABC').find((each) => each.id === 'ABC-5')
    expect(row).toMatchObject({ lamp: 'working', landing: true })
    expect(waitingSessions(state.sessions, state.tasks, quietTasks(state))).toEqual([])
  })

  it('keeps a real session question visible', () => {
    const { state, session } = landing()
    session.asking = true
    expect(cardTask(state, 'ABC')?.lamp).toBe('waiting')
    expect(waitingSessions(state.sessions, state.tasks, quietTasks(state))).toEqual([session])
  })

  it('does not take a landing that went back to its session for one under way', () => {
    const { state, session } = landing()
    state.chain.landings = { ABC: [{ task: 'ABC-5', resolving: true }] }
    // The turn after the return is checked and has no merge (BTN-1834).
    const lane = state.chain.active.find((each) => each.current?.task === 'ABC-5')!
    lane.current = { ...lane.current!, sessionId: session.sessionId, merge: { session: session.sessionId, state: 'unmerged', at: new Date().toISOString(), lastReply: null } }
    expect(landingTasks(state).size).toBe(0)
    expect(cardTask(state, 'ABC')?.lamp).toBe('waiting')
  })
})

describe('refused status moves', () => {
  it("shows a project's and its feeds' failed moves of open tasks only", () => {
    const { state, tracker } = fixture()
    tracker.completionFailures = {}
    const refused = notice('statusMove.refused', { task: 'ABC-5', status: 'In Progress', setting: 'start', level: 'profile' }, { detail: 'huly: HTTP 500' })
    tracker.moveFailures = { 'feed-id': [refused] }
    state.config.feeds.ABC = [{ id: 'feed-id' } as NonNullable<typeof state.config.feeds.ABC>[number]]
    expect(moveNotices(state, 'ABC')).toEqual([refused])
    expect(moveNotices(state, 'DEMO')).toEqual([])
    expect(completionTasks(state).size).toBe(0)
    state.tasks.find((each) => each.id === 'ABC-5')!.status = { name: 'Canceled', category: 'Lost' }
    expect(moveNotices(state, 'ABC')).toEqual([])
  })
})
