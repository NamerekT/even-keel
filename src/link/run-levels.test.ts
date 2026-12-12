import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../storage/database.js'
import { setStateValue } from '../storage/service-state.js'
import { RunLevelStore } from './run-levels.js'

const SOL = { profile: 'sol', account: null }
const ON_CODEX = { profile: null, account: { provider: 'codex', key: 'codex' } }

describe("the launch levels of a machine (BTN-2106)", () => {
  let db: PGlite

  beforeAll(async () => {
    db = await openDatabase(undefined)
  }, 30_000)

  afterAll(async () => {
    await db.close()
  })

  it('keeps the level of a machine and of a project on it across a load; an empty one is none', async () => {
    const levels = new RunLevelStore(db)
    await levels.load()
    await levels.save('m1', null, SOL)
    await levels.save('m1', 'abc', ON_CODEX)
    await levels.save('m2', 'abc', SOL)
    await levels.save('m2', 'abc', { profile: null, account: null })
    const again = new RunLevelStore(db)
    await again.load()
    expect(again.of('m1')).toEqual({ own: SOL, projects: { abc: ON_CODEX } })
    expect(again.on('m1', 'abc')).toEqual({ machine: SOL, project: ON_CODEX })
    expect(again.on('m1', 'xyz')).toEqual({ machine: SOL })
    expect(again.of('m2')).toEqual({ projects: {} })
    expect(again.all()).toEqual({ m1: { own: SOL, projects: { abc: ON_CODEX } } })
  })

  it('tells where a level differs from the hub: for a project on its machines, and for any project', async () => {
    const levels = new RunLevelStore(db)
    await levels.load()
    expect(levels.varies('xyz', ['m1'])).toBe(true)
    expect(levels.varies('xyz', ['m2'])).toBe(false)
    expect(levels.varies(undefined, ['m1'])).toBe(true)
    await levels.save('m1', null, { profile: null, account: null })
    expect(levels.varies('xyz', ['m1'])).toBe(false)
    expect(levels.varies('abc', ['m1'])).toBe(true)
    expect(levels.varies(undefined, ['m1'])).toBe(false)
  })

  it('copies the level of a project to another machine, and drops those of a machine or a project gone', async () => {
    const levels = new RunLevelStore(db)
    await levels.load()
    await levels.copy('abc', 'm1', 'm2')
    expect(levels.on('m2', 'abc')).toEqual({ project: ON_CODEX })
    await levels.copy('xyz', 'm1', 'm2')
    expect(levels.on('m2', 'xyz')).toEqual({})
    await levels.save('m2', null, SOL)
    await levels.keep({ m1: ['xyz'], m2: ['abc'] })
    expect(levels.all()).toEqual({ m2: { own: SOL, projects: { abc: ON_CODEX } } })
    await levels.keep({ m1: ['abc'] })
    expect(levels.all()).toEqual({})
  })

  it('puts another profile in place of one deleted, its account kept', async () => {
    const levels = new RunLevelStore(db)
    await levels.load()
    await levels.save('m1', null, { ...SOL, account: ON_CODEX.account })
    await levels.save('m1', 'abc', SOL)
    await levels.replaceProfile('sol', 'opus')
    expect(levels.of('m1')).toEqual({ own: { profile: 'opus', account: ON_CODEX.account }, projects: { abc: { profile: 'opus', account: null } } })
    await levels.replaceProfile('opus', null)
    expect(levels.of('m1')).toEqual({ own: ON_CODEX, projects: {} })
  })

  it('reads a value of another shape as no levels', async () => {
    await setStateValue(db, 'machines.runLevels', { m1: { own: 'sol' } })
    const levels = new RunLevelStore(db)
    await levels.load()
    expect(levels.all()).toEqual({})
  })
})
