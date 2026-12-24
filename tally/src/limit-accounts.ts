import type { Queryable } from './stored.js'

/**
 * Whose limit the machines elsewhere spend (BTN-2415, step 38), and which folders of the hub spend one limit together
 * (BTN-2419, `docs/tally/cost.md`, "One subscription in several folders"), as the hub knows it now. An account named
 * nowhere here keeps the link it has: its machine is away, or nothing tells whose its folder is.
 */
export interface LimitAccounts {
  /** By a machine's account (`machineAccount`), the hub's account of the same subscription. */
  links: Record<string, string>
  /** The machines' accounts signed in to a subscription no folder of the hub has. */
  apart: string[]
  /** The hub's accounts whose subscription is known: only a link to one of them is dropped by `apart`. */
  hub: string[]
  /** The hub's accounts by the limit they spend, one with a limit of its own alone in its group. */
  groups: string[][]
}

const KEPT = 'select account, limit_account from limit_accounts'

const FIRST = 'select account from limit_snapshots where account = any($1::text[]) group by account order by min(observed_at), array_position($1::text[], account)'

const DROP = 'delete from limit_accounts where account = any($1::text[])'

const PUT = `
insert into limit_accounts (account, limit_account)
select key, value from jsonb_each_text($1::jsonb)
on conflict (account) do update set limit_account = excluded.limit_account`

/**
 * The account of the group whose snapshots began first: by a later one the responses before it would have no share.
 * Two that began together go by the order told.
 */
async function headOf(db: Queryable, group: string[]): Promise<string> {
  if (group.length < 2) return group[0]!
  const { rows } = await db.query<{ account: string }>(FIRST, [group])
  return rows[0]?.account ?? group[0]!
}

/** Writes only what changed: a trigger queues every interval of both accounts of a changed link for the stored shares. */
export async function syncLimitAccounts(db: Queryable, { links, apart, hub, groups }: LimitAccounts): Promise<void> {
  const kept = new Map((await db.query<{ account: string; limit_account: string }>(KEPT)).rows.map((row) => [row.account, row.limit_account]))
  const next = new Map(kept)
  for (const account of apart) if (hub.includes(next.get(account) ?? '')) next.delete(account)
  for (const [account, of] of Object.entries(links)) next.set(account, of)
  for (const group of groups) {
    const head = await headOf(db, group)
    for (const account of group) {
      if (account === head) next.delete(account)
      else next.set(account, head)
    }
  }
  // The shares follow one link: a machine's account linked to a folder that spends another's limit goes straight there.
  for (const [account, of] of next) next.set(account, next.get(of) ?? of)

  const gone = [...kept.keys()].filter((account) => !next.has(account))
  const changed = [...next].filter(([account, of]) => kept.get(account) !== of)
  if (gone.length > 0) await db.query(DROP, [gone])
  if (changed.length > 0) await db.query(PUT, [JSON.stringify(Object.fromEntries(changed))])
}
