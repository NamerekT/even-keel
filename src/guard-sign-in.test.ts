import { describe, expect, it } from 'vitest'
import { ADDRESS_KEY_TRIES, HUB_KEY_TRIES, KEY_TRIES_MS, KeyTries } from './access/key-tries.js'
import { ownerRights } from './access/rights.js'
import type { AccessToken } from './access/store.js'
import { guard, guardHosts, hookHostOf, TOKEN_COOKIE, type DeviceBook, type GuardRequest, type GuardSettings } from './guard.js'

const KEY = 'f00dfeedcafe0123456789ab'
const SECRET = 'device-secret-0123456789abcdefghijklmnopqrstu'
const REVOKED = 'revoked-secret-0123456789abcdefghijklmnopqrst'

const device: AccessToken = {
  id: 't1',
  person: 'p1',
  device: 'Firefox on Linux',
  createdAt: '2026-11-24T08:00:00.000Z',
  seenAt: null,
  seenFrom: null,
  revokedAt: null,
  keyMark: null,
}

const book: DeviceBook = {
  person: 'p1',
  rightsOf: (token) => ownerRights(token.person),
  find: (secret) => (secret === SECRET ? device : undefined),
  seen: () => {},
  signIn: async () => ({ token: device, secret: SECRET }),
  signInOn: () => false,
}

const proxied: GuardSettings = { hosts: guardHosts('127.0.0.1', ['hub.example.com']), token: KEY, book }

const request = (fields: Partial<GuardRequest> = {}): GuardRequest => ({
  method: 'GET',
  url: '/api/state',
  host: 'hub.example.com',
  origin: undefined,
  contentType: undefined,
  cookie: undefined,
  authorization: undefined,
  remote: '127.0.0.1',
  local: '127.0.0.1',
  ...fields,
})

describe('guard: signing in (BTN-1619)', () => {
  it('asks a request by a name of allowedHosts for a sign-in even from loopback, when the key is set', () => {
    expect(guard(proxied, request())).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(proxied, request({ method: 'POST', url: '/api/chain/start', contentType: 'application/json' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('lets a request to localhost or 127.0.0.1 from this machine in without one', () => {
    for (const host of ['localhost:4747', '127.0.0.1:4747', '[::1]:4747']) expect(guard(proxied, request({ host }))).toEqual({ kind: 'pass' })
  })

  it("asks a proxy's name for a sign-in on the hook routes too (BTN-1872)", () => {
    const mail = { method: 'POST', url: '/api/sessions/abc/mail', contentType: 'application/json' }
    expect(guard(proxied, request({ ...mail, host: 'hub.example.com:443' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(proxied, request({ url: '/api/sessions/abc/checkpoint' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(proxied, request({ url: '/api/projects/BTN/calibration' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(proxied, request({ ...mail, host: '127.0.0.1:4747' }))).toEqual({ kind: 'pass' })
  })

  it('lets the hooks in by the address EVEN_KEEL_HOST names, from this machine only', () => {
    const bound: GuardSettings = { ...proxied, hosts: guardHosts('100.64.0.1', ['hub.example.com']), hookHost: hookHostOf('100.64.0.1') }
    const hook = (fields: Partial<GuardRequest>) => request({ url: '/api/sessions/abc/checkpoint', host: '100.64.0.1:4747', remote: '100.64.0.1', local: '100.64.0.1', ...fields })
    expect(guard(bound, hook({}))).toEqual({ kind: 'pass' })
    expect(guard(bound, hook({ method: 'POST', url: '/api/sessions/abc/permission', contentType: 'application/json' }))).toEqual({ kind: 'pass' })
    expect(guard(bound, hook({ remote: '100.64.0.7' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, hook({ url: '/api/launches' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, hook({ host: 'hub.example.com' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it("lets a hook's POST /inbox in by the address EVEN_KEEL_HOST names, from this machine only (EKR-197)", () => {
    const bound: GuardSettings = { ...proxied, hosts: guardHosts('100.64.0.1', ['hub.example.com']), hookHost: hookHostOf('100.64.0.1') }
    const inbox = (fields: Partial<GuardRequest>) =>
      request({ method: 'POST', url: '/api/sessions/abc/inbox', contentType: 'application/json', host: '100.64.0.1:4747', remote: '100.64.0.1', local: '100.64.0.1', ...fields })
    expect(guard(bound, inbox({}))).toEqual({ kind: 'pass' })
    expect(guard(bound, inbox({ remote: '100.64.0.7' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, inbox({ host: 'hub.example.com' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, inbox({ method: 'GET', contentType: undefined }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it("lets the tray's GET /api/tray in by the address EVEN_KEEL_HOST names, from this machine only (EKR-177)", () => {
    const bound: GuardSettings = { ...proxied, hosts: guardHosts('100.64.0.1', ['hub.example.com']), hookHost: hookHostOf('100.64.0.1') }
    const tray = (fields: Partial<GuardRequest>) => request({ url: '/api/tray', host: '100.64.0.1:4747', remote: '100.64.0.1', local: '100.64.0.1', ...fields })
    expect(guard(bound, tray({}))).toEqual({ kind: 'pass' })
    expect(guard(bound, tray({ url: '/api/tray?x=1' }))).toEqual({ kind: 'pass' })
    expect(guard(bound, tray({ method: 'POST', contentType: 'application/json' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, tray({ remote: '100.64.0.7' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, tray({ host: 'hub.example.com' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it("gives an update process's GET /api/state by the address EVEN_KEEL_HOST names only the probe (EKR-167)", () => {
    const bound: GuardSettings = { ...proxied, hosts: guardHosts('100.64.0.1', ['hub.example.com']), hookHost: hookHostOf('100.64.0.1') }
    const probe = (fields: Partial<GuardRequest>) => request({ host: '100.64.0.1:4747', remote: '100.64.0.1', local: '100.64.0.1', ...fields })
    expect(guard(bound, probe({}))).toEqual({ kind: 'probe' })
    expect(guard(bound, probe({ url: '/api/state?x=1' }))).toEqual({ kind: 'probe' })
    expect(guard(bound, probe({ authorization: `Bearer ${KEY}` }))).toEqual({ kind: 'pass' })
    expect(guard(bound, probe({ method: 'POST', contentType: 'application/json' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, probe({ remote: '100.64.0.7' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(bound, probe({ host: 'hub.example.com' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('counts no wrong key of a probe: a stale EVEN_KEEL_TOKEN of the update process', () => {
    const tries = new KeyTries()
    const bound: GuardSettings = { ...proxied, hosts: guardHosts('100.64.0.1', []), hookHost: hookHostOf('100.64.0.1'), keyTries: tries }
    const stale = request({ host: '100.64.0.1:4747', remote: '100.64.0.1', local: '100.64.0.1', authorization: 'Bearer stale-key-0123456789abcdef' })
    for (let i = 0; i < 2 * HUB_KEY_TRIES; i++) expect(guard(bound, stale)).toEqual({ kind: 'probe' })
    expect(tries.wait('100.64.0.1')).toBe(0)
  })

  it('takes no hook address from a wildcard EVEN_KEEL_HOST: the sessions ask 127.0.0.1 then', () => {
    expect(hookHostOf('0.0.0.0')).toBeUndefined()
    expect(hookHostOf('::')).toBeUndefined()
    expect(hookHostOf('[fd7a::1]')).toBe('fd7a::1')
  })

  it('takes a device token from the cookie or a bearer header, the owner key only as a bearer', () => {
    expect(guard(proxied, request({ cookie: `theme=dark; ${TOKEN_COOKIE}=${SECRET}` }))).toEqual({ kind: 'pass', device })
    expect(guard(proxied, request({ authorization: `Bearer ${SECRET}` }))).toEqual({ kind: 'pass', device })
    expect(guard(proxied, request({ authorization: `Bearer ${KEY}` }))).toEqual({ kind: 'pass' })
    // A cookie of the key itself was the sign-in before device tokens: the page asks for the key once.
    expect(guard(proxied, request({ cookie: `${TOKEN_COOKIE}=${KEY}` }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('refuses a revoked token', () => {
    expect(guard(proxied, request({ cookie: `${TOKEN_COOKIE}=${REVOKED}` }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(proxied, request({ remote: '192.0.2.7', local: '192.0.2.1', cookie: `${TOKEN_COOKIE}=${REVOKED}` }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('lets the page files and the sign-in routes in without a sign-in, as a visit', () => {
    expect(guard(proxied, request({ url: '/' }))).toEqual({ kind: 'visit' })
    expect(guard(proxied, request({ url: '/assets/index.js' }))).toEqual({ kind: 'visit' })
    expect(guard(proxied, request({ method: 'POST', url: '/api/auth/key', contentType: 'application/json' }))).toEqual({ kind: 'visit' })
    expect(guard(proxied, request({ method: 'POST', url: '/api/auth/key', contentType: 'text/plain' }))).toMatchObject({ kind: 'refuse', status: 415 })
    expect(guard(proxied, request({ method: 'POST', url: '/' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('turns an old link with ?token= into a sign-in with the key and drops it from the address', () => {
    expect(guard(proxied, request({ url: `/stats?tab=week&token=${KEY}` }))).toEqual({ kind: 'signIn', location: '/stats?tab=week' })
    expect(guard(proxied, request({ url: '/?token=wrong-token-0123456789' }))).toEqual({ kind: 'visit' })
  })

  it('without the key lets this machine in by any allowed name, as before', () => {
    const open: GuardSettings = { ...proxied, token: null }
    expect(guard(open, request())).toEqual({ kind: 'pass' })
    expect(guard(open, request({ remote: '192.0.2.7', local: '192.0.2.1' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })
})

describe('guard: the sign-in an invitation turned on, without the key (BTN-1656)', () => {
  const invited: GuardSettings = { ...proxied, token: null, book: { ...book, signInOn: () => true } }

  it('asks a proxy name for a sign-in as with the key, the hooks too; loopback names still pass', () => {
    expect(guard(invited, request())).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(invited, request({ url: '/' }))).toEqual({ kind: 'visit' })
    expect(guard(invited, request({ method: 'POST', url: '/api/auth/invite/open', contentType: 'application/json' }))).toEqual({ kind: 'visit' })
    expect(guard(invited, request({ host: 'localhost:4747' }))).toEqual({ kind: 'pass' })
    expect(guard(invited, request({ url: '/api/sessions/abc/checkpoint' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(invited, request({ url: '/api/sessions/abc/checkpoint', host: 'localhost:4747' }))).toEqual({ kind: 'pass' })
  })

  it('lets a device token in, and no key of any kind', () => {
    expect(guard(invited, request({ cookie: `${TOKEN_COOKIE}=${SECRET}` }))).toEqual({ kind: 'pass', device })
    expect(guard(invited, request({ authorization: `Bearer ${KEY}` }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(invited, request({ url: `/?token=${KEY}` }))).toEqual({ kind: 'visit' })
  })

  it('off, or with no book, leaves the hub as before: this machine passes by any name', () => {
    expect(guard({ ...invited, book: { ...book, signInOn: () => false } }, request())).toEqual({ kind: 'pass' })
    expect(guard({ ...invited, book: undefined }, request())).toEqual({ kind: 'pass' })
  })
})

describe('guard: the limit of wrong owner keys (BTN-1853)', () => {
  const limited = () => {
    const clock = { now: 1_000_000 }
    const settings: GuardSettings = { ...proxied, keyTries: new KeyTries({ now: () => clock.now, log: () => {} }) }
    return { settings, clock }
  }
  const from = (address: string, fields: Partial<GuardRequest>) => request({ forwardedFor: address, ...fields })

  for (const [entry, wrong, right] of [
    ['a bearer', { authorization: 'Bearer wrong-key-0123456789' }, { authorization: `Bearer ${KEY}` }],
    ['?token=', { url: '/?token=wrong-key-0123456789' }, { url: `/?token=${KEY}` }],
  ] as const) {
    it(`answers 429 to ${entry} past the limit, the right key too, and takes the right key once the window ends`, () => {
      const { settings, clock } = limited()
      for (let i = 0; i < ADDRESS_KEY_TRIES; i++) expect(guard(settings, from('100.64.0.9', wrong)).kind).not.toBe('slowed')
      expect(guard(settings, from('100.64.0.9', wrong))).toEqual({ kind: 'slowed', waitMs: KEY_TRIES_MS })
      expect(guard(settings, from('100.64.0.9', right))).toMatchObject({ kind: 'slowed' })
      clock.now += KEY_TRIES_MS
      expect(guard(settings, from('100.64.0.9', right)).kind).toMatch(/^(pass|signIn)$/)
    })
  }

  it('counts by the hop the proxy saw: a forged X-Forwarded-For in front of it gives no fresh window', () => {
    const { settings } = limited()
    for (let i = 0; i < ADDRESS_KEY_TRIES; i++) guard(settings, from(`198.51.100.${i}, 100.64.0.9`, { authorization: 'Bearer wrong-key-0123456789' }))
    expect(guard(settings, from('203.0.113.5, 100.64.0.9', { authorization: `Bearer ${KEY}` }))).toMatchObject({ kind: 'slowed' })
    expect(guard(settings, from('100.64.0.10', { authorization: `Bearer ${KEY}` }))).toEqual({ kind: 'pass' })
  })

  it('stops every address once the hub as a whole had its limit', () => {
    const { settings } = limited()
    for (let i = 0; i < HUB_KEY_TRIES; i++) guard(settings, from(`198.51.100.${i}`, { authorization: 'Bearer wrong-key-0123456789' }))
    expect(guard(settings, from('100.64.0.200', { authorization: `Bearer ${KEY}` }))).toMatchObject({ kind: 'slowed' })
  })

  it('lets a signed-in device in past the limit, and counts neither a device token nor a request without a key', () => {
    const { settings } = limited()
    for (let i = 0; i < 2 * HUB_KEY_TRIES; i++) {
      guard(settings, request({ cookie: `${TOKEN_COOKIE}=${REVOKED}` }))
      guard(settings, request({ url: '/' }))
    }
    expect(guard(settings, request({ authorization: `Bearer ${KEY}` }))).toEqual({ kind: 'pass' })
    for (let i = 0; i < HUB_KEY_TRIES; i++) guard(settings, request({ authorization: 'Bearer wrong-key-0123456789' }))
    expect(guard(settings, request({ cookie: `${TOKEN_COOKIE}=${SECRET}` }))).toEqual({ kind: 'pass', device })
    expect(guard(settings, request({ authorization: `Bearer ${SECRET}` }))).toEqual({ kind: 'pass', device })
    expect(guard(settings, request({ url: '/' }))).toEqual({ kind: 'visit' })
  })

  it('counts the blocked service\'s key cookie as an offered key', () => {
    const { settings } = limited()
    const blocked: GuardSettings = { ...settings, book: undefined }
    for (let i = 0; i < ADDRESS_KEY_TRIES; i++) guard(blocked, request({ cookie: `${TOKEN_COOKIE}=wrong-key-0123456789` }))
    expect(guard(blocked, request({ cookie: `${TOKEN_COOKIE}=${KEY}` }))).toMatchObject({ kind: 'slowed' })
  })
})
