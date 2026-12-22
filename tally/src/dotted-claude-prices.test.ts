import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate, pgliteDb } from './migrations.js'

// Copilot and OpenCode on github-copilot name a Claude model with a dot (claude-sonnet-5.5), the config keys have a
// hyphen (claude-sonnet-5-5): the dotted name finds its own key, not a shorter one (BTN-1977).

describe('price of a dotted Claude name', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await migrate(pgliteDb(db))
    await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values
      ('claude-sonnet-5-5', 2, 2, 2, 2, 2),
      ('claude-sonnet-5', 1, 1, 1, 1, 1),
      ('claude-opus-5-5', 4, 4, 4, 4, 4),
      ('claude-opus-5', 5, 5, 5, 5, 5),
      ('claude-haiku-4-5', 6, 6, 6, 6, 6),
      ('gpt-6.1*', 7, 7, 7, 7, 7)`)
    const models = ['claude-sonnet-5.5', 'claude-opus-5.5', 'claude-haiku-4.5', 'claude-sonnet-5', 'gpt-6.1-sol']
    for (const model of models) {
      await db.query(
        `insert into messages (message_id, session_id, account, model, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, 's', 'a', $1, '2026-12-01T10:00:00Z', 1000000, 0, 0, 0, 0)`,
        [model],
      )
      await db.query(
        `insert into warm_pings (session_id, at, account, task, model, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, '2026-12-01T10:00:00Z', 'a', 'BTN-1', $1, 1000000, 0, 0, 0, 0)`,
        [model],
      )
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  const expected = {
    'claude-sonnet-5.5': 'claude-sonnet-5-5',
    'claude-opus-5.5': 'claude-opus-5-5',
    'claude-haiku-4.5': 'claude-haiku-4-5',
    'claude-sonnet-5': 'claude-sonnet-5',
    'gpt-6.1-sol': 'gpt-6.1*',
  }

  it('prices a response by the key of its hyphenated name', async () => {
    const { rows } = await db.query<{ model: string; price_model: string }>('select model, price_model from message_costs')
    expect(Object.fromEntries(rows.map((row) => [row.model, row.price_model]))).toEqual(expected)
  })

  it('prices a keep-warm ping the same way', async () => {
    const { rows } = await db.query<{ model: string; price_model: string }>('select model, price_model from warm_ping_costs')
    expect(Object.fromEntries(rows.map((row) => [row.model, row.price_model]))).toEqual(expected)
  })
})
