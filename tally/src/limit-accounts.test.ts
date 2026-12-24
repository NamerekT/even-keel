import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { syncLimitAccounts, type LimitAccounts } from './limit-accounts.js'
import { migrate, pgliteDb } from './migrations.js'
import { refreshStored } from './stored.js'

// One subscription on the hub and on machines elsewhere (BTN-2415, step 38): the limit's growth is shared by the
// responses of every account linked to the hub's one, in the view and in the stored rows alike.

const at = (time: string) => `2026-12-10T${time}:00Z`
const links = (patch: Partial<LimitAccounts>): LimitAccounts => ({ links: {}, apart: [], hub: ['global'], groups: [], ...patch })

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

describe('the shares of a limit two folders of the hub show', () => {
  const snapshot = (account: string, time: string, used: number) =>
    db.query(`insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source) values ($1, '7d', $2, $3, '2026-12-15T10:00:00Z', 'usage')`, [account, at(time), used])
  const linked = async () =>
    Object.fromEntries((await db.query<{ account: string; limit_account: string }>('select account, limit_account from limit_accounts')).rows.map((row) => [row.account, row.limit_account]))
  const sum = (found: Record<string, number>) => Object.values(found).reduce((total, share) => total + share, 0)

  // `token` shows global's limit: the same snapshots under its key, from an hour after global's first.
  beforeEach(async () => {
    await snapshot('token', '11:00', 14)
    await snapshot('token', '12:00', 17)
    await message('hub2', 'global', '11:20', 1)
    await message('token', 'token', '11:40', 2)
  })

  it('divides the growth once between both, though each has the snapshots', async () => {
    expect(await shares()).toEqual({ hub: 4, hub2: 3, token: 3 })
    await syncLimitAccounts(db, links({ groups: [['global', 'token']] }))
    const found = await shares()
    expect(found).toEqual({ hub: 4, hub2: 1, token: 2 })
    expect(sum(found)).toBe(7)
    // Later snapshots come under both keys too.
    await snapshot('global', '13:00', 20)
    await snapshot('token', '13:00', 20)
    await message('late', 'token', '12:30', 1)
    expect(await shares()).toEqual({ hub: 4, hub2: 1, token: 2, late: 3 })
  })

  it('counts by the folder whose snapshots began first, whatever the order told', async () => {
    await syncLimitAccounts(db, links({ groups: [['empty', 'token', 'global']] }))
    expect(await linked()).toEqual({ empty: 'global', token: 'global' })
    expect(await shares()).toEqual({ hub: 4, hub2: 1, token: 2 })
    // Two that began together: the first told.
    await snapshot('token', '10:00', 10)
    await syncLimitAccounts(db, links({ groups: [['token', 'global']] }))
    expect(await linked()).toMatchObject({ global: 'token' })
  })

  it('leaves folders of different subscriptions apart, and parts the ones that shared a limit', async () => {
    await syncLimitAccounts(db, links({ groups: [['global'], ['token']] }))
    expect(await shares()).toEqual({ hub: 4, hub2: 3, token: 3 })
    await syncLimitAccounts(db, links({ groups: [['global', 'token']] }))
    await shares()
    await syncLimitAccounts(db, links({ groups: [['global'], ['token']] }))
    expect(await linked()).toEqual({})
    expect(await shares()).toEqual({ hub: 4, hub2: 3, token: 3 })
  })

  it('keeps the link of a folder nothing is told of', async () => {
    await syncLimitAccounts(db, links({ groups: [['global', 'token']] }))
    await syncLimitAccounts(db, links({ groups: [['global']] }))
    expect(await linked()).toEqual({ token: 'global' })
  })

  it('takes a machine linked to the second folder to the first one, a machine that is away too', async () => {
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'token', 'global@desk': 'token' }, hub: ['global', 'token'] }))
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'token' }, hub: ['global', 'token'], groups: [['global', 'token']] }))
    expect(await linked()).toEqual({ token: 'global', 'global@laptop': 'global', 'global@desk': 'global' })
    const found = await shares()
    expect(found).toEqual({ hub: 4 / 11, there: 12 / 11, other: 28 / 11, hub2: 3 / 8, token: 6 / 8, alone: 15 / 8 })
    expect(sum(found)).toBeCloseTo(7)
    await syncLimitAccounts(db, links({ links: { 'global@laptop': 'token' }, hub: ['global', 'token'], groups: [['global', 'token']] }))
    expect(await refreshStored(db)).toEqual({ prices: { full: false, changed: 0 }, intervals: 0 })
  })
})
