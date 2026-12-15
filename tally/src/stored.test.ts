import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate, pgliteDb } from './migrations.js'
import { refreshStored, syncPrices } from './stored.js'

// The stored prices and shares (BTN-2150, step 29) against their sources, message_costs and limit_shares, row for row
// after each kind of change; and the views moved into functions against their bodies before the step.

const day = '2026-10-10T'

async function migrated(): Promise<PGlite> {
  const db = await PGlite.create()
  await db.exec(`set timezone = 'UTC'`)
  await migrate(pgliteDb(db))
  await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('priced', 1, 1, 1, 1, 1)`)
  return db
}

const snapshot = (db: PGlite, account: string, span: string, at: string, used: number, resets: string) =>
  db.query(`insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source) values ($1, $2, $3, $4, $5, 'statusline')`, [
    account, span, `${day}${at}:00Z`, used, resets,
  ])

const message = (db: PGlite, id: string, session: string, account: string, at: string, input: number, extra: { model?: string; task?: string; branch?: string } = {}) =>
  db.query(
    `insert into messages (message_id, session_id, account, task, branch, model, at, input, cache_write_5m, cache_write_1h, cache_read, output)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, 0, 0)
     on conflict (message_id) do update set at = least(messages.at, excluded.at), input = greatest(messages.input, excluded.input)`,
    [id, session, account, extra.task ?? null, extra.branch ?? null, extra.model ?? 'priced', `${day}${at}:00Z`, input * 1_000_000],
  )

const session = (db: PGlite, id: string, account: string, task: string | null) =>
  db.query(`insert into sessions (session_id, account, launch_task) values ($1, $2, $3)`, [id, account, task])

const ping = (db: PGlite, session: string, account: string, at: string, input: number) =>
  db.query(
    `insert into warm_pings (session_id, at, account, task, model, input, cache_write_5m, cache_write_1h, cache_read, output)
     values ($1, $2, $3, 'ABC-9', 'priced', $4, 0, 0, 0, 0)`,
    [session, `${day}${at}:00Z`, account, input * 1_000_000],
  )

async function seed(db: PGlite): Promise<void> {
  // a, 5h: (10:30, 11:00] +10, (11:00, 11:30] +2, (11:30, 12:00] +0, (12:00, 12:30] +3; 7d: (10:00, 13:00] +2.
  for (const [at, used] of [['10:30', 10], ['11:00', 20], ['11:30', 22], ['12:00', 22], ['12:30', 25]] as const) {
    await snapshot(db, 'a', '5h', at, used, `${day}15:00:00Z`)
  }
  await snapshot(db, 'a', '7d', '10:00', 1, '2026-10-15T10:00:00Z')
  await snapshot(db, 'a', '7d', '13:00', 3, '2026-10-15T10:00:00Z')
  // b, 5h: (10:00, 11:00] +1.
  await snapshot(db, 'b', '5h', '10:00', 1, `${day}14:00:00Z`)
  await snapshot(db, 'b', '5h', '11:00', 2, `${day}14:00:00Z`)
  await session(db, 's1', 'a', 'ABC-1')
  await session(db, 's2', 'a', null)
  await session(db, 's3', 'b', null)
  await message(db, 'a1', 's1', 'a', '10:45', 2)
  await message(db, 'a2', 's1', 'a', '11:00', 3)
  await message(db, 'a3', 's2', 'a', '11:10', 4, { task: 'ABC-2', branch: 'abc-2/x' })
  await message(db, 'a4', 's2', 'a', '12:15', 6, { task: 'ABC-2', branch: 'abc-2/x' })
  await message(db, 'a5', 's2', 'a', '12:20', 1, { model: 'unknown' })
  await message(db, 'b1', 's3', 'b', '10:30', 1)
  await message(db, 'loose', 'nobody', 'b', '10:40', 2, { task: 'XYZ-1' })
  await ping(db, 's1', 'a', '12:25', 2)
}

const prices = async (db: PGlite, from: string) =>
  (await db.query<Record<string, unknown>>(`select message_id, task, price_model, cost::text as cost, price_source from ${from} order by message_id`)).rows

const shares = async (db: PGlite, from: string) =>
  (await db.query<{ share: number | null }>(
    `select account, span, since, till, message_id, session_id, task, share from ${from} order by message_id, span, till`,
  )).rows.map((row) => ({ ...row, share: row.share === null ? null : Number(row.share).toFixed(9) }))

async function expectSame(db: PGlite): Promise<void> {
  expect(await prices(db, 'message_prices')).toEqual(await prices(db, 'message_costs'))
  expect(await shares(db, 'limit_shares_stored')).toEqual(await shares(db, 'limit_shares'))
  expect(await prices(db, 'message_costs_stored')).toEqual(await prices(db, 'message_costs'))
}

/** The rows' versions: a row a refresh rewrote has a new one. */
const versions = async (db: PGlite, table: string, key: string) =>
  Object.fromEntries((await db.query<{ key: string; xmin: string }>(`select ${key} as key, xmin::text as xmin from ${table}`)).rows.map((row) => [row.key, row.xmin]))

describe('the stored prices and shares', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await migrated()
    await seed(db)
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it('equal message_costs and limit_shares row for row after an ordinary run', async () => {
    const refresh = await refreshStored(db)
    expect(refresh.intervals).toBeGreaterThan(0)
    await expectSame(db)
    expect((await shares(db, 'limit_shares_stored')).length).toBeGreaterThan(5)
  })

  it('touch nothing when nothing changed, a rewrite of the same prices included', async () => {
    const before = await versions(db, 'message_prices', 'message_id')
    await db.exec(`delete from model_prices; insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h, source) values ('priced', 1, 1, 1, 1, 1, 'config')`)
    expect(await refreshStored(db)).toEqual({ prices: { full: false, changed: 0 }, intervals: 0 })
    expect(await versions(db, 'message_prices', 'message_id')).toEqual(before)
  })

  it('take a late response into its interval only, leaving the other rows as they were', async () => {
    const prices = await versions(db, 'message_prices', 'message_id')
    const stored = await versions(db, 'limit_shares_stored', `message_id || ' ' || span`)
    await message(db, 'late', 's3', 'b', '10:50', 3)
    const refresh = await refreshStored(db)
    expect(refresh).toEqual({ prices: { full: false, changed: 1 }, intervals: 1 })
    await expectSame(db)
    expect(await versions(db, 'message_prices', 'message_id')).toEqual({ ...prices, late: expect.any(String) })
    const after = await versions(db, 'limit_shares_stored', `message_id || ' ' || span`)
    for (const key of ['a1 5h', 'a1 7d', 'a4 5h']) expect(after[key]).toBe(stored[key])
    expect(after['b1 5h']).not.toBe(stored['b1 5h'])
  })

  it('follow a new snapshot, a late one too', async () => {
    await snapshot(db, 'a', '5h', '16:00', 5, `${day}15:00:00Z`)
    await message(db, 'a6', 's1', 'a', '15:00', 1)
    await refreshStored(db)
    await expectSame(db)
    // Between 11:00 and 11:30: the interval (11:00, 11:30] splits in two.
    await snapshot(db, 'a', '5h', '11:20', 21, `${day}15:00:00Z`)
    await refreshStored(db)
    await expectSame(db)
  })

  it('follow a keep-warm ping', async () => {
    await ping(db, 's2', 'a', '11:05', 1)
    expect((await refreshStored(db)).intervals).toBe(2)
    await expectSame(db)
  })

  it('follow a response that moved earlier and one deleted', async () => {
    await message(db, 'a4', 's2', 'a', '10:40', 6, { task: 'ABC-2', branch: 'abc-2/x' })
    await refreshStored(db)
    await expectSame(db)
    await db.query(`delete from messages where message_id = 'a2'`)
    await refreshStored(db)
    await expectSame(db)
    expect(await prices(db, `message_prices where message_id = 'a2'`)).toEqual([])
  })

  it('follow a task that changed: a launch, a chat, a moved task', async () => {
    await db.query(`update sessions set launch_task = 'ABC-7' where session_id = 's2'`)
    await refreshStored(db)
    await expectSame(db)
    expect((await prices(db, `message_prices where message_id = 'a3'`))[0]!.task).toBe('ABC-7')
    await db.query(`insert into chat_sessions (session_id, chat) values ('s3', 'chat-1')`)
    await refreshStored(db)
    await expectSame(db)
    await db.query(`insert into task_moves (old_task, task) values ('ABC-1', 'NEW-1')`)
    expect((await refreshStored(db)).prices.full).toBe(true)
    await expectSame(db)
    expect((await shares(db, `limit_shares_stored where message_id = 'a1'`))[0]!.task).toBe('NEW-1')
  })

  it('reprice everything when a price changed, the shares of every interval with it', async () => {
    await db.exec(`update model_prices set input = 2 where model = 'priced'`)
    const refresh = await refreshStored(db)
    expect(refresh.prices.full).toBe(true)
    await expectSame(db)
    expect(Number((await prices(db, `message_prices where message_id = 'a1'`))[0]!.cost)).toBe(4)
  })

  it('price new rows at once by syncPrices, their shares waiting for the refresh', async () => {
    await message(db, 'a7', 's1', 'a', '12:10', 1)
    expect(await syncPrices(db)).toEqual({ full: false, changed: 1 })
    expect(await prices(db, 'message_prices')).toEqual(await prices(db, 'message_costs'))
    expect(await shares(db, `limit_shares_stored where message_id = 'a7'`)).toEqual([])
    await refreshStored(db)
    await expectSame(db)
  })
})

describe('step 29 moves session_tasks and message_costs into functions', () => {
  const body = (file: string, view: string) => {
    const sql = readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8')
    return sql.match(new RegExp(`create or replace view ${view} as([\\s\\S]*?);\\r?\\n`))![1]!
  }
  let db: PGlite

  beforeAll(async () => {
    db = await migrated()
    await seed(db)
    await db.query(`insert into chat_sessions (session_id, chat) values ('s3', 'chat-1')`)
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it('gives the rows of their bodies before the step', async () => {
    const rows = async (sql: string) => (await db.query(`${sql} order by 1`)).rows
    expect(await rows('select * from session_tasks')).toEqual(await rows(`select * from (${body('23-worktree-visits.sql', 'session_tasks')}) v`))
    const costs = await rows('select * from message_costs')
    expect(costs).toEqual(await rows(`select * from (${body('25-dotted-claude-prices.sql', 'message_costs')}) v`))
    expect(costs.length).toBe(7)
  })

  it('stays inlined: a read of the views plans no function call', async () => {
    const plan = async (sql: string) => (await db.query<{ 'QUERY PLAN': string }>(`explain ${sql}`)).rows.map((row) => row['QUERY PLAN']).join('\n')
    expect(await plan('select * from message_costs')).not.toMatch(/Function Scan on (message_costs_of|session_tasks_of)/)
    expect(await plan(`select * from message_costs_of(array['a1'], array['s1'])`)).not.toMatch(/Function Scan on (message_costs_of|session_tasks_of)/)
  })
})
