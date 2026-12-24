import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { syncLimitAccounts, type LimitAccounts } from './limit-accounts.js'
import { migrate, pgliteDb } from './migrations.js'
import { refreshStored } from './stored.js'

// One subscription on the hub and on machines elsewhere (BTN-2415, step 38): the limit's growth is shared by the
// responses of every account linked to the hub's one, in the view and in the stored rows alike.

const at = (time: string) => `2026-12-10T${time}:00Z`
const links = (patch: Partial<LimitAccounts>): LimitAccounts => ({ links: {}, apart: [], hub: ['global'], ...patch })

let db: PGlite

const message = (id: string, account: string, time: string, millions: number) =>
  db.query(
    `insert into messages (message_id, session_id, account, task, model, at, input, cache_write_5m, cache_write_1h, cache_read, output)
     values ($1, $1, $2, 'ABC-1', 'priced', $3, $4, 0, 0, 0, 0)`,
    [id, account, at(time), millions * 1_000_000],
  )

const sharesOf = async (from: string) =>
  Object.fromEntries((await db.query<{ message_id: string; share: number }>(`select message_id, share from ${from} order by message_id`)).rows.map((row) => [row.message_id, Number(row.share)]))

/** The view's shares, once the stored rows are refreshed and found equal to them row for row. */
async function shares(): Promise<Record<string, number>> {
  await refreshStored(db)
  const rows = async (from: string) =>
    (await db.query<{ share: number }>(`select account, span, since, till, message_id, session_id, task, share from ${from} order by message_id, till`)).rows
      .map((row) => ({ ...row, share: Number(row.share).toFixed(9) }))
  expect(await rows('limit_shares_stored')).toEqual(await rows('limit_shares'))
  return sharesOf('limit_shares')
}

beforeEach(async () => {
  db = await PGlite.create()
  await db.exec(`set timezone = 'UTC'`)
  await migrate(pgliteDb(db))
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('priced', 1, 1, 1, 1, 1)`)
  // global, 7d: (10:00, 11:00] +4, (11:00, 12:00] +3.
  for (const [time, used] of [['10:00', 10], ['11:00', 14], ['12:00', 17]] as const) {
    await db.query(`insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source) values ('global', '7d', $1, $2, '2026-12-15T10:00:00Z', 'usage')`, [at(time), used])
  }
  await message('hub', 'global', '10:20', 1)
  await message('there', 'global@laptop', '10:30', 3)
  await message('alone', 'global@laptop', '11:30', 5)
  await message('other', 'global@desk', '10:40', 7)
}, 30_000)

afterEach(async () => {
  await db.close()
})

describe('the shares of a limit spent on several machines', () => {
  it('gives a machine with no link nothing, though its key is the same', async () => {
    expect(await shares()).toEqual({ hub: 4 })
  })

  it('divides the growth between the hub and the linked machine, over the history before the link too', async () => {
    await shares()
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'global' } }))
    const found = await shares()
    // `alone` is an interval only the machine spent in; the other machine's subscription is its own.
    expect(found).toEqual({ hub: 1, there: 3, alone: 3 })
    expect(found.hub! + found.there!).toBe(4)
  })

  it('takes a linked machine’s later responses and pings into the interval they came in', async () => {
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'global' } }))
    await shares()
    await message('late', 'global@laptop', '10:50', 2)
    await db.query(
      `insert into warm_pings (session_id, at, machine, account, task, model, input, cache_write_5m, cache_write_1h, cache_read, output)
       values ('there', $1, 'laptop', 'global@laptop', 'ABC-1', 'priced', 2000000, 0, 0, 0, 0)`,
      [at('10:55')],
    )
    expect(await shares()).toEqual({ hub: 0.5, there: 1.5, late: 1, [`warm:there:${Date.parse(at('10:55'))}`]: 1, alone: 3 })
  })

  it('follows a link to another account of the hub and a link that is gone', async () => {
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'global' } }))
    await shares()
    await db.query(
      `insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source) values
        ('work', '7d', $1, 1, '2026-12-15T10:00:00Z', 'usage'), ('work', '7d', $2, 3, '2026-12-15T10:00:00Z', 'usage')`,
      [at('11:00'), at('12:00')],
    )
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'work' }, hub: ['global', 'work'] }))
    expect(await shares()).toEqual({ hub: 4, alone: 2 })
    await syncLimitAccounts(db, links({ apart: ['global@laptop'], hub: ['global', 'work'] }))
    expect(await shares()).toEqual({ hub: 4 })
  })

  it('keeps a link nothing is told of, and one to a hub account whose folder is gone', async () => {
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'global' } }))
    await syncLimitAccounts(db, links({}))
    await syncLimitAccounts(db, links({ apart: ['global@laptop'], hub: ['work'] }))
    expect(await shares()).toEqual({ hub: 1, there: 3, alone: 3 })
  })

  it('recomputes nothing when the links told are the ones kept', async () => {
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'global' } }))
    await shares()
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'global' }, apart: ['global@desk'] }))
    expect(await refreshStored(db)).toEqual({ prices: { full: false, changed: 0 }, intervals: 0 })
  })
})
