import { hubFolderOf, sameEmail } from '../../src/account/same-account.js'
import type { AccountEntry, AccountLogin } from '../../src/account/model.js'
import { hubFolderWay } from '../../src/account/sign-in-way.js'
import { openCodeWayOf } from '../../src/agent/providers.js'
import { CLAUDE } from '../../src/claude/name.js'
import { OPENCODE } from '../../src/opencode/name.js'
import type { MachineAccount, MachineSignIn } from '../../src/state.js'
import { WAYS, type Way } from './accountAdd.js'
import { PROVIDERS } from './accounts.js'
import { folderWay } from './machineSignIn.js'

/**
 * Whose sign-in a notice asks for (BTN-2560): the agent, the account as the notice names it, its signed-out folder
 * (absent — the machine has none yet) and the machine (absent — the hub's own).
 */
export interface SignTarget {
  agent: string
  account: string
  folder?: string
  machine?: string
}

const PARAMS = { agent: 'signAgent', account: 'signAccount', folder: 'signFolder', machine: 'signOn' } as const

const query = (params: URLSearchParams): string => {
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

/** The page's search with the sign-in window open on `target`. */
export function withSignIn(search: string, target: SignTarget): string {
  const params = new URLSearchParams(search)
  for (const field of Object.keys(PARAMS) as (keyof typeof PARAMS)[]) {
    const value = target[field]
    if (value === undefined) params.delete(PARAMS[field])
    else params.set(PARAMS[field], value)
  }
  return query(params)
}

/** The page's search with the sign-in window closed. */
export function withoutSignIn(search: string): string {
  const params = new URLSearchParams(search)
  for (const name of Object.values(PARAMS)) params.delete(name)
  return query(params)
}

export function signInOf(search: URLSearchParams): SignTarget | null {
  const agent = search.get(PARAMS.agent)
  const account = search.get(PARAMS.account)
  if (agent === null || account === null) return null
  const folder = search.get(PARAMS.folder)
  const machine = search.get(PARAMS.machine)
  return { agent, account, ...(folder !== null && { folder }), ...(machine !== null && { machine }) }
}

export type MachineStep =
  /** Claude's full sign-in or long token; `hubKey` — the hub's account a token is tied to. */
  | { do: 'claude'; hubKey?: string }
  | { do: 'sign'; method?: string }
  | { do: 'key' }
  | { do: 'choose'; ways: readonly Way[] }
  /** The machine's CLI folder signed in as the account but not added (BTN-1568). */
  | { do: 'global' }
  /** A new long token in the place of the machine folder's own. */
  | { do: 'replace'; folder: string }

export type HubStep =
  | { do: 'sign'; folder: string; method?: string }
  | { do: 'choose'; folder: string; ways: readonly Way[] }
  | { do: 'terminal'; command: string }
  | { do: 'replace'; entry: AccountEntry }

export type SignPlan =
  | { on: 'hub'; step: HubStep }
  /** `folder` — the machine's folder signed in again; absent — a new one. */
  | { on: 'machine'; machine: MachineSignIn; folder?: string; step: MachineStep }

export interface SignState {
  account: { accounts: AccountEntry[] }
  machineSignIns?: MachineSignIn[]
  ownMachine?: string
}

/** What the sign-in window does for `target`; null — it can not, and "Add account" or the accounts page does. */
export function signPlan(state: SignState, target: SignTarget): SignPlan | null {
  const provider = PROVIDERS.find((each) => each === target.agent)
  if (provider === undefined) return null
  const hub = state.account.accounts
  if (target.machine === undefined || target.machine === state.ownMachine) {
    const step = hubStep(hub, target, WAYS[provider])
    return step === null ? null : { on: 'hub', step }
  }
  const machine = state.machineSignIns?.find((each) => each.machine === target.machine)
  if (machine === undefined) return null
  const choose: MachineStep = { do: 'choose', ways: WAYS[provider].filter((way) => way.kind !== 'cloud' && way.id !== 'free') }
  const folder = target.folder === undefined ? undefined : machine.accounts.find((each) => each.agent === target.agent && each.key === target.folder)
  const entry = hubEntry(hub, target, folder)
  if (folder !== undefined) {
    const own = { on: 'machine', machine, folder: folder.key } as const
    switch (folderWay(folder, hub)) {
      case 'key': return { ...own, step: { do: 'key' } }
      // A browser sign-in would put a subscription's own into a token's folder.
      case 'token': return { on: 'machine', machine, step: { do: 'replace', folder: folder.key } }
      case 'unknown': return { ...own, step: choose }
      case 'subscription': {
        if (target.agent === CLAUDE) return { ...own, step: claudeStep(entry) }
        if (target.agent === OPENCODE && folder.method === undefined) return { ...own, step: choose }
        return { ...own, step: { do: 'sign', ...(folder.method !== undefined && { method: folder.method }) } }
      }
    }
  }
  const step = absentStep(machine, target, entry, choose)
  return step === null ? null : { on: 'machine', machine, step }
}

function hubStep(hub: AccountEntry[], target: SignTarget, ways: readonly Way[]): HubStep | null {
  const entry = hub.find((each) => each.agent === target.agent && each.key === target.folder)
  if (entry === undefined || entry.cloud !== undefined) return null
  // A key or a long token is replaced, never signed in over. A new long token folder would not lift the pause.
  const way = hubFolderWay(entry)
  if (way !== undefined) return way === 'outside' ? null : { do: 'replace', entry }
  if (entry.terminalLogin !== undefined) return { do: 'terminal', command: entry.terminalLogin }
  if (target.agent !== OPENCODE) return { do: 'sign', folder: entry.key }
  const method = openCodeWayOf(entry.status)
  return method === undefined
    ? { do: 'choose', folder: entry.key, ways: ways.filter((way) => way.kind === 'login') }
    : { do: 'sign', folder: entry.key, method }
}

const claudeStep = (entry: AccountEntry | undefined): MachineStep => ({ do: 'claude', ...(entry !== undefined && { hubKey: entry.key }) })

/** A new account on the machine: by what the hub knows of its own folder of it. */
function absentStep(machine: MachineSignIn, target: SignTarget, entry: AccountEntry | undefined, choose: MachineStep): MachineStep | null {
  const email = entry?.status?.email ?? entry?.lastEmail ?? target.account
  if (machine.globals?.some((each) => each.agent === target.agent && sameEmail(each.email, email)) === true) return { do: 'global' }
  if (entry === undefined) return choose
  if (entry.cloud !== undefined) return null
  // OpenCode keys are of several providers: which one is not told.
  if (entry.apiKey) return target.agent === OPENCODE ? choose : { do: 'key' }
  if (target.agent === CLAUDE) return claudeStep(entry)
  if (target.agent !== OPENCODE) return { do: 'sign' }
  const method = openCodeWayOf(entry.status)
  return method === undefined ? choose : { do: 'sign', method }
}

/** The hub's account of the target: the one the machine's folder is known to be of, else by its e-mail, key or name. */
function hubEntry(hub: AccountEntry[], target: SignTarget, folder: MachineAccount | undefined): AccountEntry | undefined {
  const own = hub.filter((each) => each.agent === target.agent)
  const tied = own.filter((each) => folder?.hubKeys?.includes(each.key) === true)
  return tied.find((each) => each.longToken === undefined) ?? tied[0]
    ?? hubFolderOf(own, target.agent, folder?.email ?? target.account)
    ?? own.find((each) => [each.key, each.name, each.lastEmail].includes(target.account))
}

/** Whether a sign-in under way is the window's to show: of the target's agent, into its folder or a new one, there. */
export function ownsLogin(target: SignTarget | null, login: Pick<AccountLogin, 'agent' | 'target'>, machine?: string): boolean {
  return target !== null && target.machine === machine && login.agent === target.agent && (login.target === null || login.target === target.folder)
}
