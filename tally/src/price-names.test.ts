import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate, pgliteDb } from './migrations.js'
import { narrowedKeys, priceCovers, priceName } from './price-names.js'

const COVERS: [key: string, model: string, covers: boolean][] = [
  ['claude-opus-5-6', 'claude-opus-5-6', true],
  ['claude-opus-5-6', 'claude-opus-5.6', true],
  ['claude-opus-5.6', 'claude-opus-5-6', true],
  ['claude-opus-5-6', 'claude-opus-5-6-20261221', true],
  ['claude-opus-5-6', 'claude-opus-5.6@20261221', true],
  ['claude-opus-5-6', 'claude-opus-5-6[1m]', true],
  ['claude-opus-5-6', 'claude-opus-5-6-20261221[1m]', true],
  ['claude-opus-5-6', 'claude-opus-5-6-latest', true],
  ['gpt-9-sol', 'gpt-9-sol-2026-12-01', true],
  ['claude-opus-5-6-20261221', 'claude-opus-5-6-20261221', true],
  ['claude-opus-5-6-20261221', 'claude-opus-5-6', false],
  ['claude-opus-5', 'claude-opus-5-6', false],
  ['claude-opus-5', 'claude-opus-5.6', false],
  ['gpt-6.1', 'gpt-6-1', false],
  ['gpt-6.1', 'gpt-6.1-sol', false],
  ['qwen-9', 'qwen-9:free', false],
  ['google-gemini*', 'google-gemini-9-flash', true],
  ['google-gemini*', 'google-gemini', true],
  ['google-gemini*', 'gemini-9-flash', false],
  ['claude-opus-5.*', 'claude-opus-5-6', true],
  ['a_c', 'abc', false],
  ['a%*', 'abc', false],
]

describe('which models a price key covers', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await migrate(pgliteDb(db))
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it.each(COVERS)('%s covers %s: %s, in the code and in SQL', async (key, model, covers) => {
    expect(priceCovers(key, model)).toBe(covers)
    const { rows } = await db.query<{ covers: boolean; name: string }>('select price_covers($1, $2) as covers, price_name($2) as name', [key, model])
    expect(rows[0]).toEqual({ covers, name: priceName(model) })
  })
})

describe('keys that name a family without a star', () => {
  it('names a key that is only the start of a model no key covers', () => {
    expect(narrowedKeys(['claude-opus-5', 'claude-opus-5-6', 'gpt-9*'], ['claude-opus-5.5', 'claude-opus-5-6', 'gpt-9-sol', 'other'])).toEqual(['claude-opus-5'])
  })

  it('says nothing of keys whose models are all covered', () => {
    expect(narrowedKeys(['claude-opus-5', 'claude-opus-5-6'], ['claude-opus-5', 'claude-opus-5-6-20261221'])).toEqual([])
  })
})
