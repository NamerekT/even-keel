import type { AccountEntry } from '../../src/account/model.js'
import type { EvenKeelState, MachineAbout, MachineRequest, MachineSignIn, MachineView } from '../../src/state.js'
import type { JoinRequest } from '../../src/jobs/model.js'
import { matchPath } from 'react-router'
import { sameEmail } from '../../src/account/same-account.js'
import { CLAUDE } from '../../src/claude/name.js'
import { WAYS, type Way } from './accountAdd.js'
import { accountName } from './accountName.js'
import { paysPerToken, PROVIDERS, type Provider } from './accounts.js'
import { MACHINE_PARAM } from './machineView.js'
import { HUB_PLACE } from './signin/target.js'
import { machineGaps, machineTokens, subscriptionEmail, type MachineGap } from './machineSignIn.js'

const KEY = 'addMachine'

/**
 * Where the window that adds a machine stands (BTN-1056), from the address: `new` — the address step, a machine's id
 * — the step of a machine that joined (the toast and a reload open it there); `null` — closed.
 */
export function addMachineOf(search: URLSearchParams): string | null {
  const value = search.get(KEY)
  return value === null || value === '' ? null : value
}

export function withAddMachine(search: string, at: string | null): string {
  const params = new URLSearchParams(search)
  if (at === null) params.delete(KEY)
  else params.set(KEY, at)
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

/** The machine the string was issued for, once it joined with it. */
export function joinedMachine(machines: MachineView[], machine: string): MachineView | undefined {
  return machines.find((each) => each.id === machine && each.joinedAt !== null && each.revokedAt === null)
}

/** The colours the hub's live machines have, the own one's too: a new machine is offered one none of them has. */
export function takenColors(state: Pick<EvenKeelState, 'machineNames' | 'machineColors'>, machines: MachineView[]): string[] {
  const gone = new Set(machines.filter((machine) => machine.revokedAt !== null || machine.joinedAt === null).map((machine) => machine.id))
  return Object.keys(state.machineNames ?? {}).flatMap((id) => {
    const color = state.machineColors?.[id]
    return gone.has(id) || color === undefined ? [] : [color]
  })
}

/**
 * What "Connect" sends (`machines/join`): the projects picked and not yet connected, in the hub's order, each with its
 * full folder on the machine when known. No clone flag: the folder decides (BTN-1298) — a clone into a free one, the
 * project's clone there taken as it is.
 */
export function joinRequests(projects: string[], chosen: Set<string>, folders: Record<string, string | null>): Array<Omit<JoinRequest, 'clone'>> {
  return projects
    .filter((project) => chosen.has(project))
    .map((project) => {
      const folder = folders[project] ?? null
      return { project, ...(folder !== null && { folder }) }
    })
}

const PLATFORMS: Record<string, string> = { linux: 'Linux', win32: 'Windows', darwin: 'macOS' }

/** The machines asking to join a tab shows (BTN-1620): those still waiting by its clock and not closed in it. */
export function shownRequests(requests: MachineRequest[] | undefined, now: number, aside: ReadonlySet<string>): MachineRequest[] {
  return (requests ?? []).filter((each) => each.expiresAt > now && !aside.has(each.id))
}

/** `process.platform` and the release, as a person names the system. */
export function osLabel(os: string): string {
  const [platform = '', ...release] = os.split(' ')
  const name = PLATFORMS[platform]
  return name === undefined ? os : [name, ...release].join(' ')
}

export type MachineCheck =
  | { id: 'node'; ok: boolean; version: string }
  | { id: 'git'; ok: boolean; version: string | null; lacks: GitLacks | null }
  | { id: `agent:${string}`; ok: boolean; agent: string; version: string | null }

/** What git's user misses there. */
export type GitLacks = 'name' | 'email' | 'both'

const NODE_MAJOR = 24

/** A report that carries neither value says `both`: no git, or a machine older than them in its report (BTN-1307). */
function gitLacks(about: MachineAbout): GitLacks | null {
  if (about.git === null || about.gitUser) return null
  if (about.gitName !== undefined) return 'email'
  return about.gitEmail !== undefined ? 'name' : 'both'
}

/**
 * What the machine reported, as checks: Node, git with its user, and the CLI of each agent the hub has accounts of or
 * the machine has; a missing one is not ok — the machine can neither sign in to that agent nor run its sessions. A
 * report names every agent it asked, `null` where no CLI is found as a launch looks for one.
 */
export function machineChecks(about: MachineAbout, hubAgents: string[]): MachineCheck[] {
  const major = Number(about.node.split('.')[0])
  const found = Object.keys(about.agents).filter((agent) => about.agents[agent] != null)
  const agents = [...new Set([...hubAgents, ...found])]
  return [
    { id: 'node', ok: major >= NODE_MAJOR, version: about.node },
    { id: 'git', ok: about.git !== null && about.gitUser, version: about.git, lacks: gitLacks(about) },
    ...agents.map((agent): MachineCheck => {
      const version = about.agents[agent] ?? null
      return { id: `agent:${agent}`, ok: version !== null, agent, version }
    }),
  ]
}

/**
 * The agents' CLIs of a machine's page (BTN-1307): those its report gives a version of and its panel does not miss,
 * and, of the agents the hub has accounts of, those it lacks. A report names every agent it asked, `null` where no CLI
 * is found as a launch looks for one (BTN-1502), so a name alone is no CLI; the page's `about` already carries the
 * panel's live versions.
 */
export function machineAgents(about: MachineAbout, missing: string[], hubAgents: string[]): { found: Array<{ agent: string; version: string }>; lacking: string[] } {
  const found = Object.entries(about.agents).flatMap(([agent, version]) => (version === null || missing.includes(agent) ? [] : [{ agent, version }]))
  return { found, lacking: [...new Set(hubAgents)].filter((agent) => !found.some((each) => each.agent === agent)) }
}

/**
 * The machine's accounts as the page's state has them; a machine just joined is not there until its first snapshot:
 * no accounts yet, and the CLIs its report misses.
 */
export function signInOf(machine: MachineView, signIns: MachineSignIn[] | undefined, hubAgents: string[]): MachineSignIn {
  const known = signIns?.find((each) => each.machine === machine.id)
  if (known !== undefined) return known
  const found = machine.about?.agents ?? {}
  return { machine: machine.id, name: machine.name, online: machine.online, accounts: [], login: null, missing: hubAgents.filter((agent) => found[agent] == null) }
}

export interface MachineAccountRow {
  entry: AccountEntry
  /** `null` — signed in on the machine. */
  gap: MachineGap | null
  /** Signed in there only on a long token (BTN-1002): no Remote Control. */
  token?: true
}

/**
 * Each hub subscription, once per agent and e-mail — its full sign-in that reads signed in first — with its sign-in on
 * the machine.
 */
export function machineAccounts(accounts: AccountEntry[], machine: MachineSignIn): MachineAccountRow[] {
  const rank = (entry: AccountEntry) => (entry.longToken === undefined ? 0 : 2) + (entry.status?.loggedIn === true ? 0 : 1)
  const best = new Map<string, AccountEntry>()
  for (const entry of accounts) {
    const email = subscriptionEmail(entry)
    if (email === null) continue
    const id = `${entry.agent} ${email.toLowerCase()}`
    const held = best.get(id)
    if (held === undefined || rank(entry) < rank(held)) best.set(id, entry)
  }
  return [...best.values()].map((entry) => ({ entry, gap: machineGaps(entry, [machine])[0] ?? null, ...(machineTokens(entry, [machine]).length > 0 && { token: true as const }) }))
}

/**
 * The hub's subscriptions the machine is not signed in to, as rows of its accounts page (BTN-1302); one whose gap is the
 * machine's own signed-out folder is left out — that folder's row there signs in again.
 */
export function hubGapsOn(accounts: AccountEntry[], machine: MachineSignIn): Array<MachineAccountRow & { gap: MachineGap }> {
  const signedOut = new Set(machine.accounts.filter((each) => !each.signedIn).map((each) => each.key))
  return machineAccounts(accounts, machine).flatMap((row) =>
    row.gap === null || (row.gap.account !== undefined && signedOut.has(row.gap.account)) ? [] : [{ ...row, gap: row.gap }])
}

/** Why a machine elsewhere lists no account: it posted no snapshot of its panel yet, or it posted one with none. */
export function machineAccountsEmpty(machine: string, signIns: MachineSignIn[] | undefined): 'waiting' | 'none' {
  return signIns?.some((each) => each.machine === machine) === true ? 'none' : 'waiting'
}

/** An agent a new account on a machine is of, with the method of the way picked for an agent that has several. */
export interface MachineAddChoice {
  agent: string
  method?: string
  /** The machine has no CLI of it. */
  missing: boolean
}

/** The providers "Add account" offers on a machine elsewhere, the hub's (BTN-1999), each one whose CLI the machine lacks marked. */
export function machineAddChoices(machine: MachineSignIn | undefined): MachineAddChoice[] {
  return PROVIDERS.map((agent) => ({ agent, missing: machine?.missing.includes(agent) === true }))
}

/** Why a way of the hub's dialog is off on a machine: a cloud's credentials (a profile, `gcloud`/`az` sign-in, a key file) would have to stay there. */
export type MachineWayOff = 'cloud'

/**
 * What a way of the hub's add dialog (`WAYS`) does on a machine elsewhere (BTN-1999): `sign` — `machines/login` with
 * its method, a sign-in through the machine's CLI or a folder placed at once; `claude` — Claude's choice of a full
 * sign-in or a long token (`MachineClaudeSign`); `key` — `machines/key`, the machine checking and keeping it; `off`
 * — shown greyed with why, never hidden.
 */
export type MachineWayAct =
  | { act: 'sign'; method?: string }
  | { act: 'claude' }
  | { act: 'key'; provider?: string }
  | { act: 'off'; why: MachineWayOff }

export function machineWayAct(provider: Provider, way: Way): MachineWayAct {
  if (way.kind === 'cloud') return { act: 'off', why: 'cloud' }
  if (provider === CLAUDE && way.id === 'subscription') return { act: 'claude' }
  if (way.kind === 'key') return way.id === 'go' ? { act: 'key', provider: 'opencode-go' } : { act: 'key' }
  return way.method === undefined ? { act: 'sign' } : { act: 'sign', method: way.method }
}

/** The way a provider's step on a machine starts at: its first one that works there. */
export function firstMachineWay(provider: Provider): Way {
  const ways = WAYS[provider]
  return ways.find((way) => machineWayAct(provider, way).act !== 'off') ?? ways[0]!
}

/**
 * The place "Add account" picks first (BTN-1308): the machine elsewhere of the page it opened over — its page
 * `/machines/<id>` or the header's `?machine=<id>` — while it is on the link; else the hub.
 */
export function defaultPlace(pathname: string, search: string, machines: MachineSignIn[] | undefined): string {
  const page = matchPath('/machines/:id', pathname)?.params.id ?? new URLSearchParams(search).get(MACHINE_PARAM)
  return machines?.some((each) => each.machine === page && each.online) === true ? page! : HUB_PLACE
}

/**
 * Whether the hub folder `key` holds the claude.ai account of the folder `of`: itself, a long token said to be of it, or
 * the same e-mail. Without `of`, any folder.
 */
function ofAccount(accounts: AccountEntry[], key: string, of: string | undefined): boolean {
  if (of === undefined || key === of) return true
  const entry = accounts.find((each) => each.key === key)
  const email = accounts.find((each) => each.key === of)?.status?.email ?? null
  return entry?.longToken?.sameAs === of || sameEmail(entry?.status?.email ?? null, email)
}

/** Whose a long token pasted on a machine elsewhere is: the hub's folder `account` or the machine's own `folder`. */
export interface TokenOwner {
  account?: string
  folder?: string
  who: string
}

/**
 * The accounts a long token pasted on the machine is known to be able to be of (BTN-2561): the hub's Claude
 * subscriptions not signed in there, their sign-in on the hub run out or not, then the machine's own signed-out folders
 * that still name theirs. None of them — the token is of an account no one names. `of` and `folder` — the hub account or
 * the machine's folder a sign-in is already for (BTN-2560): then the one owner.
 */
export function tokenOwners(accounts: AccountEntry[], machine: MachineSignIn, { of, folder }: { of?: string; folder?: string } = {}): TokenOwner[] {
  const own = machine.accounts.filter((each) => each.agent === CLAUDE)
  if (of === undefined && folder !== undefined) {
    const email = own.find((each) => each.key === folder)?.email ?? null
    return email === null ? [] : [{ folder, who: email }]
  }
  const seen = new Set<string>()
  /** Each e-mail once, and none the machine is signed in to already. */
  const open = (email: string): boolean => {
    const id = email.toLowerCase()
    if (seen.has(id) || own.some((each) => each.signedIn && sameEmail(each.email, email))) return false
    seen.add(id)
    return true
  }
  const hub = accounts.flatMap((entry): TokenOwner[] => {
    const email = entry.status?.email ?? entry.lastEmail ?? null
    if (entry.agent !== CLAUDE || email === null || paysPerToken(entry) || entry.longToken !== undefined) return []
    return ofAccount(accounts, entry.key, of) && open(email) ? [{ account: entry.key, who: email }] : []
  })
  if (of !== undefined) return hub.length > 0 ? hub.slice(0, 1) : [{ account: of, who: accounts.find((each) => each.key === of)?.status?.email ?? of }]
  const there = own.flatMap((each): TokenOwner[] =>
    each.signedIn || each.longToken === true || each.paysPerToken === true || each.email === null || !open(each.email)
      ? [] : [{ folder: each.key, who: each.email }])
  return [...hub, ...there]
}

/**
 * The hub's Claude folders on a long token a machine can be signed in on as well, without pasting it (BTN-1501): not
 * refused, not past its last day, and not on the machine yet — `machines/sharedToken` names its folder there after the
 * hub's. `of` — as in `tokenOwners`.
 */
export function sharedTokens(accounts: AccountEntry[], machine: MachineSignIn, now: number, of?: string): Array<{ from: string; who: string }> {
  return accounts.flatMap((entry) => {
    const token = entry.longToken
    if (entry.agent !== CLAUDE || token === undefined || token.refusedAt !== undefined || !ofAccount(accounts, entry.key, of)) return []
    if (token.until !== null && Date.parse(token.until) <= now) return []
    if (machine.accounts.some((each) => each.key === entry.key && each.agent === CLAUDE && each.longToken === true)) return []
    return [{ from: entry.key, who: accountName(entry, accounts) }]
  })
}
