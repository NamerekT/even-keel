import { describe, expect, it } from 'vitest'
import { PROMPTS } from '../chain/prompts.js'
import { ABC } from '../storage/database.fixture.js'
import type { SessionView } from '../state.js'
import { FAR, FAR_FOLDER, OWN, setup, view } from './chats.fixture.js'
import { ARCHIVE_AFTER_MS } from './model.js'

describe('ProjectChats', { timeout: 120_000 }, () => {
  it('creates a chat without a session and keeps the choice for the next one', async () => {
    const { chats, calls, close } = await setup()
    try {
      const card = await chats.create(ABC, { account: 'codex-work', model: 'gpt-5.5', effort: 'high' })
      expect(card).toMatchObject({ id: 'chat-000000000001', agent: 'codex', account: 'codex-work', state: 'new', sessionId: null })
      expect(chats.choice(ABC)).toEqual({ account: 'codex-work', model: 'gpt-5.5', effort: 'high', machine: OWN })
      expect(calls).toEqual([])
      await expect(chats.create(ABC, { account: 'nobody', model: null, effort: null })).rejects.toMatchObject({ notice: { code: 'chats.noAccount' } })
    } finally {
      await close()
    }
  })

  it('keeps a choice of the window as the next offer without making a chat (BTN-2045)', async () => {
    const { chats, calls, close } = await setup()
    try {
      const packages = { 'lint@example': true }
      await chats.remember(ABC, { account: 'codex-work', model: 'gpt-5.5', effort: 'high', packages }, FAR)
      expect(chats.choice(ABC)).toEqual({ account: 'codex-work', model: 'gpt-5.5', effort: 'high', packages, machine: FAR })
      await chats.remember(ABC, { account: 'global', model: null, effort: null })
      expect(chats.choice(ABC)).toEqual({ account: 'global', model: null, effort: null, machine: OWN })
      expect(chats.list(ABC)).toEqual([])
      expect(calls).toEqual([])
      await expect(chats.remember(ABC, { account: 'nobody', model: null, effort: null })).rejects.toMatchObject({ notice: { code: 'chats.noAccount' } })
      expect(chats.choice(ABC)?.account).toBe('global')
    } finally {
      await close()
    }
  })

  it('starts the session with the first message and sends the next into it', async () => {
    const { chats, calls, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null })
      const first = await chats.send(id, { text: 'Why is the build slow?', files: [{ name: 'log.txt', data: new Uint8Array([1]) }] })
      expect(calls[0]).toEqual(['launch', ABC, 'C:\\repos\\example-project', id, {
        account: 'global', model: 'opus', effort: null,
        prompt: expect.stringContaining('C:\\repos\\example-project\\.temp\\inbox\\log.txt'),
      }])
      expect(first).toMatchObject({ sessionId: `session-${id}`, title: 'Why is the build slow?', last: { from: 'user', text: 'Why is the build slow?' } })
      expect(first.state).toBe('starting')
      expect(chats.list(ABC)[0]?.state).toBe('starting')
      await chats.send(id, { text: 'And the tests?', files: [] })
      expect(calls[1]).toEqual(['send', ABC, id, { model: 'opus', effort: null, prompt: 'And the tests?\n' }])
    } finally {
      await close()
    }
  })

  it('delivers a repeat of a send with the same id once, and a send whose first try failed again (BTN-1847)', async () => {
    const { chats, calls, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null })
      await chats.send(id, { text: 'Hi', files: [], sendId: 'one' })
      const [first, again] = await Promise.all([
        chats.send(id, { text: 'And the tests?', files: [], sendId: 'two' }),
        chats.send(id, { text: 'And the tests?', files: [], sendId: 'two' }),
      ])
      expect(again).toEqual(first)
      await chats.send(id, { text: 'And the tests?', files: [], sendId: 'two' })
      expect(calls.filter((call) => call[0] === 'send')).toHaveLength(1)
      await chats.send(id, { text: 'And the tests?', files: [], sendId: 'three' })
      await chats.send(id, { text: 'And the tests?', files: [] })
      expect(calls.filter((call) => call[0] === 'send')).toHaveLength(3)
    } finally {
      await close()
    }
  })

  it('sends again a repeat whose first try failed (BTN-1847)', async () => {
    const { chats, calls, switches, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null })
      switches.launchFails = true
      await expect(chats.send(id, { text: 'Hi', files: [], sendId: 'one' })).rejects.toMatchObject({ notice: { code: 'chats.noMachine' } })
      switches.launchFails = false
      expect(await chats.send(id, { text: 'Hi', files: [], sendId: 'one' })).toMatchObject({ sessionId: `session-${id}` })
      expect(calls.filter((call) => call[0] === 'launch')).toHaveLength(2)
    } finally {
      await close()
    }
  })

  it('keeps its own choice of packages, sends it with every call and keeps it on going on in a new session (BTN-1696)', async () => {
    const { chats, calls, store, close } = await setup()
    try {
      const packages = { 'lint@example': true, 'huly@even-keel': false }
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null, packages })
      expect(chats.choice(ABC)).toEqual({ account: 'global', model: 'opus', effort: null, packages, machine: OWN })
      await chats.send(id, { text: 'Hello', files: [] })
      await chats.send(id, { text: 'And then?', files: [] })
      expect(calls.map((call) => (call.at(-1) as { packages?: unknown }).packages)).toEqual([packages, packages])
      const next = await chats.renew(id, { text: 'Go on', files: [] }, { account: 'global', model: 'opus', effort: null })
      expect(store.get(next.id)?.packages).toEqual(packages)
      expect(chats.choice(ABC)?.packages).toEqual(packages)
    } finally {
      await close()
    }
  })

  it('goes on in a new session with the packages the window picked, an empty pick as none of its own (BTN-2051)', async () => {
    const { chats, store, close } = await setup()
    try {
      const packages = { 'lint@example': true }
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null, packages })
      await chats.send(id, { text: 'Hello', files: [] })
      const changed = await chats.renew(id, { text: 'Go on', files: [] }, { account: 'global', model: 'opus', effort: null, packages: { 'lint@example': false } })
      expect(store.get(changed.id)?.packages).toEqual({ 'lint@example': false })
      const bare = await chats.renew(changed.id, { text: 'Again', files: [] }, { account: 'global', model: 'opus', effort: null, packages: {} })
      expect(store.get(bare.id)?.packages).toEqual({})
      const early = await chats.continueEarly(bare.id, { account: 'global', model: 'opus', effort: null, packages })
      expect(store.get(early.id)?.packages).toEqual(packages)
      expect(chats.choice(ABC)?.packages).toEqual(packages)
    } finally {
      await close()
    }
  })

  it('starts a chat on the machine of the pool the window named, in its folder there, and keeps it there (BTN-1614)', async () => {
    const { chats, store, calls, close } = await setup()
    try {
      const card = await chats.create(ABC, { account: 'global', model: null, effort: null }, FAR)
      expect(card.machine).toBe(FAR)
      // The machine is in the project's last choice, offered first next time (BTN-1710).
      expect(chats.choice(ABC)?.machine).toBe(FAR)
      await chats.send(card.id, { text: 'Hello', files: [] })
      expect(calls[0]).toEqual(['launch', ABC, FAR_FOLDER, card.id, expect.objectContaining({ account: 'global' })])
      expect(store.get(card.id)?.machine).toBe(FAR)
      await expect(chats.create(ABC, { account: 'global', model: null, effort: null }, 'machine-other')).rejects.toMatchObject({ notice: { code: 'chats.notInPool' } })
      expect((await chats.create(ABC, { account: 'global', model: null, effort: null })).machine).toBe(OWN)
      expect(chats.choice(ABC)?.machine).toBe(OWN)
    } finally {
      await close()
    }
  })

  it("resumes a chat's session with the mail its hooks missed at the end of a turn, and not an archived one (BTN-1346)", async () => {
    const { chats, calls, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null })
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      await expect(chats.resume(id, `session-${id}`, 'And the tests?')).resolves.toBe(true)
      expect(calls[1]).toEqual(['send', ABC, id, { model: 'opus', effort: null, prompt: 'And the tests?' }])
      await expect(chats.resume(id, 'session-other', 'Hello')).resolves.toBe(false)
      await chats.archive(id)
      await expect(chats.resume(id, `session-${id}`, 'Hello')).resolves.toBe(false)
      await expect(chats.resume('chat-ffffffffffff', 'session-1', 'Hello')).resolves.toBe(false)
      expect(calls.filter((call) => call[0] === 'send')).toHaveLength(1)
    } finally {
      await close()
    }
  })

  it("continues a chat's session after a sign-in from its card, with nothing of it kept in the chat (BTN-2024)", async () => {
    const { chats, calls, switches, store, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null }, FAR)
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      const said = store.get(id)
      switches.toHub = true
      await expect(chats.signedIn(id, `session-${id}`, 'Go on', false)).resolves.toBe(true)
      expect(calls.at(-1)).toEqual(['send', ABC, id, { model: 'opus', effort: null, prompt: 'Go on', signIn: 'typed' }])
      await expect(chats.signedIn(id, `session-${id}`, 'Go on', true)).resolves.toBe(true)
      expect(calls.at(-1)).toEqual(['send', ABC, id, { model: 'opus', effort: null, prompt: 'Go on', signIn: 'restart' }])
      expect(store.get(id)).toEqual(said)
      await expect(chats.signedIn(id, 'session-other', 'Go on', false)).resolves.toBe(false)
    } finally {
      await close()
    }
  })

  it("continues a chat's session with a late answer to its secret request, with nothing of it kept in the chat (BTN-2401)", async () => {
    const { chats, calls, store, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null }, FAR)
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      const said = store.get(id)
      await expect(chats.secretAnswered(id, `session-${id}`, 'The answer')).resolves.toBe(true)
      expect(calls.at(-1)).toEqual(['send', ABC, id, { model: 'opus', effort: null, prompt: 'The answer', signIn: 'typed' }])
      expect(store.get(id)).toEqual(said)
      await expect(chats.secretAnswered(id, 'session-other', 'The answer')).resolves.toBe(false)
    } finally {
      await close()
    }
  })

  it("keeps the chat's changed choice of packages and tells its session's machine, with no message (BTN-2319)", async () => {
    const { chats, calls, store, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null }, FAR)
      const own = { 'lint@example': true }
      // No session to change yet: its first start takes the choice.
      expect((await chats.choosePackages(id, own)).packages).toEqual(own)
      expect(calls).toEqual([])
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      const said = store.get(id)
      await chats.choosePackages(id, {})
      expect(calls.at(-1)).toEqual(['choose', id, {}])
      expect(store.get(id)).toEqual({ ...said, packages: {} })
      await expect(chats.choosePackages('chat-unknown', {})).rejects.toMatchObject({ notice: { code: 'chats.unknown' } })
    } finally {
      await close()
    }
  })

  it('keeps the choice when the machine has no such command (BTN-2319)', async () => {
    const { chats, calls, store, switches, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: 'opus', effort: null }, FAR)
      await chats.send(id, { text: 'Hello', files: [] })
      switches.old = true
      await expect(chats.choosePackages(id, { 'lint@example': false })).resolves.toMatchObject({ packages: { 'lint@example': false } })
      await chats.send(id, { text: 'Go on', files: [] })
      expect(calls.at(-1)).toMatchObject(['send', ABC, id, { packages: { 'lint@example': false } }])
      expect(store.get(id)!.packages).toEqual({ 'lint@example': false })
    } finally {
      await close()
    }
  })

  it("puts a message mid-turn of a chat elsewhere into the hub's mailbox, where its hooks ask (BTN-1930)", async () => {
    const { chats, calls, switches, hubMail, close } = await setup()
    try {
      const far = await chats.create(ABC, { account: 'global', model: 'opus', effort: null }, FAR)
      const own = await chats.create(ABC, { account: 'global', model: 'opus', effort: null })
      await chats.send(far.id, { text: 'Hello', files: [] })
      await chats.send(own.id, { text: 'Hello', files: [] })
      switches.toHub = true
      const card = await chats.send(far.id, { text: 'Code word: walrus', files: [] })
      expect(calls.at(-1)).toEqual(['send', ABC, far.id, { model: 'opus', effort: null, prompt: 'Code word: walrus\n', hubMail: true }])
      expect(hubMail).toEqual([[far.id, `session-${far.id}`, 'Code word: walrus\n']])
      expect(card).toMatchObject({ sessionId: `session-${far.id}`, last: { from: 'user', text: 'Code word: walrus' } })
      // The own machine's mailbox is the hub's: it posts there itself.
      await chats.send(own.id, { text: 'And here?', files: [] })
      expect(calls.at(-1)).toEqual(['send', ABC, own.id, { model: 'opus', effort: null, prompt: 'And here?\n' }])
      await expect(chats.resume(far.id, `session-${far.id}`, 'Still busy')).resolves.toBe(true)
      expect(hubMail).toHaveLength(2)
    } finally {
      await close()
    }
  })

  it('refuses a message to an archived or unknown chat and to a machine off the link', async () => {
    const { chats, close } = await setup()
    const offline = await setup({ offline: true })
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.archive(id)
      await expect(chats.send(id, { text: 'Hello', files: [] })).rejects.toMatchObject({ notice: { code: 'chats.archived' } })
      await expect(chats.send('chat-ffffffffffff', { text: 'Hello', files: [] })).rejects.toMatchObject({ notice: { code: 'chats.unknown' } })
      const other = await offline.chats.create(ABC, { account: 'global', model: null, effort: null })
      await expect(offline.chats.send(other.id, { text: 'Hello', files: [] })).rejects.toMatchObject({ notice: { code: 'chats.noMachine' } })
    } finally {
      await Promise.all([close(), offline.close()])
    }
  })

  it('drops a kept title that is only the name its session was launched under (BTN-1339)', async () => {
    const { chats, store, close, tick } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      tick(60_000)
      store.put({ ...store.get(id)!, title: id })
      await chats.sweep()
      expect(store.get(id)?.title).toBeNull()
      expect(chats.list(ABC)[0]?.title).toBe('Why is the build slow?')
    } finally {
      await close()
    }
  })

  it('reads the session: its state, last message, title and unread answer', async () => {
    const { chats, sessions, titles, close, tick } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      tick(60_000)
      sessions.push(view(id, `session-${id}`, {
        lastActivityAt: '2026-11-18T10:01:00.000Z',
        feed: [{ kind: 'text', text: 'The tests run twice.', at: '2026-11-18T10:01:00.000Z' } as SessionView['feed'][number]],
      }))
      titles.set(`session-${id}`, 'Slow build')
      await chats.sweep()
      const [card] = chats.list(ABC)
      expect(card).toMatchObject({ title: 'Slow build', state: 'answered', unread: true, last: { from: 'agent', text: 'The tests run twice.' }, context: { tokens: 1_000, window: 200_000 } })
      chats.read(id)
      expect(chats.list(ABC)[0]?.unread).toBe(false)
    } finally {
      await close()
    }
  })

  it("keeps the user's name over a newer title of the session, writes nothing to it, and an empty name brings the title back (BTN-1774)", async () => {
    const { chats, calls, store, titles, close, tick } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      expect((await chats.rename(id, '  Build speed ')).title).toBe('Build speed')
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      const sent = calls.length
      tick(60_000)
      titles.set(`session-${id}`, 'Slow build')
      await chats.sweep()
      expect(store.get(id)).toMatchObject({ name: 'Build speed', title: 'Slow build' })
      expect(chats.list(ABC)[0]?.title).toBe('Build speed')
      expect(calls).toHaveLength(sent)
      const next = await chats.renew(id, { text: 'Go on', files: [] }, { account: 'global', model: null, effort: null })
      expect(next.title).toBe('Build speed')
      expect((await chats.rename(next.id, '')).title).toBe('Go on')
      expect(store.get(next.id)?.name).toBeNull()
      expect((await chats.rename(id, 'Old build talk')).title).toBe('Old build talk')
      expect((await chats.archived(ABC, 'old build', 0, 16)).chats.map((each) => each.id)).toEqual([id])
      await expect(chats.rename('chat-ffffffffffff', 'Nothing')).rejects.toMatchObject({ notice: { code: 'chats.unknown' } })
    } finally {
      await close()
    }
  })

  it('archives a chat a day after its last event, stopping its session, and keeps what it said', async () => {
    const { chats, calls, close, tick } = await setup({ stopFails: true })
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      await expect(chats.archive(id)).rejects.toMatchObject({ notice: { code: 'chats.noMachine' } })
      tick(ARCHIVE_AFTER_MS - 1_000)
      await chats.sweep()
      expect(chats.list(ABC)).toHaveLength(1)
      tick(1_000)
      await chats.sweep()
      expect(chats.list(ABC)).toEqual([])
      expect(calls.filter(([name]) => name === 'stop')).toEqual([['stop', id], ['stop', id]])
      const page = await chats.archived(ABC, 'slow', 0, 16)
      expect(page).toEqual({ chats: [expect.objectContaining({ id, state: 'archived', last: expect.objectContaining({ from: 'user' }) })], total: 1, page: 0 })
    } finally {
      await close()
    }
  })

  it('deletes an empty chat for good, and refuses one with a session (BTN-1775)', async () => {
    const { chats, store, calls, close } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.remove(id)
      expect(chats.list(ABC)).toEqual([])
      expect(await store.find(id)).toBeUndefined()
      expect((await chats.archived(ABC, '', 0, 16)).chats).toEqual([])
      expect(calls).toEqual([])
      const used = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(used.id, { text: 'Hello', files: [] })
      await expect(chats.remove(used.id)).rejects.toMatchObject({ notice: { code: 'chats.hasSession' } })
      expect(chats.list(ABC)).toHaveLength(1)
      await expect(chats.remove('chat-ffffffffffff')).rejects.toMatchObject({ notice: { code: 'chats.unknown' } })
    } finally {
      await close()
    }
  })

  it('refuses to delete a chat whose first session is pending after a move (BTN-1775)', async () => {
    const { chats, close } = await setup()
    try {
      const old = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(old.id, { text: 'Hello', files: [] })
      const next = await chats.renew(old.id, { text: 'Go on', files: [] }, { account: 'global', model: null, effort: null })
      await expect(chats.remove(next.id)).rejects.toMatchObject({ notice: { code: 'chats.hasSession' } })
    } finally {
      await close()
    }
  })

  it('archives with the successor that goes on in a new session', async () => {
    const { chats, close } = await setup()
    try {
      const old = await chats.create(ABC, { account: 'global', model: null, effort: null })
      const next = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.archive(old.id, { successor: next.id })
      expect(await chats.card(old.id)).toMatchObject({ state: 'archived', successor: next.id })
    } finally {
      await close()
    }
  })

  it('tells who keeps a chat\'s secrets that it went to the archive, with its successor (BTN-2075)', async () => {
    const archived: Array<[string, string | null]> = []
    const { chats, close } = await setup({ archived: (id, successor) => void archived.push([id, successor]) })
    try {
      const one = await chats.create(ABC, { account: 'global', model: null, effort: null })
      const two = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.archive(one.id)
      await chats.archive(two.id, { successor: one.id })
      expect(archived).toEqual([[one.id, null], [two.id, one.id]])
    } finally {
      await close()
    }
  })
})
