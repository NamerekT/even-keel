import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { forgetProjectRows } from '../chain/store.js'
import { openDatabase, type Db } from '../storage/database.js'
import { SiteOffers } from './site-offers.js'

let db: Db & { close(): Promise<void> }
beforeAll(async () => {
  db = await openDatabase()
}, 120_000)
beforeEach(async () => void (await db.query('delete from site_offers')))
afterAll(() => db.close())

it('keeps the first chat a project\'s hint was seen in, each project by itself, through a restart', async () => {
  const offers = await SiteOffers.load(db)
  expect(await Promise.all([offers.see('abc', 'abc/ABC-1'), offers.see('abc', 'chat:2'), offers.see('demo', 'chat:3')])).toEqual([true, false, true])
  const kept = { abc: { place: 'abc/ABC-1', closed: false }, demo: { place: 'chat:3', closed: false } }
  expect(offers.all()).toEqual(kept)
  expect((await SiteOffers.load(db)).all()).toEqual(kept)
})

it('closes a hint for good, seen or not, and no chat sees it again after a restart', async () => {
  const offers = await SiteOffers.load(db)
  await offers.see('abc', 'chat:1')
  expect([await offers.close('abc'), await offers.close('abc'), await offers.close('demo')]).toEqual([true, false, true])
  const again = await SiteOffers.load(db)
  expect(again.all()).toEqual({ abc: { place: 'chat:1', closed: true }, demo: { place: null, closed: true } })
  expect(await again.see('demo', 'chat:5')).toBe(false)
})

it('takes a mark back when it was not written', async () => {
  const offers = await SiteOffers.load(db)
  await offers.see('abc', 'chat:1')
  const broken = await SiteOffers.load({ query: async (sql: string) => { if (sql.startsWith('select')) return { rows: [{ project_id: 'abc', place: 'chat:1', closed: false }] }; throw new Error('disk full') } } as unknown as Db)
  await expect(broken.see('demo', 'chat:2')).rejects.toThrow('disk full')
  await expect(broken.close('abc')).rejects.toThrow('disk full')
  expect(broken.all()).toEqual({ abc: { place: 'chat:1', closed: false } })
})

it('goes with its project', async () => {
  const offers = await SiteOffers.load(db)
  await offers.close('abc')
  await forgetProjectRows(db, 'abc')
  offers.forget('abc')
  expect(offers.all()).toEqual({})
  expect((await SiteOffers.load(db)).all()).toEqual({})
})
