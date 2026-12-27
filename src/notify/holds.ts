import type { AccountView } from '../account/model.js'
import { accountNameOf } from '../account/name.js'
import type { ConsentCard } from '../browser/consents.js'
import { pushStatus } from '../ci/model.js'
import { pageEvents, type EventsInput } from '../event-log/page-events.js'
import { stopOf } from '../event-log/stops.js'
import { resetList, resetMinute } from '../limits/resets.js'
import type { MachineSignIn } from '../link/view.js'
import { DEFAULT_BRANCH } from '../settings/defaults.js'
import { secretNames } from '../secret-requests/outcome.js'
import type { SecretRequestCard } from '../secret-requests/requests.js'
import type { Closing } from './closing.js'

/**
 * An event with no question that closes once the state it told of ends (BTN-2074, `docs/notify.md`): the chain held on
 * an error, its limit with no other account (`account` — the active one when it was sent), a red main, a sign-in
 * ending (`account` — the folder key, `machine` — a machine elsewhere's, `at` — the end it told of), a task's session that stopped and waits (BTN-2137,
 * `at` — its stop, `stopOf`), the same of a task unattended mode skipped (BTN-2139), out of the chain's lanes, the
 * accounts' limit resets that end at `at`, to the minute (BTN-981).
 */
export type Hold =
  | { kind: 'chain'; project: string }
  | { kind: 'limit'; project: string; account: string }
  | { kind: 'red'; project: string }
  | { kind: 'signIn'; machine?: string; account: string; at: string }
  | { kind: 'reset'; accounts: string[]; at: string }
  | { kind: 'stop'; project: string; session: string; at: string }
  | { kind: 'skip'; project: string; task: string; session: string; at: string }

/** A session as a stop told of it sees it now: the stop it rests at, going on, ended, or not read yet. */
type Rest = { at: string } | 'going' | 'ended' | 'unknown'

/**
 * A project's chain, all its lanes at once: one held on an error, one on the limit, one not paused. A project's main:
 * red now; green on its counted CI; `clear` — not red, with no counted CI to say green; `pending` — a push being judged.
 * `stops` — the session of every lane's current task; `secrets` — the secret requests and the browsers' cards open now
 * (`secretKey`). `skipped` — the skipped tasks by project, `left` — the sessions read of them.
 */
export interface Holds {
  projects: ReadonlySet<string>
  chains: Record<string, { held: boolean; limit: boolean; going: boolean }>
  main: Record<string, 'red' | 'green' | 'clear' | 'pending'>
  branches: Record<string, string>
  stops: Record<string, Rest>
  secrets: ReadonlySet<string>
  skipped: Record<string, readonly string[]>
  left: Record<string, Rest>
  account: AccountView
  /** The folders of each machine elsewhere the hub has heard since it started. */
  machines: Record<string, MachineSignIn['accounts']>
  /** The machines the hub has now; `undefined` — the state does not tell. */
  live?: readonly string[]
}

export type HoldsInput = EventsInput & {
  machineSignIns?: readonly Pick<MachineSignIn, 'machine' | 'accounts'>[]
  liveMachines?: readonly string[]
  secretRequests?: readonly (Pick<SecretRequestCard, 'task' | 'chat'> & { fields: readonly { name: string }[] })[]
  browserConsents?: readonly Pick<ConsentCard, 'id' | 'task' | 'chat'>[]
  account: AccountView
  config: { projects: Record<string, { branch: string }> }
}

export const NO_HOLDS: Holds = Object.freeze({ projects: new Set<string>(), chains: {}, main: {}, branches: {}, stops: {}, secrets: new Set<string>(), skipped: {}, left: {}, account: { active: '', accounts: [] } as unknown as AccountView, machines: {} })

/** A secret request's key: the chat or the task that asks, and the secret's name. */
export const secretKey = (owner: string, name: string): string => `${owner}|${name}`

/** A browser's card (BTN-2209) among the secret requests: it closes as one does, by its id in place of a name. */
export const consentKey = (id: string): string => `consent|${id}`

function restOf(session: HoldsInput['sessions'][number] | undefined): Rest {
  if (session === undefined) return 'unknown'
  const stop = stopOf(session)
  return stop !== null ? { at: stop.at } : session.lamp === 'finished' ? 'ended' : 'going'
}

/** The holds of the state the hub built: its chains' lanes, its red mains (`pageEvents`) and CI, its accounts. */
export function holdsOf(state: HoldsInput): Holds {
  const chains: Holds['chains'] = {}
  const stops: Holds['stops'] = {}
  for (const lane of state.chain.active) {
    const id = lane.current?.sessionId ?? null
    if (id !== null) stops[id] = restOf(state.sessions.find((each) => each.sessionId === id))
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
  const skipped = state.chain.skipped
  const away = new Set(Object.values(skipped).flat())
  const left = Object.fromEntries(state.sessions.filter((each) => away.has(each.task)).map((each) => [each.sessionId, restOf(each)]))
  const asked = [
    ...(state.secretRequests ?? []).map((card) => ({ owner: card.chat ?? card.task, name: secretNames(card.fields) })),
    ...(state.browserConsents ?? []).map((card) => ({ owner: card.chat ?? card.task, name: consentKey(card.id) })),
  ]
  const secrets = new Set(asked.flatMap(({ owner, name }) => (owner === null ? [] : [secretKey(owner, name)])))
  const machines = Object.fromEntries((state.machineSignIns ?? []).map((each) => [each.machine, each.accounts]))
  return { projects: new Set(Object.keys(state.config.projects)), chains, main, branches, stops, secrets, skipped, left, account: state.account, machines, ...(state.liveMachines !== undefined && { live: state.liveMachines }) }
}

/**
 * How the state a hold told of ended; `null` — it still holds, or it cannot be told yet. `seen` — the projects whose
 * chain the state has shown since the hub started: one not seen yet says nothing of a chain gone.
 */
export function holdClosing(hold: Hold, holds: Holds, seen: ReadonlySet<string>, now: Date = new Date()): Closing | null {
  if (hold.kind === 'reset') return resetClosing(hold, holds.account, now)
  if (hold.kind === 'signIn') return hold.machine === undefined ? signInClosing(hold, holds.account) : machineSignInClosing(hold, hold.machine, holds)
  if (!holds.projects.has(hold.project)) return holds.projects.size > 0 ? { how: 'stale' } : null
  if (hold.kind === 'red') {
    const main = holds.main[hold.project]
    const green = main === 'green' || (main === 'clear' && seen.has(hold.project))
    return green ? { how: 'green', branch: holds.branches[hold.project] ?? DEFAULT_BRANCH } : null
  }
  // The chain went on without the task, or ended: only the task and its session say whether the skip still waits.
  if (hold.kind === 'skip') {
    const unread = (holds.skipped[hold.project] ?? []).includes(hold.task) ? 'unknown' : undefined
    return stopClosing(hold, holds.stops[hold.session] ?? holds.left[hold.session] ?? unread)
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
function stopClosing(hold: Extract<Hold, { kind: 'stop' | 'skip' }>, now: Rest | undefined): Closing | null {
  if (now === undefined) return { how: 'stale' }
  if (now === 'unknown') return null
  if (now === 'ended') return { how: 'ended' }
  return now !== 'going' && now.at === hold.at ? null : { how: 'answered' }
}

/**
 * Gone from every account before its end — used, after it — expired. A reading that failed says neither: the end that
 * passed without one only makes the message no longer current.
 */
function resetClosing(hold: Extract<Hold, { kind: 'reset' }>, view: AccountView, now: Date): Closing | null {
  if (view.accounts.length === 0) return null
  const entries = view.accounts.filter((each) => hold.accounts.includes(each.key))
  if (entries.some((entry) => resetList(entry.limits?.resets).some((reset) => resetMinute(reset) === hold.at))) return null
  const read = entries.every((entry) => entry.limits?.resets !== undefined)
  if (now.getTime() < Date.parse(hold.at)) return read ? { how: entries.length === 0 ? 'stale' : 'resetUsed' } : null
  return { how: read && entries.length > 0 ? 'resetExpired' : 'stale' }
}

function signInClosing(hold: Extract<Hold, { kind: 'signIn' }>, view: AccountView): Closing | null {
  if (view.accounts.length === 0) return null
  const entry = view.accounts.find((each) => each.key === hold.account)
  if (entry === undefined) return { how: 'stale' }
  return entry.needsLogin ? null : laterEnd(hold.at, entry.loginExpiresAt)
}

/** A machine not heard since the hub started says nothing of its folders; one revoked has none left. */
function machineSignInClosing(hold: Extract<Hold, { kind: 'signIn' }>, machine: string, holds: Holds): Closing | null {
  if (holds.live !== undefined && !holds.live.includes(machine)) return { how: 'stale' }
  const folders = holds.machines[machine]
  if (folders === undefined) return null
  const folder = folders.find((each) => each.key === hold.account)
  if (folder === undefined) return { how: 'stale' }
  return folder.signedIn ? laterEnd(hold.at, folder.loginExpiresAt) : null
}

const laterEnd = (told: string, now: string | null | undefined): Closing | null => (now != null && Date.parse(now) > Date.parse(told) ? { how: 'signedIn' } : null)
