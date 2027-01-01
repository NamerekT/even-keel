import { GLOBAL_ACCOUNT, type AccountEntry, type AccountView } from '../../src/account/model.js'
import type { AccountLevel } from '../../src/account/header-levels.js'
import { levelsOn } from '../../src/sessions/runs.js'
import type { EvenKeelState, MachineCard, MachineCardAccount, MachineSignIn } from '../../src/state.js'
import { machineAccount } from '../../tally/src/machine-account.js'
import { BLANK_ENTRY, folderAccount, hubFoldersOf, machineEntry, type FolderPlace } from './accountName.js'
import { hubGapsOn } from './machineAdd.js'
import { folderLimits } from './machineLimits.js'
import { folderWay, type FolderWay } from './machineSignIn.js'
import { launchSettings } from './pages/launchChoice.js'

/** A row of a machine's view it is not signed in to: a hub account not there, or its own folder signed out. */
export interface MachineAway {
  agent: string
  /** The machine's folder its "Sign in" signs in again; absent — a new account there. */
  account?: string
  why: 'hub' | 'out'
  /** How its sign-in goes (BTN-1585): a hub subscription not there is always a subscription's. */
  way: FolderWay
  /** The machine's folder is on a long token itself: a new one goes into it (BTN-2561). */
  onToken?: true
  /** The way of `SIGN_INS` the sign-in goes (BTN-2601): the folder's own, or the hub account's for a new one. */
  method?: string
  /** The machine's CLI folder signed in as the account, not added: "Use it" adds it instead of a sign-in (BTN-1568). */
  global?: string
  /** The machine has no CLI of the agent: nothing to sign in with. */
  noCli: boolean
}

/** A machine elsewhere's accounts as the hub's blocks read them (BTN-1570). */
export interface MachineAccounts {
  /** Its accounts with the limits it read, the signed-out ones after, then the hub's subscriptions not signed in there. */
  view: AccountView
  /** By key of `view`: the rows it is not signed in to, with what their "Sign in" sends. */
  away: Map<string, MachineAway>
  /**
   * By the hub's folder: the key in `view` of the same account there, signed in if any folder there is. A folder only
   * the machine has is there by its own name.
   */
  here: Map<string, string>
  /** By key of `view`: the machine's folder of the account; a hub account not there has none. */
  folders: Map<string, string>
  /** By key of `view`: the hub's folder of the same account, whose name it shows and whose Even Keel role it moves (BTN-1584). */
  hubFolders: Map<string, string>
  /** By key of `view`: its folder there on a long token, with what the hub's snapshot of the machine says of its limits. */
  tokens: Map<string, MachineToken>
  /** By key of `view`: the hub's folder the user linked its folder there to by hand (EKR-170). */
  linked: Map<string, string>
  /** By key of `view`: the hub's folder whose link its folder there outgrew, signed in to another account since (EKR-202). */
  outgrown: Map<string, string>
}

/** A folder of a machine elsewhere on a long token (BTN-1002); the two marks only while it is signed in. */
export interface MachineToken {
  email: string | null
  /** No machine polls its account: its limits come only from its sessions (BTN-1266). */
  sessionsOnly: boolean
  /** Its sessions tell other windows than its account's full sign-in's poll (BTN-1267). */
  limitsDiffer: boolean
}

/** Where the machine takes an account, as "Used by" names it. */
export interface MachineUse {
  source: AccountLevel['source']
  task?: string
  project?: string
}

const keyOf = (account: Pick<MachineCardAccount, 'agent' | 'key'>): string => `${account.agent}:${account.key}`

/**
 * Tally's sums by the row keys of a machine's view (BTN-2721): its folders are apart there (`machineAccount`), so the
 * hub's folder of the same name never stands in. `null` also when nothing of the machine is counted: it may keep no
 * statistics, so its sums are unknown, not zero.
 */
export function machineSums<T>(sums: Record<string, T> | null | undefined, { card, folders }: { card: Pick<MachineCard, 'id'>; folders: ReadonlyMap<string, string> }): Record<string, T> | null | undefined {
  if (sums == null) return sums
  if (!Object.keys(sums).some((key) => key.endsWith(machineAccount('', card.id)))) return null
  return Object.fromEntries([...folders].flatMap(([row, folder]) => {
    const sum = sums[machineAccount(folder, card.id)]
    return sum === undefined ? [] : [[row, sum]]
  }))
}

/**
 * What is left of a folder's key: the newest reading of the machine's own and of the hub's folders holding the same key
 * (its print, never a link by hand or an e-mail). A management key refused on the hub is the hub's problem, not told here.
 */
function keyMoney(hub: AccountView, account: MachineCardAccount): Pick<AccountEntry, 'keyLimit' | 'balance'> {
  const print = account.heldKey?.print
  const same = print === undefined ? [] : hub.accounts.filter((each) => each.agent === account.agent && each.heldKey?.print === print)
  const newest = <T extends { at: string }>(reads: Array<T | undefined>): T | undefined =>
    reads.reduce((best, each) => (each !== undefined && (best === undefined || Date.parse(each.at) > Date.parse(best.at)) ? each : best), undefined)
  const keyLimit = newest([account.keyLimit, ...same.map((each) => each.keyLimit)])
  const balance = newest([account.balance, ...same.map((each) => each.balance)].filter((each) => each !== undefined && 'usd' in each))
  return { ...(keyLimit !== undefined && { keyLimit }), ...(balance !== undefined && { balance }) }
}

/**
 * The view a machine elsewhere's header and accounts page show in the hub's blocks: an account of the machine takes
 * the name and plan of the hub's folder it stands for (`hubFoldersOf`), one name for the hub and every machine
 * (BTN-1584); one the hub lacks its own name there (`machineEntry`, the chat's too). The limits are the machine's own,
 * those of the same account among `cards` and the hub's where it sent none (`folderLimits`).
 */
export function machineAccountView(hub: AccountView, card: MachineCard, signIn: MachineSignIn | undefined, cards: readonly MachineCard[] = [], now = new Date()): MachineAccounts {
  const away = new Map<string, MachineAway>()
  const here = new Map<string, string>()
  const folders = new Map<string, string>()
  const hubFolders = new Map<string, string>()
  const tokens = new Map<string, MachineToken>()
  const linked = new Map<string, string>()
  const outgrown = new Map<string, string>()
  const ordered = [...card.accounts.filter((each) => each.signedIn), ...card.accounts.filter((each) => !each.signedIn)]
  const own = ordered.map((account): AccountEntry => {
    const stands = hubFoldersOf(hub.accounts, account)
    const match = stands[0]
    const key = keyOf(account)
    if (account.linked !== undefined) linked.set(key, account.linked)
    if (account.outgrown !== undefined) outgrown.set(key, account.outgrown)
    folders.set(key, account.key)
    for (const each of stands.slice(1)) if (!here.has(each.key)) here.set(each.key, key)
    if (account.longToken === true) {
      // The hub works the two marks out over the machine's sign-ins, not over its card.
      const told = signIn?.accounts.find((each) => keyOf(each) === key) ?? account
      const signed = account.signedIn
      tokens.set(key, { email: account.email, sessionsOnly: signed && told.sessionsOnly === true, limitsDiffer: signed && told.limitsDiffer === true })
    }
    if (match !== undefined) hubFolders.set(key, match.key)
    if (match !== undefined && !here.has(match.key)) here.set(match.key, key)
    // A folder only the machine has is named by a level as itself: the hub has no folder of that name (BTN-2617).
    if (match === undefined && !hub.accounts.some((each) => each.key === account.key) && !here.has(account.key)) here.set(account.key, key)
    if (!account.signedIn) away.set(key, { agent: account.agent, account: account.key, why: 'out', way: folderWay(account, hub.accounts), ...(account.longToken === true && { onToken: true as const }), ...(account.signInMethod !== undefined && { method: account.signInMethod }), noCli: signIn?.missing.includes(account.agent) === true })
    // The shared folder never takes a token in place (`tokenFolder`); a key the machine says it can replace (BTN-2602).
    const replaceable = account.keyReplaceable === true || (account.longToken === true && account.key !== GLOBAL_ACCOUNT)
    return {
      ...machineEntry(account, match),
      ...(account.signedIn && account.loginExpiresAt !== undefined && { loginExpiresAt: account.loginExpiresAt }),
      ...(account.signedIn && account.usage !== undefined && { usage: account.usage }),
      ...(account.longToken === true && { longToken: { until: account.tokenUntil ?? null } }),
      ...(replaceable && { keyReplaceable: true }),
      ...(account.worksIn !== undefined && { worksIn: account.worksIn }),
      ...(account.spare === true && { spare: true }),
      limits: folderLimits(hub, cards, card.id, account, now),
      sessions: account.sessions ?? [],
      projects: account.projects ?? [],
      ...(account.transport !== undefined && { transport: account.transport }),
      ...(account.removing === true && { removing: true }),
      ...(account.apiKey === true && { apiKey: true }),
      ...(account.cloud !== undefined && { cloud: account.cloud }),
      ...(account.signedIn && keyMoney(hub, account)),
    }
  })
  const gaps = signIn === undefined ? [] : hubGapsOn(hub.accounts, signIn).map(({ entry, gap }): AccountEntry => {
    const key = `hub:${entry.key}`
    if (!here.has(entry.key)) here.set(entry.key, key)
    away.set(key, { agent: entry.agent, ...(gap.account !== undefined && { account: gap.account }), ...(gap.method !== undefined && { method: gap.method }), ...(gap.global !== undefined && { global: gap.global }), why: 'hub', way: 'subscription', noCli: gap.noCli })
    return { ...BLANK_ENTRY, key, name: entry.name, agent: entry.agent, status: entry.status, ...(entry.lastEmail != null && { lastEmail: entry.lastEmail }) }
  })
  const active = card.accounts.find((each) => each.key === card.active)
  const viewKeyOf = (folder: string | null) => {
    const found = folder === null ? undefined : card.accounts.find((each) => each.key === folder)
    return found === undefined ? null : keyOf(found)
  }
  return {
    view: {
      active: active === undefined ? '' : keyOf(active),
      accounts: [...own, ...gaps],
      login: null,
      loginBlock: null,
      apps: (card.apps ?? []).map((app) => ({
        ...app,
        account: viewKeyOf(app.account),
        sessions: app.sessions.map((chat) => ({ ...chat, account: viewKeyOf(chat.account) ?? chat.account })),
      })),
      // The machine's own pool, so `removeProblem` refuses here what the machine would (EKR-168).
      pool: (card.pool ?? []).flatMap((entry) => {
        const found = card.accounts.find((each) => each.key === entry.account && each.agent === entry.provider)
        return found === undefined ? [] : [{ ...entry, account: keyOf(found) }]
      }),
      missing: signIn?.missing ?? [],
    },
    away,
    here,
    folders,
    hubFolders,
    tokens,
    linked,
    outgrown,
  }
}

/**
 * The account of a folder on its machine as a card of it shows it (BTN-2584), with the view it is drawn in: elsewhere,
 * the hub's folder it stands for with the limits there, else the machine's own row; before the machine's card is read,
 * and on the hub, the hub's folder as it is. `undefined` — nothing is known of the account.
 */
export function placeAccount(state: Pick<EvenKeelState, 'account' | 'machineSignIns' | 'ownMachine'>, cards: readonly MachineCard[], place: FolderPlace, now = new Date()): { view: AccountView; entry: AccountEntry } | undefined {
  const hub = state.account
  const card = place.machine === undefined || place.machine === state.ownMachine ? undefined : cards.find((each) => each.id === place.machine)
  const folder = card?.accounts.find((each) => each.key === place.account)
  if (card === undefined || folder === undefined) {
    const entry = folderAccount(state, place).entry
    return entry === undefined ? undefined : { view: hub, entry }
  }
  const rows = machineAccountView(hub, card, state.machineSignIns?.find((each) => each.machine === card.id), cards, now)
  const there = rows.view.accounts.find((each) => each.key === keyOf(folder))!
  const match = hub.accounts.find((each) => each.key === rows.hubFolders.get(there.key))
  if (match === undefined) return { view: rows.view, entry: there }
  const { limitsOutdated: _hubOnly, ...named } = match
  return { view: hub, entry: { ...named, limits: there.limits, usage: BLANK_ENTRY.usage, needsLogin: !folder.signedIn } }
}

/**
 * The account the header's chip names on project `project`'s page, with no project the Even Keel one: the hub's, in a
 * machine elsewhere's view (`picked`) the one that machine launches on.
 */
export function headerAccount(
  state: Pick<EvenKeelState, 'account' | 'machineSignIns' | 'config' | 'runLevels'>,
  cards: readonly MachineCard[],
  picked: MachineCard | null,
  project: string | undefined,
  now = new Date(),
): AccountEntry | undefined {
  const hub = state.account
  if (picked === null || picked.own) {
    const key = (project === undefined ? undefined : hub.headerLevels?.[project]?.[0]?.account) ?? hub.active
    return hub.accounts.find((entry) => entry.key === key)
  }
  const rows = machineAccountView(hub, picked, state.machineSignIns?.find((each) => each.machine === picked.id), cards, now)
  const levels = machineLevels(project === undefined ? [{ account: hub.active, source: 'shared' }] : launchLevelsOn(state, picked.id, project), rows)
  const key = levels[0]?.account ?? rows.view.active
  return rows.view.accounts.find((entry) => entry.key === key)
}

/**
 * The levels of the project's launch on a machine elsewhere, by the hub's folders: the hub's, unless the machine has
 * levels of its own (BTN-2106) — then its account stands for Even Keel's and the project's there for the project's.
 */
export function launchLevelsOn(state: Pick<EvenKeelState, 'account' | 'config' | 'runLevels'>, machine: string, project: string): AccountLevel[] {
  const hub = state.account.headerLevels?.[project] ?? [{ account: state.account.active, source: 'shared' as const }]
  const own = state.runLevels?.[machine]
  if (own === undefined) return hub
  const { profiles, shared, projects } = state.config
  const levels = levelsOn(own, project)
  const accountOf = ({ provider, accounts }: ReturnType<typeof launchSettings>) => accounts[provider] ?? ''
  const all: AccountLevel[] = [
    ...hub.filter((level) => level.source === 'task'),
    { account: accountOf(launchSettings(profiles, shared, projects[project], levels)), source: 'project' },
    { account: accountOf(launchSettings(profiles, shared, undefined, { ...(levels.machine !== undefined && { machine: levels.machine }) })), source: 'shared' },
  ]
  const named = all.filter((level, index) => level.source !== 'project' || level.account !== all[index + 1]!.account)
  return named.filter((level, index) => named.findIndex((other) => other.account === level.account) === index)
}

/**
 * The hub's launch levels as the machine takes them: each the machine's account of the hub's folder (BTN-1311), the
 * shared one its own launch account; a level the machine has nothing of is left out, as the hub leaves out one gone.
 */
export function machineLevels(levels: readonly AccountLevel[], accounts: MachineAccounts): AccountLevel[] {
  const active = accounts.view.active
  const mapped = levels.flatMap((level) => {
    const account = level.source === 'shared' && active !== '' ? active : accounts.here.get(level.account)
    return account === undefined ? [] : [{ ...level, account }]
  })
  return mapped.filter((each, index) => mapped.findIndex((other) => other.account === each.account) === index)
}

const RANK: Record<AccountLevel['source'], number> = { shared: 0, task: 1, project: 2 }

/** By key of the view, the levels the machine takes each account at over the projects given, Even Keel first. */
export function machineUses(levels: Record<string, readonly AccountLevel[]>, accounts: MachineAccounts): Map<string, MachineUse[]> {
  const uses = new Map<string, MachineUse[]>()
  const add = (account: string, use: MachineUse) => {
    const list = uses.get(account) ?? []
    if (!list.some((each) => each.source === use.source && each.task === use.task && each.project === use.project)) list.push(use)
    uses.set(account, list)
  }
  if (accounts.view.active !== '') add(accounts.view.active, { source: 'shared' })
  for (const [project, list] of Object.entries(levels)) {
    for (const level of machineLevels(list, accounts)) {
      add(level.account, level.source === 'shared' ? { source: 'shared' } : level.source === 'task' ? { source: 'task', task: level.task! } : { source: 'project', project })
    }
  }
  for (const list of uses.values()) list.sort((a, b) => RANK[a.source] - RANK[b.source])
  return uses
}
