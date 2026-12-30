import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { ABC } from '../storage/database.fixture.js'
import { ProjectChats } from './chats.js'
import { OWN, setup, view } from './chats.fixture.js'

const HELD = notice('account.extraFree', { account: 'john.doe@example.com' })
const refused = { notice: { code: 'account.extraFree' } }
const choice = (account: string) => ({ account, model: null, effort: null })
const names = (calls: Array<[string, ...unknown[]]>) => calls.map(([name]) => name)

describe('a chat on an account folder that starts no session (BTN-2716)', { timeout: 120_000 }, () => {
  it('is not made on it, nor is it kept as the next offer', async () => {
    const { chats, held, close } = await setup()
    try {
      held.set('codex-work', HELD)
      await expect(chats.create(ABC, choice('codex-work'))).rejects.toMatchObject(refused)
      await expect(chats.remember(ABC, choice('codex-work'))).rejects.toMatchObject(refused)
      expect(chats.list(ABC)).toEqual([])
      expect(chats.choice(ABC)).toBeNull()
    } finally {
      await close()
    }
  })

  it('takes no first and no later message once the folder is held', async () => {
    const { chats, held, calls, sessions, close } = await setup()
    try {
      const fresh = await chats.create(ABC, choice('codex-work'))
      const going = await chats.create(ABC, choice('codex-work'))
      await chats.send(going.id, { text: 'Hi', files: [] })
      sessions.push(view(going.id, `session-${going.id}`, { agent: 'codex' }))
      held.set('codex-work', HELD)
      await expect(chats.send(fresh.id, { text: 'Hi', files: [] })).rejects.toMatchObject(refused)
      await expect(chats.send(going.id, { text: 'And the tests?', files: [] })).rejects.toMatchObject(refused)
      expect(names(calls)).toEqual(['launch'])
    } finally {
      await close()
    }
  })

  it('still carries the answer to what its running session asks: that turn goes on anyway', async () => {
    const { chats, held, calls, sessions, close } = await setup()
    try {
      const { id } = await chats.create(ABC, choice('codex-work'))
      await chats.send(id, { text: 'Hi', files: [] })
      const questions = [{ question: 'Run it?', header: 'Run', options: [], multiSelect: false }]
      const ask = { id: 'ask-1', questions, permission: { tool: 'Bash', several: false } }
      sessions.push(view(id, `session-${id}`, { agent: 'codex', ask, asking: true }))
      held.set('codex-work', HELD)
      await chats.send(id, { text: '', files: [], answers: { 'Run it?': 'Yes' } })
      await expect(chats.send(id, { text: 'And one more thing', files: [] })).rejects.toMatchObject(refused)
      expect(names(calls)).toEqual(['launch', 'send'])
    } finally {
      await close()
    }
  })

  it('is not gone on with on it, by a renewal, an early continue or a fork; the old chat stays as it was', async () => {
    const { chats, held, calls, store, close } = await setup()
    try {
      const { id } = await chats.create(ABC, choice('global'))
      await chats.send(id, { text: 'Hi', files: [] })
      held.set('codex-work', HELD)
      await expect(chats.renew(id, { text: 'Go on', files: [] }, choice('codex-work'))).rejects.toMatchObject(refused)
      await expect(chats.continueEarly(id, choice('codex-work'))).rejects.toMatchObject(refused)
      expect(store.get(id)).toMatchObject({ archivedAt: null, sessionId: `session-${id}` })
      expect(names(calls)).toEqual(['launch'])
      await chats.archive(id)
      await expect(chats.continueEarly(id, choice('codex-work'))).rejects.toMatchObject(refused)
      expect(chats.list(ABC)).toEqual([])
    } finally {
      await close()
    }
  })

  it('leaves a held folder for another account', async () => {
    const { chats, held, close } = await setup()
    try {
      const { id } = await chats.create(ABC, choice('codex-work'))
      await chats.send(id, { text: 'Hi', files: [] })
      held.set('codex-work', HELD)
      const next = await chats.renew(id, { text: 'Go on', files: [] }, choice('global'))
      expect(next).toMatchObject({ account: 'global', previous: id })
    } finally {
      await close()
    }
  })

  it('does not launch what a restart left pending once the folder is held', async () => {
    const { chats, held, calls, store, deps, close } = await setup()
    try {
      const { id } = await chats.create(ABC, choice('codex-work'))
      store.put({ ...store.get(id)!, pending: 'the pending prompt\n' })
      held.set('codex-work', HELD)
      await new ProjectChats(deps).sweep()
      expect(calls).toEqual([])
      expect(store.get(id)).toMatchObject({ sessionId: null, pending: null, machine: OWN })
    } finally {
      await close()
    }
  })
})
