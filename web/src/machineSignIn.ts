import type { AccountEntry, AccountLogin } from '../../src/account/model.js'
import { NO_SIGN_IN, SIGN_INS } from '../../src/agent/providers.js'
import { CLAUDE } from '../../src/claude/name.js'
import { hubFolderOf } from '../../src/account/same-account.js'
import { signInBroken } from '../../src/limits/usage.js'
import { OPENCODE } from '../../src/opencode/name.js'
import type { EvenKeelState, MachineAccount, MachineLogin, MachineSignIn } from '../../src/state.js'
import { sameChoices } from './accountAdd.js'
import { accountName, folderAccount, hubFoldersOf } from './accountName.js'
import { paysPerToken, type Access } from './accounts.js'
import { placedOn } from './machineChoice.js'

/**
 * How a machine's signed-out folder signs in again (BTN-1585): a key or a cloud and a long token get no browser sign-in,
 * which would put some subscription into a key's folder; a folder known by an e-mail is a subscription's; one neither
 * the machine nor the hub's folder of the same key tells about is `unknown`, and its "Sign in" asks the way first.
 */
export type FolderWay = 'subscription' | 'key' | 'token' | 'unknown'

export function folderWay(account: Pick<MachineAccount, 'key' | 'agent' | 'email' | 'longToken' | 'paysPerToken' | 'keyReplaceable' | 'usage'>, hub: readonly AccountEntry[]): FolderWay {
  // OpenCode Go's folder holds a key and pays for a subscription (BTN-2626).
  if (account.paysPerToken === true || account.keyReplaceable === true) return 'key'
  if (account.longToken === true) return 'token'
  const same = hub.find((entry) => entry.agent === account.agent && entry.key === account.key)
  if (same !== undefined && paysPerToken(same)) return 'key'
  if (same?.longToken !== undefined) return 'token'
  return account.email === null && !signInBroken(account.usage) ? 'unknown' : 'subscription'
}

/** Whose sign-in a browser one of the agent is: Claude's subscription, ChatGPT, GitHub, OpenCode's own. */
export function loginAccess(agent: string, method?: string): Access {
  if (agent === CLAUDE) return 'claudeSubscription'
  if (agent === 'copilot' || (agent === 'opencode' && method === 'copilot')) return 'github'
  if (agent === 'opencode' && method !== 'chatgpt') return 'zen'
  return 'chatgpt'
}

/** The ways to ask before a sign-in again: an agent with several and nothing telling which (BTN-2601); null — none to ask. */
export function askedWays(agent: string, told: string | undefined): readonly string[] | null {
  const ways = (SIGN_INS[agent] ?? []).filter((way) => way !== NO_SIGN_IN)
  return ways.length > 1 && told === undefined ? ways : null
}

/** An account whose ChatGPT sign-in the provider revoked: it reads signed in, so only its limits say so. */
export const chatGptRevoked = (entry: Pick<MachineAccount, 'usage'>): boolean => entry.usage?.reason?.code === 'usage.chatGptRevoked'

/** The way an account's sign-in again goes:a revoked ChatGPT sign-in of OpenCode is ChatGPT's, else the folder's own. */
export function renewWay(entry: Pick<MachineAccount, 'agent' | 'signInMethod' | 'usage'>): string | undefined {
  return entry.agent === OPENCODE && chatGptRevoked(entry) ? 'chatgpt' : entry.signInMethod
}

/** What tells whether the chain's tasks take an account. */
export type LoginState = Pick<EvenKeelState, 'account' | 'chain' | 'config' | 'runs' | 'sessions' | 'taskSessions' | 'pools'> & Partial<Pick<EvenKeelState, 'tasks' | 'machineKinds'>>

/** The account a sign-in is for: its name as the accounts page gives it, and its whole e-mail where one is known. */
export interface SignInAccount {
  name: string
  email: string | null
}

/** What the window of a sign-in under way names, on the hub or a machine (BTN-1585, BTN-2678). */
export interface SignInFacts {
  access: Access
  /** The folder it writes to; null — a new one; undefined — not told. */
  folder: string | null | undefined
  /** null — not picked yet: whatever account signs in is taken. */
  account: SignInAccount | null
  /** A long token goes into a folder on a full sign-in: its sessions move to the token. */
  toToken: boolean
  /** The new folder is made because the account's one there is the shared `~/.claude` (BTN-2695). */
  intoShared?: true
}

/** A token run's own side tells its folder (`into`), maybe another one of the account than the one asked for (BTN-2564). */
function goesInto(login: MachineLogin): string | null | undefined {
  if (login.token === undefined) return login.target
  if (login.into !== undefined) return login.into
  const asked = login.target ?? login.token.folder
  // A token for an account and no folder of the place: only that side knows which folder takes it.
  return asked ?? (login.token.account === undefined && login.token.sameAs === undefined ? null : undefined)
}

const takesOver = (login: MachineLogin, fullSignIn: boolean): boolean => login.token !== undefined && login.token.replace !== true && fullSignIn

function hubAccount(hub: readonly AccountEntry[], key: string | undefined, as: string | undefined): SignInAccount | null {
  const entry = hub.find((each) => each.key === key)
  if (entry === undefined) return as === undefined ? null : { name: as, email: as }
  // A token's status names no e-mail: it is the account's the token is said to be of.
  const tied = entry.longToken === undefined || paysPerToken(entry) ? null
    : entry.longToken.account?.email ?? hub.find((each) => each.key === entry.longToken?.sameAs)?.status?.email ?? null
  return { name: accountName(entry, [...hub]), email: as ?? subscriptionEmail(entry) ?? tied }
}

/** A new account's name typed before its token was issued: no account is known by it yet. */
function typedAccount(login: MachineLogin): SignInAccount | null {
  const name = login.token?.name?.trim()
  return name ? { name, email: null } : null
}

/**
 * The hub's own sign-in under way. `chosen` — the hub's account the window was opened for, where the sign-in itself
 * names none: a new folder of it.
 */
export function hubLoginFacts(login: AccountLogin, hub: readonly AccountEntry[], chosen?: string): SignInFacts {
  const folder = goesInto(login)
  const entry = hub.find((each) => each.key === folder)
  return {
    access: loginAccess(login.agent, login.method),
    folder,
    account: hubAccount(hub, login.token?.sameAs ?? login.token?.folder ?? login.target ?? chosen, login.as) ?? typedAccount(login),
    toToken: takesOver(login, entry !== undefined && !entry.needsLogin && entry.status?.loggedIn === true && entry.longToken === undefined && !paysPerToken(entry)),
    ...(login.intoShared === true && { intoShared: true as const }),
  }
}

/** A machine's folder as its own accounts page names it; null — nothing of its account is known. */
function machineFolderAccount(machine: MachineSignIn, key: string, state: LoginState): SignInAccount | null {
  const folder = machine.accounts.find((each) => each.key === key)
  if (folder === undefined || (hubFoldersOf(state.account.accounts, folder).length === 0 && folder.email === null && (folder.name ?? null) === null)) return null
  const { name, email } = folderAccount({ account: state.account, machineSignIns: [machine] }, { account: key, machine: machine.machine })
  return { name, email }
}

/**
 * `machine`'s sign-in under way as `hubLoginFacts` tells the hub's, and whether the chain's tasks there take the
 * folder (`loginUsed`; `null` — a new one, or not known). A token is of the hub's account it was asked for, else of the
 * machine's folder it was.
 */
export function machineLoginFacts(machine: MachineSignIn, state: LoginState, chosen?: string): (SignInFacts & { used: boolean | null }) | null {
  const login = machine.login
  if (login === null) return null
  const folder = goesInto(login)
  const there = folder == null ? undefined : machine.accounts.find((each) => each.key === folder)
  const asked = login.target ?? login.token?.folder
  const account = login.token?.account !== undefined ? hubAccount(state.account.accounts, login.token.account, login.as)
    : asked !== undefined && asked !== null ? machineFolderAccount(machine, asked, state)
      : hubAccount(state.account.accounts, chosen, login.as)
  return {
    access: loginAccess(login.agent, login.method),
    folder,
    account: login.as === undefined ? account ?? typedAccount(login) : { name: account?.name ?? login.as, email: login.as },
    toToken: takesOver(login, there !== undefined && there.signedIn && there.longToken !== true && there.paysPerToken !== true),
    ...(login.intoShared === true && { intoShared: true as const }),
    used: folder == null ? null : loginUsed(machine, login.agent, folder, there, state),
  }
}

/**
 * Whether the chain's tasks on the machine take the account of its folder: the machine's launch account, one a project's
 * sessions run on, one a session there runs or waits on, or one an open chain task's own run leads to (EKR-207). `null`
 * — not known: no hub account is known for the folder, or a session there does not tell its account.
 */
function loginUsed(machine: MachineSignIn, agent: string, target: string, folder: MachineAccount | undefined, state: LoginState): boolean | null {
  if (machine.active === target) return true
  const hub = state.account.accounts
  const email = folder?.email ?? null
  const byEmail = hubFolderOf(hub, agent, email)
  const same = hub.filter((entry) => entry.agent === agent && (entry === byEmail || folder?.hubKeys?.includes(entry.key) === true))
  if (same.some((entry) => entry.projects.length > 0 || runsLeadTo(state, machine.machine, entry))) return true
  const here = state.sessions.filter((session) => session.agent === agent && session.lamp !== 'finished' &&
    state.taskSessions[session.task]?.some((run) => run.sessionId === session.sessionId && run.machine === machine.machine) === true)
  if (here.some((session) => sameEmail(session.account, email) || same.some((entry) => entry.key === session.account))) return true
  return same.length === 0 || here.some((session) => session.account === null) ? null : false
}

/**
 * An open chain task the machine may take runs on the hub's account by its own run: the run's provider with the
 * project's account of it, as `runChoice` picks. A run without a provider goes by the project, which `projects` tells.
 */
function runsLeadTo(state: LoginState, machine: string, entry: AccountEntry): boolean {
  const { chain, config, runs, pools } = state
  return Object.entries(runs).some(([project, ofTask]) => {
    const accounts = { ...config.shared.accounts, ...config.projects[project]?.accounts }
    if (accounts[entry.agent] !== entry.key || pools?.[project]?.includes(machine) === false) return false
    const order = chain.projects[project]
    const lanes = chain.active.flatMap((lane) => (lane.project === project && lane.current !== null ? [lane.current.task] : []))
    return [...(order?.order ?? []), ...(order?.waiting ?? []), ...lanes].some((task) => ofTask[task]?.provider === entry.agent && placedOn(state, project, task, machine))
  })
}

/** A machine elsewhere where a hub account is not signed in (BTN-1245): the line under the account and its button. */
export interface MachineGap {
  machine: string
  name: string
  online: boolean
  /** The machine's own folder of the account, signed out: signed in again there; absent — a new account there. */
  account?: string
  /** The way the sign-in goes (BTN-2601): the folder's own, or for a new folder the hub account's. */
  method?: string
  /** The machine's CLI folder that is signed in as the account but not added (BTN-1568): "Use it" adds it, with no sign-in. */
  global?: string
  /** The machine has no CLI of the account's agent: nothing to sign in with. */
  noCli: boolean
}

export const sameEmail = (a: string | null, b: string | null): boolean => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/**
 * The e-mail a hub subscription is known by, one whose sign-in ran out on the hub or that is on a long token there
 * included (BTN-2599); null — a key, a cloud or an unknown account.
 */
export const subscriptionEmail = (entry: AccountEntry): string | null => paysPerToken(entry) ? null : entry.status?.email ?? entry.lastEmail ?? null

/**
 * The machines elsewhere where the hub's account is not signed in. Only a subscription the person signs in to in a
 * browser counts, known by its e-mail: a key or a cloud is not carried to a machine this way.
 */
export function machineGaps(entry: AccountEntry, machines: MachineSignIn[] | undefined): MachineGap[] {
  const email = subscriptionEmail(entry)
  if (email === null) return []
  return (machines ?? []).flatMap((machine) => {
    const own = machine.accounts.filter((each) => each.agent === entry.agent && sameEmail(each.email, email))
    if (own.some((each) => each.signedIn)) return []
    const folder = own[0]?.key ?? machine.accounts.find((each) => each.agent === entry.agent && each.key === entry.key)?.key
    const global = machine.globals?.find((each) => each.agent === entry.agent && sameEmail(each.email, email))?.key
    const method = folder === undefined ? entry.signInMethod : machine.accounts.find((each) => each.agent === entry.agent && each.key === folder)?.signInMethod
    return [{
      machine: machine.machine,
      name: machine.name,
      online: machine.online,
      ...(folder !== undefined && { account: folder }),
      ...(method !== undefined && { method }),
      ...(global !== undefined && { global }),
      noCli: machine.missing.includes(entry.agent),
    }]
  })
}

/**
 * The machines elsewhere that run the hub's account only on a long token (BTN-1002): no Remote Control there. A machine
 * with a full sign-in of the account as well is not named. `sessionsOnly` — no machine polls the account, the hub's
 * folder being signed out too, so the limits there come only from its sessions (BTN-1266).
 */
export function machineTokens(entry: AccountEntry, machines: MachineSignIn[] | undefined): Array<{ machine: string; name: string; sessionsOnly: boolean }> {
  const email = entry.status?.email ?? entry.lastEmail ?? null
  if (email === null || entry.longToken !== undefined) return []
  return (machines ?? []).flatMap((machine) => {
    const own = machine.accounts.filter((each) => each.agent === entry.agent && each.signedIn && sameEmail(each.email, email))
    if (own.length === 0 || !own.every((each) => each.longToken === true)) return []
    return [{ machine: machine.machine, name: machine.name, sessionsOnly: own.every((each) => each.sessionsOnly === true) }]
  })
}

/** How a hub account stands on a machine elsewhere (BTN-1309): signed in, on a long token only, or its folder there signed out. */
export type MachineMarkKind = 'in' | 'token' | 'out'

/** A machine of the accounts page's "Machines" column. */
export interface MachineMark {
  machine: string
  name: string
  online: boolean
  kind: MachineMarkKind
  /** The machine's signed-out folder of the account: `machines/login` signs it in again there. */
  account?: string
  /** The way that folder signed in by (BTN-2601). */
  method?: string
  /** On a long token whose account no machine polls (BTN-1266). */
  sessionsOnly: boolean
}

/**
 * The machines elsewhere the hub's account is on, known by its e-mail: a machine where it never signed in is not named,
 * a sign-in there goes through "Add account". A hub long token beside a full sign-in of the same e-mail names none, so
 * the machines show once, under the full one; a key or a cloud is on no machine this way.
 */
export function machineMarks(entry: AccountEntry, accounts: AccountEntry[], machines: MachineSignIn[] | undefined): MachineMark[] {
  const email = entry.status?.email ?? entry.lastEmail ?? null
  const byKey = (machine: MachineSignIn): MachineMark[] => {
    const own = machine.accounts.filter((each) => each.agent === entry.agent && each.hubKeys?.includes(entry.key) === true)
    if (own.length === 0) return []
    const base = { machine: machine.machine, name: machine.name, online: machine.online }
    const signed = own.filter((each) => each.signedIn)
    if (signed.length === 0) return [outMark(base, own[0]!)]
    const token = signed.every((each) => each.longToken === true)
    return [{ ...base, kind: token ? 'token' : 'in', sessionsOnly: token && signed.every((each) => each.sessionsOnly === true) }]
  }
  const told = (machine: MachineSignIn) => machine.accounts.some((each) => each.hubKeys !== undefined)
  if (email === null || paysPerToken(entry)) return (machines ?? []).flatMap(byKey)
  if (entry.longToken !== undefined && accounts.some((each) => each !== entry && each.agent === entry.agent && each.longToken === undefined &&
    sameEmail(each.status?.email ?? each.lastEmail ?? null, email))) return []
  return (machines ?? []).flatMap((machine): MachineMark[] => {
    const keyed = byKey(machine)
    if (keyed.length > 0 || told(machine)) return keyed
    const own = machine.accounts.filter((each) => each.agent === entry.agent &&
      (sameEmail(each.email, email) || (each.email === null && !each.signedIn && each.key === entry.key)))
    if (own.length === 0) return []
    const base = { machine: machine.machine, name: machine.name, online: machine.online }
    const signed = own.filter((each) => each.signedIn)
    if (signed.length === 0) return [outMark(base, own[0]!)]
    const token = signed.every((each) => each.longToken === true)
    return [{ ...base, kind: token ? 'token' : 'in', sessionsOnly: token && signed.every((each) => each.sessionsOnly === true) }]
  })
}

/** The mark of a machine whose folder of the account is signed out. */
function outMark(base: Pick<MachineMark, 'machine' | 'name' | 'online'>, folder: MachineAccount): MachineMark {
  return { ...base, kind: 'out', account: folder.key, ...(folder.signInMethod !== undefined && { method: folder.signInMethod }), sessionsOnly: false }
}

/**
 * A hub long-token folder while no Claude folder of the hub is on a full sign-in (BTN-1266): nobody polls `/usage` of
 * it, so its limits come only from its sessions; the fix is a full sign-in on the hub.
 */
export function hubSessionsOnly(entry: AccountEntry, accounts: AccountEntry[], machines: readonly MachineSignIn[] = []): boolean {
  const polledThere = machines.some((machine) => machine.accounts.some((folder) =>
    folder.signedIn && folder.longToken !== true && folder.paysPerToken !== true && (folder.linked === entry.key || folder.hubKeys?.includes(entry.key) === true)))
  return entry.longToken !== undefined && sameChoices(accounts).every((each) => each.needsLogin) && !polledThere
}

/** The machine's sign-in under way, the first if several; `undefined` — none. */
export function machineLogin(machines: MachineSignIn[] | undefined): MachineSignIn | undefined {
  return machines?.find((machine) => machine.login !== null)
}
