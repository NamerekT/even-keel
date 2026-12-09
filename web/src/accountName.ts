import { namedAfter, type AccountEntry, type AccountView } from '../../src/account/model.js'
import { accountNameOf, emailOf } from '../../src/account/name.js'
import { t } from './i18n/index.js'

export { globalFolder } from '../../src/account/name.js'

/** The agent of an account as the page names it; one the page does not know yet by its registry name. */
export function agentLabel(agent: string): string {
  return (t.account.agents as Record<string, string>)[agent] ?? agent
}

/** The one name the page shows an account by (`accountNameOf`, shared with the notifications). */
export function accountName(entry: AccountEntry, accounts: AccountEntry[] = [entry]): string {
  return accountNameOf(entry, accounts, agentLabel)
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
