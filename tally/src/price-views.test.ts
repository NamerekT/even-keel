import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate, pgliteDb } from './migrations.js'

// The cost of a message (message_costs) on the whole schema in an in-memory PGlite.

type Message = [id: string, model: string, input: number, cacheWrite5m: number, cacheWrite1h: number, cacheRead: number, output: number]

describe('cost of a message', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await migrate(pgliteDb(db))
    await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h,
        long_over, long_input, long_output, long_cache_read, long_cache_write_5m, long_cache_write_1h) values
      ('claude-haiku-5-5', 1, 10, 0.1, 2, 3, 100000, 5, 50, 0.5, 10, 15),
      ('claude-haiku-5', 100, 100, 100, 100, 100, null, null, null, null, null, null),
      ('claude-opus-5-5', 4, 20, 0.2, 5, 8, null, null, null, null, null, null)`)
    const messages: Message[] = [
      ['short', 'claude-haiku-5-5-20261001', 1000, 0, 0, 99000, 1000000],
      ['edge', 'claude-haiku-5-5', 25000, 25000, 25000, 25000, 0],
      ['long', 'claude-haiku-5-5', 1000, 0, 0, 99001, 1000000],
      ['flat', 'claude-opus-5-5', 1000000, 0, 0, 1000000, 0],
      ['none', 'claude-sonnet-9', 1000, 0, 0, 0, 0],
    ]
    for (const [id, model, input, cacheWrite5m, cacheWrite1h, cacheRead, output] of messages) {
      await db.query(
        `insert into messages (message_id, session_id, account, model, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, 's', 'a', $2, '2026-10-01T10:00:00Z', $3, $4, $5, $6, $7)`,
        [id, model, input, cacheWrite5m, cacheWrite1h, cacheRead, output],
      )
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  async function costs(): Promise<Record<string, number | null>> {
    const { rows } = await db.query<{ message_id: string; cost: string | null }>('select message_id, cost from message_costs')
    return Object.fromEntries(rows.map((row) => [row.message_id, row.cost === null ? null : Number(row.cost)]))
  }

  it('prices a prompt up to the threshold at the base price of the longest prefix', async () => {
    const found = await costs()
    expect(found.short).toBeCloseTo(0.001 + 0.0099 + 10)
    expect(found.edge).toBeCloseTo(0.025 + 0.05 + 0.075 + 0.0025)
  })

  it('prices every token of a prompt over the threshold at the long prompt price', async () => {
    expect((await costs()).long).toBeCloseTo(0.005 + 0.0495005 + 50)
  })

  it('keeps the base price for a model without a long prompt price and none for an unpriced model', async () => {
    const found = await costs()
    expect(found.flat).toBeCloseTo(4 + 0.2)
    expect(found.none).toBeNull()
  })
})

describe('cost of a message priced by the catalogue', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await migrate(pgliteDb(db))
    await db.exec(`insert into model_prices (source, model, input, output, cache_read, cache_write_5m, cache_write_1h) values
      ('config', 'claude-opus-9', 1, 1, 1, 1, 1),
      ('config', 'minimax/m9', 7, 7, 7, 7, 7),
      ('catalogue', 'minimax/m9', 3, 3, 3, 3, 3),
      ('catalogue', 'anthropic/claude-opus-9', 50, 50, 50, 50, 50),
      ('catalogue', 'openrouter/qwen-9', 2, 2, 2, 2, 2),
      ('shipped', 'claude-opus-8', 10, 10, 10, 10, 10),
      ('shipped', 'gpt-9', 11, 11, 11, 11, 11),
      ('catalogue', 'openai/gpt-9', 12, 12, 12, 12, 12),
      ('catalogue', 'openai/gpt-9-sol', 13, 13, 13, 13, 13),
      ('fixed', 'free*', 0, 0, 0, 0, 0),
      ('fixed', 'free-9-pro', 14, 14, 14, 14, 14),
      ('catalogue', 'zen/free-9', 15, 15, 15, 15, 15),
      ('config', 'free-8', 16, 16, 16, 16, 16),
      ('catalogue', '/mai-9', 17, 17, 17, 17, 17)`)
    const messages: [id: string, model: string, provider: string | null][] = [
      ['catalogue', 'qwen-9', 'openrouter'],
      ['config wins', 'claude-opus-9', 'anthropic'],
      ['config key, catalogue spelling', 'm9', 'minimax'],
      ['not a prefix', 'qwen-9-turbo', 'openrouter'],
      ['other provider', 'qwen-9', 'chutes'],
      ['no provider', 'qwen-9', null],
      ['shipped', 'claude-opus-8-20261221', 'anthropic'],
      ['new relative', 'claude-opus-8-1', 'anthropic'],
      ['catalogue over shipped', 'gpt-9', 'openai'],
      ['new relative in the catalogue', 'gpt-9-sol', 'openai'],
      ['fixed over catalogue', 'free-9', 'zen'],
      ['one model over a family', 'free-9-pro', 'zen'],
      ['config over fixed', 'free-8', 'zen'],
      ['no provider in the catalogue', 'mai-9', null],
    ]
    for (const [id, model, provider] of messages) {
      await db.query(
        `insert into messages (message_id, session_id, account, model, provider, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, 's', 'a', $2, $3, '2026-10-01T10:00:00Z', 1000000, 0, 0, 0, 0)`,
        [id, model, provider],
      )
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  async function prices(): Promise<Record<string, [cost: number | null, source: string | null]>> {
    const { rows } = await db.query<{ message_id: string; cost: string | null; price_source: string | null }>(
      'select message_id, cost, price_source from message_costs',
    )
    return Object.fromEntries(rows.map((row) => [row.message_id, [row.cost === null ? null : Number(row.cost), row.price_source]]))
  }

  it('prices a model the config lacks by its exact provider and model in the catalogue', async () => {
    expect((await prices()).catalogue).toEqual([2, 'catalogue'])
  })

  it('keeps the config price over the catalogue', async () => {
    const found = await prices()
    expect(found['config wins']).toEqual([1, 'config'])
    expect(found['config key, catalogue spelling']).toEqual([3, 'catalogue'])
  })

  it('takes the first source that covers the model: config, fixed, catalogue, shipped', async () => {
    expect(await prices()).toMatchObject({
      'config over fixed': [16, 'config'],
      'fixed over catalogue': [0, 'fixed'],
      'one model over a family': [14, 'fixed'],
      'catalogue over shipped': [12, 'catalogue'],
      shipped: [10, 'shipped'],
      'no provider in the catalogue': [17, 'catalogue'],
    })
  })

  it('never gives a new model the price of an older relative', async () => {
    const found = await prices()
    expect(found['new relative']).toEqual([null, null])
    expect(found['new relative in the catalogue']).toEqual([13, 'catalogue'])
  })

  it('prices a keep-warm ping by the same sources, its catalogue row without a provider', async () => {
    for (const model of ['mai-9', 'free-8', 'gpt-9-sol']) {
      await db.query(
        `insert into warm_pings (session_id, at, account, task, model, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, '2026-12-01T10:00:00Z', 'a', 'BTN-1', $1, 1000000, 0, 0, 0, 0)`,
        [model],
      )
    }
    const { rows } = await db.query<{ model: string; cost: string | null }>('select model, cost from warm_ping_costs order by model')
    expect(rows.map((row) => [row.model, row.cost === null ? null : Number(row.cost)])).toEqual([['free-8', 16], ['gpt-9-sol', null], ['mai-9', 17]])
  })

  it('gives a catalogue row to no other model, provider or a response without one', async () => {
    const found = await prices()
    expect(found['not a prefix']).toEqual([null, null])
    expect(found['other provider']).toEqual([null, null])
    expect(found['no provider']).toEqual([null, null])
  })
})
