import type { Queryable } from './stored.js'

/**
 * Whose limit the machines elsewhere spend (BTN-2415, step 38, `docs/tally/cost.md`, "One subscription on several
 * machines"), as the hub knows it now. An account named in neither list keeps the link it has: its machine is away, or
 * nothing tells whose its folder is.
 */
export interface LimitAccounts {
  /** By a machine's account (`machineAccount`), the hub's account of the same subscription. */
  links: Record<string, string>
  /** The machines' accounts signed in to a subscription no folder of the hub has. */
  apart: string[]
  /** The hub's accounts whose subscription is known: only a link to one of them is dropped by `apart`. */
  hub: string[]
}

const DROP = 'delete from limit_accounts where account = any($1::text[]) and limit_account = any($2::text[])'

const PUT = `
insert into limit_accounts (account, limit_account)
select key, value from jsonb_each_text($1::jsonb)
on conflict (account) do update set limit_account = excluded.limit_account
where limit_accounts.limit_account is distinct from excluded.limit_account`

/** Writes only what changed: a trigger queues every interval of both accounts of a changed link for the stored shares. */
export async function syncLimitAccounts(db: Queryable, { links, apart, hub }: LimitAccounts): Promise<void> {
  if (apart.length > 0) await db.query(DROP, [apart, hub])
  if (Object.keys(links).length > 0) await db.query(PUT, [JSON.stringify(links)])
}
