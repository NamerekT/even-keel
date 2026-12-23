import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import { AccessBook } from './access/book.js'
import { InviteDesk } from './access/invites.js'
import { KeyTries } from './access/key-tries.js'
import type { Places } from './access/needs.js'
import { PageOrigins } from './access/origins.js'
import { PasskeyDesk } from './access/passkeys.js'
import { RateLimit } from './access/rate.js'
import type { Role } from './access/rights.js'
import { OPEN_CALLS } from './access/routes.js'
import type { DevicesView, InviteMade } from './access/view.js'
import { guardHosts, TOKEN_COOKIE } from './guard.js'
import { memoryDatabase } from './storage/memory.js'

const KEY = 'owner-key-0123456789abcdef'
const HOST = 'hub.example.com'

const open: (() => Promise<unknown>)[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((close) => close()))
})

/** Tasks of ABC are the project `a`'s, of XYZ `b`'s; the session 0a1b2c3d is of `a`. */
const places: Places = {
  task: async (key) => (key.startsWith('ABC-') ? ['a'] : key.startsWith('XYZ-') ? ['b'] : []),
  session: async (id) => (id === '0a1b2c3d' ? ['a'] : []),
  chat: async () => [],
  secret: async () => [],
  consent: async () => [],
}

async function hubOf() {
  const db = await memoryDatabase()
  const book = await AccessBook.load(db)
  const origins = await PageOrigins.load(db)
  const keyTries = new KeyTries({ log: () => {} })
  const invites = new InviteDesk(db, book, { log: () => {}, waitMs: 50 })
  const { calls, close, server } = await serverFixture({
    guard: () => ({ hosts: guardHosts('127.0.0.1', [HOST]), token: KEY, book, origins, keyTries }),
    access: { book, passkeys: new PasskeyDesk(db), invites, openRate: new RateLimit(OPEN_CALLS, 60_000), keyTries, origins, key: () => KEY },
    places,
  })
  open.push(close)
  const port = (server.address() as AddressInfo).port
  const send = (path: string, options: { body?: unknown; raw?: string; cookie?: string; host?: string; authorization?: string } = {}) =>
    new Promise<{ status: number; body: any }>((resolve, reject) => {
      const payload = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body))
      const host = options.host ?? HOST
      const headers: Record<string, string> = { host }
      if (options.cookie !== undefined) headers.cookie = options.cookie
      if (options.authorization !== undefined) headers.authorization = options.authorization
      if (payload !== undefined) Object.assign(headers, { 'content-type': 'application/json', origin: `https://${host}` })
      const req = request({ port, host: '127.0.0.1', path, method: payload === undefined ? 'GET' : 'POST', agent: false, headers }, (res) => {
        let text = ''
        res.setEncoding('utf8').on('data', (chunk) => (text += chunk)).on('end', () => {
          let body: unknown = text
          try {
            body = JSON.parse(text)
          } catch {
            // Not every answer is JSON.
          }
          resolve({ status: res.statusCode!, body })
        })
      })
      req.on('error', reject).end(payload)
    })
  /** A person of these roles, signed in on a device of theirs. */
  const signIn = async (roles: Record<string, Role>, device = 'Safari on iPhone') => {
    const person = await book.people.add('Jane Doe')
    for (const [project, role] of Object.entries(roles)) await book.people.setRole(person.id, project, role)
    const { token, secret } = await book.signIn({ person: person.id, device, address: '100.64.0.12', keyMark: null })
    return { person, token, cookie: `${TOKEN_COOKIE}=${secret}` }
  }
  const owner = async () => {
    const { token, secret } = await book.signIn({ device: 'Firefox on Linux', address: '100.64.0.9', keyMark: null })
    return { token, cookie: `${TOKEN_COOKIE}=${secret}` }
  }
  return { send, book, calls, signIn, owner }
}

const REFUSED = { status: 403, body: { notice: { code: 'auth.notAllowed' } } }
const OWNERS = { status: 403, body: { notice: { code: 'auth.ownerOnly' } } }

describe('the one check of rights on every API route (BTN-2299)', () => {
  it('a viewer reads the project and changes nothing', async () => {
    const { send, calls, signIn } = await hubOf()
    const { cookie } = await signIn({ a: 'viewer' })
    expect((await send('/api/sessions/0a1b2c3d', { cookie })).status).toBe(200)
    expect(await send('/api/chain/start', { cookie, body: { project: 'a' } })).toMatchObject(REFUSED)
    expect(await send('/api/chain/skip', { cookie, body: { project: 'a', task: 'ABC-1' } })).toMatchObject(REFUSED)
    expect(calls).toEqual([])
  })

  it('a participant works in the project but does not stop it, and does nothing in another', async () => {
    const { send, calls, signIn } = await hubOf()
    const { cookie } = await signIn({ a: 'participant' })
    expect((await send('/api/chain/start', { cookie, body: { project: 'a' } })).status).toBe(200)
    expect(calls).toEqual([['start', 'a']])
    calls.length = 0
    expect(await send('/api/chain/stop', { cookie, body: { project: 'a' } })).toMatchObject(REFUSED)
    expect(await send('/api/chain/start', { cookie, body: { project: 'b' } })).toMatchObject(REFUSED)
    expect(await send('/api/chain/start', { cookie, body: {} })).toMatchObject(REFUSED)
    expect(await send('/api/tasks/XYZ-1', { cookie })).toMatchObject(REFUSED)
    expect(await send('/api/sessions/ffffffff', { cookie })).toMatchObject(REFUSED)
    expect(calls).toEqual([])
  })

  it("a lead stops the project; the hub's accounts, settings and the state of every project stay the owner's", async () => {
    const { send, calls, signIn } = await hubOf()
    const { cookie } = await signIn({ a: 'lead', b: 'lead' })
    expect((await send('/api/chain/stop', { cookie, body: { project: 'a' } })).status).toBe(200)
    expect(calls).toEqual([['stop', 'a']])
    calls.length = 0
    for (const [path, body] of [
      ['/api/account/add', { agent: 'claude' }],
      ['/api/settings', { language: 'en' }],
      ['/api/updates/install', {}],
      ['/api/project/remove', { project: 'a' }],
      ['/api/state', undefined],
      ['/api/launches', undefined],
      ['/api/events', undefined],
    ] as const) expect(await send(path, { cookie, body }), path).toMatchObject(OWNERS)
    expect(calls).toEqual([])
  })

  it("an owner's device, the owner key and this machine do everything, with no role in any project", async () => {
    const { send, calls, owner } = await hubOf()
    const { cookie } = await owner()
    for (const who of [{ cookie }, { authorization: `Bearer ${KEY}` }, { host: 'localhost' }]) {
      calls.length = 0
      expect((await send('/api/chain/stop', { ...who, body: { project: 'a' } })).status).toBe(200)
      expect((await send('/api/account/add', { ...who, body: { agent: 'claude' } })).status).toBe(200)
      expect(calls).toEqual([['stop', 'a'], ['add', 'claude']])
      expect((await send('/api/state', who)).status).toBe(200)
    }
  })

  it('answers 404 to a route with no declared action, the owner too, and 401 to a visitor not signed in', async () => {
    const { send, owner } = await hubOf()
    const { cookie } = await owner()
    expect((await send('/api/chain/unheard-of', { cookie, body: { project: 'a' } })).status).toBe(404)
    expect((await send('/api/unheard-of', { cookie })).status).toBe(404)
    expect((await send('/api/chain/start', { body: { project: 'a' } })).status).toBe(401)
  })

  it('answers a body that is no JSON as a bad request, not as a refusal', async () => {
    const { send, signIn } = await hubOf()
    const { cookie } = await signIn({ a: 'lead' })
    expect((await send('/api/chain/stop', { cookie, raw: '{' })).status).toBe(400)
  })

  it('a role taken away stops the very next request', async () => {
    const { send, book, signIn } = await hubOf()
    const { person, cookie } = await signIn({ a: 'participant' })
    expect((await send('/api/chain/start', { cookie, body: { project: 'a' } })).status).toBe(200)
    await book.people.setRole(person.id, 'a', null)
    expect(await send('/api/chain/start', { cookie, body: { project: 'a' } })).toMatchObject(REFUSED)
    await book.people.remove(person.id)
    expect((await send('/api/chain/start', { cookie, body: { project: 'a' } })).status).toBe(401)
  })
})

describe("a person's own sign-in (BTN-2299)", () => {
  it('shows a member their devices only, and signs out nobody else', async () => {
    const { send, book, signIn, owner } = await hubOf()
    const member = await signIn({})
    const first = await owner()
    const view = (await send('/api/auth/devices', { cookie: member.cookie, body: {} })).body as DevicesView
    expect(view.devices.map((each) => each.id)).toEqual([member.token.id])
    await send('/api/auth/devices/revoke', { cookie: member.cookie, body: { id: first.token.id } })
    await send('/api/auth/devices/revoke-others', { cookie: member.cookie, body: {} })
    expect(book.devices(book.person).map((each) => each.id)).toEqual([first.token.id])
    expect(await send('/api/auth/sign-in/off', { cookie: member.cookie, body: {} })).toMatchObject(OWNERS)
  })

  it('an invitation a member made is theirs to see and decide: whoever it lets in acts as them', async () => {
    const { send, signIn, owner } = await hubOf()
    const member = await signIn({ a: 'viewer' })
    const first = await owner()
    const made = (await send('/api/auth/invites/create', { cookie: member.cookie, body: {} })).body as InviteMade
    expect(((await send('/api/auth/devices', { cookie: first.cookie, body: {} })).body as DevicesView).invites).toEqual([])
    await send('/api/auth/invite/open', { body: { link: made.secret } })
    expect(await send('/api/auth/invites/admit', { cookie: first.cookie, body: { id: made.id } })).toMatchObject({ status: 400, body: { notice: { code: 'auth.inviteGone' } } })
    expect((await send('/api/auth/invites/admit', { cookie: member.cookie, body: { id: made.id } })).status).toBe(200)
  })
})
