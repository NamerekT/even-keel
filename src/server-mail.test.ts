import { once } from 'node:events'
import { rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { describe, expect, it, onTestFinished } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import { Mailbox } from './sessions/mailbox.js'
import { mailFor, settleMail, type MailRelay } from './sessions/mailRelay.js'
import { Writes } from './storage/database.js'
import { memoryDatabase } from './storage/memory.js'

async function fixture() {
  const db = await memoryDatabase()
  const writes = new Writes(() => {})
  const now = () => new Date('2026-10-28T10:00:00Z')
  const mailbox = await Mailbox.open(db, writes, now)
  onTestFinished(() => writes.settled())
  const relay: MailRelay = {
    mailbox, now, language: () => 'en', changed: () => {}, log: () => {},
    live: () => ({ sessionId: 'session', midTurn: true, asking: false }),
    resume: async () => { throw new Error('mail was already reserved by a hook') },
    closed: async () => false,
  }
  mailbox.post('ABC-1', 'session', 'Read the attached picture.', ['C:/repo/.temp/inbox/picture.png'])
  const { server, base, publicDir, close } = await serverFixture({ mail: (id, event) => mailFor(relay, id, event) })
  onTestFinished(async () => {
    server.closeAllConnections()
    await close()
    rmSync(publicDir, { recursive: true, force: true })
  })
  const post = (signal?: AbortSignal) => fetch(`${base}/api/sessions/session/mail`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'PostToolUse' }), signal,
  })
  const blocked = Promise.withResolvers<{ response: ServerResponse; release: () => void }>()
  server.prependOnceListener('request', (_request, response) => {
    const end = response.end
    response.end = function (...args: Parameters<typeof end>) {
      blocked.resolve({ response, release: () => { Reflect.apply(end, response, args) } })
      return response
    } as typeof end
  })
  const reopened = async () => {
    await writes.settled()
    return Mailbox.open(db, writes, now)
  }
  return { post, mailbox, relay, blocked: blocked.promise, reopened }
}

describe('the service\'s own note in the mailbox hook\'s answer (BTN-932)', { timeout: 30_000 }, () => {
  it('rides next to the mail for a chain session, and is not even asked for any other', async () => {
    const asked: string[] = []
    const { server, base, publicDir, close } = await serverFixture({
      mailContext: (id, event) => {
        asked.push(`${id} ${event}`)
        return event === 'Stop' ? null : 'Add a status line.'
      },
    })
    onTestFinished(async () => {
      server.closeAllConnections()
      await close()
      rmSync(publicDir, { recursive: true, force: true })
    })
    const post = (id: string, event: string) => fetch(`${base}/api/sessions/${id}/mail`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event }) })
    expect(await (await post('chain-session', 'PostToolUse')).json()).toEqual({ message: 'mail on PostToolUse', context: 'Add a status line.' })
    expect(await (await post('chain-session', 'PreToolUse')).json()).toEqual({ message: null, context: 'Add a status line.' })
    expect(await (await post('chain-session', 'Stop')).json()).toEqual({ message: null })
    expect((await post('by-hand', 'PostToolUse')).status).toBe(404)
    expect(asked).toEqual(['chain-session PostToolUse', 'chain-session PreToolUse', 'chain-session Stop'])
  })

  it('hands the note the tool the hook names, and no tool when it names none or a bad one (BTN-2059)', async () => {
    const asked: Array<string | null> = []
    const { server, base, publicDir, close } = await serverFixture({
      mailContext: (_id, _event, tool) => {
        asked.push(tool)
        return null
      },
    })
    onTestFinished(async () => {
      server.closeAllConnections()
      await close()
      rmSync(publicDir, { recursive: true, force: true })
    })
    const post = (body: object) => fetch(`${base}/api/sessions/chain-session/mail`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await post({ event: 'PostToolUse', tool: 'PushNotification' })
    await post({ event: 'PostToolUse' })
    await post({ event: 'PostToolUse', tool: 3 })
    expect(asked).toEqual(['PushNotification', null, null])
  })

  it('hands the note whether the call failed (BTN-2204)', async () => {
    const asked: boolean[] = []
    const { server, base, publicDir, close } = await serverFixture({
      mailContext: (_id, _event, _tool, failed) => {
        asked.push(failed)
        return null
      },
    })
    onTestFinished(async () => {
      server.closeAllConnections()
      await close()
      rmSync(publicDir, { recursive: true, force: true })
    })
    const post = (body: object) => fetch(`${base}/api/sessions/chain-session/mail`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await post({ event: 'PostToolUse', tool: 'SendUserFile', failed: true })
    await post({ event: 'PostToolUse', tool: 'SendUserFile' })
    expect(asked).toEqual([true, false])
  })

  // BTN-1506: after a restart the service forgot the inbox until the session's next start.
  it('asks a chain session for its inbox while none is known for it', async () => {
    const known = new Set<string>()
    const { server, base, publicDir, close } = await serverFixture({ inboxWanted: (id) => !known.has(id) })
    onTestFinished(async () => {
      server.closeAllConnections()
      await close()
      rmSync(publicDir, { recursive: true, force: true })
    })
    const post = (id: string) => fetch(`${base}/api/sessions/${id}/mail`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'PreToolUse' }) })
    expect(await (await post('chain-session')).json()).toEqual({ message: null, inbox: true })
    known.add('chain-session')
    expect(await (await post('chain-session')).json()).toEqual({ message: null })
    expect((await post('by-hand')).status).toBe(404)
  })
})

describe('mail delivery over HTTP', { timeout: 30_000 }, () => {
  it('keeps mail waiting until the response finishes, then persists delivery', async () => {
    const { post, mailbox, relay, blocked, reopened } = await fixture()
    const result = post()
    void result.catch(() => {})
    const { response, release } = await blocked
    expect(mailbox.of('session')[0]).toMatchObject({ fate: 'waiting', event: null, settledAt: null })
    expect((await reopened()).of('session')[0]?.fate).toBe('waiting')
    expect(await (await post()).json()).toEqual({ message: null })
    relay.live = () => ({ sessionId: 'session', midTurn: false, asking: false })
    relay.now = () => new Date('2026-10-28T10:00:11Z')
    await settleMail(relay)
    const finished = once(response, 'finish')
    release()
    await finished
    expect(await (await result).json()).toMatchObject({ message: expect.stringContaining('picture.png') })
    expect(mailbox.of('session')[0]).toMatchObject({ fate: 'delivered', event: 'PostToolUse' })
    expect((await reopened()).of('session')[0]?.fate).toBe('delivered')
    expect(await (await post()).json()).toEqual({ message: null })
  })

  it('releases mail when the client aborts before the response, and delivers it on the next hook', async () => {
    const { post, mailbox, blocked, reopened } = await fixture()
    const controller = new AbortController()
    const result = post(controller.signal).catch((error: unknown) => error)
    const { response, release } = await blocked
    const closed = once(response, 'close')
    controller.abort()
    await result
    await closed
    release()
    expect(mailbox.of('session')[0]).toMatchObject({ fate: 'waiting', event: null, settledAt: null })
    expect(mailbox.waiting()).toHaveLength(1)
    expect((await reopened()).waiting()).toHaveLength(1)
    expect(await (await post()).json()).toMatchObject({ message: expect.stringContaining('picture.png') })
    expect(mailbox.of('session')[0]).toMatchObject({ fate: 'delivered', event: 'PostToolUse' })
  })
})
