import type { AccountEntry, AccountView } from '../../src/account/model.js'
import { CLAUDE } from '../../src/claude/name.js'
import { currentLimits, newestLimits, type RateLimits } from '../../src/limits/model.js'
import type { EvenKeelState, MachineAccount, MachineCard, MachineCardAccount } from '../../src/state.js'
import { hubFoldersOf } from './accountName.js'

/** The hub's folders `keys` with each long token or full sign-in said to share its account with one of them (`sameAs`). */
function oneAccount(hub: readonly AccountEntry[], keys: readonly string[]): Set<string> {
  const all = new Set(keys)
  for (const entry of hub) if (all.has(entry.key) && entry.longToken?.sameAs !== undefined) all.add(entry.longToken.sameAs)
  for (const entry of hub) if (entry.longToken?.sameAs !== undefined && all.has(entry.longToken.sameAs)) all.add(entry.key)
  return all
}

/** The hub's folders of one account with a folder of a machine elsewhere (`hubFoldersOf`). */
const accountsOf = (hub: readonly AccountEntry[], folder: MachineAccount): Set<string> => oneAccount(hub, hubFoldersOf(hub, folder).map((entry) => entry.key))

/**
 * The limits of a signed-in folder of a machine elsewhere (BTN-2584): the ones the machine read, else, of a Claude
 * subscription (the only limits the hub shares, BTN-991), the newest of the same account on the hub or another machine.
 * A window past its reset is left out.
 */
export function folderLimits(hub: AccountView, cards: readonly MachineCard[], machine: string, folder: MachineCardAccount, now: Date): RateLimits | null {
  if (!folder.signedIn) return null
  if (folder.limits !== null) return currentLimits(folder.limits, now)
  if (folder.agent !== CLAUDE || folder.paysPerToken === true) return null
  const keys = accountsOf(hub.accounts, folder)
  let found: RateLimits | undefined
  for (const entry of hub.accounts) if (keys.has(entry.key)) found = newestLimits(found, entry.limits ?? undefined)
  for (const card of cards) {
    if (card.own || card.id === machine) continue
    for (const other of card.accounts) {
      if (other.signedIn && [...accountsOf(hub.accounts, other)].some((key) => keys.has(key))) found = newestLimits(found, other.limits ?? undefined)
    }
  }
  return currentLimits(found, now)
}

type PageState = Pick<EvenKeelState, 'account' | 'machineSignIns' | 'ownMachine'>

const elsewhere = (state: Pick<PageState, 'ownMachine'>, machine: string | undefined): machine is string => machine !== undefined && machine !== state.ownMachine

/** A panel's account of a machine as its sign-ins tell it, which name the hub's folders; else what the panel shows. */
function machineFolder(state: PageState, machine: string, entry: AccountEntry): MachineAccount {
  const told = state.machineSignIns?.find((each) => each.machine === machine)?.accounts.find((each) => each.key === entry.key)
  return told ?? {
    key: entry.key,
    agent: entry.agent,
    email: entry.status?.email ?? entry.longToken?.account?.email ?? entry.lastEmail ?? null,
    signedIn: entry.status?.loggedIn === true && !entry.needsLogin,
    ...((entry.apiKey || entry.cloud !== undefined) && { paysPerToken: true as const }),
    ...(entry.heldKey !== undefined && { heldKey: entry.heldKey }),
  }
}

/** The accounts of a chat's machine with the limits it sent none of filled in (`folderLimits`); the own one's as they are. */
export function withLimits(state: PageState | null | undefined, cards: readonly MachineCard[], machine: string | undefined, accounts: AccountEntry[], now: Date): AccountEntry[] {
  if (state == null || !elsewhere(state, machine)) return accounts
  return accounts.map((entry) => ({
    ...entry,
    limits: folderLimits(state.account, cards, machine, { ...machineFolder(state, machine, entry), name: entry.name, limits: entry.limits }, now),
  }))
}

/** Whether two folders of a chat's machine spend one account's limit: by the hub's folders they stand for, never by name. */
export function sameAccountOn(state: PageState | null | undefined, machine: string | undefined): (a: AccountEntry, b: AccountEntry) => boolean {
  const of = (entry: AccountEntry): Set<string> => {
    if (state == null) return new Set()
    const hub = state.account.accounts
    return elsewhere(state, machine) ? accountsOf(hub, machineFolder(state, machine, entry)) : oneAccount(hub, [entry.key])
  }
  return (a, b) => {
    if (a.key === b.key) return true
    const theirs = of(b)
    return a.agent === b.agent && [...of(a)].some((key) => theirs.has(key))
  }
}
