import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { deviceNameOf } from './access/device-name.js'
import { NOBODY, ownerRights } from './access/rights.js'
import { keyMarkOf } from './access/store.js'
import { addressOf, deviceCookie, forwardedOf, guard, hostnameOf, hostRefusalPage, isOAuthCallback,oauthCallbackCookie, requestOverHttps, tokenForm, type GuardSettings, type Visitor } from './guard.js'
import { oauthCallbackPage } from './profiles/oauth-response.js'
import { securePage } from './server-security.js'

const MAX_REPORTED = 100

export type GuardedHandler = (request: IncomingMessage, response: ServerResponse, visitor: Visitor) => Promise<void>

export function guardedServer(settings: () => GuardSettings, handle: GuardedHandler): Server {
  const reported = new Set<string>()
  return createServer((request, response) => {
    response.setHeader('x-content-type-options', 'nosniff')
    const current = settings()
    const callback = isOAuthCallback({ method: request.method ?? 'GET', url: request.url ?? '/' })
    const socket = { remote: request.socket.remoteAddress, local: request.socket.localAddress }
    const forwarded = forwardedOf(request.headers['x-forwarded-for'])
    const verdict = guard(current, {
      method: request.method ?? 'GET',
      url: request.url ?? '/',
      host: request.headers.host,
      origin: request.headers.origin,
      contentType: request.headers['content-type'],
      cookie: request.headers.cookie,
      authorization: request.headers.authorization,
      ...socket,
      forwardedFor: forwarded,
      forwardedProto: forwardedOf(request.headers['x-forwarded-proto']),
    })
    const address = addressOf(socket, forwarded)
    if (verdict.kind === 'slowed') {
      securePage(response)
      const seconds = Math.ceil(verdict.waitMs / 1000)
      response
        .writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': String(seconds) })
        .end(`too many wrong owner keys; try the key again in ${Math.ceil(seconds / 60)} min`)
      return
    }
    if (verdict.kind === 'enter') {
      response.writeHead(303, { location: verdict.location, 'set-cookie': verdict.cookie, 'cache-control': 'no-store' }).end()
      return
    }
    if (verdict.kind === 'signIn') {
      // An old link with the key in `?token=`: the device gets its own token and the address loses the key.
      const book = current.book!
      const key = current.token!
      book.signIn({ device: deviceNameOf(request.headers['user-agent']), address, keyMark: keyMarkOf(key) }).then(
        ({ secret }) => response.writeHead(303, { location: verdict.location, 'set-cookie': deviceCookie(secret, requestOverHttps(request)),'cache-control': 'no-store' }).end(),
        (error: unknown) => response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' }).end(String(error)),
      )
      return
    }
    if (verdict.kind === 'refuse') {
      securePage(response)
      // One line per distinct refusal: a rebinding page may retry endlessly.
      if (!reported.has(verdict.reason) && reported.size < MAX_REPORTED) {
        reported.add(verdict.reason)
        console.warn(`guard: refused ${request.method} ${request.url?.split('?')[0]}: ${verdict.reason}`)
      }
      if (callback) {
        oauthCallbackPage(response, verdict.status)
        return
      }
      // With a book a browser never lands here: it gets the page, whose sign-in screen asks.
      if (verdict.status === 401 && current.book === undefined && current.token !== null && request.method === 'GET' && !(request.url ?? '/').startsWith('/api/')) {
        response.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(tokenForm(current.language))
        return
      }
      if (verdict.status === 403 && browsesPage(request) && !current.hosts.has(hostnameOf(request.headers.host) ?? '')) {
        response.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(hostRefusalPage(request.headers.host, current.language))
        return
      }
      response.writeHead(verdict.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end(verdict.reason)
      return
    }
    const device = verdict.kind === 'pass' ? verdict.device : undefined
    if (device !== undefined) current.book?.seen(device, address)
    // `Origin` matched `Host` in the guard: an address the page opens by, and not a visit's that the sign-in stopped.
    if (verdict.kind === 'pass') current.origins?.seen(request.headers.origin)
    const asks = current.token !== null || current.book?.signInOn() === true
    if (verdict.kind === 'pass' && asks && request.method === 'POST' && request.url?.split('?')[0] === '/api/profiles/oauth/start') {
      response.setHeader('set-cookie', oauthCallbackCookie(current.token))
      response.setHeader('cache-control', 'no-store')
    }
    const probe = verdict.kind === 'probe' ? { probe: true } : {}
    // The owner key and this machine come without a device's token: they are the hub's owner.
    const rights = verdict.kind !== 'pass' ? NOBODY : device === undefined || current.book === undefined ? ownerRights(current.book?.person ?? null) : current.book.rightsOf(device)
    handle(request, response, { signedIn: verdict.kind === 'pass', device, rights, address, ...probe }).catch((error: unknown) => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      response.end(String(error))
    })
  })
}

/** A browser opening an address of the page, not a script or the API: it asks for HTML. */
function browsesPage(request: IncomingMessage): boolean {
  return request.method === 'GET' && !(request.url ?? '/').startsWith('/api/') && request.headers.accept?.includes('text/html') === true
}