import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { guardHosts, TOKEN_COOKIE } from './guard.js'
import { guardedServer } from './server-guard.js'
import { oauthCallback, type ProfilesControl } from './profiles/routes.js'

const TOKEN = 'fake-token-0123456789abcdef'
const CALLBACK = '/api/profiles/oauth/callback'
const servers: Server[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))))
  vi.restoreAllMocks()
})

async function fixture() {
  const finish = vi.fn(async () => {})
  const handle = vi.fn<Parameters<typeof guardedServer>[1]>(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost')
    if (url.pathname === CALLBACK) return oauthCallback({ oauth: { finish } } as unknown as ProfilesControl, url.searchParams, res)
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
  })
  const server = guardedServer(() => ({ hosts: guardHosts('127.0.0.1', []), token: TOKEN }), handle)
  server.prependListener('request', req => Object.defineProperties(req.socket, {
    remoteAddress: { value: '192.0.2.10', configurable: true },
    localAddress: { value: '192.0.2.20', configurable: true },
  }))
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const send = (path: string, method = 'GET', headers: Record<string, string> = {}) => new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request({ port, host: '127.0.0.1', path, method, agent: false, headers }, res => {
      let body = ''
      res.setEncoding('utf8').on('data', chunk => { body += chunk }).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }))
    })
    req.on('error', reject).end()
  })
  return { send, handle, finish, port }
}

describe('guarded API', () => {
  it('protects the token form and access refusals before routing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send, handle } = await fixture()
    for (const [path, headers, status] of [
      ['/', {}, 401],
      ['/api/state', {}, 401],
      ['/', { host: 'evil.example.net' }, 403],
    ] as const) {
      const response = await send(path, 'GET', headers)
      expect(response.status).toBe(status)
      expect(response.headers['x-frame-options']).toBe('DENY')
      expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'")
      expect(response.headers['referrer-policy']).toBe('no-referrer')
      expect(response.headers['x-content-type-options']).toBe('nosniff')
      if (status === 401 && path === '/') expect(response.body).toContain('<form method="get">')
    }
    expect(handle).not.toHaveBeenCalled()
  })

  it('shows a browser a page for a name the page does not answer by, and curl the line (BTN-1980)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send } = await fixture()
    const host = 'Hub.Example.com:8444'
    const page = await send('/invite', 'GET', { host, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' })
    expect(page.status).toBe(403)
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(page.headers['content-disposition']).toBeUndefined()
    expect(page.body).toContain('<code>hub.example.com</code>')
    expect(page.body).toContain('Other names of the page')
    const evil = await send('/', 'GET', { host: 'a<b>.example.com', accept: 'text/html' })
    expect(evil.body).not.toContain('<b>')
    const line = await send('/invite', 'GET', { host })
    expect(line.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect((await send('/api/state', 'GET', { host, accept: 'text/html' })).headers['content-type']).toBe('text/plain; charset=utf-8')
  })

  it('keeps nosniff on entry redirects and unexpected errors', async () => {
    const { send, handle } = await fixture()
    const entered = await send(`/?token=${TOKEN}`)
    expect(entered.status).toBe(303)
    expect(entered.headers['x-content-type-options']).toBe('nosniff')
    handle.mockRejectedValueOnce(new Error('unavailable'))
    const failed = await send('/api/state', 'GET', { authorization: `Bearer ${TOKEN}` })
    expect(failed.status).toBe(500)
    expect(failed.headers['x-content-type-options']).toBe('nosniff')
  })

  it('takes a post from the page itself and refuses one from another port on the same name (BTN-1080)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send, handle, port } = await fixture()
    const post = (origin: string, type = 'application/json') =>
      send('/api/chain/start', 'POST', { cookie: `${TOKEN_COOKIE}=${TOKEN}`, origin, 'content-type': type })
    expect((await post(`http://127.0.0.1:${port}`)).status).toBe(200)
    expect((await post('http://127.0.0.1:5173')).status).toBe(403)
    expect((await post(`http://127.0.0.1:${port}`, 'text/plain')).status).toBe(415)
    expect(handle).toHaveBeenCalledTimes(1)
  })
})

describe('guarded OAuth callback', () => {
  it('issues a scoped Lax cookie on an authenticated start, including an existing Strict login', async () => {
    const { send } = await fixture()
    for (const headers of [{ cookie: `${TOKEN_COOKIE}=${TOKEN}` }, { authorization: `Bearer ${TOKEN}` }]) {
      const started = await send('/api/profiles/oauth/start', 'POST', { ...headers, 'content-type': 'application/json' })
      expect(started.status).toBe(200)
      const cookie = started.headers['set-cookie']?.[0]
      expect(cookie).toMatch(/^even-keel-oauth=\d+\.[\w-]+; Path=\/api\/profiles\/oauth\/callback; HttpOnly; SameSite=Lax; Max-Age=600$/)
      expect(cookie).not.toContain(TOKEN)
      expect((await send(`${CALLBACK}?state=state&code=code`, 'GET', { cookie: cookie!.split(';')[0]! })).status).toBe(200)
      expect(started.headers['cache-control']).toBe('no-store')
    }
  })

  it('does not issue the callback cookie on other requests or refusals', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send, handle } = await fixture()
    const refused = await send('/api/profiles/oauth/start', 'POST')
    expect(refused.status).toBe(401)
    expect(refused.headers['set-cookie']).toBeUndefined()
    expect(handle).not.toHaveBeenCalled()
    for (const [method, path] of [['GET', '/api/profiles/oauth/start'], ['POST', '/api/profiles/check']]) {
      expect((await send(path!, method, { cookie: `${TOKEN_COOKIE}=${TOKEN}`, 'content-type': 'application/json' })).headers['set-cookie']).toBeUndefined()
    }
  })

  it('does not issue the callback cookie to a start that is not JSON', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send, handle } = await fixture()
    const refused = await send('/api/profiles/oauth/start', 'POST', { cookie: `${TOKEN_COOKIE}=${TOKEN}`, 'content-type': 'text/plain' })
    expect(refused.status).toBe(415)
    expect(refused.headers['set-cookie']).toBeUndefined()
    expect(handle).not.toHaveBeenCalled()
  })

  it.each([{}, { host: 'evil.example.net' }, { origin: 'https://evil.example.net' }])('scrubs a refused callback without invoking OAuth (%j)', async headers => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send, finish, handle } = await fixture()
    const refused = await send(`${CALLBACK}?code=private-code&state=private-state&error_description=private-description`, 'GET', headers)
    expect([401, 403]).toContain(refused.status)
    expect(finish).not.toHaveBeenCalled()
    expect(handle).not.toHaveBeenCalled()
    expect(refused.headers['cache-control']).toBe('no-store')
    expect(refused.headers['referrer-policy']).toBe('no-referrer')
    expect(refused.body).toContain("history.replaceState(null, '', '/settings#trackers')")
    expect(refused.body).toContain('location.reload()')
    expect(refused.body).not.toContain('private-')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-')
  })

  it('scrubs the successful and failed OAuth responses with a same-origin navigation', async () => {
    const { send, finish } = await fixture()
    for (const fails of [false, true]) {
      if (fails) finish.mockRejectedValueOnce(new Error('private-reason'))
      const response = await send(`${CALLBACK}?state=state&code=private-code`, 'GET', { cookie: `${TOKEN_COOKIE}=${TOKEN}` })
      expect(response.status).toBe(200)
      expect(response.headers['content-type']).toContain('text/html')
      expect(response.headers['referrer-policy']).toBe('no-referrer')
      expect(response.headers['x-frame-options']).toBe('DENY')
      expect(response.headers['content-security-policy']).toContain("script-src 'sha256-")
      expect(response.headers['x-content-type-options']).toBe('nosniff')
      expect(response.body).toContain('location.reload()')
      expect(response.body).not.toContain('private-')
    }
    expect(finish).toHaveBeenCalledTimes(2)
  })
})
