import { expect, it } from 'vitest'
import { KeptSecrets } from '../secret-requests/store.js'
import { ABC } from './database.fixture.js'
import { openDatabase } from './database.js'

it("a session may use its own task's or chat's secret and the project's, never another task's or chat's (BTN-2077)", async () => {
  const db = await openDatabase(undefined)
  try {
    const kept = await KeptSecrets.load(db)
    await kept.put(ABC, 'chat-key', 'one', 'chat', 'chat-1', '2026-12-10T08:00:00.000Z')
    await kept.put(ABC, 'task-key', 'two', 'task', 'ABC-1', '2026-12-10T08:00:00.000Z')
    await kept.put(ABC, 'shared', 'three', 'project', 'chat-1', '2026-12-10T08:00:00.000Z')
    const task = { project: ABC, task: 'ABC-1', chat: null }
    const chat = { project: ABC, task: null, chat: 'chat-1' }
    expect(await kept.valueFor(task, 'task-key')).toBe('two')
    expect(await kept.valueFor(task, 'shared')).toBe('three')
    expect(await kept.valueFor(task, 'chat-key')).toBeUndefined()
    expect(await kept.valueFor({ ...task, task: 'ABC-2' }, 'task-key')).toBeUndefined()
    expect(await kept.valueFor(chat, 'chat-key')).toBe('one')
    expect(await kept.valueFor({ ...chat, chat: 'chat-2' }, 'chat-key')).toBeUndefined()
    expect(await kept.valueFor({ ...task, project: 'other' }, 'shared')).toBeUndefined()
    expect(await kept.valueFor(task, 'missing')).toBeUndefined()
  } finally {
    await db.close()
  }
})

it("never gives a package's key to a session: only the package's server takes it (BTN-2076)", async () => {
  const db = await openDatabase(undefined)
  try {
    const kept = await KeptSecrets.load(db)
    await kept.put(ABC, 'photos', 'four', 'project', null, '2026-12-10T08:00:00.000Z', { package: 'photos@example', key: 'PHOTOS_API_KEY' })
    expect(await kept.valueFor({ project: ABC, task: 'ABC-1', chat: null }, 'photos')).toBeUndefined()
  } finally {
    await db.close()
  }
})
