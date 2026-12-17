import { request, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeAuthenticator } from './access/authenticator.fixture.js'
import { AccessBook } from './access/book.js'
import { InviteDesk } from './access/invites.js'
import { PageOrigins } from './access/origins.js'
import { PasskeyDesk } from './access/passkeys.js'
import { ADDRESS_KEY_TRIES, HUB_KEY_TRIES, KeyTries } from './access/key-tries.js'
import { RateLimit } from './access/rate.js'
import { OPEN_CALLS, INVITE_COOKIE } from './access/routes.js'
import { issueToken, revokeToken } from './access/store.js'
import type { DevicesView, InviteMade } from './access/view.js'
import { EventHub } from './events.js'
import { guardHosts, TOKEN_COOKIE } from './guard.js'
import { createEvenKeelServer, type ServerDeps } from './server.js'
import { memoryDatabase } from './storage/memory.js'

const KEY = 'owner-key-0123456789abcdef'
const HOST = 'hub.example.com'
const ORIGIN = `https://${HOST}`
const OTHER_HOST = 'hub.example.ts.net'
const AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

interface Answer {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

/** A hub behind a proxy on this machine: every request comes from loopback by the proxy's name. */
async function hubOf(
  key: string | null = KEY,
  extra: { getState?: () => unknown; getTray?: () => unknown; hookHost?: string; listen?: string; inbox?: ServerDeps['inbox'] } = {},
) {
  const listen = extra.listen ?? '127.0.0.1'
  const db = await memoryDatabase()
  const hub = new EventHub()
  const book = await AccessBook.load(db, { revoked: (ids) => hub.closeTagged(ids) })
  const invites = new InviteDesk(db, book, { log: () => {}, waitMs: 50, changed: () => hub.broadcast('devices', { changedAt: Date.now() }) })
  const origins = await PageOrigins.load(db)
  const keyTries = new KeyTries({ log: () => {} })
  const access = { book, passkeys: new PasskeyDesk(db, book.person), invites, openRate: new RateLimit(OPEN_CALLS, 60_000), keyTries, origins, key: () => key }
  const deps = {
    hub,
    getState: extra.getState ?? (() => ({ fake: true })),
    getTray: extra.getTray,
    inbox: extra.inbox,
    guard: () => ({ hosts: guardHosts(listen, [HOST, OTHER_HOST]), token: key, book, origins, keyTries, hookHost: extra.hookHost }),
    access,
  }
  const server = createEvenKeelServer(deps as unknown as ServerDeps)
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, listen, resolve))
  const port = (server.address() as AddressInfo).port
  const send = (path: string, options: { method?: string; cookie?: string; body?: unknown; host?: string; from?: string; agent?: string; origin?: string; proto?: string; authorization?: string } = {}) =>
    new Promise<Answer>((resolve, reject) => {
      const headers: Record<string, string> = { host: options.host ?? HOST, 'user-agent': options.agent ?? AGENT, 'x-forwarded-for': options.from ?? '100.64.0.9' }
      if (options.cookie !== undefined) headers.cookie = options.cookie
      if (options.authorization !== undefined) headers.authorization = options.authorization
      if (options.proto !== undefined) headers['x-forwarded-proto'] = options.proto
      if (options.body !== undefined) Object.assign(headers, { 'content-type': 'application/json', origin: options.origin ?? (options.host === undefined ? ORIGIN : `https://${options.host}`) })
      const req = request({ port, host: listen, path, method: options.method ?? (options.body === undefined ? 'GET' : 'POST'), agent: false, headers }, (res) => {
        let body = ''
        res.setEncoding('utf8').on('data', (chunk) => (body += chunk)).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }))
      })
      req.on('error', reject).end(options.body === undefined ? undefined : JSON.stringify(options.body))
    })
  return { send, book, origins, port, db }
}

/** An `X-Forwarded-For` an appending proxy passes on: a different forged first entry each call, the same hop it saw last. */
const forged = (count: number) => `203.0.113.${count % 250}, 198.51.100.20`

function cookieOf(answer: Answer): string {
  const line = [answer.headers['set-cookie'] ?? []].flat().find((each) => each.startsWith(`${TOKEN_COOKIE}=`))
  expect(line).toMatch(/HttpOnly; SameSite=Strict/)
  return line!.split(';')[0]!
}

describe('the sign-in through a proxy on this machine', () => {
  it('asks a request by the proxy name to sign in, lets a loopback name through', async () => {
    const { send } = await hubOf()
    expect((await send('/api/state')).status).toBe(401)
    expect(JSON.parse((await send('/api/auth/state')).body)).toEqual({ signedIn: false, keySet: true, passkeyHere: false, device: null, takesInvite: true })
    expect((await send('/api/state', { host: '127.0.0.1' })).status).toBe(200)
  })

  it('signs in with the owner key: the device cookie lets it in and the device is listed', async () => {
    const { send } = await hubOf()
    expect(JSON.parse((await send('/api/auth/key', { body: { key: 'not-the-key-0123456789' } })).body).notice.code).toBe('auth.wrongKey')
    const cookie = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    expect(cookie).not.toContain(KEY)
    expect((await send('/api/state', { cookie })).status).toBe(200)
    const view = JSON.parse((await send('/api/auth/devices', { cookie, body: {} })).body) as DevicesView
    expect(view.devices).toMatchObject([{ device: 'Safari on iPhone', seenFrom: '100.64.0.9', byKey: true }])
    expect(view.current).toBe(view.devices[0]!.id)
    expect(view.signedOutIdle).toEqual([])
  })

  it('tells a browser already in so without the database, whose connection may be lost (BTN-2161)', async () => {
    const { send, db } = await hubOf()
    const cookie = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const query = vi.spyOn(db, 'query').mockReturnValue(new Promise(() => {}))
    expect(JSON.parse((await send('/api/auth/state', { cookie })).body)).toMatchObject({ signedIn: true, device: 'Safari on iPhone' })
    expect(JSON.parse((await send('/api/auth/state', { host: '127.0.0.1' })).body)).toMatchObject({ signedIn: true, device: null })
    query.mockRestore()
  })

  it('lists a device signed out after the idle limit apart from the live ones, never one signed out by hand (BTN-1891)', async () => {
    const { send, book, db } = await hubOf()
    const cookie = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const idle = await issueToken(db, { person: book.person, rights: 'owner', device: 'Edge on Windows', now: new Date(Date.now() - 1000) })
    const byHand = await issueToken(db, { person: book.person, rights: 'owner', device: 'Firefox on Linux' })
    await revokeToken(db, idle.token.id, new Date(), 'idle')
    await revokeToken(db, byHand.token.id)
    const view = JSON.parse((await send('/api/auth/devices', { cookie, body: {} })).body) as DevicesView
    expect(view.devices.map((each) => each.device)).toEqual(['Safari on iPhone'])
    expect(view.signedOutIdle).toMatchObject([{ id: idle.token.id, device: 'Edge on Windows', seenAt: idle.token.createdAt, seenFrom: null }])
  })

  it('adds a passkey after the key and then signs in with it alone', async () => {
    const { send } = await hubOf()
    const cookie = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const authenticator = new FakeAuthenticator()
    const creation = JSON.parse((await send('/api/auth/passkey/register/options', { cookie, body: {} })).body)
    expect(creation.rp.id).toBe(HOST)
    expect((await send('/api/auth/passkey/register', { cookie, body: { response: authenticator.create(creation, ORIGIN) } })).status).toBe(200)
    expect(JSON.parse((await send('/api/auth/state')).body).passkeyHere).toBe(true)
    expect(JSON.parse((await send('/api/auth/state', { host: 'localhost' })).body).passkeyHere).toBe(false)

    const request = JSON.parse((await send('/api/auth/passkey/options', { body: {} })).body)
    const signedIn = await send('/api/auth/passkey', { body: { response: authenticator.get(request, ORIGIN) } })
    expect(signedIn.status).toBe(200)
    const passkeyCookie = cookieOf(signedIn)
    const view = JSON.parse((await send('/api/auth/devices', { cookie: passkeyCookie, body: {} })).body) as DevicesView
    expect(view.passkeys).toMatchObject([{ host: HOST, name: 'Safari on iPhone' }])
    expect(view.devices.map((each) => [each.byKey, each.passkeyHost])).toEqual([
      [false, HOST],
      [true, null],
    ])
  })

  it('answers the key form 429 with the wait past the limit of wrong keys, from that address only (BTN-1853)', async () => {
    const { send } = await hubOf()
    for (let i = 0; i < ADDRESS_KEY_TRIES; i++) expect((await send('/api/auth/key', { body: { key: 'not-the-key-0123456789' } })).status).toBe(400)
    const slowed = await send('/api/auth/key', { body: { key: KEY } })
    expect(slowed.status).toBe(429)
    expect(slowed.headers['retry-after']).toBe('900')
    expect(JSON.parse(slowed.body).notice).toEqual({ code: 'auth.keySlowDown', params: { minutes: 15 } })
    expect((await send('/api/auth/key', { body: { key: KEY }, from: '100.64.0.10' })).status).toBe(200)
  })

  it('a passkey and a device signed in already go on once the hub as a whole ran out of key tries', async () => {
    const { send } = await hubOf()
    const cookie = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const authenticator = new FakeAuthenticator()
    const creation = JSON.parse((await send('/api/auth/passkey/register/options', { cookie, body: {} })).body)
    await send('/api/auth/passkey/register', { cookie, body: { response: authenticator.create(creation, ORIGIN) } })
    for (let i = 0; i < HUB_KEY_TRIES; i++) await send(i % 2 === 0 ? '/api/auth/key' : '/?token=not-the-key-0123456789', { body: i % 2 === 0 ? { key: 'not-the-key-0123456789' } : undefined, from: `198.51.100.${i}` })
    expect((await send('/api/auth/key', { body: { key: KEY }, from: '203.0.113.1' })).status).toBe(429)
    expect((await send(`/?token=${KEY}`, { from: '203.0.113.1' })).status).toBe(429)

    expect((await send('/api/state', { cookie })).status).toBe(200)
    const request = JSON.parse((await send('/api/auth/passkey/options', { body: {} })).body)
    expect((await send('/api/auth/passkey', { body: { response: authenticator.get(request, ORIGIN) } })).status).toBe(200)
  })

  it('refuses the passkey routes that add one before a sign-in', async () => {
    const { send } = await hubOf()
    const answer = await send('/api/auth/passkey/register/options', { body: {} })
    expect(answer.status).toBe(401)
    expect(JSON.parse(answer.body).notice.code).toBe('auth.signInFirst')
  })

  it('closes the event stream of a device signed out, and its cookie no longer lets it in', async () => {
    const { send, book, port } = await hubOf()
    const phone = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const laptop = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const ended = new Promise<string>((resolve, reject) => {
      const req = request({ port, host: '127.0.0.1', path: '/api/events', agent: false, headers: { host: HOST, cookie: phone } }, (res) => {
        let frames = ''
        res.setEncoding('utf8').on('data', (chunk) => {
          frames += chunk
          if (frames.includes('event: state')) void send('/api/auth/devices/revoke-others', { cookie: laptop, body: {} })
        })
        res.on('end', () => resolve(frames))
      })
      req.on('error', reject).end()
    })
    expect(await ended).toContain('event: state')
    expect(book.devices()).toHaveLength(1)
    expect((await send('/api/state', { cookie: phone })).status).toBe(401)
    expect((await send('/api/state', { cookie: laptop })).status).toBe(200)
  })

  it('turns an old link with the key into a device sign-in and drops the key from the address', async () => {
    const { send } = await hubOf()
    const answer = await send(`/settings?tab=page&token=${KEY}`)
    expect(answer.status).toBe(303)
    expect(answer.headers.location).toBe('/settings?tab=page')
    expect((await send('/api/state', { cookie: cookieOf(answer) })).status).toBe(200)
  })

  it('signs out this device', async () => {
    const { send } = await hubOf()
    const cookie = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const out = await send('/api/auth/sign-out', { cookie, body: {} })
    expect([out.headers['set-cookie']].flat()[0]).toMatch(/Max-Age=0/)
    expect((await send('/api/state', { cookie })).status).toBe(401)
  })

  it('marks the device cookie Secure when the page came over HTTPS, not by a plain http address (BTN-1875)', async () => {
    const { send } = await hubOf()
    const lineOf = (answer: Answer) => [answer.headers['set-cookie'] ?? []].flat().find((each) => each.startsWith(`${TOKEN_COOKIE}=`))!
    const secure = await send('/api/auth/key', { body: { key: KEY } })
    expect(lineOf(secure)).toMatch(/; Secure$/)
    const plain = await send('/api/auth/key', { body: { key: KEY }, origin: `http://${HOST}` })
    expect(lineOf(plain)).not.toContain('Secure')
    expect(lineOf(await send('/api/auth/sign-out', { cookie: cookieOf(secure), body: {} }))).toMatch(/Max-Age=0; Secure$/)
    expect(lineOf(await send(`/?token=${KEY}`, { proto: 'https' }))).toMatch(/; Secure$/)
    expect(lineOf(await send(`/?token=${KEY}`))).not.toContain('Secure')
  })
})

describe('an invitation of a new device through the routes (BTN-1655)', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'
  const claimCookieOf = (answer: Answer) => {
    const line = [answer.headers['set-cookie'] ?? []].flat().find((each) => each.startsWith(`${INVITE_COOKIE}=`))
    expect(line).toMatch(/Path=\/api\/auth\/invite\/; HttpOnly; SameSite=Strict/)
    return line!.split(';')[0]!
  }

  it('lets the new device in after "Let in": its claim cookie collects a device token of its own', async () => {
    const { send } = await hubOf()
    const owner = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    expect((await send('/api/auth/invites/create', { body: {} })).status).toBe(401)
    const made = JSON.parse((await send('/api/auth/invites/create', { cookie: owner, body: {} })).body) as InviteMade
    const opened = await send('/api/auth/invite/open', { body: { link: made.secret }, agent: ANDROID, from: '100.64.0.12' })
    expect(JSON.parse(opened.body)).toEqual({ state: 'waiting', digits: expect.stringMatching(/^\d\d$/), expiresAt: made.expiresAt })
    const claim = claimCookieOf(opened)
    const view = JSON.parse((await send('/api/auth/devices', { cookie: owner, body: {} })).body) as DevicesView
    expect(view.invites).toMatchObject([{ id: made.id, opened: { device: 'Chrome on Android', from: '100.64.0.12', digits: JSON.parse(opened.body).digits } }])
    expect(JSON.parse((await send('/api/auth/invite/wait', { cookie: claim, body: {} })).body)).toMatchObject({ state: 'waiting' })
    expect((await send('/api/auth/invites/admit', { cookie: owner, body: { id: made.id } })).status).toBe(200)
    // The link alone, with no claim, gets nothing.
    const stranger = await send('/api/auth/invite/wait', { body: {} })
    expect(JSON.parse(stranger.body)).toEqual({ state: 'gone' })
    expect(stranger.headers['set-cookie']).toBeUndefined()
    const admitted = await send('/api/auth/invite/wait', { cookie: claim, body: {} })
    expect(JSON.parse(admitted.body)).toEqual({ state: 'admitted', device: 'Chrome on Android' })
    const device = cookieOf(admitted)
    expect((await send('/api/state', { cookie: device })).status).toBe(200)
    const after = JSON.parse((await send('/api/auth/devices', { cookie: owner, body: {} })).body) as DevicesView
    expect(after.devices.map((each) => [each.device, each.byInvite])).toEqual([
      ['Chrome on Android', true],
      ['Safari on iPhone', false],
    ])
    expect(after.invites).toEqual([])
  })

  it('signs the new device in by its claim again when the answer with its token was lost, until the token is used (BTN-1664)', async () => {
    const { send } = await hubOf()
    const owner = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const made = JSON.parse((await send('/api/auth/invites/create', { cookie: owner, body: {} })).body) as InviteMade
    const claim = claimCookieOf(await send('/api/auth/invite/open', { body: { link: made.secret }, agent: ANDROID, from: '100.64.0.12' }))
    await send('/api/auth/invites/admit', { cookie: owner, body: { id: made.id } })
    const lost = cookieOf(await send('/api/auth/invite/wait', { cookie: claim, body: {} }))
    const again = await send('/api/auth/invite/wait', { cookie: claim, body: {} })
    expect(JSON.parse(again.body)).toEqual({ state: 'admitted', device: 'Chrome on Android' })
    const device = cookieOf(again)
    expect((await send('/api/state', { cookie: lost })).status).toBe(401)
    expect((await send('/api/state', { cookie: device })).status).toBe(200)
    // Presented now: the claim gives nothing more.
    const late = await send('/api/auth/invite/wait', { cookie: claim, body: {} })
    expect(JSON.parse(late.body)).toEqual({ state: 'gone' })
    expect(late.headers['set-cookie']).toBeUndefined()
    const view = JSON.parse((await send('/api/auth/devices', { cookie: owner, body: {} })).body) as DevicesView
    expect(view.devices.map((each) => each.device)).toEqual(['Chrome on Android', 'Safari on iPhone'])
  })

  it('answers a wrong link "gone", as an expired one, and a link another browser opened first "used"', async () => {
    const { send } = await hubOf()
    const owner = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const made = JSON.parse((await send('/api/auth/invites/create', { cookie: owner, body: {} })).body) as InviteMade
    expect(JSON.parse((await send('/api/auth/invite/open', { body: { link: 'no-such-link' } })).body)).toEqual({ state: 'gone' })
    expect(JSON.parse((await send('/api/auth/invite/open', { body: {} })).body)).toEqual({ state: 'gone' })
    await send('/api/auth/invite/open', { body: { link: made.secret } })
    expect(JSON.parse((await send('/api/auth/invite/open', { body: { link: made.secret }, from: '198.51.100.20' })).body)).toEqual({ state: 'used' })
  })

  it('refuses an address past the rate limit of the open routes, and only that address', async () => {
    const { send } = await hubOf()
    for (let count = 0; count < OPEN_CALLS; count++) expect((await send('/api/auth/invite/open', { body: { link: 'guess' }, from: '198.51.100.20' })).status).toBe(200)
    const refused = await send('/api/auth/invite/open', { body: { link: 'guess' }, from: '198.51.100.20' })
    expect(refused.status).toBe(429)
    expect(JSON.parse(refused.body).notice.code).toBe('auth.inviteSlowDown')
    expect((await send('/api/auth/invite/wait', { body: {}, from: '198.51.100.20' })).status).toBe(429)
    expect((await send('/api/auth/invite/open', { body: { link: 'guess' }, from: '198.51.100.21' })).status).toBe(200)
  })

  it('counts the open routes by the hop the proxy saw: a forged first X-Forwarded-For opens no fresh window (BTN-1874)', async () => {
    const { send } = await hubOf()
    for (let count = 0; count < OPEN_CALLS; count++) expect((await send('/api/auth/invite/open', { body: { link: 'guess' }, from: forged(count) })).status).toBe(200)
    expect((await send('/api/auth/invite/open', { body: { link: 'guess' }, from: forged(OPEN_CALLS) })).status).toBe(429)
  })

  it('answers passkey options 429 past the rate limit, by the hop the proxy saw and apart from the invitation routes (BTN-1874)', async () => {
    const { send } = await hubOf()
    for (let count = 0; count < OPEN_CALLS; count++) expect((await send('/api/auth/passkey/options', { body: {}, from: forged(count) })).status).toBe(200)
    const refused = await send('/api/auth/passkey/options', { body: {}, from: forged(OPEN_CALLS) })
    expect(refused.status).toBe(429)
    expect(JSON.parse(refused.body).notice.code).toBe('auth.passkeySlowDown')
    expect((await send('/api/auth/invite/open', { body: { link: 'guess' }, from: '198.51.100.20' })).status).toBe(200)
    expect((await send('/api/auth/passkey/options', { body: {}, from: '198.51.100.21' })).status).toBe(200)
  })
})

describe('a hub without the owner key: the first device let in turns the sign-in on (BTN-1656)', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36'
  const claimOf = (answer: Answer) => [answer.headers['set-cookie'] ?? []].flat().find((each) => each.startsWith(`${INVITE_COOKIE}=`))!.split(';')[0]!

  async function letIn(send: Awaited<ReturnType<typeof hubOf>>['send'], decider?: string) {
    const made = JSON.parse((await send('/api/auth/invites/create', { cookie: decider, body: {} })).body) as InviteMade
    const claim = claimOf(await send('/api/auth/invite/open', { body: { link: made.secret }, agent: ANDROID, from: '100.64.0.12' }))
    const admit = await send('/api/auth/invites/admit', { cookie: decider, body: { id: made.id } })
    expect(admit.status).toBe(200)
    const joined = cookieOf(await send('/api/auth/invite/wait', { cookie: claim, body: {} }))
    return { admit, joined }
  }

  it('asks the proxy name for a sign-in once a device was let in; the browser that let it in is signed in too', async () => {
    const { send, book } = await hubOf(null)
    expect((await send('/api/state')).status).toBe(200)
    const before = JSON.parse((await send('/api/auth/devices', { body: {} })).body) as DevicesView
    expect(before).toMatchObject({ keySet: false, signInOn: false })
    const { admit, joined } = await letIn(send)
    const decider = cookieOf(admit)
    expect((await send('/api/state')).status).toBe(401)
    expect((await send('/api/state', { cookie: decider })).status).toBe(200)
    expect((await send('/api/state', { cookie: joined })).status).toBe(200)
    expect((await send('/api/state', { host: 'localhost' })).status).toBe(200)
    expect(JSON.parse((await send('/api/auth/devices', { cookie: joined, body: {} })).body)).toMatchObject({ keySet: false, signInOn: true })
    expect(book.devices().map((each) => each.device)).toEqual(['Chrome on Android', 'Safari on iPhone'])
  })

  it('stays on when every other device signs out, and turning it off signs every device out and opens the proxy name again', async () => {
    const { send, book } = await hubOf(null)
    const { admit, joined } = await letIn(send)
    expect(JSON.parse((await send('/api/auth/devices/revoke-others', { cookie: joined, body: {} })).body)).toEqual({ revoked: 1 })
    expect((await send('/api/state', { cookie: cookieOf(admit) })).status).toBe(401)
    expect((await send('/api/state')).status).toBe(401)
    const off = await send('/api/auth/sign-in/off', { cookie: joined, body: {} })
    expect(off.status).toBe(200)
    expect(book.devices()).toEqual([])
    expect((await send('/api/state')).status).toBe(200)
  })

  it('a browser let in by the proxy name without being asked takes the first invitation; one with its token or a loopback name does not (BTN-1667)', async () => {
    const { send, book } = await hubOf(null)
    const stateOf = async (options: { cookie?: string; host?: string } = {}) => JSON.parse((await send('/api/auth/state', options)).body)
    expect(await stateOf()).toMatchObject({ signedIn: true, device: null, takesInvite: true })
    expect(await stateOf({ host: 'localhost' })).toMatchObject({ signedIn: true, takesInvite: false })
    // The phone by the same proxy name opens the link the browser on this machine made.
    const made = JSON.parse((await send('/api/auth/invites/create', { body: {} })).body) as InviteMade
    const opened = await send('/api/auth/invite/open', { body: { link: made.secret }, agent: ANDROID, from: '100.64.0.12' })
    expect(JSON.parse(opened.body)).toMatchObject({ state: 'waiting' })
    const decider = cookieOf(await send('/api/auth/invites/admit', { body: { id: made.id } }))
    const joined = cookieOf(await send('/api/auth/invite/wait', { cookie: claimOf(opened), body: {} }))
    expect(book.signInOn()).toBe(true)
    expect(await stateOf({ cookie: joined })).toMatchObject({ signedIn: true, device: 'Chrome on Android', takesInvite: false })
    expect(await stateOf({ cookie: decider })).toMatchObject({ signedIn: true, takesInvite: false })
    expect(await stateOf()).toMatchObject({ signedIn: false, takesInvite: true })
  })

  it('a browser on a loopback name lets a device in without getting a token itself', async () => {
    const { send, book } = await hubOf(null)
    const made = JSON.parse((await send('/api/auth/invites/create', { host: 'localhost', body: {} })).body) as InviteMade
    await send('/api/auth/invite/open', { body: { link: made.secret }, agent: ANDROID })
    const admit = await send('/api/auth/invites/admit', { host: 'localhost', body: { id: made.id } })
    expect(admit.headers['set-cookie']).toBeUndefined()
    expect(book.devices()).toEqual([])
    expect((await send('/api/state')).status).toBe(401)
  })

  it('with the key set, the sign-in cannot be turned off', async () => {
    const { send } = await hubOf()
    const owner = cookieOf(await send('/api/auth/key', { body: { key: KEY } }))
    const off = await send('/api/auth/sign-in/off', { cookie: owner, body: {} })
    expect(off.status).toBe(400)
    expect(JSON.parse(off.body).notice.code).toBe('auth.signInKeepsKey')
  })
})

describe("an older update process's /api/state by the address EVEN_KEEL_HOST names (EKR-167)", () => {
  const state = {
    startedAt: '2026-12-04T10:00:00.000Z',
    updates: { current: '0.4.1', latest: null },
    chain: { active: [{ project: 'p1', current: null, paused: false, error: null }] },
    projects: ['p1'],
    config: { secret: 'never-in-the-probe' },
  }

  it('gets the probe alone; the rest of the API and the name of a proxy still ask for a sign-in', async () => {
    const { send } = await hubOf(KEY, { getState: () => state, hookHost: OTHER_HOST })
    const probe = await send('/api/state', { host: `${OTHER_HOST}:4747` })
    expect(probe.status).toBe(200)
    expect(JSON.parse(probe.body)).toEqual({
      startedAt: '2026-12-04T10:00:00.000Z',
      updates: { current: '0.4.1' },
      chain: { active: [{ project: 'p1', paused: false, current: null }] },
    })
    expect((await send('/api/launches', { host: OTHER_HOST })).status).toBe(401)
    expect((await send('/api/state')).status).toBe(401)
  })

  it('gets the whole state with the owner key, as the update process of this version sends it', async () => {
    const { send } = await hubOf(KEY, { getState: () => state, hookHost: OTHER_HOST })
    const answer = await send('/api/state', { host: OTHER_HOST, authorization: `Bearer ${KEY}` })
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.body)).toEqual(state)
  })
})

describe("the Windows tray's /api/tray by the address EVEN_KEEL_HOST names (EKR-177)", () => {
  it('answers it without a sign-in; by the name of a proxy it still asks for one', async () => {
    const tray = { language: 'en', asking: 1, paused: 0 }
    const { send } = await hubOf(KEY, { hookHost: OTHER_HOST, getTray: () => tray })
    const answer = await send('/api/tray', { host: `${OTHER_HOST}:4747` })
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.body)).toEqual(tray)
    expect((await send('/api/tray')).status).toBe(401)
  })
})

/** An address of this machine beyond loopback, as a hub with EVEN_KEEL_HOST on a tailnet or LAN address listens on. */
const outside = Object.values(networkInterfaces())
  .flat()
  .find((each) => each !== undefined && !each.internal && each.family === 'IPv4')?.address

describe('the inbox socket on a hub listening on a non-loopback address (EKR-197)', () => {
  it.skipIf(outside === undefined)("takes a hook's POST /inbox by that address from this machine", async () => {
    const registered: string[] = []
    const inbox = (session: string, socket: string, token: string) => (registered.push(`${session} ${socket} ${token}`), true)
    const { send } = await hubOf(KEY, { listen: outside, hookHost: outside, inbox })
    const answer = await send('/api/sessions/abc/inbox', { host: `${outside}:4747`, body: { socket: 'pipe-1', token: 'secret-1' } })
    expect(answer.status).toBe(204)
    expect(registered).toEqual(['abc pipe-1 secret-1'])
  })
})

describe('the outside addresses an invitation made by localhost links to (BTN-1661)', () => {
  it('notes the Origin of a request let in by an outside name, never of a loopback name or a request the guard stopped', async () => {
    const { send, origins } = await hubOf()
    await send('/api/auth/key', { body: { key: 'not-the-key-0123456789' } })
    await send('/api/auth/devices', { body: {} })
    expect(origins.list()).toEqual([])
    const cookie = cookieOf(await send('/api/auth/key', { host: OTHER_HOST, body: { key: KEY } }))
    expect(origins.list()).toEqual([])
    await send('/api/auth/devices', { host: OTHER_HOST, cookie, body: {} })
    await send('/api/auth/devices', { host: 'localhost', body: {} })
    await send('/api/auth/devices', { host: '127.0.0.1', body: {} })
    expect(origins.list().map((each) => each.origin)).toEqual([`https://${OTHER_HOST}`])
  })

  it('gives the invitation the addresses, the last one first, and remembers a typed one', async () => {
    const { send, origins } = await hubOf(null)
    origins.seen(ORIGIN)
    await new Promise((resolve) => setTimeout(resolve, 5))
    origins.seen(`https://${OTHER_HOST}`)
    const made = JSON.parse((await send('/api/auth/invites/create', { host: 'localhost', body: {} })).body) as InviteMade
    expect(made.origins.map((each) => each.origin)).toEqual([`https://${OTHER_HOST}`, ORIGIN])

    const typed = await send('/api/auth/invites/origin', { host: 'localhost', body: { origin: 'phone-way.example.net:8443' } })
    expect(JSON.parse(typed.body)).toMatchObject({ origin: 'https://phone-way.example.net:8443', origins: [{ origin: 'https://phone-way.example.net:8443' }, {}, {}] })
    const local = await send('/api/auth/invites/origin', { host: 'localhost', body: { origin: 'http://localhost:4747' } })
    expect([local.status, JSON.parse(local.body).notice.code]).toEqual([400, 'auth.inviteOriginLocal'])
  })
})
