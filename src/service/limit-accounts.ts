import type { LimitAccounts } from '../../tally/src/limit-accounts.js'
import { machineAccount } from '../../tally/src/machine-rows.js'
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
 * "One subscription on several machines"). The machine's own matching goes first (`accountsHere`: a link by hand, the
 * claude.ai account, the e-mail, a key's print). It names one folder a hub's account, so one more folder of the same
 * sign-in there is matched here. A folder signed in to none of the hub's accounts is `apart`; of a signed-out one, and
 * of a machine whose accounts are not read, nothing is said.
 */
export function limitAccounts(hub: Readonly<Record<string, BriefAccount>>, machines: ReadonlyArray<readonly [string, MachineFacts | undefined]>): LimitAccounts {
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
  return { links, apart, hub: Object.keys(hub) }
}
