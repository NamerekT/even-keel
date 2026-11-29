import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { ensureOwner, idleSignOuts, passkeysOf } from '../access/store.js'
import { insertRows, rowsOf } from './copy.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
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
    expect(await ensureOwner(frozen)).toEqual({ id: OWNER, name: 'Owner', createdAt: '2026-11-24T08:00:00.000Z' })
    // Read as step 79 left the table: `tokensOf` follows the latest schema (step 80's `key_mark`).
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

it('step 91 keeps why a token was revoked: an idle one is listed, none before it (BTN-1891)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 89))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(91))
    expect(await databaseVersion(frozen)).toBe(91)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 91, 91)
    expect(await idleSignOuts(frozen, new Date('2026-11-01T00:00:00.000Z'))).toEqual([
      { id: 't1000000-0000-4000-8000-000000000004', device: 'Edge on Windows', seenAt: '2026-08-25T18:40:00.000Z', seenFrom: '192.0.2.9', signedOutAt: '2026-11-23T18:40:00.000Z' },
    ])
    expect(await idleSignOuts(frozen, new Date('2026-11-24T00:00:00.000Z'))).toEqual([])
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(90))
    await upgraded.exec(STEPS[88]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await idleSignOuts(upgraded, new Date(0))).toEqual([])
    expect((await upgraded.query('select revoke_reason from access_tokens')).rows).toEqual([{ revoke_reason: null }, { revoke_reason: null }, { revoke_reason: null }])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
