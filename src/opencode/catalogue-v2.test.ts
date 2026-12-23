import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { windowOf } from './adapter.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { catalogueFile, limitOf, modelTitle, readCatalogue, readModelsDev } from './window.js'

const T0 = Date.parse('2026-12-23T06:00:00.000Z')
const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function sample(...schemas: ('v1' | 'v2')[]): SampleDatabase {
  const made = new SampleDatabase(...schemas)
  samples.push(made)
  return made
}

const provider = (context: number, more: Record<string, unknown> = {}) => ({
  info: { id: 'opencode', name: 'OpenCode Zen' },
  models: [{ id: 'big-pickle', name: 'Big Pickle', limit: { context, output: 32_000 } }],
  ...more,
})

function file(db: SampleDatabase, context: number, at: number): void {
  const path = catalogueFile(db.dir)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ opencode: { models: { 'big-pickle': { limit: { context, output: 32_000 } } } } }))
  utimesSync(path, at / 1000, at / 1000)
}

const contextIn = async (db: SampleDatabase) => windowOf(await readCatalogue(db.dir), 'opencode/big-pickle')

describe('the catalogue OpenCode 2 keeps in its database', () => {
  it("gives a model's window and name, those of the paid tiers too, and no window for one not known", async () => {
    const db = sample('v2')
    const speeds = [{ id: 'big-pickle-priority', name: 'Big Pickle Priority', limit: { context: 100_000, output: 8000 } }, { id: 'odd', name: 'Odd', limit: { context: 0, output: 0 } }]
    db.catalogue([provider(200_000, { speeds })], T0)
    const catalogue = await readCatalogue(db.dir)
    expect(limitOf(catalogue, 'opencode/big-pickle')).toEqual({ context: 200_000, output: 32_000 })
    expect(limitOf(catalogue, 'opencode/big-pickle-priority')).toEqual({ context: 100_000, output: 8000 })
    expect(windowOf(catalogue, 'opencode/odd')).toBeNull()
    expect(await modelTitle(db.dir, 'opencode/big-pickle')).toBe('Big Pickle')
  })

  it('is read again when OpenCode refreshes it, from any source', async () => {
    const db = sample('v2')
    db.catalogue([provider(200_000)], T0)
    expect([await contextIn(db), await contextIn(db)]).toEqual([200_000, 200_000])
    db.catalogue([provider(300_000)], T0 + 1000)
    expect(await contextIn(db)).toBe(300_000)
    db.catalogue([provider(400_000)], T0 + 2000, 'models-dev:v10:catalog:1a2b3c')
    expect(await contextIn(db)).toBe(400_000)
  })

  it.each([
    ['the row', T0 - 1000, 200_000],
    ['the file of 1.x', T0 + 1000, 150_000],
  ])('gives way to the newer copy: %s', async (_, at, context) => {
    const db = sample('v1', 'v2')
    db.catalogue([provider(200_000)], T0)
    file(db, 150_000, at)
    expect(await contextIn(db)).toBe(context)
  })

  it('leaves the file of 1.x where there is no row yet, no table or an unreadable row', async () => {
    const broken = sample('v2')
    broken.write((db) => db.prepare('insert into kv values (?, ?, ?, ?)').run('models-dev:v11:catalog', '{"base":"zzz"}', T0, T0))
    for (const db of [sample('v2'), sample('v1'), broken]) {
      expect(await readCatalogue(db.dir)).toBe('')
      file(db, 150_000, T0 - 1000)
      expect(await contextIn(db)).toBe(150_000)
    }
  })

  it('does not stand in for the site, whose prices and dates it is read without', async () => {
    const db = sample('v2')
    db.catalogue([provider(200_000)], T0)
    expect(await readModelsDev(db.dir)).toBe('')
  })
})
