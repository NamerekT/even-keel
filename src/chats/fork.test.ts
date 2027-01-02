import { describe, expect, it } from 'vitest'
import { USER_MESSAGE_HEAD } from '../chain/user-message.js'
import { ABC } from '../storage/database.fixture.js'
import { FAR, OWN, setup, type SetupOptions } from './chats.fixture.js'

const at = '2026-11-18T10:00:30.000Z'
const plain = { account: 'global', model: null, effort: null }

/** A chat with a session whose machine knows its last turns, then renewed early: archived with its successor. */
async function archived(options: SetupOptions = {}) {
  const fixture = await setup(options)
  const { id } = await fixture.chats.create(ABC, { account: 'global', model: 'opus', effort: 'high' })
  await fixture.chats.send(id, { text: 'Why is the build slow?', files: [] })
  await fixture.chats.rename(id, 'Build speed')
  fixture.pasts.set(id, {
    sessionId: `session-${id}`,
    transcript: 'C:\\claude\\projects\\old.jsonl',
    recent: [{ at, kind: 'prompt', text: 'Why is the build slow?' }, { at, kind: 'text', text: 'The tests run twice.' }],
  })
  const successor = await fixture.chats.continueEarly(id, plain)
  fixture.calls.length = 0
  return { fixture, old: id, successor: successor.id }
}

describe('an archived chat continued in a new session: a fork, any number of times (BTN-2072)', { timeout: 120_000 }, () => {
  it('makes a new chat with the hand-over on every press, stops nothing and leaves the successor alone', async () => {
    const { fixture, old, successor } = await archived()
    try {
      const first = await fixture.chats.continueEarly(old, { account: 'codex-work', model: 'gpt-5.5', effort: 'medium' })
      fixture.tick(1000)
      const second = await fixture.chats.continueEarly(old, plain)
      expect(fixture.calls).toEqual([])
      expect(first).toMatchObject({ agent: 'codex', account: 'codex-work', previous: old, sessionId: null, state: 'new', title: 'Build speed', machine: OWN })
      expect(second).toMatchObject({ agent: 'claude', previous: old, state: 'new' })
      for (const fork of [first, second]) {
        const handover = fixture.store.get(fork.id)!.handover
        expect(handover).toContain('- User: Why is the build slow?\n- You: The tests run twice.')
        expect(handover).toContain('C:\\claude\\projects\\old.jsonl')
      }
      expect(await fixture.chats.card(old)).toMatchObject({ state: 'archived', successor })
      expect(fixture.chats.list(ABC).map((each) => each.id).sort()).toEqual([successor, first.id, second.id].sort())
    } finally {
      await fixture.close()
    }
  })

  it("sends the hand-over with the fork's first message", async () => {
    const { fixture, old } = await archived()
    try {
      const fork = await fixture.chats.continueEarly(old, plain)
      await fixture.chats.send(fork.id, { text: 'Fix the header', files: [] })
      const [name, project, , chat, start] = fixture.calls[0]!
      expect([name, project, chat]).toEqual(['launch', ABC, fork.id])
      const prompt = (start as { prompt: string }).prompt
      expect(prompt).toContain('- You: The tests run twice.')
      expect(prompt).toContain('C:\\claude\\projects\\old.jsonl')
      expect(prompt).toContain(`${USER_MESSAGE_HEAD.en}\n\nFix the header`)
      expect(fixture.store.get(fork.id)?.handover).toBeNull()
    } finally {
      await fixture.close()
    }
  })

  it('refuses another machine and its own machine off the link, naming the machine', async () => {
    const { fixture, old } = await archived()
    try {
      await expect(fixture.chats.continueEarly(old, plain, FAR)).rejects.toMatchObject({ notice: { code: 'chats.forkElsewhere', params: { machine: 'Workstation' } } })
      fixture.switches.down.add(OWN)
      await expect(fixture.chats.continueEarly(old, plain)).rejects.toMatchObject({ notice: { code: 'chats.forkOffline', params: { machine: 'Workstation' } } })
      expect(fixture.chats.list(ABC).filter((each) => each.previous === old)).toHaveLength(1)
    } finally {
      await fixture.close()
    }
  })

  it('goes to another machine when the fork brings the logbook package: the session is named, no transcript', async () => {
    const { fixture, old } = await archived({ logbook: () => true })
    try {
      const fork = await fixture.chats.continueEarly(old, { ...plain, packages: { logbook: true } }, FAR)
      const handover = fixture.store.get(fork.id)!.handover!
      expect(fork.machine).toBe(FAR)
      expect(handover).toContain(`\`session-${old}\` on the machine "Workstation"`)
      expect(handover).not.toContain('old.jsonl')
      expect(fixture.carried).toEqual([])
    } finally {
      await fixture.close()
    }
  })

  it('refuses an archived chat that never had a session', async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, plain)
      await fixture.chats.archive(id)
      await expect(fixture.chats.continueEarly(id, plain)).rejects.toMatchObject({ notice: { code: 'chats.noSession' } })
    } finally {
      await fixture.close()
    }
  })

  it("tells the archive page each chat's last continuation and how many there are", async () => {
    const { fixture, old, successor } = await archived()
    try {
      fixture.tick(1000)
      const fork = await fixture.chats.continueEarly(old, plain)
      await fixture.chats.rename(fork.id, 'Header fix')
      const { chats } = await fixture.chats.archived(ABC, '', 0, 16)
      expect(chats.find((each) => each.id === old)?.continued).toEqual({ id: fork.id, title: 'Header fix', count: 2 })
      await fixture.chats.archive(fork.id)
      await fixture.chats.archive(successor)
      const again = await fixture.chats.archived(ABC, '', 0, 16)
      expect(again.chats.find((each) => each.id === old)?.continued).toEqual({ id: fork.id, title: 'Header fix', count: 2 })
      expect(again.chats.find((each) => each.id === fork.id)?.continued).toBeUndefined()
    } finally {
      await fixture.close()
    }
  })

  it("tells a chat's window every chat that continued it, oldest first, active or archived (BTN-2071)", async () => {
    const { fixture, old, successor } = await archived()
    try {
      fixture.tick(1000)
      const fork = await fixture.chats.continueEarly(old, plain)
      await fixture.chats.archive(successor)
      const next = await fixture.chats.continuations(old)
      expect(next.map((each) => each.id)).toEqual([successor, fork.id])
      expect(next[0]!.archivedAt).not.toBeNull()
      expect(next[1]!.previous).toBe(old)
      expect(await fixture.chats.continuations(fork.id)).toEqual([])
    } finally {
      await fixture.close()
    }
  })
})
