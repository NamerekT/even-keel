import { hubFolderOf, sameEmail } from '../../../src/account/same-account.js'
import type { AccountEntry } from '../../../src/account/model.js'
import { hubFolderWay } from '../../../src/account/sign-in-way.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import type { MachineAccount, MachineSignIn } from '../../../src/state.js'
import { WAYS, type Sign, type Way } from '../accountAdd.js'
import { PROVIDERS, type Provider } from '../accounts.js'
import { askedWays, folderWay, renewWay } from '../machineSignIn.js'
import { HUB_PLACE, type SignTarget } from './target.js'

/** What the window shows next, by what the button told: one question, or the sign-in's own step. */
export type Step =
  /** Which machine, or the hub. */
  | { do: 'where' }
  | { do: 'agent' }
  /** The machine has no CLI of the agent: its install first. */
  | { do: 'install' }
  /** A new account: the agent's way cards; on the hub the CLI's own sign-in on the computer is offered first. */
  | { do: 'add' }
  /**
   * Claude's full sign-in or long token, for an account that is there. `hubKey` — the hub's account a token is of;
   * `tied` — on the hub, a full sign-in stays beside the token and hands it the limits.
   */
  | { do: 'claude'; preset: Sign; folder?: string; hubKey?: string; tied?: true }
  /** A long token only; `replace` — in the place of the folder's own. */
  | { do: 'token'; folder?: string; hubKey?: string; replace?: true }
  /** The one way there is: it starts by itself when a button opened the window. */
  | { do: 'sign'; folder?: string; method?: string }
  | { do: 'choose'; folder?: string; ways: readonly Way[] }
  | { do: 'key'; folder?: string; replace?: true }
  /** The machine's CLI folder signed in as the account but not added (BTN-1568). */
  | { do: 'global' }
  | { do: 'terminal'; command: string }

export interface Plan {
  agent?: Provider
  /** Absent — the hub's own. */
  machine?: MachineSignIn
  step: Step
}

export interface SignState {
  account: { accounts: AccountEntry[] }
  machineSignIns?: MachineSignIn[]
  ownMachine?: string
  liveMachines?: string[]
  machineNames?: Record<string, string>
}

/**
 * The machines elsewhere the window names. One that has told nothing since the hub started is not in `machineSignIns`,
 * whose readers take a machine there as one whose accounts are known: here it stands off the link (BTN-2699).
 */
export function machinePlaces(state: SignState): Pick<MachineSignIn, 'machine' | 'name' | 'online'>[] {
  const told = state.machineSignIns ?? []
  const silent = (state.liveMachines ?? []).filter((id) => id !== state.ownMachine && !told.some((each) => each.machine === id))
  return [...told, ...silent.map((id) => ({ machine: id, name: state.machineNames?.[id] ?? id, online: false }))]
}

/** The steps the window walks for `target`; null — it can not: the machine or the folder is gone, or a cloud. */
export function signPlan(state: SignState, target: SignTarget): Plan | null {
  const agent = PROVIDERS.find((each) => each === target.agent)
  const again = target.folder !== undefined || target.account !== undefined
  const machines = state.machineSignIns ?? []
  const told = agent === undefined ? {} : { agent }
  if (!again && target.on === undefined && machinePlaces(state).length > 0) return { ...told, step: { do: 'where' } }
  const onHub = target.on === undefined || target.on === HUB_PLACE || target.on === state.ownMachine
  const machine = onHub ? undefined : machines.find((each) => each.machine === target.on)
  if (!onHub && machine === undefined) return null
  const place = machine === undefined ? {} : { machine }
  if (agent === undefined) return again ? null : { ...place, step: { do: 'agent' } }
  const step = machine === undefined ? (again && target.folder !== undefined ? hubStep(state.account.accounts, agent, target) : newStep(agent, target))
    : machine.missing.includes(agent) ? { do: 'install' } as const
      : again ? machineStep(state.account.accounts, machine, agent, target) : newStep(agent, target)
  return step === null ? null : { agent, ...place, step }
}

/** A new account: the ways, or the sign-in itself where the button said to sign in fully. */
function newStep(agent: Provider, target: SignTarget): Step {
  return agent === CLAUDE && target.sign === 'full' ? { do: 'sign' } : { do: 'add' }
}

const signStep = (folder: string | undefined, method: string | undefined): Step => ({ do: 'sign', ...(folder !== undefined && { folder }), ...(method !== undefined && { method }) })

function hubStep(hub: AccountEntry[], agent: Provider, target: SignTarget): Step | null {
  const entry = hub.find((each) => each.agent === agent && each.key === target.folder)
  if (entry === undefined || entry.cloud !== undefined) return null
  const way = hubFolderWay(entry)
  // A key kept outside Even Keel, and a token it can not replace, are changed where they are kept.
  if (way === 'outside') return null
  const folder = entry.key
  if (way === 'key') return { do: 'key', folder, replace: true }
  if (way === 'token' && target.sign === 'token') return { do: 'token', folder, replace: true }
  if (entry.terminalLogin !== undefined) return { do: 'terminal', command: entry.terminalLogin }
  if (agent === CLAUDE) {
    if (target.sign === 'full') return signStep(folder, undefined)
    if (target.sign === 'token') return { do: 'token', folder, hubKey: folder }
    // A token goes into the folder itself, over its sign-in; only the shared `~/.claude` keeps it (`tokenFolder`).
    const tied = way === 'token' ? entry.longToken?.sameAs !== undefined : entry.global && !entry.needsLogin
    return { do: 'claude', preset: way === 'token' ? 'token' : 'full', folder, hubKey: folder, ...(tied && { tied: true }) }
  }
  const method = renewWay(entry)
  return askedWays(agent, method) === null ? signStep(folder, method) : { do: 'choose', folder, ways: WAYS[agent].filter((each) => each.kind === 'login') }
}

/** The ways a machine elsewhere signs in by: its CLI or a key it keeps; a cloud's credentials and a free folder are out. */
const machineWays = (agent: Provider): readonly Way[] => WAYS[agent].filter((way) => way.kind !== 'cloud' && way.id !== 'free')

function machineStep(hub: AccountEntry[], machine: MachineSignIn, agent: Provider, target: SignTarget): Step | null {
  const folder = target.folder === undefined ? undefined : machine.accounts.find((each) => each.agent === agent && each.key === target.folder)
  const entry = namedAccount(hub, agent, target, folder)
  if (folder === undefined) return absentStep(machine, agent, target, entry)
  const own = folder.key
  switch (folderWay(folder, hub)) {
    case 'key': return { do: 'key', folder: own, ...(folder.keyReplaceable === true && { replace: true as const }) }
    case 'token':
      // Only a folder on a token there itself takes a new one in place.
      if (target.sign === 'token' && folder.longToken === true) return { do: 'token', folder: own, replace: true }
      return claudeStep(target, 'token', entry, own)
    case 'unknown': return { do: 'choose', folder: own, ways: machineWays(agent) }
    case 'subscription':
      if (agent === CLAUDE) return claudeStep(target, 'full', entry, own)
      return askedWays(agent, renewWay(folder)) === null ? signStep(own, renewWay(folder)) : { do: 'choose', folder: own, ways: machineWays(agent) }
  }
}

function claudeStep(target: SignTarget, preset: Sign, entry: AccountEntry | undefined, folder?: string): Step {
  const at = { ...(folder !== undefined && { folder }) }
  const of = { ...(entry !== undefined && { hubKey: entry.key }) }
  if (target.sign === 'full') return signStep(folder, undefined)
  if (target.sign === 'token') return { do: 'token', ...at, ...of }
  return { do: 'claude', preset, ...at, ...of }
}

/** A new folder on the machine: by what the hub knows of its own folder of the account. */
function absentStep(machine: MachineSignIn, agent: Provider, target: SignTarget, entry: AccountEntry | undefined): Step | null {
  const email = entry?.status?.email ?? entry?.lastEmail ?? target.account ?? null
  if (target.sign === undefined && machine.globals?.some((each) => each.agent === agent && sameEmail(each.email, email)) === true) return { do: 'global' }
  const choose: Step = { do: 'choose', ways: machineWays(agent) }
  if (entry === undefined) return target.sign === 'full' ? signStep(undefined, undefined) : choose
  if (entry.cloud !== undefined) return null
  // OpenCode keys are of several providers: which one is not told.
  if (entry.apiKey) return agent === OPENCODE ? choose : { do: 'key' }
  if (agent === CLAUDE) return claudeStep(target, 'full', entry)
  return askedWays(agent, entry.signInMethod) === null ? signStep(undefined, entry.signInMethod) : choose
}

/** The hub's account of the target: the one the machine's folder is known to be of, else by its e-mail, key or name. */
export function namedAccount(hub: AccountEntry[], agent: Provider, target: SignTarget, folder?: MachineAccount): AccountEntry | undefined {
  const own = hub.filter((each) => each.agent === agent)
  const tied = own.filter((each) => folder?.hubKeys?.includes(each.key) === true)
  return tied.find((each) => each.longToken === undefined) ?? tied[0]
    ?? hubFolderOf(own, agent, folder?.email ?? target.account ?? null)
    ?? own.find((each) => [each.key, each.name, each.lastEmail].some((name) => name != null && name === target.account))
}
