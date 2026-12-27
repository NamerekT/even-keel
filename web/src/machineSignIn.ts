import type { AccountEntry } from '../../src/account/model.js'
import { NO_SIGN_IN, SIGN_INS } from '../../src/agent/providers.js'
import { CLAUDE } from '../../src/claude/name.js'
import { hubFolderOf } from '../../src/account/same-account.js'
import { OPENCODE } from '../../src/opencode/name.js'
import type { EvenKeelState, MachineAccount, MachineSignIn } from '../../src/state.js'
import { sameChoices } from './accountAdd.js'
import { paysPerToken, type Access } from './accounts.js'
import type { Send } from './layout/accountParts.js'
import { placedOn } from './machineChoice.js'

/**
 * How a machine's signed-out folder signs in again (BTN-1585): a key or a cloud and a long token get no browser sign-in,
 * which would put some subscription into a key's folder; a folder known by an e-mail is a subscription's; one neither
 * the machine nor the hub's folder of the same key tells about is `unknown`, and its "Sign in" asks the way first.
 */
export type FolderWay = 'subscription' | 'key' | 'token' | 'unknown'

export function folderWay(account: Pick<MachineAccount, 'key' | 'agent' | 'email' | 'longToken' | 'paysPerToken'>, hub: readonly AccountEntry[]): FolderWay {
  if (account.paysPerToken === true) return 'key'
  if (account.longToken === true) return 'token'
  const same = hub.find((entry) => entry.agent === account.agent && entry.key === account.key)
  if (same !== undefined && paysPerToken(same)) return 'key'
  if (same?.longToken !== undefined) return 'token'
  return account.email === null ? 'unknown' : 'subscription'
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
export const chatGptRevoked = (entry: Pick<AccountEntry, 'usage'>): boolean => entry.usage.reason?.code === 'usage.chatGptRevoked'

/** The way a hub account's sign-in again goes: a revoked ChatGPT sign-in of OpenCode is ChatGPT's, else the folder's own. */
export function renewWay(entry: Pick<AccountEntry, 'agent' | 'signInMethod' | 'usage'>): string | undefined {
  return entry.agent === OPENCODE && chatGptRevoked(entry) ? 'chatgpt' : entry.signInMethod
}

/** What tells whether the chain's tasks take an account. */
export type LoginState = Pick<EvenKeelState, 'account' | 'chain' | 'config' | 'runs' | 'sessions' | 'taskSessions' | 'pools'> & Partial<Pick<EvenKeelState, 'tasks' | 'machineKinds'>>

/**
 * What the window of a sign-in on a machine names besides the machine (BTN-1585): whose sign-in it is, the folder there
 * and its e-mail (`null` each — a new account), and whether the chain's tasks there take it (`loginUsed`).
 */
export function machineLoginFacts(machine: MachineSignIn, state: LoginState): { access: Access; folder: string | null; email: string | null; used: boolean | null } | null {
  const login = machine.login
  if (login === null) return null
  const access = loginAccess(login.agent, login.method)
  if (login.target === null) return { access, folder: null, email: null, used: null }
  const folder = machine.accounts.find((each) => each.key === login.target)
  return { access, folder: login.target, email: folder?.email ?? null, used: loginUsed(machine, login.agent, login.target, folder, state) }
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

/** What a gap's button sends: the CLI folder not added is added as it is, else a sign-in on the machine. */
export function gapCommand(agent: string, gap: MachineGap): [string, Record<string, unknown>] {
  if (gap.global !== undefined) return ['machines/useGlobal', { machine: gap.machine, agent }]
  return ['machines/login', { machine: gap.machine, agent, ...(gap.account !== undefined && { account: gap.account }), ...(gap.method !== undefined && { method: gap.method }) }]
}

export const sameEmail = (a: string | null, b: string | null): boolean => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/**
 * The machines elsewhere where the hub's account is not signed in. Only a subscription the person signs in to in a
 * browser counts, known by its e-mail: a key, a cloud or a long token is not carried to a machine this way.
 */
export function machineGaps(entry: AccountEntry, machines: MachineSignIn[] | undefined): MachineGap[] {
  const email = entry.status?.loggedIn === true ? entry.status.email : null
  if (email === null || paysPerToken(entry) || entry.longToken !== undefined) return []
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

/**
 * The command of "Sign in fully" (BTN-1266): the hub's Claude folder of the e-mail on a sign-in of its own signs in
 * again, else a new Claude folder signs in.
 */
export function fullSignIn(email: string | null, accounts: AccountEntry[]): [string, Record<string, unknown>] {
  const folder = accounts.find((each) => each.agent === CLAUDE && each.longToken === undefined && !paysPerToken(each) &&
    sameEmail(each.status?.email ?? each.lastEmail ?? null, email))
  return folder === undefined ? ['account/add', { agent: CLAUDE }] : ['account/renew', { account: folder.key }]
}

/** The machine's sign-in under way, the first if several; `undefined` — none. */
export function machineLogin(machines: MachineSignIn[] | undefined): MachineSignIn | undefined {
  return machines?.find((machine) => machine.login !== null)
}

/**
 * The sign-in steps' commands, made for the machine: they go to the hub, which hands them to that machine. "Try again"
 * of the steps renews the folder it signed in to or adds the same agent anew.
 */
export function machineSend(machine: string, send: Send): Send {
  return (name, body = {}) => {
    if (name === 'account/code') return send('machines/code', { machine, code: body.code })
    if (name === 'account/cancel') return send('machines/cancel', { machine })
    if (name === 'account/renew') return send('machines/login', { machine, account: body.account, ...(body.agent !== undefined && { agent: body.agent }), ...(body.method !== undefined && { method: body.method }) })
    if (name === 'account/add') return send('machines/login', { machine, ...body })
    return send(name, body)
  }
}
