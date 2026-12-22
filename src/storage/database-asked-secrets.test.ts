import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { forgetProjectRows } from '../chain/store.js'
import { KeptSecrets } from '../secret-requests/store.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it("step 93 keeps the secrets sessions asked for, a chat's, a task's and the project's, none before it (BTN-2075)", { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 91))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(93))
    expect(await databaseVersion(frozen)).toBe(93)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 93, 93)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(92))
    await upgraded.exec(STEPS[90]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    // `KeptSecrets` reads the current schema, the later steps' columns among them.
    for (const step of STEPS.slice(91)) await Promise.all([frozen.exec(step), upgraded.exec(step)])
    const kept = await KeptSecrets.load(frozen)
    expect(kept.of(ABC)).toEqual([
      { name: 'example-token', scope: 'project', owner: null, createdAt: '2026-12-08T09:00:00.000Z' },
      { name: 'mail-app-password', scope: 'task', owner: 'ABC-7', createdAt: '2026-12-09T11:00:00.000Z' },
      { name: 'photos-api-key', scope: 'chat', owner: 'chat-1', createdAt: '2026-12-09T10:00:00.000Z' },
    ])
    expect(await kept.value(ABC, 'photos-api-key')).toBe('fake-photos-key')
    expect((await KeptSecrets.load(upgraded)).of(ABC)).toEqual([])
    await forgetProjectRows(frozen, ABC)
    expect((await KeptSecrets.load(frozen)).of(ABC)).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a secret goes with its chat or task, a project one stays; a value is replaced and removed (BTN-2075)', async () => {
  const db = await openDatabase(undefined)
  try {
    const kept = await KeptSecrets.load(db)
    await kept.put(ABC, 'a', 'one', 'chat', 'chat-1', '2026-12-10T08:00:00.000Z')
    await kept.put(ABC, 'b', 'two', 'task', 'ABC-1', '2026-12-10T08:00:00.000Z')
    await kept.put(ABC, 'c', 'three', 'project', 'chat-1', '2026-12-10T08:00:00.000Z')
    await kept.put('other', 'd', 'five', 'task', 'ABC-1', '2026-12-10T08:00:00.000Z')
    expect(await kept.carry('chat-1', 'chat-2')).toEqual([{ project: ABC, name: 'a' }])
    expect(await kept.endOf('chat', 'chat-1')).toEqual([])
    expect((await KeptSecrets.load(db)).of(ABC).find((each) => each.name === 'a')?.owner).toBe('chat-2')
    expect(await kept.endOf('chat', 'chat-2')).toEqual([{ project: ABC, name: 'a' }])
    expect(await kept.endOf('task', 'ABC-1', ABC)).toEqual([{ project: ABC, name: 'b' }])
    expect(kept.of('other').map((each) => each.name)).toEqual(['d'])
    expect((await KeptSecrets.load(db)).of('other').map((each) => each.name)).toEqual(['d'])
    expect(kept.of(ABC).map((each) => [each.name, each.owner])).toEqual([['c', null]])
    expect(await kept.replace(ABC, 'c', 'four', '2026-12-10T09:00:00.000Z')).toBe(true)
    expect(await kept.replace(ABC, 'gone', 'x', '2026-12-10T09:00:00.000Z')).toBe(false)
    expect((await KeptSecrets.load(db)).of(ABC)).toEqual([{ name: 'c', scope: 'project', owner: null, createdAt: '2026-12-10T09:00:00.000Z' }])
    expect(await kept.value(ABC, 'c')).toBe('four')
    expect(await kept.remove(ABC, 'c')).toBe(true)
    expect(await kept.value(ABC, 'c')).toBeUndefined()
  } finally {
    await db.close()
  }
})

it('step 94 keeps the package key a secret is for, none on the rows before it (BTN-2076)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 92))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(94))
    expect(await databaseVersion(frozen)).toBe(94)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 94, 94)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(93))
    await upgraded.exec(STEPS[91]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    for (const step of STEPS.slice(92)) await Promise.all([frozen.exec(step), upgraded.exec(step)])
    const kept = await KeptSecrets.load(frozen)
    expect(kept.of(ABC).find((each) => each.name === 'photos-api-key')).toMatchObject({ package: 'photos', key: 'PHOTOS_API_KEY' })
    expect(kept.poolKeys(ABC)).toEqual({ PHOTOS_API_KEY: 'fake-photos-key' })
    expect((await KeptSecrets.load(upgraded)).poolKeys(ABC)).toEqual({})
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('step 97 keeps what a secret is called and what it is for, none on the rows before it (BTN-2190)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 95))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(97))
    expect(await databaseVersion(frozen)).toBe(97)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 97, 97)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(96))
    await upgraded.exec(STEPS[94]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    for (const step of STEPS.slice(95)) await Promise.all([frozen.exec(step), upgraded.exec(step)])
    const named = (kept: KeptSecrets) => kept.of(ABC).map(({ name, label, service }) => [name, label, service])
    expect(named(await KeptSecrets.load(frozen))).toEqual([
      ['example-token', undefined, undefined],
      ['mail-app-password', 'App password', 'mail.example.com'],
      ['photos-api-key', undefined, 'photos.example.com'],
    ])
    expect(named(await KeptSecrets.load(upgraded)).every(([, label, service]) => label === undefined && service === undefined)).toBe(true)
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('step 100 keeps the addresses a secret may be typed on, none on the rows before it (BTN-2210)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 98))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(100))
    expect(await databaseVersion(frozen)).toBe(100)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 100, 100)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(99))
    await upgraded.exec(STEPS[97]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    for (const step of STEPS.slice(98)) await Promise.all([frozen.exec(step), upgraded.exec(step)])
    const origins = (kept: KeptSecrets) => kept.of(ABC).map((each) => [each.name, each.origins])
    expect(origins(await KeptSecrets.load(frozen))).toEqual([
      ['example-token', undefined],
      ['mail-app-password', ['https://mail.example.com', 'http://127.0.0.1:3000']],
      ['photos-api-key', undefined],
    ])
    expect(origins(await KeptSecrets.load(upgraded)).every(([, list]) => list === undefined)).toBe(true)
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a secret is typed only where a person allowed it: a replaced value keeps the addresses, a new secret of the name has none (BTN-2210)', async () => {
  const db = await openDatabase(undefined)
  try {
    const kept = await KeptSecrets.load(db)
    const at = '2026-12-10T08:00:00.000Z'
    const [shop, mail] = ['https://shop.example.com', 'https://mail.example.com']
    const both = async () => [kept.of(ABC), (await KeptSecrets.load(db)).of(ABC)].map((list) => list.find((each) => each.name === 'pw')?.origins)
    await kept.put(ABC, 'pw', 'one', 'chat', 'chat-1', at)
    await kept.put(ABC, 'key', 'two', 'project', null, at, { package: 'photos', key: 'PHOTOS_API_KEY' })
    expect(kept.allowedOn(ABC, 'pw', shop)).toBe(false)
    expect(await Promise.all([kept.bind(ABC, 'pw', shop), kept.bind(ABC, 'pw', mail)])).toEqual([true, true])
    expect(await kept.bind(ABC, 'pw', shop)).toBe(true)
    expect(await both()).toEqual([[shop, mail], [shop, mail]])
    expect(await kept.bind(ABC, 'gone', shop)).toBe(false)
    expect(await kept.bind(ABC, 'key', shop)).toBe(false)
    expect(kept.allowedOn('other', 'pw', shop)).toBe(false)
    await kept.carry('chat-1', 'chat-2')
    await kept.replace(ABC, 'pw', 'three', '2026-12-11T08:00:00.000Z')
    expect(await both()).toEqual([[shop, mail], [shop, mail]])
    expect(await kept.unbind(ABC, 'pw', shop)).toBe(true)
    expect(await kept.unbind(ABC, 'pw', shop)).toBe(false)
    expect(kept.allowedOn(ABC, 'pw', shop)).toBe(false)
    expect(kept.allowedOn(ABC, 'pw', mail)).toBe(true)
    await kept.put(ABC, 'pw', 'four', 'chat', 'chat-2', at)
    expect(await both()).toEqual([undefined, undefined])
  } finally {
    await db.close()
  }
})

it("names a session the secrets within its reach, with a description that a replaced value keeps (BTN-2190)", async () => {
  const db = await openDatabase(undefined)
  try {
    const kept = await KeptSecrets.load(db)
    const at = '2026-12-10T08:00:00.000Z'
    const facts = { label: 'API key', service: 'photos.example.com' }
    await kept.put(ABC, 'shared', 'one', 'project', null, at, facts)
    await kept.put(ABC, 'of-chat', 'two', 'chat', 'chat-1', at)
    await kept.put(ABC, 'of-task', 'three', 'task', 'ABC-1', at, { package: 'photos', key: 'PHOTOS_API_KEY', service: 'photos.example.com' })
    await kept.put('other', 'elsewhere', 'four', 'project', null, at)
    const names = (caller: { task: string | null; chat: string | null }) => kept.available({ project: ABC, ...caller }).map((each) => each.name)
    expect(names({ task: null, chat: 'chat-1' })).toEqual(['of-chat', 'shared'])
    expect(names({ task: 'ABC-1', chat: null })).toEqual(['of-task', 'shared'])
    expect(names({ task: 'ABC-2', chat: null })).toEqual(['shared'])
    await kept.replace(ABC, 'shared', 'five', '2026-12-11T08:00:00.000Z')
    for (const each of [kept, await KeptSecrets.load(db)]) {
      expect(each.of(ABC).find(({ name }) => name === 'shared')).toEqual({ name: 'shared', scope: 'project', owner: null, createdAt: '2026-12-11T08:00:00.000Z', ...facts })
    }
  } finally {
    await db.close()
  }
})

it("a package's key is a layer of the project's pool while it lives, the latest given winning (BTN-2076)", async () => {
  const db = await openDatabase(undefined)
  try {
    const kept = await KeptSecrets.load(db)
    const photos = { package: 'photos', key: 'PHOTOS_API_KEY' }
    await kept.put(ABC, 'plain', 'not-a-key', 'project', null, '2026-12-10T08:00:00.000Z')
    await kept.put(ABC, 'first', 'one', 'project', null, '2026-12-10T08:00:00.000Z', photos)
    await kept.put(ABC, 'second', 'two', 'chat', 'chat-1', '2026-12-10T09:00:00.000Z', photos)
    await kept.put(ABC, 'mail', 'three', 'task', 'ABC-1', '2026-12-10T09:30:00.000Z', { package: 'mail', key: 'MAIL_TOKEN' })
    expect(kept.poolKeys(ABC)).toEqual({ PHOTOS_API_KEY: 'two', MAIL_TOKEN: 'three' })
    expect(kept.poolKeys('other')).toEqual({})
    expect(kept.bound(ABC, 'second')).toBe(true)
    expect(kept.bound(ABC, 'plain')).toBe(false)
    expect((await KeptSecrets.load(db)).poolKeys(ABC)).toEqual({ PHOTOS_API_KEY: 'two', MAIL_TOKEN: 'three' })
    await kept.endOf('chat', 'chat-1')
    expect(kept.poolKeys(ABC)).toEqual({ PHOTOS_API_KEY: 'one', MAIL_TOKEN: 'three' })
    expect(await kept.replace(ABC, 'first', 'four', '2026-12-10T10:00:00.000Z')).toBe(true)
    expect(kept.poolKeys(ABC).PHOTOS_API_KEY).toBe('four')
    expect((await KeptSecrets.load(db)).of(ABC).find((each) => each.name === 'first')).toMatchObject(photos)
    await kept.remove(ABC, 'first')
    await kept.put(ABC, 'mail', 'five', 'task', 'ABC-1', '2026-12-10T11:00:00.000Z')
    expect(kept.poolKeys(ABC)).toEqual({})
    expect((await KeptSecrets.load(db)).poolKeys(ABC)).toEqual({})
    await kept.put(ABC, 'again', 'six', 'project', null, '2026-12-10T12:00:00.000Z', photos)
    kept.forget(ABC)
    expect(kept.poolKeys(ABC)).toEqual({})
  } finally {
    await db.close()
  }
})
