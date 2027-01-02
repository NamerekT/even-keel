import { describe, expect, it } from 'vitest'
import { USER_MESSAGE_HEAD } from '../chain/user-message.js'
import { ABC } from '../storage/database.fixture.js'
import { TRANSCRIPT_PART_BYTES } from '../machine/services.js'
import { CHAT_CUT_OFF_REPLY } from '../sessions/cutoff.js'
import { ProjectChats, TRANSCRIPT_COPY_BYTES } from './chats.js'
import { FAR, FAR_FOLDER, OWN, setup, view } from './chats.fixture.js'

const at = '2026-11-18T10:00:30.000Z'

/** A chat with its session started and the machine knowing its last turns. */
async function started(fixture: Awaited<ReturnType<typeof setup>>) {
  const { id } = await fixture.chats.create(ABC, { account: 'global', model: 'opus', effort: 'high' })
  await fixture.chats.send(id, { text: 'Why is the build slow?', files: [] })
  fixture.pasts.set(id, {
    sessionId: `session-${id}`,
    transcript: 'C:\\claude\\projects\\old.jsonl',
    recent: [{ at, kind: 'prompt', text: 'Why is the build slow?' }, { at, kind: 'tool', text: 'Read package.json' }, { at, kind: 'text', text: 'The tests run twice.' }],
  })
  fixture.calls.length = 0
  return id
}

describe('a project chat going on in a new session (BTN-1232)', { timeout: 120_000 }, () => {
  it('stops the old session, archives it with its successor and launches the new chat with the turns and the message', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [{ name: 'shot.png', data: new Uint8Array([1]) }] }, { account: 'codex-work', model: 'gpt-5.5', effort: 'medium' })
      expect(fixture.calls.map(([name]) => name)).toEqual(['stop', 'launch'])
      const [, project, folder, chat, start] = fixture.calls[1]!
      expect([project, folder, chat]).toEqual([ABC, 'C:\\repos\\example-project', next.id])
      expect(start).toMatchObject({ account: 'codex-work', model: 'gpt-5.5', effort: 'medium' })
      const prompt = (start as { prompt: string }).prompt
      expect(prompt).toContain('- User: Why is the build slow?\n- You: The tests run twice.')
      expect(prompt).not.toContain('Read package.json')
      expect(prompt).toContain('C:\\claude\\projects\\old.jsonl')
      expect(prompt).toContain(`${USER_MESSAGE_HEAD.en}\n\nFix the header\n\nFiles`)
      expect(prompt).toContain('C:\\repos\\example-project\\.temp\\inbox\\shot.png')
      expect(next).toMatchObject({ agent: 'codex', account: 'codex-work', sessionId: `session-${next.id}`, title: 'Fix the header', state: 'starting' })
      expect(next.previous).toBe(old)
      expect(await fixture.chats.card(old)).toMatchObject({ state: 'archived', successor: next.id })
      // Going on leaves the project's choice as the old chat's creation made it (BTN-2050).
      expect(fixture.chats.choice(ABC)).toEqual({ account: 'global', model: 'opus', effort: 'high', machine: OWN })
      // Kept until the session's transcript holds it (EKR-200).
      expect(fixture.store.get(next.id)?.pending).toBe(prompt)
    } finally {
      await fixture.close()
    }
  })

  it("leaves no current session to the old chat once renewed or archived: the logbook's caller is gone (BTN-1890)", async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      expect(fixture.chats.sessionOf(ABC, old)).toBe(`session-${old}`)
      expect(fixture.chats.sessionOf('another-project', old)).toBeUndefined()
      expect(fixture.chats.holds(`session-${old}`)).toBe(true)
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })
      expect(fixture.chats.sessionOf(ABC, old)).toBeUndefined()
      expect(fixture.chats.holds(`session-${old}`)).toBe(false)
      expect(fixture.chats.sessionOf(ABC, next.id)).toBe(`session-${next.id}`)
      await fixture.chats.archive(next.id, { anyway: true })
      expect(fixture.chats.sessionOf(ABC, next.id)).toBeUndefined()
      expect(fixture.chats.holds(`session-${next.id}`)).toBe(false)
    } finally {
      await fixture.close()
    }
  })

  it("names the project of a chat's session for its rules files, by the record or by the name before the launch answers (BTN-2201)", async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      expect(fixture.chats.projectOf(`session-${old}`)).toBe(ABC)
      expect(fixture.chats.projectOf('another-session')).toBeUndefined()
      expect(fixture.chats.projectOf('another-session', old)).toBe(ABC)
      expect(fixture.chats.projectOf('another-session', 'chat-ffffffffffff')).toBeUndefined()
      expect(fixture.chats.projectOf('another-session', 'btn-12')).toBeUndefined()
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })
      expect(fixture.chats.projectOf(`session-${old}`)).toBeUndefined()
      expect(fixture.chats.projectOf(`session-${next.id}`)).toBe(ABC)
      await fixture.chats.archive(next.id, { anyway: true })
      expect(fixture.chats.projectOf(`session-${next.id}`)).toBeUndefined()
      expect(fixture.chats.projectOf('another-session', next.id)).toBeUndefined()
    } finally {
      await fixture.close()
    }
  })

  it("goes on on the old chat's machine elsewhere, in its folder there (BTN-1614)", async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, { account: 'global', model: null, effort: null }, FAR)
      await fixture.chats.send(id, { text: 'Why is the build slow?', files: [] })
      fixture.calls.length = 0
      const next = await fixture.chats.renew(id, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })
      expect(fixture.calls[1]?.slice(0, 3)).toEqual(['launch', ABC, FAR_FOLDER])
      expect(next.machine).toBe(FAR)
    } finally {
      await fixture.close()
    }
  })

  it('goes on at another machine named, with a copy of the old transcript in its folder there (BTN-1711)', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      const body = 'x'.repeat(TRANSCRIPT_PART_BYTES + 10)
      fixture.transcripts.set(old, { name: 'old.jsonl', data: Buffer.from(body) })
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null }, FAR)
      expect(fixture.calls.map(([name]) => name)).toEqual(['stop', 'launch'])
      expect(fixture.calls[1]?.slice(0, 3)).toEqual(['launch', ABC, FAR_FOLDER])
      expect(fixture.carried.filter(([, kind]) => kind === 'part').map(([machine]) => machine)).toEqual([OWN, OWN, OWN])
      // By the session id too, for a session the old machine's monitor no longer lists (BTN-1796).
      const sessionId = `session-${old}`
      expect(fixture.carried.filter(([, kind]) => kind === 'part').map((part) => part[5])).toEqual([sessionId, sessionId, sessionId])
      expect(fixture.pastsAsked).toContainEqual([old, sessionId])
      const saves = fixture.carried.filter(([, kind]) => kind === 'save')
      expect(saves).toEqual([[FAR, 'save', FAR_FOLDER, ['old.jsonl', body]]])
      const prompt = (fixture.calls[1]![4] as { prompt: string }).prompt
      expect(prompt).toContain('- User: Why is the build slow?')
      expect(prompt).toContain(`${FAR_FOLDER}\\.temp\\inbox\\old.jsonl`)
      expect(prompt).not.toContain('C:\\claude\\projects\\old.jsonl')
      expect(next.machine).toBe(FAR)
      expect(fixture.chats.choice(ABC)).toMatchObject({ machine: OWN })
    } finally {
      await fixture.close()
    }
  })

  it('leaves a transcript over the limit on the old machine and says so', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.transcripts.set(old, { name: 'old.jsonl', data: Buffer.from('{}'), size: TRANSCRIPT_COPY_BYTES + 1 })
      await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null }, FAR)
      expect(fixture.carried.filter(([, kind]) => kind === 'save')).toEqual([])
      const prompt = (fixture.calls[1]![4] as { prompt: string }).prompt
      expect(prompt).toContain('Its transcript stayed on the machine "Workstation"')
      expect(prompt).not.toContain('old.jsonl')
    } finally {
      await fixture.close()
    }
  })

  it('goes on at another machine while the old one is off the link: no turns, no copy, no stop', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.switches.down.add(OWN)
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null }, FAR)
      expect(fixture.calls.map(([name]) => name)).toEqual(['launch'])
      const prompt = (fixture.calls[0]![4] as { prompt: string }).prompt
      expect(prompt).not.toContain('- User:')
      expect(prompt).toContain('Its transcript stayed on the machine "Workstation"')
      expect(await fixture.chats.card(old)).toMatchObject({ state: 'archived', successor: next.id })
      expect(fixture.logged.some((line) => line.includes('not stopped'))).toBe(true)
    } finally {
      await fixture.close()
    }
  })

  it('says the transcript stayed on the old machine when that machine, on the link, no longer knows it (BTN-1739)', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.pasts.delete(old)
      await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null }, FAR)
      expect(fixture.calls.map(([name]) => name)).toEqual(['stop', 'launch'])
      expect(fixture.carried.filter(([, kind]) => kind === 'save')).toEqual([])
      const prompt = (fixture.calls[1]![4] as { prompt: string }).prompt
      expect(prompt).toContain('Its transcript stayed on the machine "Workstation"')
      expect(fixture.logged.some((line) => line.includes(`${old}: its transcript was not found on ${OWN}`))).toBe(true)
    } finally {
      await fixture.close()
    }
  })

  it('names the old session for the logbook tools and carries no copy when the new chat brings the package (BTN-1781)', async () => {
    const asked: Array<[string, Record<string, boolean>]> = []
    const fixture = await setup({ logbook: (project, packages) => (asked.push([project, packages]), true) })
    try {
      const old = await started(fixture)
      fixture.transcripts.set(old, { name: 'old.jsonl', data: Buffer.from('{}') })
      await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null, packages: { logbook: true } }, FAR)
      expect(fixture.calls.map(([name]) => name)).toEqual(['stop', 'launch'])
      expect(fixture.carried).toEqual([])
      expect(asked).toEqual([[ABC, { logbook: true }]])
      const prompt = (fixture.calls[1]![4] as { prompt: string }).prompt
      expect(prompt).toContain('- User: Why is the build slow?')
      expect(prompt).toContain(`\`session-${old}\` on the machine "Workstation"`)
      expect(prompt).toContain('session_find')
      expect(prompt).not.toContain('old.jsonl')
      expect(prompt).not.toContain('stayed')
    } finally {
      await fixture.close()
    }
  })

  it('names the old session for the logbook tools on the same machine too, in place of its transcript', async () => {
    const fixture = await setup({ logbook: () => true })
    try {
      const old = await started(fixture)
      await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })
      const prompt = (fixture.calls[1]![4] as { prompt: string }).prompt
      expect(prompt).toContain(`\`session-${old}\` on the machine "Workstation"`)
      expect(prompt).not.toContain('old.jsonl')
    } finally {
      await fixture.close()
    }
  })

  it('refuses a machine off the link named for the new session', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.switches.down.add(FAR)
      await expect(fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null }, FAR)).rejects.toMatchObject({ notice: { code: 'chats.noMachine' } })
      expect(fixture.calls).toEqual([])
    } finally {
      await fixture.close()
    }
  })

  it('refuses when the old session does not stop, and changes nothing', async () => {
    const fixture = await setup({ stopFails: true })
    try {
      const old = await started(fixture)
      await expect(fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })).rejects.toMatchObject({ notice: { code: 'chats.noMachine' } })
      expect(fixture.chats.list(ABC).map((each) => each.id)).toEqual([old])
      expect(fixture.calls.map(([name]) => name)).toEqual(['stop'])
    } finally {
      await fixture.close()
    }
  })

  it('keeps the new chat without a session when the launch fails, the old one archived', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.switches.launchFails = true
      await expect(fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })).rejects.toMatchObject({ notice: { code: 'chats.noMachine' } })
      const [next] = fixture.chats.list(ABC)
      expect(next).toMatchObject({ state: 'new', sessionId: null, title: 'Fix the header' })
      expect(fixture.store.get(next!.id)?.pending).toBeNull()
      expect(await fixture.chats.card(old)).toMatchObject({ successor: next!.id })
      await fixture.chats.sweep()
      expect(fixture.calls.filter(([name]) => name === 'launch')).toHaveLength(1)
    } finally {
      await fixture.close()
    }
  })

  it('sends the next message of the new chat with the old turns after a failed launch (BTN-2830)', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.switches.launchFails = true
      await expect(fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })).rejects.toThrow()
      fixture.switches.launchFails = false
      const [next] = fixture.chats.list(ABC)
      await fixture.chats.send(next!.id, { text: 'Fix the footer', files: [] })
      const prompt = (fixture.calls.at(-1)![4] as { prompt: string }).prompt
      expect(prompt).toContain('- User: Why is the build slow?\n- You: The tests run twice.')
      expect(prompt).toContain(`${USER_MESSAGE_HEAD.en}\n\nFix the footer`)
      expect(fixture.store.get(next!.id)?.handover).toBeNull()
    } finally {
      await fixture.close()
    }
  })

  it('launches again by itself what a restart of the machine cut short (BTN-2830)', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.switches.launchCut = true
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })
      expect(next).toMatchObject({ state: 'starting', sessionId: null })
      fixture.switches.launchCut = false
      await fixture.chats.sweep()
      const launches = fixture.calls.filter(([name]) => name === 'launch').map(([, , , , start]) => (start as { prompt: string }).prompt)
      expect(launches).toEqual([launches[0], launches[0]])
      expect(launches[0]).toContain('- You: The tests run twice.')
      expect(fixture.store.get(next.id)).toMatchObject({ sessionId: `session-${next.id}`, handover: null })
    } finally {
      await fixture.close()
    }
  })

  it('takes the session a cut launch had started, its hand-over sent (BTN-2830)', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      fixture.switches.launchCut = true
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'global', model: null, effort: null })
      fixture.pasts.set(next.id, { sessionId: 'session-cut', transcript: null, recent: [] })
      await fixture.chats.sweep()
      expect(fixture.calls.filter(([name]) => name === 'launch')).toHaveLength(1)
      expect(fixture.store.get(next.id)).toMatchObject({ sessionId: 'session-cut', handover: null })
    } finally {
      await fixture.close()
    }
  })

  it('launches what a restart left pending with the same message, at the next sweep', async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, { account: 'global', model: 'opus', effort: null })
      fixture.store.put({ ...fixture.store.get(id)!, pending: 'the pending prompt\n' })
      const restarted = new ProjectChats(fixture.deps)
      expect(restarted.list(ABC)[0]?.state).toBe('starting')
      fixture.switches.offline = true
      await restarted.sweep()
      expect(fixture.calls).toEqual([])
      fixture.switches.offline = false
      await restarted.sweep()
      expect(fixture.calls).toEqual([['launch', ABC, 'C:\\repos\\example-project', id, { account: 'global', model: 'opus', effort: null, prompt: 'the pending prompt\n' }]])
      // Kept until the session's transcript holds it (EKR-200), never launched again.
      expect(fixture.store.get(id)).toMatchObject({ sessionId: `session-${id}`, pending: 'the pending prompt\n', machine: OWN })
      await restarted.sweep()
      expect(fixture.calls.filter(([name]) => name === 'launch')).toHaveLength(1)
    } finally {
      await fixture.close()
    }
  })

  it('takes the session the machine already started under the chat\'s name instead of a second one', async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, { account: 'global', model: null, effort: null })
      fixture.store.put({ ...fixture.store.get(id)!, pending: 'the pending prompt\n' })
      fixture.pasts.set(id, { sessionId: 'session-before-restart', transcript: null, recent: [] })
      await new ProjectChats(fixture.deps).sweep()
      expect(fixture.calls).toEqual([])
      expect(fixture.store.get(id)).toMatchObject({ sessionId: 'session-before-restart', pending: 'the pending prompt\n' })
    } finally {
      await fixture.close()
    }
  })

  it('shows a taken session whose first turn the restart broke off as waiting with the mark, and keeps it (EKR-192)', async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, { account: 'global', model: null, effort: null })
      fixture.store.put({ ...fixture.store.get(id)!, pending: 'the pending prompt\n' })
      fixture.pasts.set(id, { sessionId: 'session-before-restart', transcript: null, recent: [] })
      const restarted = new ProjectChats(fixture.deps)
      await restarted.sweep()
      fixture.sessions.push(view(id, 'session-before-restart', { agent: 'codex', cutOff: true, lastActivityAt: null, cache: null }))
      fixture.tick(60 * 60_000)
      await restarted.sweep()
      expect(fixture.calls.filter(([name]) => name === 'stop')).toEqual([])
      expect(restarted.list(ABC)).toEqual([expect.objectContaining({ id, state: 'waiting', cutOff: true, sessionId: 'session-before-restart' })])
    } finally {
      await fixture.close()
    }
  })
})

describe('Continue of a first turn broken off before its message reached the session (EKR-200)', { timeout: 120_000 }, () => {
  const goOn = { text: CHAT_CUT_OFF_REPLY, files: [], goOn: true as const }
  const sentPrompts = (fixture: Awaited<ReturnType<typeof setup>>) => fixture.calls.filter(([name]) => name === 'send').map(([, , , start]) => (start as { prompt: string }).prompt)

  it('sends a renewed chat\'s first prompt, with the old one\'s turns, again into its session', async () => {
    const fixture = await setup()
    try {
      const old = await started(fixture)
      const next = await fixture.chats.renew(old, { text: 'Fix the header', files: [] }, { account: 'codex-work', model: 'gpt-5.5', effort: 'medium' })
      const first = (fixture.calls.find(([name]) => name === 'launch')![4] as { prompt: string }).prompt
      fixture.sessions.push(view(next.id, next.sessionId!, { agent: 'codex', cutOff: true, lastActivityAt: null }))
      await fixture.chats.sweep()
      expect(fixture.chats.list(ABC)).toEqual([expect.objectContaining({ id: next.id, state: 'waiting', cutOff: true, unsent: true })])
      fixture.calls.length = 0
      await fixture.chats.send(next.id, goOn)
      expect(sentPrompts(fixture)).toEqual([first])
      expect(fixture.store.get(next.id)).toMatchObject({ said: 'Fix the header', first: 'Fix the header' })
    } finally {
      await fixture.close()
    }
  })

  it('sends an ordinary chat\'s first message again, and the reply once the transcript holds the turn', async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, { account: 'global', model: 'opus', effort: 'high' })
      const card = await fixture.chats.send(id, { text: 'Why is the build slow?', files: [] })
      const cut = view(id, card.sessionId!, { cutOff: true, lastActivityAt: null })
      fixture.sessions.push(cut)
      await fixture.chats.send(id, goOn)
      expect(sentPrompts(fixture)).toEqual([expect.stringContaining('Why is the build slow?')])
      expect(sentPrompts(fixture)[0]).not.toContain(CHAT_CUT_OFF_REPLY)
      cut.feed = [{ at, kind: 'prompt', text: 'Why is the build slow?' }]
      await fixture.chats.sweep()
      expect(fixture.store.get(id)?.pending).toBeNull()
      expect(fixture.chats.list(ABC)[0]?.unsent).toBeUndefined()
      fixture.calls.length = 0
      await fixture.chats.send(id, goOn)
      expect(sentPrompts(fixture)).toEqual([expect.stringContaining(CHAT_CUT_OFF_REPLY)])
    } finally {
      await fixture.close()
    }
  })

  it('keeps the pending prompt of a session taken after a restart, and sends it on Continue', async () => {
    const fixture = await setup()
    try {
      const { id } = await fixture.chats.create(ABC, { account: 'global', model: null, effort: null })
      fixture.store.put({ ...fixture.store.get(id)!, pending: 'the pending prompt\n' })
      fixture.pasts.set(id, { sessionId: 'session-before-restart', transcript: null, recent: [] })
      const restarted = new ProjectChats(fixture.deps)
      await restarted.sweep()
      fixture.sessions.push(view(id, 'session-before-restart', { agent: 'codex', cutOff: true, lastActivityAt: null }))
      await restarted.send(id, goOn)
      expect(sentPrompts(fixture)).toEqual(['the pending prompt\n'])
    } finally {
      await fixture.close()
    }
  })
})
