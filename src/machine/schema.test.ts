import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { loadAccountSettings, saveAccountSettings } from '../account/settingsLayer.js'
import { MACHINE_STEPS, storedRoots } from '../link/machine-store.js'
import { openDatabase } from '../storage/database.js'
import { schemaOf } from '../storage/database.fixture.js'

it('upgrades the previous machine schema without losing its connection or outbox', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined, MACHINE_STEPS.slice(0, 3))
  const frozen = new PGlite()
  try {
    await db.exec("insert into identity values ('token', 'fake-token'); insert into outbox (type, at) values ('example', 123)")
    await db.exec(MACHINE_STEPS[3]!)
    await frozen.exec(await readFile(new URL('../../test/fixtures/machine-v6/machine.sql', import.meta.url), 'utf8'))
    expect(await schemaOf(db)).toEqual(await schemaOf(frozen))
    expect((await db.query('select * from identity')).rows).toEqual([{ key: 'token', value: 'fake-token' }])
    expect((await db.query('select type from outbox')).rows).toEqual([{ type: 'example' }])
  } finally {
    await Promise.all([db.close(), frozen.close()])
  }
})

it('adds the Tally read marks to a machine of schema v6', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined, MACHINE_STEPS.slice(0, 4))
  const frozen = new PGlite()
  try {
    await db.exec("insert into identity values ('token', 'fake-token')")
    await db.exec(MACHINE_STEPS[4]!)
    await frozen.exec(await readFile(new URL('../../test/fixtures/machine-v7/machine.sql', import.meta.url), 'utf8'))
    expect(await schemaOf(db)).toEqual(await schemaOf(frozen))
    expect((await db.query('select * from identity')).rows).toEqual([{ key: 'token', value: 'fake-token' }])
  } finally {
    await Promise.all([db.close(), frozen.close()])
  }
})

it('adds the marks of what came from the shared settings, none on the records of before', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined, MACHINE_STEPS.slice(0, 6))
  const frozen = new PGlite()
  try {
    await db.exec(`insert into account_settings values ('example', '{"model":"opus"}', '{}', '2026-11-16T10:00:00Z')`)
    await db.exec(MACHINE_STEPS[6]!)
    await frozen.exec(await readFile(new URL('../../test/fixtures/machine-v9/machine.sql', import.meta.url), 'utf8'))
    expect(await schemaOf(db)).toEqual(await schemaOf(frozen))
    expect(await loadAccountSettings(db)).toEqual(new Map([['example', { written: { model: 'opus' }, own: {} }]]))
    const record = { written: { model: 'opus' }, own: {}, shared: ['model'] }
    await saveAccountSettings(db, 'example', record, new Date('2027-01-01T00:00:00Z'))
    expect(await loadAccountSettings(db)).toEqual(new Map([['example', record]]))
    expect(await loadAccountSettings(frozen)).toEqual(new Map([['example', record]]))
  } finally {
    await Promise.all([db.close(), frozen.close()])
  }
})

it('makes the one folder of projects of a joined machine the main of its list', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined, MACHINE_STEPS.slice(0, 5))
  const frozen = new PGlite()
  try {
    await db.exec("insert into identity values ('hub', 'fake-token'), ('root', '/home/example/projects')")
    await db.exec(MACHINE_STEPS[5]!)
    await frozen.exec(await readFile(new URL('../../test/fixtures/machine-v8/machine.sql', import.meta.url), 'utf8'))
    expect(await schemaOf(db)).toEqual(await schemaOf(frozen))
    expect((await db.query('select * from identity')).rows).toEqual([{ key: 'hub', value: 'fake-token' }])
    expect(await storedRoots(db)).toEqual([{ folder: '/home/example/projects', main: true }])
  } finally {
    await Promise.all([db.close(), frozen.close()])
  }
})
