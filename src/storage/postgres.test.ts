import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newTestDatabase, onServer, relayTo, TEST_POSTGRES, type Relay, type TestDatabase } from '../../test/postgres-server.js'
import { noticeOf } from '../notice/notice.js'
import { connectServer, ServerWaitError } from './postgres-client.js'
import { ConnectionLostError, LockHeldError, PostgresDatabase, type PostgresOptions } from './postgres.js'

describe.skipIf(TEST_POSTGRES === undefined)('the state database in a Postgres', () => {
  let base: TestDatabase
  let relay: Relay
  let log: string[]
  const opened: PostgresDatabase[] = []

  beforeEach(async () => {
    base = await newTestDatabase()
    relay = await relayTo(base.settings)
    log = []
  })
  afterEach(async () => {
    relay.allow()
    await Promise.all(opened.splice(0).map((db) => db.close()))
    await relay.close()
    await base.drop()
  })

  const open = async (options: Partial<PostgresOptions> = {}, settings = relay.settings) => {
    const db = await PostgresDatabase.open(settings, { log: (line) => log.push(line), fenced: () => {}, retryMs: 20, ...options })
    opened.push(db)
    return db
  }
  const withTable = async (options: Partial<PostgresOptions> = {}) => {
    const db = await open(options)
    await db.exec('create table task (id integer primary key, body text)')
    return db
  }
  const ids = async (db: PostgresDatabase) => (await db.query<{ id: number }>('select id from task order by id')).rows.map(({ id }) => id)
  const add = (db: Pick<PostgresDatabase, 'query'>, id: number) => db.query('insert into task (id) values ($1)', [id])
  const lockHolder = async () =>
    (await onServer<{ pid: number }>(
      `select l.pid from pg_locks l join pg_database d on d.oid = l.database where l.locktype = 'advisory' and d.datname = '${base.settings.database}'`,
    ))[0]?.pid

  it('runs queries and transactions in the order they were called', async () => {
    const db = await withTable()
    await db.exec('create table seen (at integer generated always as identity, what text)')
    const say = (to: Pick<PostgresDatabase, 'query'>, what: string) => to.query('insert into seen (what) values ($1)', [what])
    await Promise.all([
      say(db, 'first'),
      db.transaction(async (tx) => {
        await say(tx, 'in 1')
        await new Promise((resolve) => setTimeout(resolve, 30))
        await Promise.all([say(tx, 'in 2'), say(tx, 'in 3')])
      }),
      say(db, 'after'),
      db.transaction((tx) => say(tx, 'second transaction')),
      say(db, 'last'),
    ])
    const { rows } = await db.query<{ what: string }>('select what from seen order by at')
    expect(rows.map(({ what }) => what)).toEqual(['first', 'in 1', 'in 2', 'in 3', 'after', 'second transaction', 'last'])
  })

  it('rolls a transaction back whole when its body throws or a statement fails, and goes on', async () => {
    const db = await withTable()
    await expect(db.transaction(async (tx) => {
      await add(tx, 1)
      throw new Error('changed my mind')
    })).rejects.toThrow('changed my mind')
    await expect(db.transaction(async (tx) => {
      await add(tx, 2)
      await add(tx, 2)
    })).rejects.toThrow(/duplicate key/)
    await expect(db.transaction(async (tx) => {
      await add(tx, 3)
      await add(tx, 3).catch(() => {})
    })).rejects.toThrow(/rolled back/)
    await add(db, 4)
    expect(await ids(db)).toEqual([4])
  })

  it('refuses a query of a transaction that is over', async () => {
    const db = await withTable()
    let kept: Pick<PostgresDatabase, 'query'> | undefined
    await db.transaction(async (tx) => void (kept = tx))
    await expect(add(kept!, 1)).rejects.toThrow('the transaction is closed')
  })

  it('gives and takes values as PGlite does', async () => {
    const db = await open()
    await db.exec('create table v (list jsonb, plain json, names text[], big bigint, day date, at timestamptz)')
    await db.query('insert into v values ($1, $2, $3, $4, $5, $6)', [[{ a: 1 }, 'b'], [1, 2], ['x', 'y'], 1_700_000_000_000, '2026-12-16', '2026-12-16T10:00:00Z'])
    const { rows } = await db.query('select * from v')
    expect(rows).toEqual([{
      list: [{ a: 1 }, 'b'], plain: [1, 2], names: ['x', 'y'], big: 1_700_000_000_000, day: new Date('2026-12-16T00:00:00Z'), at: new Date('2026-12-16T10:00:00Z'),
    }])
    const counted = await db.query<{ n: number; huge: bigint; bigs: number[]; days: Date[] }>(
      `select count(*) as n, 9007199254740993 as huge, array[1::bigint, null] as bigs, array['2026-01-02'::date] as days from v`)
    expect(counted.rows).toEqual([{ n: 1, huge: 9007199254740993n, bigs: [1, null], days: [new Date('2026-01-02T00:00:00Z')] }])
    expect((await db.query('update v set big = 2')).affectedRows).toBe(1)
    expect((await db.query<{ id: string }>('select x as id from unnest($1::text[]) x', [['p', 'q']])).rows).toEqual([{ id: 'p' }, { id: 'q' }])
  })

  it('tells json from arrays where the text names the type, and asks the server where it does not', async () => {
    const db = await open()
    const { rows } = await db.query('select $1::jsonb as list, $2::json as empty, $3::text[] as names, 2 = any($4) as among', [[1, 'b'], [], ['x'], [1, 2]])
    expect(rows).toEqual([{ list: [1, 'b'], empty: [], names: ['x'], among: true }])
    await db.exec('create table w (list jsonb, names text[])')
    const insert = 'insert into w (list, names) values ($1, $2) returning list, names'
    const answers = await Promise.all([[1], [], ['a']].map((list) => db.query(insert, [list, ['n']])))
    expect(answers.map((answer) => answer.rows)).toEqual([[1], [], ['a']].map((list) => [{ list, names: ['n'] }]))
  })

  /** Runs `work` while every turn of the event loop is taken for 10 ms; the turns it needed. */
  const turnsOf = async (work: () => Promise<unknown>) => {
    let turns = 0
    let over = false
    const busy = () => {
      for (const until = performance.now() + 10; performance.now() < until; );
      turns++
      if (!over) setImmediate(busy)
    }
    setImmediate(busy)
    await work().finally(() => (over = true))
    return turns
  }

  it('sends reads ahead: a busy main thread costs them a few turns together, not a turn each', async () => {
    const db = await withTable()
    await add(db, 1)
    const reads = () => Array.from({ length: 100 }, (_, index) =>
      db.query<{ id: number }>(`select id, ${index % 10} as text from task where id = any($1)`, [[1, index + 2]]))
    let answers: { rows: unknown[] }[] = []
    expect(await turnsOf(async () => (answers = await Promise.all(reads())))).toBeLessThan(25)
    expect(answers.map(({ rows }) => rows)).toEqual(answers.map((_, index) => [{ id: 1, text: index % 10 }]))
    const inside = () => db.transaction((tx) => Promise.all(Array.from({ length: 100 }, (_, index) => add(tx, index + 2))))
    expect(await turnsOf(inside)).toBeLessThan(25)
    expect(await ids(db)).toHaveLength(101)
  })

  it('shows each read the writes called before it and none called after', async () => {
    const db = await withTable()
    const seen: Promise<number[]>[] = []
    const writes: Promise<unknown>[] = []
    for (let id = 1; id <= 5; id++) {
      seen.push(ids(db), ids(db))
      writes.push(id === 3 ? db.transaction(async (tx) => {
        await add(tx, id)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }) : add(db, id))
    }
    await Promise.all(writes)
    expect((await Promise.all(seen)).map((each) => each.length)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4])
  })

  it('keeps the reads around a transaction out of it', async () => {
    const db = await withTable()
    const inTransaction = 'select now() = statement_timestamp() as alone, pg_current_xact_id_if_assigned() is not null as writes'
    const before = [db.query(inTransaction), db.query(inTransaction)]
    const failed = db.transaction(async (tx) => {
      await add(tx, 1)
      await add(tx, 1)
    }).catch((error: unknown) => String(error))
    const after = [db.query(inTransaction), db.query(inTransaction)]
    for (const { rows } of await Promise.all([...before, ...after])) expect(rows).toEqual([{ alone: true, writes: false }])
    expect(await failed).toMatch(/duplicate key/)
  })

  it('fails only the read that is wrong', async () => {
    const db = await withTable()
    const answers = await Promise.allSettled([
      db.query('select 1 as n'),
      db.query('select 1 / $1::int as n', [0]),
      db.query('select there_is_none', []),
      db.query('select id from task where body = (select $1)', [['x']]),
      db.query('select 2 as n'),
      add(db, 1),
      ids(db),
    ])
    expect(answers.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
    expect(answers[4]).toMatchObject({ value: { rows: [{ n: 2 }] } })
    expect(answers[6]).toMatchObject({ value: [1] })
    expect(log).toEqual([])
  })

  it('asks every read sent ahead again after a lost connection, before the write that waits behind them', async () => {
    const db = await withTable()
    const slow = db.query('select 7 as n from pg_sleep(0.4)')
    const reads = [ids(db), ids(db)]
    const write = add(db, 1)
    const last = ids(db)
    await new Promise((resolve) => setTimeout(resolve, 100))
    relay.cut()
    expect((await slow).rows).toEqual([{ n: 7 }])
    expect(await Promise.all(reads)).toEqual([[], []])
    await write
    expect(await last).toEqual([1])
  })

  it('answers the reads sent behind a write the connection broke under', async () => {
    const db = await withTable()
    const write = db.query('insert into task (id) select 2 from pg_sleep(5)').catch((error: unknown) => error)
    const reads = [ids(db), ids(db)]
    await new Promise((resolve) => setTimeout(resolve, 100))
    await onServer(`select pg_terminate_backend(${await lockHolder()})`)
    expect(await write).toBeInstanceOf(ConnectionLostError)
    expect(await Promise.all(reads)).toEqual([[], []])
    expect(log.filter((line) => line.includes('is lost'))).toHaveLength(1)
  })

  it('asks about a silent connection once, however many reads wait on it', async () => {
    const db = await open({ probeAfterMs: 100 })
    const probes = vi.spyOn(db as unknown as { probe(): Promise<void> }, 'probe')
    await Promise.all([db.query('select pg_sleep(0.25)'), ...Array.from({ length: 20 }, () => db.query('select 1'))])
    expect(probes.mock.calls.length).toBeLessThanOrEqual(2)
    expect(log).toEqual([])
  })

  it('lets one process in: the second waits until the first closes', async () => {
    const db = await open()
    const refused = await open().catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(LockHeldError)
    expect(refused).toBeInstanceOf(ServerWaitError)
    expect(noticeOf(refused).code).toBe('storage.serverHeld')
    await db.close()
    expect(db.closed).toBe(true)
    await expect(db.query('select 1')).rejects.toThrow('closed')
    await open()
  })

  it('does what was called before the close', async () => {
    const db = await withTable()
    void add(db, 1)
    void add(db, 2)
    await db.close()
    expect(await ids(await open())).toEqual([1, 2])
  })

  it('tells a server that refuses the entry from one that does not answer', async () => {
    const code = async (settings: Partial<typeof base.settings>) => noticeOf(await open({}, { ...base.settings, ...settings }).catch((error: unknown) => error)).code
    expect(await code({ database: 'ek_test_there_is_none' })).toBe('storage.serverRefused')
    expect(await code({ user: 'ek_test_nobody', password: 'wrong' })).toBe('storage.serverRefused')
    relay.cut(true)
    expect(noticeOf(await open().catch((error: unknown) => error)).code).toBe('storage.serverUnreachable')
  })

  it('reconnects after the server ended its session, with nothing running', async () => {
    const db = await withTable({ own: async () => true })
    const seen: (string | null)[] = []
    db.onLink(() => seen.push(db.view().lostAt))
    await onServer(`select pg_terminate_backend(${await lockHolder()})`)
    await vi.waitFor(() => expect(seen).toHaveLength(2))
    expect(seen).toEqual([expect.any(String), null])
    await add(db, 1)
    expect(await ids(db)).toEqual([1])
    expect(await lockHolder()).toBeDefined()
    expect(log).toEqual([expect.stringContaining('is lost'), expect.stringContaining('is back')])
  })

  it('asks a read again, refuses a write it cannot be sure of, and does the waiting ones', async () => {
    const db = await withTable()
    const pid = await lockHolder()
    const read = db.query<{ n: number }>('select 7 as n from pg_sleep(0.4)')
    const after = add(db, 1)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await onServer(`select pg_terminate_backend(${pid})`)
    expect((await read).rows).toEqual([{ n: 7 }])
    await after

    const slow = db.query('insert into task (id) select 2 from pg_sleep(5)').catch((error: unknown) => error)
    const next = add(db, 3)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await onServer(`select pg_terminate_backend(${await lockHolder()})`)
    expect(await slow).toBeInstanceOf(ConnectionLostError)
    await next
    expect(await ids(db)).toEqual([1, 3])
  })

  it('refuses a transaction the connection broke under, once, and does the next', async () => {
    const db = await withTable()
    const body = vi.fn(async (tx: Pick<PostgresDatabase, 'query'>) => {
      await add(tx, 1)
      relay.cut()
      await add(tx, 2)
    })
    const broken = db.transaction(body).catch((error: unknown) => error)
    const next = db.transaction((tx) => add(tx, 3))
    expect(await broken).toBeInstanceOf(ConnectionLostError)
    await next
    expect(body).toHaveBeenCalledOnce()
    expect(await ids(db)).toEqual([3])
  })

  it('holds the queue while the server is away, and writes it when the server is back', async () => {
    const db = await withTable()
    relay.cut(true)
    await vi.waitFor(() => expect(db.view().lostAt).not.toBeNull())
    const waiting = [add(db, 1), add(db, 2)]
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(log.filter((line) => line.includes('is back'))).toEqual([])
    relay.allow()
    await Promise.all(waiting)
    expect(await ids(db)).toEqual([1, 2])
    // One line for the loss, one for the unanswered tries whatever their number, one for the return.
    expect(log).toHaveLength(3)
  })

  it('notices a connection that fell silent', async () => {
    const db = await withTable({ probeAfterMs: 50 })
    const pid = await lockHolder()
    relay.freeze()
    const read = ids(db)
    await onServer(`select pg_terminate_backend(${pid})`)
    expect(await read).toEqual([])
  })

  it('leaves a long query of a live connection alone', async () => {
    const db = await open({ probeAfterMs: 30 })
    await db.query('select pg_sleep(0.3)')
    expect(log).toEqual([])
  })

  it('ends its own dead session that still holds the lock', async () => {
    const fenced = vi.fn()
    const db = await withTable({ probeAfterMs: 50, fenced })
    const pid = await lockHolder()
    relay.freeze()
    // The client gives the connection up while the server still holds the session with the lock.
    ;(db as unknown as { drop(client: unknown, error: Error): void; client: unknown }).drop((db as unknown as { client: unknown }).client, new Error('silent'))
    await add(db, 1)
    expect(fenced).not.toHaveBeenCalled()
    expect(await lockHolder()).not.toBe(pid)
  })

  it('writes nothing more once another hub holds the lock', async () => {
    const fenced = vi.fn()
    const db = await withTable({ fenced })
    relay.cut(true)
    await vi.waitFor(async () => expect(await lockHolder()).toBeUndefined())
    const other = await open({}, base.settings)
    const waiting = add(db, 1).catch((error: unknown) => error)
    relay.allow()
    expect(await waiting).toBeInstanceOf(LockHeldError)
    await expect(add(db, 2)).rejects.toBeInstanceOf(LockHeldError)
    expect(fenced).toHaveBeenCalledOnce()
    expect(await ids(other)).toEqual([])
  })

  it('writes nothing more when another hub wrote and left meanwhile', async () => {
    const fenced = vi.fn()
    const db = await withTable({ fenced, own: async (tx) => (await tx.query<{ n: number }>('select count(*) as n from task')).rows[0]!.n === 0 })
    relay.cut(true)
    await vi.waitFor(async () => expect(await lockHolder()).toBeUndefined())
    const other = await open({}, base.settings)
    await add(other, 9)
    await other.close()
    relay.allow()
    await expect(add(db, 1)).rejects.toThrow(/another Even Keel wrote/)
    expect(fenced).toHaveBeenCalledOnce()
  })

  it('refuses what waits for a lost server once the stopping service has waited its time', async () => {
    const db = await withTable({ stopGraceMs: 100 })
    relay.cut(true)
    await vi.waitFor(() => expect(db.view().lostAt).not.toBeNull())
    const waiting = add(db, 1).catch((error: unknown) => error)
    db.stopping()
    expect(String(await waiting)).toMatch(/does not answer and the service stops/)
    await db.close()
  })

  it('reads beside the owner without its lock', async () => {
    const db = await withTable()
    await add(db, 1)
    const reader = await connectServer(base.settings, 'test reader')
    expect((await reader.query('select id from task')).rows).toEqual([{ id: 1 }])
    await reader.end()
  })
})
