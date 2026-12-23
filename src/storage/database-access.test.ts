import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { ensureOwner, idleSignOuts, passkeysOf, tokensOf } from '../access/store.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf, XYZ } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

const OWNER = 'a1000000-0000-4000-8000-000000000001'

it('step 79 adds the people, their device tokens and passkeys, none before it (BTN-1618)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 77))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(79))
    expect(await databaseVersion(frozen)).toBe(79)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 79, 79)
    // Read as step 79 left the tables: the store follows the latest schema (step 80's `key_mark`, step 105's `owner`).
    expect((await frozen.query('select id, name, created_at from people')).rows).toEqual([{ id: OWNER, name: 'Owner', created_at: '2026-11-24T08:00:00.000Z' }])
    const tokens = await frozen.query('select device, rights, revoked_at from access_tokens where person_id = $1 order by created_at, id', [OWNER])
    expect(tokens.rows).toEqual([
      { device: 'Firefox on Linux', rights: 'owner', revoked_at: null },
      { device: 'Safari on iPhone', rights: 'owner', revoked_at: '2026-11-24T09:30:00.000Z' },
    ])
    expect(await passkeysOf(frozen, OWNER)).toEqual([
      {
        credentialId: 'Y3JlZGVudGlhbC1leGFtcGxl',
        person: OWNER,
        publicKey: 'cHVibGljLWtleS1leGFtcGxl',
        counter: 3,
        host: 'hub.example.com',
        name: 'Laptop',
        createdAt: '2026-11-24T08:05:00.000Z',
        usedAt: '2026-11-24T09:00:00.000Z',
      },
    ])
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(78))
    await upgraded.exec(STEPS[76]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect((await upgraded.query('select * from people')).rows).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('step 105 keeps who owns the hub and the roles by project; everybody before it is an owner (BTN-2299)', { timeout: 120_000 }, async () => {
  const MEMBER = 'a1000000-0000-4000-8000-000000000002'
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 103))
  const upgraded = await PGlite.create()
  const people = async (db: PGlite) => (await db.query('select id, owner from people order by id')).rows
  const roles = async (db: PGlite) => (await db.query('select person_id, project_id, role from project_roles order by project_id')).rows
  try {
    await frozen.exec(fixture(105))
    expect(await databaseVersion(frozen)).toBe(105)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 105, 105)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    expect(await people(frozen)).toEqual([{ id: OWNER, owner: true }, { id: MEMBER, owner: false }])
    expect(await roles(frozen)).toEqual([{ person_id: MEMBER, project_id: ABC, role: 'participant' }, { person_id: MEMBER, project_id: XYZ, role: 'viewer' }])
    await upgraded.exec(fixture(104))
    await upgraded.exec(STEPS[102]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await people(upgraded)).toEqual([{ id: OWNER, owner: true }])
    expect(await roles(upgraded)).toEqual([])
    // The devices signed in before the step stay the owner's.
    expect((await ensureOwner(upgraded)).id).toBe(OWNER)
    expect(await tokensOf(upgraded, OWNER)).toHaveLength(4)
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('step 91 keeps why a token was revoked: an idle one is listed, none before it (BTN-1891)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 89))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(91))
    expect(await databaseVersion(frozen)).toBe(91)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 91, 91)
    expect(await idleSignOuts(frozen, OWNER, new Date('2026-11-01T00:00:00.000Z'))).toEqual([
      { id: 't1000000-0000-4000-8000-000000000004', device: 'Edge on Windows', seenAt: '2026-08-25T18:40:00.000Z', seenFrom: '192.0.2.9', signedOutAt: '2026-11-23T18:40:00.000Z' },
    ])
    expect(await idleSignOuts(frozen, OWNER, new Date('2026-11-24T00:00:00.000Z'))).toEqual([])
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(90))
    await upgraded.exec(STEPS[88]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await idleSignOuts(upgraded, OWNER, new Date(0))).toEqual([])
    expect((await upgraded.query('select revoke_reason from access_tokens')).rows).toEqual([{ revoke_reason: null }, { revoke_reason: null }, { revoke_reason: null }])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
