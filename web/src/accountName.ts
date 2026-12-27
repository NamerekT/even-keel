import { CODEX_ACCOUNT, GLOBAL_ACCOUNT, namedAfter, type AccountEntry, type AccountView } from '../../src/account/model.js'
import { accountNameOf, emailOf, globalFolder } from '../../src/account/name.js'
import type { EvenKeelState } from '../../src/state.js'
import { t } from './i18n/index.js'

export { globalFolder }

/** An account folder as a person reads it: a shared one by its path, not by its key. */
export function folderName(agent: string, key: string): string {
  return key === GLOBAL_ACCOUNT || key === CODEX_ACCOUNT ? globalFolder(agent) : key
}

/** The agent of an account as the page names it; one the page does not know yet by its registry name. */
export function agentLabel(agent: string): string {
  return (t.account.agents as Record<string, string>)[agent] ?? agent
}

/** The one name the page shows an account by (`accountNameOf`, shared with the notifications). */
export function accountName(entry: AccountEntry, accounts: AccountEntry[] = [entry]): string {
  return accountNameOf(entry, accounts, agentLabel)
}

/** `accountName` where there is little room: of an e-mail its local part only. */
export function shortAccountName(entry: AccountEntry, accounts: AccountEntry[] = [entry]): string {
  const name = accountName(entry, accounts)
  return entry.name === null && name === entry.status?.email ? name.split('@')[0]! : name
}

/** The name of the account folder `key`; a key no longer listed as it is. */
export function folderLabel(view: AccountView | undefined, key: string): string {
  const entry = view?.accounts.find((account) => account.key === key)
  return entry === undefined ? key : accountName(entry, view!.accounts)
}

/** The account a session names: by folder key, else by e-mail within its agent when known; undefined once gone. */
export function accountOf(view: AccountView | undefined, account: string, agent?: string): AccountEntry | undefined {
  return view?.accounts.find((entry) => entry.key === account)
    ?? view?.accounts.find((entry) => entry.status?.email === account && (agent === undefined || entry.agent === agent))
}

/** An account folder by its key on its machine (`SignInCard`'s pair); no `machine` — the hub's own. */
export interface FolderPlace {
  account: string
  machine?: string
}

/**
 * The folder by the name the accounts page gives it there, signed in or not (BTN-2116). `entry` — the hub's account it
 * stands for: the folder itself, or for a machine elsewhere the one of its e-mail, never the hub's folder of the same key.
 */
export function folderAccount(state: Pick<EvenKeelState, 'account' | 'machineSignIns' | 'ownMachine'> | null | undefined, { account, machine }: FolderPlace): { name: string; email: string | null; entry?: AccountEntry } {
  const view = state?.account
  if (machine === undefined || machine === state?.ownMachine) {
    const entry = view?.accounts.find((each) => each.key === account)
    return { name: folderLabel(view, account), email: entry?.status?.email ?? entry?.lastEmail ?? null, ...(entry !== undefined && { entry }) }
  }
  const there = state?.machineSignIns?.find((each) => each.machine === machine)?.accounts.find((each) => each.key === account)
  const email = there?.email ?? null
  const entry = email === null ? undefined : view?.accounts.find((each) => each.agent === there!.agent && each.status?.email === email)
  return { name: there?.name ?? email ?? account, email, ...(entry !== undefined && { entry }) }
}

/**
 * The account `entry` is signed in to that another folder of its agent holds as well, the one that holds it rightly:
 * global or named after its e-mail, else the first of `accounts`. Null for that one, and for a folder alone with its
 * account (BTN-528).
 */
export function sameAccountAs(entry: AccountEntry, accounts: AccountEntry[]): AccountEntry | null {
  const email = signedInEmail(entry)
  if (email === null) return null
  const same = accounts.filter((each) => each.agent === entry.agent && signedInEmail(each) === email)
  if (same.length < 2) return null
  const holder = same.find((each) => each.global || namedAfter(each.key, email)) ?? same[0]!
  return holder.key === entry.key ? null : holder
}

function signedInEmail(entry: AccountEntry): string | null {
  if (entry.needsLogin || entry.apiKey || entry.status?.loggedIn !== true) return null
  return emailOf(entry)?.toLowerCase() ?? null
}
