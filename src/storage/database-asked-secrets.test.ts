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
    const kept = await KeptSecrets.load(frozen)
    expect(kept.of(ABC)).toEqual([
      { name: 'example-token', scope: 'project', owner: null, createdAt: '2026-12-08T09:00:00.000Z' },
      { name: 'mail-app-password', scope: 'task', owner: 'ABC-7', createdAt: '2026-12-09T11:00:00.000Z' },
      { name: 'photos-api-key', scope: 'chat', owner: 'chat-1', createdAt: '2026-12-09T10:00:00.000Z' },
    ])
    expect(await kept.value(ABC, 'photos-api-key')).toBe('fake-photos-key')
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(92))
    await upgraded.exec(STEPS[90]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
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
