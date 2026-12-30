import { chatBlock, GLOBAL_ACCOUNT, type AccountEntry, type AccountView } from '../../../src/account/model.js'
import { hubFolderOf } from '../../../src/account/same-account.js'
import type { ChatMachine, ChatMachineBlock, ChatMachines } from '../../../src/chats/model.js'
import type { EvenKeelState, MachineSignIn } from '../../../src/state.js'
import { hubFoldersOf } from '../accountName.js'

/** The machines the "New session" window lets the user pick from (BTN-1614): none while there is only one. */
export const machineChoices = (answer: ChatMachines | null): ChatMachine[] => (answer !== null && answer.machines.length > 1 ? answer.machines : [])

/**
 * The accounts panel of the machine: the own one's is the page's live one, one elsewhere's comes with the answer, each
 * account named after the hub's folder it stands for, as the machine's accounts page does (BTN-1670, BTN-2570):
 * `hubFoldersOf` of what `signIns` tell of the folder, else by its e-mail or key. `undefined` — not read yet. Without the
 * answer or a machine named, the own one's.
 */
export function machinePanel(answer: ChatMachines | null, machine: string | null, own: AccountView | undefined, signIns?: MachineSignIn[]): AccountView | undefined {
  const picked = answer?.machines.find((each) => each.id === machine)
  if (picked === undefined || picked.own) return own
  if (picked.accounts === null) return undefined
  const hub = own?.accounts ?? []
  const told = signIns?.find((each) => each.machine === machine)?.accounts ?? []
  return {
    ...picked.accounts,
    accounts: picked.accounts.accounts.map((entry) => {
      const folder = told.find((each) => each.key === entry.key)
      const email = entry.status?.email ?? entry.longToken?.account?.email ?? entry.lastEmail ?? null
      const match = folder === undefined ? hubFolderOf(hub, entry.agent, email, entry.heldKey?.print) : hubFoldersOf(hub, folder)[0]
      return match === undefined ? entry : { ...entry, name: match.name }
    }),
  }
}

/**
 * The accounts a new chat can start on: signed in on the machine, a refused key counting as signed out
 * (`needsLogin`), not being removed and not held off chats (`chatBlock`). One on a limit stays: it only waits
 * (`blockOf`). A spare long-token folder is left out (BTN-2696): it is the shared `~/.claude`'s account over again.
 */
export const chatOptions = (view: AccountView): AccountView => ({
  ...view,
  accounts: view.accounts.filter((entry) => !entry.spare && !entry.needsLogin && !entry.removing && entry.status !== null && entry.status.loggedIn !== false && chatBlock(view.accounts, entry.key) === undefined),
})

/**
 * The account kept after the machine changed: the current one where it is open there, else the last choice's, else the
 * first open. A spare folder among the machine's `accounts` stands for its shared `~/.claude`.
 */
export function accountAfter(open: readonly AccountEntry[], current: string, preferred: string | undefined, accounts: readonly AccountEntry[] = open): AccountEntry | undefined {
  const find = (key: string | undefined) => {
    const wanted = accounts.find((entry) => entry.key === key)?.spare ? GLOBAL_ACCOUNT : key
    return open.find((entry) => entry.key === wanted)
  }
  return find(current) ?? find(preferred) ?? open[0]
}

/**
 * The machine offered first (BTN-1710): the last choice's, one off the link too — it waits there rather than move the
 * chat elsewhere unsaid (BTN-2424). Gone from the project or without its folder — the one the hub picked.
 */
export function machineFirst(answer: ChatMachines | null, preferred: string | undefined): string | null {
  if (answer === null) return null
  return answer.machines.some((each) => each.id === preferred && each.block !== 'noFolder') ? preferred! : answer.picked
}

/** Why no chat can start on the machine picked now; `null` — it can, or nothing is known of it yet. */
export const machineBlock = (answer: ChatMachines | null, machine: string | null): ChatMachineBlock | null =>
  answer?.machines.find((each) => each.id === machine)?.block ?? null

/**
 * What `chats/machines` of the project answers by, as the page's state shows it: a change asks again, so an open window
 * sees a machine leave the link, come back or tell its accounts (BTN-2424).
 */
export const machinesKey = (state: Pick<EvenKeelState, 'machineSignIns' | 'pools' | 'projectMachines'> | null, project: string): string =>
  JSON.stringify([
    state?.projectMachines?.[project],
    state?.pools?.[project],
    state?.machineSignIns?.map((each) => [each.machine, each.online, each.accounts.map((entry) => [entry.key, entry.signedIn])]),
  ])

/**
 * The agents whose accounts are unfolded (BTN-1710): as set by hand once one was folded or unfolded, before that the
 * agent of the account offered first.
 */
export const agentsOpen = (byHand: ReadonlySet<string> | null, first: string | undefined): ReadonlySet<string> =>
  byHand ?? new Set(first === undefined ? [] : [first])

/** The agents unfolded after one is folded or unfolded, the others as they were. */
export function agentToggled(open: ReadonlySet<string>, agent: string): Set<string> {
  const next = new Set(open)
  if (next.has(agent)) next.delete(agent)
  else next.add(agent)
  return next
}

/**
 * The accounts a chat may go on with in a new session: its own machine's, since the history stays there. The hub's
 * own machine (or no machine told, an older service) — the page's live accounts; one elsewhere — from the answer,
 * `undefined` until it comes, none when the machine is not in it or has not told its accounts.
 */
export function chatAccounts(answer: ChatMachines | null, machine: string | undefined, ownMachine: string | undefined, own: AccountView | undefined): AccountEntry[] | undefined {
  if (machine === undefined || machine === ownMachine) return own?.accounts ?? []
  if (answer === null) return undefined
  return answer.machines.find((each) => each.id === machine && !each.own)?.accounts?.accounts ?? []
}
