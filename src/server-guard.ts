import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { deviceNameOf } from './access/device-name.js'
import { NOBODY, ownerRights, type Rights } from './access/rights.js'
import { keyMarkOf, type AccessToken } from './access/store.js'
import { refuseTunnel } from './browser/tunnel.js'
import { addressOf, deviceCookie, forwardedOf, guard, hostnameOf, hostRefusalPage, isOAuthCallback, oauthCallbackCookie, requestOverHttps, tokenForm, type GuardSettings, type GuardVerdict, type Visitor } from './guard.js'
import { oauthCallbackPage } from './profiles/oauth-response.js'
import { securePage } from './server-security.js'

const MAX_REPORTED = 100

export type GuardedHandler = (request: IncomingMessage, response: ServerResponse, visitor: Visitor) => Promise<void>

/** Turns a connection of a signed-in visitor into something else than HTTP; `takes` — whether this request asks for it. */
export interface GuardedUpgrade {
  takes(request: IncomingMessage): boolean
  handle(request: IncomingMessage, socket: Duplex, head: Buffer, visitor: Visitor): Promise<void>
}

function judge(current: GuardSettings, request: IncomingMessage): { verdict: GuardVerdict; address: string } {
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
  return { verdict, address: addressOf(socket, forwarded) }
}

/** The rights of a request the guard let through. The owner key and this machine come without a device's token: they are the hub's owner. */
const rightsOf = (current: GuardSettings, device: AccessToken | undefined): Rights =>
  device === undefined || current.book === undefined ? ownerRights(current.book?.person ?? null) : current.book.rightsOf(device)

export function guardedServer(settings: () => GuardSettings, handle: GuardedHandler, upgrade?: GuardedUpgrade): Server {
  const reported = new Set<string>()
  // Any other request to change the protocol is answered as if it had not asked (Node.js before 24.9 always hands it over).
  const options = upgrade === undefined ? {} : { shouldUpgradeCallback: (request: IncomingMessage) => upgrade.takes(request) }
  const server = createServer(options, (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff')
    const current = settings()
    const callback = isOAuthCallback({ method: request.method ?? 'GET', url: request.url ?? '/' })
    const { verdict, address } = judge(current, request)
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
        ({ secret }) => response.writeHead(303, { location: verdict.location, 'set-cookie': deviceCookie(secret, requestOverHttps(request)), 'cache-control': 'no-store' }).end(),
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
    const rights = verdict.kind !== 'pass' ? NOBODY : rightsOf(current, device)
    handle(request, response, { signedIn: verdict.kind === 'pass', device, rights, address, ...probe }).catch((error: unknown) => {
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      response.end(String(error))
    })
  })
  if (upgrade !== undefined) {
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      socket.on('error', () => socket.destroy())
      const current = settings()
      const { verdict, address } = judge(current, request)
      if (verdict.kind !== 'pass' || !upgrade.takes(request)) return refuseTunnel(socket, verdict.kind === 'refuse' ? verdict.status : 404, 'Refused')
      const { device } = verdict
      if (device !== undefined) current.book?.seen(device, address)
      upgrade.handle(request, socket, head, { signedIn: true, device, rights: rightsOf(current, device), address }).catch(() => socket.destroy())
    })
  }
  return server
}

/** A browser opening an address of the page, not a script or the API: it asks for HTML. */
function browsesPage(request: IncomingMessage): boolean {
  return request.method === 'GET' && !(request.url ?? '/').startsWith('/api/') && request.headers.accept?.includes('text/html') === true
}