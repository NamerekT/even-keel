import { describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import { guard, guardHosts, guardToken, isLoopbackHost, pageHostOf, TOKEN_COOKIE, type GuardRequest, type GuardSettings } from './guard.js'

const TOKEN = 'f00dfeedcafe0123456789ab'

const local: GuardSettings = { hosts: guardHosts('127.0.0.1', []), token: null }
const open: GuardSettings = { hosts: guardHosts('0.0.0.0', ['pult.example.com']), token: TOKEN }
/** A proxy's name without the key: Host and Origin alone decide (BTN-1619 asks a sign-in of it once the key is set). */
const proxyNoKey: GuardSettings = { ...open, token: null }

const request = (fields: Partial<GuardRequest> = {}): GuardRequest => ({
  method: 'GET',
  url: '/',
  host: '127.0.0.1:4747',
  origin: undefined,
  contentType: undefined,
  cookie: undefined,
  authorization: undefined,
  remote: '127.0.0.1',
  local: '127.0.0.1',
  ...fields,
})

const fromNetwork = (fields: Partial<GuardRequest> = {}) =>
  request({ host: 'pult.example.com:4747', remote: '192.0.2.7', local: '192.0.2.1', ...fields })

describe('guardHosts', () => {
  it('always lets loopback names in, the configured host unless it is a wildcard, and the extra names', () => {
    expect([...guardHosts('0.0.0.0', ['Pult.Example.com', '[fd00::1]'])].sort()).toEqual(
      ['127.0.0.1', '::1', 'fd00::1', 'localhost', 'pult.example.com'].sort(),
    )
    expect(guardHosts('::', []).has('::')).toBe(false)
    expect(guardHosts('192.0.2.1', []).has('192.0.2.1')).toBe(true)
  })

  it('takes a name with a port or a whole address as the name alone, as a record kept before BTN-1980 may be', () => {
    const hosts = guardHosts('127.0.0.1', ['hub.example.ts.net:8444', 'https://Other.Example.com:8444/', '[fd00::1]:4747'])
    for (const name of ['hub.example.ts.net', 'other.example.com', 'fd00::1']) expect(hosts.has(name)).toBe(true)
    expect(guard({ hosts, token: null }, request({ host: 'hub.example.ts.net:8444' }))).toEqual({ kind: 'pass' })
  })
})

describe('pageHostOf', () => {
  it('reads a name, a name with a port and an address the way a person copies them', () => {
    expect(pageHostOf(' Hub.Example.com ')).toBe('hub.example.com')
    expect(pageHostOf('hub.example.com:8444')).toBe('hub.example.com')
    expect(pageHostOf('https://hub.example.com:8444/')).toBe('hub.example.com')
    expect(pageHostOf('https://hub.example.com:8444/invite#secret')).toBe('hub.example.com')
    expect(pageHostOf('[FD00::1]:4747')).toBe('fd00::1')
    expect(pageHostOf('fd00::1')).toBe('fd00::1')
    expect(pageHostOf('hub.example.com.')).toBe('hub.example.com')
  })

  it('refuses what is no name', () => {
    for (const value of ['', '  ', 'a b', 'user@hub.example.com', 'hub.example.com/path', 'https://', 'ftp://hub.example.com']) {
      expect(pageHostOf(value)).toBeUndefined()
    }
  })
})

describe('isLoopbackHost', () => {
  it('tells loopback hosts from the ones the network reaches', () => {
    for (const host of ['127.0.0.1', '127.1.2.3', 'localhost', '::1', '[::1]']) expect(isLoopbackHost(host)).toBe(true)
    for (const host of ['0.0.0.0', '::', '192.0.2.1', 'pult.example.com']) expect(isLoopbackHost(host)).toBe(false)
  })
})

describe('guardToken', () => {
  it('needs no token on a loopback host, takes one if given', () => {
    expect(guardToken({}, '127.0.0.1')).toBeNull()
    expect(guardToken({ EVEN_KEEL_TOKEN: TOKEN }, 'localhost')).toBe(TOKEN)
  })

  it('refuses to start on a network host without a token', () => {
    expect(() => guardToken({}, '0.0.0.0')).toThrow(/EVEN_KEEL_TOKEN/)
    expect(() => guardToken({ EVEN_KEEL_TOKEN: '  ' }, '192.0.2.1')).toThrow(/EVEN_KEEL_TOKEN/)
  })

  it('refuses a token that is short or would break the cookie', () => {
    expect(() => guardToken({ EVEN_KEEL_TOKEN: 'short' }, '0.0.0.0')).toThrow(/EVEN_KEEL_TOKEN/)
    expect(() => guardToken({ EVEN_KEEL_TOKEN: 'a;b=c d0123456789abcdef' }, '127.0.0.1')).toThrow(/EVEN_KEEL_TOKEN/)
  })
})

describe('guard: Host', () => {
  it('lets loopback names in with any port', () => {
    for (const host of ['localhost:4747', '127.0.0.1', '[::1]:4747', 'LOCALHOST:5173']) {
      expect(guard(local, request({ host }))).toEqual({ kind: 'pass' })
    }
  })

  it('refuses a foreign name even from loopback: that is DNS rebinding', () => {
    expect(guard(local, request({ host: 'evil.example.net:4747' }))).toMatchObject({ kind: 'refuse', status: 403 })
    expect(guard(local, request({ url: '/api/events', host: 'evil.example.net' }))).toMatchObject({ kind: 'refuse', status: 403 })
  })

  it('refuses a request without a Host or with one that is not a host', () => {
    expect(guard(local, request({ host: undefined }))).toMatchObject({ kind: 'refuse', status: 403 })
    expect(guard(local, request({ host: 'a/b@c' }))).toMatchObject({ kind: 'refuse', status: 403 })
  })

  it('names in the refusal the host to enter, without its port, and the field as the page labels it (BTN-1980)', () => {
    const verdict = guard(local, request({ host: 'Hub.Example.ts.net:8444' }))
    expect(verdict).toMatchObject({ kind: 'refuse', status: 403 })
    const reason = (verdict as { reason: string }).reason
    expect(reason).toContain('Hub.Example.ts.net:8444')
    expect(reason).toContain('add hub.example.ts.net under Settings → Sign-in and devices → Other names of the page')
    expect(reason).not.toContain('allowedHosts')
  })

  it('lets a name from allowedHosts in, as a proxy on the same machine sends it', () => {
    expect(guard(proxyNoKey, request({ host: 'pult.example.com' }))).toEqual({ kind: 'pass' })
  })
})

describe('guard: Origin', () => {
  it('lets a request without Origin in: hooks and curl send none', () => {
    expect(guard(local, request({ method: 'POST', url: '/api/chain/start', contentType: 'application/json' }))).toEqual({ kind: 'pass' })
  })

  it('lets the page itself in, whatever allowed name it was opened by', () => {
    expect(guard(local, request({ method: 'POST', host: 'localhost:4747', origin: 'http://localhost:4747' }))).toEqual({ kind: 'pass' })
    expect(guard(local, request({ method: 'POST', host: 'LOCALHOST:5173', origin: 'http://localhost:5173' }))).toEqual({ kind: 'pass' })
    expect(guard(local, request({ method: 'POST', host: '[::1]:4747', origin: 'http://[::1]:4747' }))).toEqual({ kind: 'pass' })
  })

  it('lets the page in through an HTTPS proxy that sends the name without a port', () => {
    expect(guard(proxyNoKey, request({ method: 'POST', host: 'pult.example.com', origin: 'https://pult.example.com' }))).toEqual({ kind: 'pass' })
    expect(guard(proxyNoKey, request({ method: 'POST', host: 'pult.example.com:443', origin: 'https://pult.example.com' }))).toEqual({ kind: 'pass' })
    expect(guard(proxyNoKey, request({ method: 'POST', host: 'pult.example.com:80', origin: 'http://pult.example.com' }))).toEqual({ kind: 'pass' })
  })

  it('refuses another site posting to the page', () => {
    expect(guard(local, request({ method: 'POST', origin: 'https://evil.example.net' }))).toMatchObject({ kind: 'refuse', status: 403 })
    expect(guard(local, request({ method: 'POST', origin: 'null' }))).toMatchObject({ kind: 'refuse', status: 403 })
  })

  it('refuses another port or scheme on an allowed name: another app there is another site (BTN-1080)', () => {
    const hosts: GuardSettings = { hosts: guardHosts('127.0.0.1', ['box.example.ts.net']), token: null }
    const post = (host: string, origin: string) => guard(hosts, request({ method: 'POST', url: '/api/chain/start', host, origin }))
    expect(post('localhost:4747', 'http://localhost:5173')).toMatchObject({ kind: 'refuse', status: 403 })
    expect(post('127.0.0.1:4747', 'http://localhost:4747')).toMatchObject({ kind: 'refuse', status: 403 })
    expect(post('box.example.ts.net', 'https://box.example.ts.net:8443')).toMatchObject({ kind: 'refuse', status: 403 })
    expect(post('box.example.ts.net', 'http://box.example.ts.net:4747')).toMatchObject({ kind: 'refuse', status: 403 })
    expect(post('box.example.ts.net:443', 'http://box.example.ts.net')).toMatchObject({ kind: 'refuse', status: 403 })
  })
})

describe('guard: Content-Type', () => {
  const post = (url: string, contentType: string | undefined) => guard(local, request({ method: 'POST', url, contentType }))

  it('takes a POST to the API only as JSON: another type is a request a foreign page sends without asking', () => {
    expect(post('/api/chain/start', 'application/json')).toEqual({ kind: 'pass' })
    expect(post('/api/chain/start?x=1', 'Application/JSON; charset=utf-8')).toEqual({ kind: 'pass' })
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', undefined]) {
      expect(post('/api/chain/start', type)).toMatchObject({ kind: 'refuse', status: 415 })
    }
  })

  it('asks for the token before the type', () => {
    expect(guard(open, fromNetwork({ method: 'POST', url: '/api/chain/start', contentType: 'text/plain' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(open, fromNetwork({ method: 'POST', url: '/api/chain/start', contentType: 'text/plain', authorization: `Bearer ${TOKEN}` }))).toMatchObject({
      kind: 'refuse',
      status: 415,
    })
  })

  it('takes the bytes of an attached file as any type, and leaves GET and the page alone', () => {
    expect(post('/api/builtin/attach?task=T-1&name=a.png', 'image/png')).toEqual({ kind: 'pass' })
    expect(post('/api/builtin/attach', undefined)).toEqual({ kind: 'pass' })
    expect(guard(local, request({ url: '/api/state' }))).toEqual({ kind: 'pass' })
    expect(post('/', 'text/plain')).toEqual({ kind: 'pass' })
  })

  it('lets the frame of a mirrored tab ask for a picture of its page, with no origin and no sign-in (BTN-2369)', () => {
    const asset = (request: Partial<GuardRequest>) => guard(open, fromNetwork({ url: '/api/tab/asset?k=key&u=x', origin: 'null', ...request }))
    expect(asset({})).toEqual({ kind: 'pass' })
    expect(asset({ method: 'POST' })).toMatchObject({ kind: 'refuse' })
    expect(asset({ url: '/api/tab/assets?k=key' })).toMatchObject({ kind: 'refuse' })
    expect(asset({ host: 'evil.example' })).toMatchObject({ kind: 'refuse', status: 403 })
  })

  it("lets the frame of a mirrored tab load our script with Firefox's Origin: null (BTN-2815)", () => {
    const script = (fields: Partial<GuardRequest>) => guard(local, request({ url: '/mirror-frame.js', origin: 'null', ...fields }))
    expect(script({})).toEqual({ kind: 'pass' })
    expect(script({ method: 'POST' })).toMatchObject({ kind: 'refuse', status: 403 })
    expect(script({ url: '/mirror-frame.js.map' })).toMatchObject({ kind: 'refuse', status: 403 })
    expect(script({ url: '/api/state' })).toMatchObject({ kind: 'refuse', status: 403 })
    expect(script({ origin: 'https://evil.example.net' })).toMatchObject({ kind: 'refuse', status: 403 })
    expect(script({ host: 'evil.example.net' })).toMatchObject({ kind: 'refuse', status: 403 })
    // Only the origin is waived: the network is asked for a sign-in as before.
    expect(guard(open, fromNetwork({ url: '/mirror-frame.js', origin: 'null' }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it("takes a tab's file only as the type a foreign page cannot send unasked", () => {
    expect(post('/api/tab/file?watch=w&name=a', 'application/octet-stream')).toEqual({ kind: 'pass' })
    for (const type of ['text/plain', 'image/png', undefined]) expect(post('/api/tab/file', type)).toMatchObject({ kind: 'refuse', status: 415 })
    expect(post('/api/tab/files', 'application/octet-stream')).toMatchObject({ kind: 'refuse', status: 415 })
    expect(post('/api/app/tab/frame?app=a', 'application/octet-stream')).toEqual({ kind: 'pass' })
    expect(post('/api/app/tab/frame?app=a', 'text/plain')).toMatchObject({ kind: 'refuse', status: 415 })
    expect(post('/api/app/tab?app=a', 'application/octet-stream')).toMatchObject({ kind: 'refuse', status: 415 })
  })
})

describe('guard: token', () => {
  const callback = '/api/profiles/oauth/callback'
  const oauthCookie = (expires = Date.now() + 600_000, token = TOKEN) =>
    `even-keel-oauth=${expires}.${createHmac('sha256', token).update(`oauth-callback:${expires}`).digest('base64url')}`

  it('accepts the separate callback cookie only on the exact GET callback', () => {
    const cookie = oauthCookie()
    expect(guard(open, fromNetwork({ url: `${callback}?code=code&state=state`, cookie }))).toEqual({ kind: 'pass' })
    for (const url of ['/', '/api/state', `${callback}/extra`, '/api/profiles/oauth/start']) {
      expect(guard(open, fromNetwork({ url, cookie }))).toMatchObject({ kind: 'refuse', status: 401 })
    }
    expect(guard(open, fromNetwork({ method: 'POST', url: callback, cookie }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(open, fromNetwork({ url: callback, authorization: `Bearer ${cookie.split('=')[1]}` }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('refuses an expired, forged or old-token callback cookie', () => {
    for (const cookie of [oauthCookie(Date.now() - 1), oauthCookie(Date.now() + 600_000, 'other-token-0123456789'), 'even-keel-oauth=forged', `even-keel-oauth=${TOKEN}`]) {
      expect(guard(open, fromNetwork({ url: callback, cookie }))).toMatchObject({ kind: 'refuse', status: 401 })
    }
  })

  it('checks Host and Origin before the callback cookie too', () => {
    const cookie = oauthCookie()
    expect(guard(open, fromNetwork({ url: callback, host: 'evil.example.net', cookie }))).toMatchObject({ kind: 'refuse', status: 403 })
    expect(guard(open, fromNetwork({ url: callback, origin: 'https://evil.example.net', cookie }))).toMatchObject({ kind: 'refuse', status: 403 })
  })

  it('does not ask a request from this machine to a loopback name for it, and asks one by another name (BTN-1619)', () => {
    expect(guard(open, request({ host: 'localhost:4747', remote: '::ffff:127.0.0.1' }))).toEqual({ kind: 'pass' })
    expect(guard(open, request({ host: 'pult.example.com', remote: '::ffff:127.0.0.1' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(open, request({ host: '192.0.2.1:4747', remote: '192.0.2.1', local: '192.0.2.1' }))).toMatchObject({ kind: 'refuse', status: 403 })
    expect(guard({ ...open, hosts: guardHosts('192.0.2.1', []) }, request({ host: '192.0.2.1:4747', remote: '::ffff:192.0.2.1', local: '::ffff:192.0.2.1' }))).toMatchObject({
      kind: 'refuse',
      status: 401,
    })
  })

  it('asks a request from the network for it', () => {
    expect(guard(open, fromNetwork())).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(open, fromNetwork({ cookie: `${TOKEN_COOKIE}=wrong-token-0123456789` }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard({ ...open, token: null }, fromNetwork())).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('takes it from the cookie or a bearer header', () => {
    expect(guard(open, fromNetwork({ cookie: `theme=dark; ${TOKEN_COOKIE}=${TOKEN}` }))).toEqual({ kind: 'pass' })
    expect(guard(open, fromNetwork({ method: 'POST', authorization: `Bearer ${TOKEN}` }))).toEqual({ kind: 'pass' })
  })

  it('turns ?token= into a cookie and drops it from the address', () => {
    expect(guard(open, fromNetwork({ url: `/stats?tab=week&token=${TOKEN}` }))).toEqual({
      kind: 'enter',
      location: '/stats?tab=week',
      cookie: `${TOKEN_COOKIE}=${TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`,
    })
    expect(guard(open, fromNetwork({ url: `/?token=${TOKEN}` }))).toMatchObject({ kind: 'enter', location: '/' })
  })

  it('marks the cookie Secure behind a proxy on this machine that says HTTPS, never on a header from elsewhere (BTN-1875)', () => {
    const viaProxy = request({ host: 'pult.example.com', url: `/?token=${TOKEN}`, forwardedProto: 'https' })
    expect(guard(open, viaProxy)).toMatchObject({ kind: 'enter', cookie: expect.stringMatching(/; Secure$/) })
    expect(guard(open, { ...viaProxy, forwardedProto: 'HTTPS, http' })).toMatchObject({ cookie: expect.stringMatching(/; Secure$/) })
    expect(guard(open, { ...viaProxy, forwardedProto: 'http' })).toMatchObject({ cookie: expect.not.stringContaining('Secure') })
    expect(guard(open, fromNetwork({ url: `/?token=${TOKEN}`, forwardedProto: 'https' }))).toMatchObject({ cookie: expect.not.stringContaining('Secure') })
  })

  it('refuses a wrong ?token= and takes none on a POST', () => {
    expect(guard(open, fromNetwork({ url: '/?token=wrong-token-0123456789' }))).toMatchObject({ kind: 'refuse', status: 401 })
    expect(guard(open, fromNetwork({ method: 'POST', url: `/api/chain/start?token=${TOKEN}` }))).toMatchObject({ kind: 'refuse', status: 401 })
  })

  it('checks Host and Origin before the token', () => {
    expect(guard(open, fromNetwork({ host: 'evil.example.net', cookie: `${TOKEN_COOKIE}=${TOKEN}` }))).toMatchObject({ status: 403 })
    expect(guard(open, fromNetwork({ method: 'POST', origin: 'https://evil.example.net', cookie: `${TOKEN_COOKIE}=${TOKEN}` }))).toMatchObject({
      status: 403,
    })
  })
})
