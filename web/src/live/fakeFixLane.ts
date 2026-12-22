import { fixEpisodeId, fixName } from '../../../src/chain/fix.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { landed, LANDED, withLamp } from './fakeFixGroup.js'
import { withGroupBase } from './fakeGroup.js'
import { ago, session } from './fakeSessions.js'

const LEAD = 'ABC-5'
const FIX = fixName('ABC')
const RED = '9f77142a5c0e3d1b7e6f4a2c8d9b0e1f2a3b4c5d'

type Step = (state: EvenKeelState) => EvenKeelState
type Lane = EvenKeelState['chain']['active'][number]

/**
 * `?chain=fixLane` (BTN-2291): ABC-5 runs on the workstation when main goes red, and the home server is free, so the fix
 * gets a lane of its own there, the last one (`MainFix.fixer`), and goes through its launch step by step. `&lane=head` —
 * the fix takes the head lane instead and ABC-5's session makes way for it.
 */
export function withFixLaneBase(state: EvenKeelState): EvenKeelState {
  const base = withGroupBase(state)
  return { ...base, chain: { ...base.chain, active: base.chain.active.filter((lane) => lane.machine !== 'srv') } }
}

/** No session yet, launched, idling before its prompt, at work without a line, with one, landing, landed. */
export function fixLaneSteps(lane: string | null): Step[] {
  const head = lane === 'head'
  const fixing = session(FIX, 38_000)
  const fresh = (): SessionView => ({ ...fixing, startedAt: ago(0), lastActivityAt: ago(0), contextTokens: 0, cache: null, action: null })
  return [
    (state) => red(head ? onHead(state) : onItsOwn(state)),
    (state) => launched(state, fixing.sessionId, head ? 'pc' : 'srv'),
    (state) => withSession(state, { ...fresh(), lamp: 'waiting', feed: [] }),
    (state) => withSession(state, { ...fresh(), lamp: 'working', feed: fixing.feed.slice(0, 1) }),
    (state) => withSession(state, { ...fixing, startedAt: ago(0.1), lastActivityAt: ago(0), contextTokens: 12_000 }),
    landing,
    (state) => (head ? landed : landedAside)(withoutLandings(state)),
  ]
}

function onItsOwn(state: EvenKeelState): EvenKeelState {
  const own: Lane = { project: 'ABC', machine: 'srv', fixOnly: true, current: starting(), paused: false, error: null }
  return { ...state, chain: { ...state.chain, active: [...state.chain.active, own] } }
}

function onHead(state: EvenKeelState): EvenKeelState {
  const active = state.chain.active.map((lane): Lane => {
    const held = lane.current
    if (held?.task !== LEAD || held.sessionId === null) return lane
    return { ...lane, current: starting(), interrupted: { task: LEAD, sessionId: held.sessionId, since: held.since, at: ago(0), commit: RED } }
  })
  return withLamp({ ...state, chain: { ...state.chain, active } }, LEAD, 'finished')
}

function starting(): NonNullable<Lane['current']> {
  return { task: FIX, sessionId: null, since: ago(0), starting: ago(0) }
}

function red(state: EvenKeelState): EvenKeelState {
  const episodes = state.fixes.ABC ?? []
  return { ...state, fixes: { ...state.fixes, ABC: [...episodes, { id: fixEpisodeId(FIX, episodes.length + 1), red: RED, at: ago(0), end: null }] } }
}

function launched(state: EvenKeelState, sessionId: string, machine: string): EvenKeelState {
  const active = state.chain.active.map((lane) => (lane.current?.task === FIX ? { ...lane, current: { task: FIX, sessionId, since: lane.current.since } } : lane))
  const id = state.fixes.ABC!.at(-1)!.id
  const run = { sessionId, at: ago(0), how: 'launch' as const, resumed: 0, answers: 0, machine }
  return { ...state, chain: { ...state.chain, active }, taskSessions: { ...state.taskSessions, [id]: [run] } }
}

function withSession(state: EvenKeelState, view: SessionView): EvenKeelState {
  return { ...state, sessions: [...state.sessions.filter((each) => each.task !== FIX), view] }
}

function landing(state: EvenKeelState): EvenKeelState {
  return { ...withLamp(state, FIX, 'waiting'), chain: { ...state.chain, landings: { ABC: [{ task: FIX, underway: true }] } } }
}

function withoutLandings(state: EvenKeelState): EvenKeelState {
  const { landings: _, ...chain } = state.chain
  return { ...state, chain }
}

/** The lane opened for the fix alone goes with it. */
function landedAside(state: EvenKeelState): EvenKeelState {
  const episodes = state.fixes.ABC!.map((episode) => (episode.end === null ? { ...episode, end: { at: ago(0), how: 'landed' as const, commit: LANDED } } : episode))
  return {
    ...withLamp(state, FIX, 'finished'),
    chain: { ...state.chain, active: state.chain.active.filter((lane) => lane.current?.task !== FIX) },
    fixes: { ...state.fixes, ABC: episodes },
  }
}
