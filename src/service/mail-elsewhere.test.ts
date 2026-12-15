import { rmSync } from 'node:fs'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { serverFixture } from '../../test/server.fixture.js'
import type { HookAnswer, HookRequest } from '../link/protocol.js'
import { HookReceiver } from '../machine/hook-receiver.js'
import { memoryMailbox } from '../sessions/mailbox.fixture.js'
import { takeMailReceipt } from '../sessions/mailHandouts.js'
import { mailFor, settleMail, type MailRelay } from '../sessions/mailRelay.js'
import { HubHooks } from './hub-hooks.js'

const SESSION = 'session'
const ROUTE = `/api/sessions/${SESSION}/mail`

/** What the link does with one request of the machine: the answer it brings back, `undefined` — none in time. */
type Link = (request: HookRequest, hub: (request: HookRequest) => Promise<HookAnswer>) => Promise<HookAnswer | undefined>

const isConfirmation = (request: HookRequest): boolean => (JSON.parse(request.body!) as { event?: unknown }).event === undefined

/** The hub's page with its mailbox, the hub's side of the hooks and a machine's receiver, with a link a test breaks. */
async function elsewhere() {
  let now = Date.parse('2026-12-14T21:55:00.000Z')
  const mailbox = memoryMailbox(() => new Date(now))
  const resumed: string[] = []
  let midTurn = true
  const relay: MailRelay = {
    mailbox, language: () => 'en', changed: () => {}, log: () => {}, now: () => new Date(now),
    live: () => ({ sessionId: SESSION, midTurn, asking: false }),
    resume: async (_task, _session, prompt) => resumed.push(prompt) > 0,
    closed: async () => false,
  }
  const { server, base, publicDir, close } = await serverFixture({
    mail: (id, event, ask) => (id === SESSION ? mailFor(relay, id, event, ask) : undefined),
    mailReceipt: (id, receipt) => {
      if (id !== SESSION) return false
      takeMailReceipt(relay, id, receipt)
      return true
    },
  })
  const hooks = new HubHooks({ origin: () => base, holder: () => 'm-a', log: () => {} })
  const through: Link = (request, hub) => hub(request)
  const link = { carry: through }
  const requests: HookRequest[] = []
  const receiver = new HookReceiver({
    forward: (request) => {
      requests.push(request)
      return link.carry(request, (each) => hooks.relay('m-a', each))
    },
    account: () => ({}),
    log: () => {},
    receiptRetryMs: 20,
  })
  const { port } = await receiver.start(0)
  onTestFinished(async () => {
    await receiver.close()
    server.closeAllConnections()
    await close()
    rmSync(publicDir, { recursive: true, force: true })
  })
  const hook = async (event: string, session = SESSION): Promise<{ status: number; body: Record<string, unknown> | null }> => {
    const response = await fetch(`http://127.0.0.1:${port}/api/sessions/${session}/mail`, { method: 'POST', body: JSON.stringify({ event }) })
    const text = await response.text()
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as Record<string, unknown>) }
  }
  return {
    mailbox, relay, resumed, link, through, requests, hook,
    fate: () => mailbox.of(SESSION)[0]?.fate,
    later: (seconds: number) => void (now += seconds * 1000),
    endTurn: () => void (midTurn = false),
  }
}

describe('the chat’s mail of a session on another machine (EKR-216)', { timeout: 30_000 }, () => {
  it('is delivered once the machine says its hook got it, and the hook sees nothing of that', async () => {
    const { mailbox, hook, link, fate } = await elsewhere()
    const { id } = mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    const confirming = Promise.withResolvers<void>()
    link.carry = async (request, hub) => {
      if (isConfirmation(request)) await confirming.promise
      return hub(request)
    }
    const { body } = await hook('PreToolUse')
    expect(body).toEqual({ message: expect.stringContaining(`<even-keel-message id="${id}">`) })
    expect(fate()).toBe('waiting')
    confirming.resolve()
    await vi.waitFor(() => expect(fate()).toBe('delivered'))
    expect(mailbox.of(SESSION)[0]?.event).toBe('PreToolUse')
    expect((await hook('PostToolUse')).body).toEqual({ message: null })
  })

  it('comes with the next hook, once, when the hub’s answer was too late for the first', async () => {
    const { mailbox, hook, link, through, fate } = await elsewhere()
    mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    link.carry = async (request, hub) => {
      if (!isConfirmation(request)) await hub(request)
      return undefined
    }
    expect((await hook('PreToolUse')).status).toBe(503)
    expect(fate()).toBe('waiting')
    link.carry = through
    expect((await hook('PostToolUse')).body).toEqual({ message: expect.stringContaining('Keep the old format.') })
    await vi.waitFor(() => expect(fate()).toBe('delivered'))
    expect((await hook('Stop')).body).toEqual({ message: null })
  })

  it('is not given to a request the machine gave up on before the hub got to it', async () => {
    const { mailbox, hook, link, through, fate } = await elsewhere()
    mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    let late: () => Promise<HookAnswer> = async () => ({ status: 0, body: '' })
    link.carry = async (request, hub) => {
      if (!isConfirmation(request)) late = () => hub(request)
      return undefined
    }
    expect((await hook('PreToolUse')).status).toBe(503)
    link.carry = async (request, hub) => (isConfirmation(request) ? hub(request) : undefined)
    await vi.waitFor(async () => expect(JSON.parse((await late()).body)).toEqual({ message: null }))
    link.carry = through
    expect((await hook('PostToolUse')).body).toEqual({ message: expect.stringContaining('Keep the old format.') })
    await vi.waitFor(() => expect(fate()).toBe('delivered'))
  })

  it('is not given twice when the confirmation is lost: the next hook brings it again', async () => {
    const { mailbox, relay, resumed, hook, link, fate, later, endTurn } = await elsewhere()
    mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    link.carry = async (request, hub) => (isConfirmation(request) ? undefined : hub(request))
    expect((await hook('PreToolUse')).body).toEqual({ message: expect.stringContaining('Keep the old format.') })
    expect(fate()).toBe('waiting')
    // The end of the turn does not resume the session with it either.
    later(11)
    endTurn()
    await settleMail(relay)
    expect(resumed).toEqual([])
    expect((await hook('PostToolUse')).body).toEqual({ message: null })
    expect(fate()).toBe('delivered')
  })

  it('confirms by itself when no other hook comes', async () => {
    const { mailbox, hook, link, through, fate, requests } = await elsewhere()
    mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    link.carry = async (request, hub) => (isConfirmation(request) ? undefined : hub(request))
    await hook('Stop')
    await vi.waitFor(() => expect(requests.filter(isConfirmation).length).toBeGreaterThan(1))
    expect(fate()).toBe('waiting')
    link.carry = through
    await vi.waitFor(() => expect(fate()).toBe('delivered'))
  })

  it('waits again when the machine never says what became of it', async () => {
    const { mailbox, relay, resumed, later, endTurn } = await elsewhere()
    mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    const given = await mailFor(relay, SESSION, 'PreToolUse', 'ask-1')
    given!.finish(true)
    endTurn()
    later(30)
    await settleMail(relay)
    expect(resumed).toEqual([])
    later(31)
    await settleMail(relay)
    expect(resumed).toHaveLength(1)
  })

  it('asks no confirmation for a session Even Keel did not start', async () => {
    const { hook, requests } = await elsewhere()
    expect((await hook('PreToolUse', 'by-hand')).status).toBe(404)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(requests.map((request) => request.path)).toEqual(['/api/sessions/by-hand/mail'])
  })

  it('keeps the route of the confirmation the mail’s own', async () => {
    const { mailbox, hook, requests } = await elsewhere()
    mailbox.post('ABC-1', SESSION, 'Keep the old format.', [])
    await hook('PreToolUse')
    await vi.waitFor(() => expect(requests.filter(isConfirmation)).toHaveLength(1))
    expect(requests.every((request) => request.path === ROUTE && request.method === 'POST')).toBe(true)
  })
})
