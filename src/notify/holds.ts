import type { AccountView } from '../account/model.js'
import { accountNameOf } from '../account/name.js'
import { pushStatus } from '../ci/model.js'
import { pageEvents, type EventsInput } from '../event-log/page-events.js'
import { stopOf } from '../event-log/stops.js'
import { DEFAULT_BRANCH } from '../settings/defaults.js'
import type { Closing } from './closing.js'

/**
 * An event with no question that closes once the state it told of ends (BTN-2074, `docs/notify.md`): the chain held on
 * an error, its limit with no other account (`account` — the active one when it was sent), a red main, a sign-in
 * ending (`account` — the folder key, `at` — the end it told of), a task's session that stopped and waits (BTN-2137,
 * `at` — its stop, `stopOf`).
 */
export type Hold =
  | { kind: 'chain'; project: string }
  | { kind: 'limit'; project: string; account: string }
  | { kind: 'red'; project: string }
  | { kind: 'signIn'; account: string; at: string }
  | { kind: 'stop'; project: string; session: string; at: string }

/**
 * A project's chain, all its lanes at once: one held on an error, one on the limit, one not paused. A project's main:
 * red now; green on its counted CI; `clear` — not red, with no counted CI to say green; `pending` — a push being judged.
 * `stops` — the session of every lane's current task: the stop it rests at, going on, ended, or not read yet.
 */
export interface Holds {
  projects: ReadonlySet<string>
  chains: Record<string, { held: boolean; limit: boolean; going: boolean }>
  main: Record<string, 'red' | 'green' | 'clear' | 'pending'>
  branches: Record<string, string>
  stops: Record<string, { at: string } | 'going' | 'ended' | 'unknown'>
  account: AccountView
}

export type HoldsInput = EventsInput & {
  account: AccountView
  config: { projects: Record<string, { branch: string }> }
}

export const NO_HOLDS: Holds = Object.freeze({ projects: new Set<string>(), chains: {}, main: {}, branches: {}, stops: {}, account: { active: '', accounts: [] } as unknown as AccountView })

/** The holds of the state the hub built: its chains' lanes, its red mains (`pageEvents`) and CI, its accounts. */
export function holdsOf(state: HoldsInput): Holds {
  const chains: Holds['chains'] = {}
  const stops: Holds['stops'] = {}
  for (const lane of state.chain.active) {
    const id = lane.current?.sessionId ?? null
    const session = id === null ? undefined : state.sessions.find((each) => each.sessionId === id)
    const stop = session === undefined ? null : stopOf(session)
    if (id !== null) stops[id] = session === undefined ? 'unknown' : stop !== null ? { at: stop.at } : session.lamp === 'finished' ? 'ended' : 'going'
    const chain = (chains[lane.project] ??= { held: false, limit: false, going: false })
    if (lane.paused && lane.error !== null) chain.held = true
    if (lane.limitUntil !== undefined || lane.modelWeek !== undefined || (lane.paused && lane.error?.code === 'chain.limitSpent')) chain.limit = true
    if (!lane.paused) chain.going = true
  }
  const red = new Set(pageEvents(state).flatMap((event) => (event.kind === 'red' ? [event.project] : [])))
  const main: Holds['main'] = {}
  const branches: Holds['branches'] = {}
  for (const [project, settings] of Object.entries(state.config.projects)) {
    branches[project] = settings.branch
    const ci = settings.ci
    const counted = ci.guard ? (state.ci[project] ?? []).filter((view) => ci.kinds.includes(view.kind)) : []
    const looks = counted.map((view) => (view.current === null ? null : pushStatus(view.current.runs.map((each) => each.run))))
    main[project] = red.has(project) ? 'red' : counted.length === 0 ? 'clear' : looks.includes('success') && !looks.includes('failure') ? 'green' : 'pending'
  }
  return { projects: new Set(Object.keys(state.config.projects)), chains, main, branches, stops, account: state.account }
}

/**
 * How the state a hold told of ended; `null` — it still holds, or it cannot be told yet. `seen` — the projects whose
 * chain the state has shown since the hub started: one not seen yet says nothing of a chain gone.
 */
export function holdClosing(hold: Hold, holds: Holds, seen: ReadonlySet<string>): Closing | null {
  if (hold.kind === 'signIn') return signInClosing(hold, holds.account)
  if (!holds.projects.has(hold.project)) return holds.projects.size > 0 ? { how: 'stale' } : null
  if (hold.kind === 'red') {
    const main = holds.main[hold.project]
    const green = main === 'green' || (main === 'clear' && seen.has(hold.project))
    return green ? { how: 'green', branch: holds.branches[hold.project] ?? DEFAULT_BRANCH } : null
  }
  const chain = holds.chains[hold.project]
  if (chain === undefined) return seen.has(hold.project) ? { how: 'stale' } : null
  if (hold.kind === 'stop') return stopClosing(hold, holds.stops[hold.session])
  if (hold.kind === 'chain') return chain.held || !chain.going ? null : { how: 'resumed' }
  if (chain.limit) return null
  const view = holds.account
  const active = view.accounts.find((entry) => entry.key === view.active)
  if (active === undefined) return null
  return active.key === hold.account ? { how: 'reset' } : { how: 'switched', name: accountNameOf(active, view.accounts) }
}

/** Answered once the session goes on or stopped anew; no longer current once its task left the chain or got a new session. */
function stopClosing(hold: Extract<Hold, { kind: 'stop' }>, now: Holds['stops'][string] | undefined): Closing | null {
  if (now === undefined) return { how: 'stale' }
  if (now === 'unknown') return null
  if (now === 'ended') return { how: 'ended' }
  return now !== 'going' && now.at === hold.at ? null : { how: 'answered' }
}

function signInClosing(hold: Extract<Hold, { kind: 'signIn' }>, view: AccountView): Closing | null {
  if (view.accounts.length === 0) return null
  const entry = view.accounts.find((each) => each.key === hold.account)
  if (entry === undefined) return { how: 'stale' }
  if (entry.needsLogin || entry.loginExpiresAt === null) return null
  return Date.parse(entry.loginExpiresAt) > Date.parse(hold.at) ? { how: 'signedIn' } : null
}
