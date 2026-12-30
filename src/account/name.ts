/**
 * The name a person reads an account by, the same on the page and in a notification (BTN-2073). Only types and data
 * here: the page imports it.
 */
import { CODEX } from '../codex/name.js'
import { OPENCODE } from '../opencode/name.js'
import type { AccountEntry } from './model.js'

/** What OpenCode runs on with no provider signed in: its own free models. */
const OPENCODE_FREE = 'OpenCode Zen'

/** The agents' names, the same in every language of the page (`account.agents`); the server has no page texts. */
export const AGENT_NAMES: Readonly<Record<string, string>> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', copilot: 'GitHub Copilot' }

const agentName = (agent: string): string => AGENT_NAMES[agent] ?? agent

/** Where a global account folder lives, as the page shows it. */
export function globalFolder(agent: string): string {
  return agent === CODEX ? '~/.codex' : '~/.claude'
}

/** What of an entry its name is made of. */
type Named = Pick<AccountEntry, 'key' | 'agent' | 'name' | 'status' | 'lastEmail' | 'longToken'>

/**
 * Whose a long token's folder is (BTN-2707): the account the token was said to be of, else the folder picked for it.
 * `name` — the one given to that account's full sign-in among `accounts`. Undefined — not a token's folder, or nobody
 * is known.
 */
export function tokenAccountOf(entry: Named, accounts: readonly Named[]): { name: string | null; email: string | null } | undefined {
  const token = entry.longToken
  if (token === undefined) return undefined
  const told = token.account?.email ?? emailOf(entry) ?? lastEmailOf(entry)
  const full = accounts.filter((each) => each.agent === entry.agent && each.longToken === undefined)
  const picked = full.find((each) => each.key === token.sameAs)
  const signedIn = (each: Named) => emailOf(each) ?? lastEmailOf(each)
  const same = told === null ? [] : full.filter((each) => signedIn(each)?.toLowerCase() === told.toLowerCase())
  const found = told === null ? picked
    : same.find((each) => each === picked) ?? same.find((each) => each.name !== null) ?? same[0]
  const name = found?.name ?? null
  const email = told ?? (found === undefined ? null : signedIn(found))
  return name === null && email === null ? undefined : { name, email }
}

/** A long token's folder by its own given name, else its account's; undefined — `tokenAccountOf` knows nobody. */
export function tokenNameOf(entry: Named, accounts: readonly Named[]): string | undefined {
  const of = tokenAccountOf(entry, accounts)
  return of === undefined ? undefined : entry.name ?? of.name ?? of.email ?? undefined
}

/** A folder where the server names it by its key: the name given, else a long token's account, else the key. */
export function folderNameOf(accounts: readonly Named[], key: string): string {
  const entry = accounts.find((each) => each.key === key)
  return (entry && tokenNameOf(entry, accounts)) ?? entry?.name ?? key
}

/**
 * The one name the page shows an account by, wherever it is seen or chosen: the name the user gave it, else for a long
 * token's folder its account's (`tokenAccountOf`), else its e-mail — while signed out the one it was last signed in as,
 * else its folder (BTN-528) — else its provider's, numbered by the folder keys when `accounts` holds another that would
 * read the same. Otherwise the folder key is the account's identity, not its name: an account's row writes it under the
 * name. `agentLabel` — the agent as the reader's texts name it.
 */
export function accountNameOf(entry: AccountEntry, accounts: AccountEntry[] = [entry], agentLabel: (agent: string) => string = agentName): string {
  if (entry.name !== null) return entry.name
  const known = tokenNameOf(entry, accounts) ?? emailOf(entry) ?? lastEmailOf(entry)
  if (known !== null) return known
  if (entry.status?.loggedIn === false) return entry.global ? globalFolder(entry.agent) : entry.key
  const provider = (each: AccountEntry) => providerName(each, agentLabel)
  const name = provider(entry)
  const same = accounts
    .filter((each) => each.name === null && emailOf(each) === null && tokenAccountOf(each, accounts) === undefined && provider(each) === name)
    .map((each) => each.key)
    .sort()
  const place = same.indexOf(entry.key)
  return place > 0 ? `${name} ${place + 1}` : name
}

/** An API account's status carries its folder key for an e-mail (`withIdentity`): that is no name. */
export function emailOf(entry: Named): string | null {
  const email = entry.status?.email ?? null
  return email === entry.key ? null : email
}

function lastEmailOf(entry: Named): string | null {
  const email = entry.lastEmail ?? null
  return email === entry.key ? null : email
}

/** The provider, and for OpenCode whether it runs on the free models: the providers it is signed in to are its plan. */
function providerName(entry: AccountEntry, agentLabel: (agent: string) => string): string {
  if (entry.agent === OPENCODE && entry.status !== null && entry.status.subscriptionType === null) return OPENCODE_FREE
  return agentLabel(entry.agent)
}
