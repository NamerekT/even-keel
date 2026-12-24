import type { LimitAccounts } from '../../tally/src/limit-accounts.js'
import { machineAccount } from '../../tally/src/machine-rows.js'
import { CLAUDE } from '../claude/name.js'
import type { LinkSide } from '../link/account-links.js'
import type { BriefAccount } from '../machine/account-here.js'
import type { MachineFacts } from '../machine/facts.js'

/** Whose account each folder of a machine elsewhere is, as its facts tell it. */
export function folderSides(facts: Pick<MachineFacts, 'panel' | 'identities'>): Record<string, LinkSide> {
  return Object.fromEntries((facts.panel?.accounts ?? []).map((entry) => {
    const account = facts.identities?.[entry.key]?.account
    return [entry.key, { agent: entry.agent, ...(account !== undefined && { account }), email: entry.status?.email ?? entry.longToken?.account?.email ?? null }]
  }))
}

/** Two folders of one sign-in: the same claude.ai account, or the same e-mail where a side does not tell its account. */
function sameAccount(hub: BriefAccount, there: LinkSide): boolean {
  if (hub.agent !== there.agent || hub.keyPrint !== undefined) return false
  if (hub.account !== undefined && there.account !== undefined) return hub.account === there.account
  return hub.email !== null && hub.email.toLowerCase() === there.email?.toLowerCase()
}

/**
 * Which of the hub's accounts each machine's account spends the limit of, for Tally (BTN-2415, `docs/tally/cost.md`,
 * "One subscription on several machines"), beside the hub's own `groups` (`limitGroups`). The machine's own matching goes first (`accountsHere`: a link by hand, the
 * claude.ai account, the e-mail, a key's print). It names one folder a hub's account, so one more folder of the same
 * sign-in there is matched here. A folder signed in to none of the hub's accounts is `apart`; of a signed-out one, and
 * of a machine whose accounts are not read, nothing is said.
 */
export function limitAccounts(hub: Readonly<Record<string, BriefAccount>>, machines: ReadonlyArray<readonly [string, MachineFacts | undefined]>, groups: string[][] = []): LimitAccounts {
  const links: Record<string, string> = {}
  const apart: string[] = []
  for (const [machine, facts] of machines) {
    if (facts?.accountsRead !== true || facts.panel === undefined || facts.accountsHere === undefined) continue
    const matched = Object.entries(facts.accountsHere)
    const sides = folderSides(facts)
    for (const entry of facts.panel.accounts) {
      const named = matched.flatMap(([key, folder]) => (folder === entry.key ? [key] : []))
      const same = named.length > 0 || entry.apiKey
        ? named
        : Object.entries(hub).flatMap(([key, account]) => (sameAccount(account, sides[entry.key]!) ? [key] : []))
      const of = same.includes(entry.key) ? entry.key : same[0]
      const account = machineAccount(entry.key, machine)
      if (of !== undefined) links[account] = of
      else if (entry.status?.loggedIn === true && !entry.needsLogin) apart.push(account)
    }
  }
  return { links, apart, hub: Object.keys(hub), groups }
}

/** What the hub knows of the limit each of its folders shows. */
export interface HubLimits {
  /** The folder with a full sign-in whose limits a long token's folder shows (`LimitsWatcher.sameAs`). */
  sameAs(key: string): string | undefined
  /** The provider's name of the limits (`RateLimits.pool`): a Codex and an OpenCode folder of one ChatGPT account share it. */
  pool(key: string): string | undefined
  byKey(key: string): boolean
  longToken(key: string): boolean
  needsLogin(key: string): boolean
}

/** A folder of the hub and what names its limit: another folder, or `limit`, equal in the folders that share it; neither — not known now. */
export interface HubFolder {
  key: string
  sameAs?: string
  limit?: string
}

/**
 * What names the limit of each of the hub's folders (BTN-2419). Two full Claude sign-ins of one claude.ai account are
 * polled apart, yet spend one limit: the account names it, never the e-mail, which two subscriptions may have.
 */
export function hubFolders(homes: ReadonlyArray<{ key: string; agent: string }>, hub: Readonly<Record<string, BriefAccount>>, limits: HubLimits): HubFolder[] {
  return homes.map(({ key, agent }) => {
    const sameAs = limits.sameAs(key)
    if (sameAs !== undefined) return { key, sameAs }
    if (limits.byKey(key)) return { key, limit: `folder:${key}` }
    if (limits.needsLogin(key)) return { key }
    const pool = limits.pool(key)
    if (pool !== undefined) return { key, limit: `pool:${pool}` }
    const account = agent === CLAUDE ? hub[key]?.account : undefined
    if (account !== undefined) return { key, limit: `account:${account}` }
    return limits.longToken(key) ? { key, limit: `folder:${key}` } : { key }
  })
}

/** The hub's folders by the limit they spend, for Tally, a folder others take their limits from before them; one whose limit is not known now is in no group. */
export function limitGroups(folders: readonly HubFolder[]): string[][] {
  const known = new Map(folders.map((folder) => [folder.key, folder.limit]))
  const sources = new Set(folders.flatMap((folder) => folder.sameAs ?? []))
  const groups = new Map<string, string[]>()
  for (const { key, sameAs } of [...folders].sort((a, b) => Number(a.sameAs !== undefined) - Number(b.sameAs !== undefined))) {
    const source = sameAs ?? key
    const limit = known.get(source) ?? (sources.has(source) ? `folder:${source}` : undefined)
    if (limit !== undefined) groups.set(limit, [...(groups.get(limit) ?? []), key])
  }
  return [...groups.values()]
}
