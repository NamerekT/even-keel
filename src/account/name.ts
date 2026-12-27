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

/**
 * The one name the page shows an account by, wherever it is seen or chosen: the name the user gave it, else its
 * e-mail — while signed out the one it was last signed in as, else its folder (BTN-528) — else its provider's, numbered
 * by the folder keys when `accounts` holds another that would read the same. Otherwise the folder key is the account's
 * identity, not its name: an account's row writes it under the name. `agentLabel` — the agent as the reader's texts name it.
 */
export function accountNameOf(entry: AccountEntry, accounts: AccountEntry[] = [entry], agentLabel: (agent: string) => string = agentName): string {
  if (entry.name !== null) return entry.name
  const email = emailOf(entry) ?? lastEmailOf(entry)
  if (email !== null) return email
  if (entry.status?.loggedIn === false) return entry.global ? globalFolder(entry.agent) : entry.key
  const provider = (each: AccountEntry) => providerName(each, agentLabel)
  const name = provider(entry)
  const same = accounts
    .filter((each) => each.name === null && emailOf(each) === null && provider(each) === name)
    .map((each) => each.key)
    .sort()
  const place = same.indexOf(entry.key)
  return place > 0 ? `${name} ${place + 1}` : name
}

/** An API account's status carries its folder key for an e-mail (`withIdentity`): that is no name. */
export function emailOf(entry: AccountEntry): string | null {
  const email = entry.status?.email ?? null
  return email === entry.key ? null : email
}

function lastEmailOf(entry: AccountEntry): string | null {
  const email = entry.lastEmail ?? null
  return email === entry.key ? null : email
}

/** The provider, and for OpenCode whether it runs on the free models: the providers it is signed in to are its plan. */
function providerName(entry: AccountEntry, agentLabel: (agent: string) => string): string {
  if (entry.agent === OPENCODE && entry.status !== null && entry.status.subscriptionType === null) return OPENCODE_FREE
  return agentLabel(entry.agent)
}
