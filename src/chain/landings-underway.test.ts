import { describe, expect, it, vi } from 'vitest'
import type { LandOutcome } from '../git/landing.js'
import type { MachinePort } from '../machine/port.js'
import { notice } from '../notice/notice.js'
import { done, setup, task } from './dispatcher.fixture.js'
import { emptyChainState, type ChainState } from './dispatcher.js'
import type { HandoffSession } from './relay.js'

const handoff = (sessionId: string): HandoffSession => ({
  sessionId,
  agentId: sessionId.slice(0, 8),
  account: 'global',
  cwd: 'D:/work/abc',
  workdir: 'D:/work/abc/.claude/worktrees/abc-1',
  branch: 'abc-1/task',
  transcript: null,
  lastReplyAt: '2026-09-26T11:50:00.000Z',
  recent: [],
  lastMessage: 'Merged.',
  checkpoint: null,
  pullRequest: null,
})

const runningState = (): ChainState => ({
  ...emptyChainState(),
  active: [{ project: 'ABC', current: { task: 'ABC-1', sessionId: 's1', since: '2026-09-26T11:00:00.000Z' }, paused: false, error: null }],
})

/** Each landing waits until the test settles it. */
function held() {
  let open: ((outcome: LandOutcome) => void) | undefined
  const land = () => new Promise<LandOutcome>((resolve) => (open = resolve))
  return { land, settle: (outcome: LandOutcome) => open!(outcome) }
}

function context(land: (project: string, task: string) => Promise<LandOutcome>, landingWaitMs?: number, merged?: MachinePort['merged']) {
  const made = setup({ state: runningState(), live: { 'ABC-1': 's1' }, land, ...(landingWaitMs !== undefined && { landingWaitMs }), ...(merged !== undefined && { merged }) })
  made.handoffs['ABC-1'] = handoff('s1')
  return made
}

async function step(made: ReturnType<typeof setup>, tasks = [task('ABC-1'), task('ABC-2')]) {
  made.dispatcher.setTasks('ABC', tasks)
  await made.dispatcher.idle()
}

async function settled(made: ReturnType<typeof setup>) {
  await new Promise((resolve) => setTimeout(resolve, 10))
  await made.dispatcher.idle()
}

describe('The landing the page sees under way (BTN-1779)', () => {
  it('is under way while it goes on behind the chain', async () => {
    const landing = held()
    const made = context(landing.land, 0)
    await step(made)
    expect(made.dispatcher.landingFacts()).toEqual({ ABC: [{ task: 'ABC-1', underway: true }] })

    landing.settle({ state: 'landed' })
    await settled(made)
    expect(made.dispatcher.state.landings.ABC).toBeUndefined()
    expect(made.dispatcher.landingFacts()).toEqual({})
  })

  it('holds the carry also after its chain stopped, until it is over (EKR-277)', async () => {
    const landing = held()
    const made = context(landing.land, 0)
    await step(made)
    made.dispatcher.stop('ABC')
    await made.dispatcher.idle()
    expect(made.dispatcher.state.active).toEqual([])
    expect(made.dispatcher.landingUnderway('ABC')).toBe(true)

    landing.settle({ state: 'landed' })
    await settled(made)
    expect(made.dispatcher.landingUnderway('ABC')).toBe(false)
  })

  it('is not under way once the landing went back to its session', async () => {
    const made = context(async () => ({ state: 'returned', remote: 'origin', files: ['docs/notes.md'] }))
    await step(made)
    expect(made.relays).toHaveLength(1)
    expect(made.dispatcher.landingFacts()).toEqual({ ABC: [{ task: 'ABC-1', resolving: true }] })
  })

  it('is under way while it waits to try the remote again', async () => {
    const network: LandOutcome = { state: 'failed', transient: 'network', failure: notice('sync.fetch', { remote: 'origin' }, { detail: 'Could not resolve host' }) }
    const made = context(async () => network)
    await step(made)
    expect(made.dispatcher.landingFacts()).toEqual({ ABC: [{ task: 'ABC-1', underway: true }] })
  })
})

describe("The lane's merge fact of the session's last turn (BTN-1834)", () => {
  const merge = (made: ReturnType<typeof setup>) => made.dispatcher.state.active[0]?.current?.merge
  const CHECKED = '2026-09-26T12:00:00.000Z'

  it('is merged once the landing went through, and stays so after the hub reads the state back', async () => {
    const made = context(async () => ({ state: 'landed' }))
    await step(made)
    expect(merge(made)).toEqual({ session: 's1', state: 'merged', at: CHECKED, lastReply: '2026-09-26T11:50:00.000Z' })
    expect(made.saved.at(-1)?.active[0]?.current?.merge?.state).toBe('merged')
  })

  it('stays merged when the next pass finds nothing to land: the remote has it, the tracker has not closed the task', async () => {
    let outcome: LandOutcome = { state: 'landed' }
    const merged = vi.fn(async () => ['c0ffee1'])
    const made = context(async () => outcome, undefined, merged)
    await step(made)
    outcome = { state: 'none' }
    await step(made)
    expect(merge(made)?.state).toBe('merged')
    // Once, ahead of the first landing (BTN-1887): a merged turn's fact stands.
    expect(merged).toHaveBeenCalledTimes(1)
  })

  it('asks the checkout once a turn when nothing lands: not merged, then merged after the next turn', async () => {
    let commits: string[] = []
    const merged = vi.fn(async () => commits)
    const made = context(async () => ({ state: 'none' }), undefined, merged)
    await step(made)
    expect(merge(made)?.state).toBe('unmerged')
    await step(made)
    expect(merged).toHaveBeenCalledTimes(1)

    commits = ['c0ffee1']
    made.clock.now = new Date('2026-09-26T12:10:00Z')
    made.handoffs['ABC-1'] = { ...handoff('s1'), lastReplyAt: '2026-09-26T12:09:00.000Z' }
    await step(made)
    expect(merge(made)).toEqual({ session: 's1', state: 'merged', at: '2026-09-26T12:10:00.000Z', lastReply: '2026-09-26T12:09:00.000Z' })
  })

  it('is checked ahead of the landing, also while it waits for its turn behind another task', async () => {
    const landing = held()
    const merged = vi.fn(async () => ['c0ffee1'])
    const made = setup({
      state: {
        ...emptyChainState(),
        active: [
          { project: 'ABC', current: { task: 'ABC-1', sessionId: 's1', since: '2026-09-26T11:00:00.000Z' }, paused: false, error: null },
          { project: 'ABC', current: { task: 'ABC-2', sessionId: 's2', since: '2026-09-26T11:00:00.000Z' }, paused: false, error: null },
        ],
      },
      live: { 'ABC-1': 's1', 'ABC-2': 's2' },
      land: landing.land,
      landingWaitMs: 0,
      merged,
    })
    made.handoffs['ABC-1'] = handoff('s1')
    made.handoffs['ABC-2'] = handoff('s2')
    await step(made)
    expect(made.log).toContain('chain: ABC-2 waits to land until the landing of ABC-1 is over')
    expect(made.dispatcher.state.active.map((lane) => lane.current?.merge?.state)).toEqual(['merged', 'merged'])
  })

  it('is left unset when the checkout cannot be asked: the page waits out the check', async () => {
    const made = context(async () => ({ state: 'none' }), undefined, async () => {
      throw new Error('the machine did not answer')
    })
    await step(made)
    expect(merge(made)).toBeUndefined()
  })
})
