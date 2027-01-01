import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { KeyTries } from './access/key-tries.js'
import type { Rights } from './access/rights.js'
import type { AccessToken } from './access/store.js'
import { FRAME_SCRIPT, TAB_ASSET } from './browser/mirror-shape.js'
import { hookRouteOf } from './link/hooks.js'
import { fail } from './notice/notice.js'

/**
 * Who may reach the page: the `Host` check stops DNS rebinding, the `Origin` check stops other sites posting
 * to it, the token keeps the network out when the service listens beyond loopback.
 */
export interface GuardSettings {
  /** Lowercase host names without port or brackets. */
  hosts: ReadonlySet<string>
  /** The owner key (`EVEN_KEEL_TOKEN`); `null` — the service listens on loopback only and takes no key. */
  token: string | null
  /** The language of the form that asks for the token; English without it. */
  language?: 'en' | 'ru'
  /**
   * The devices signed in (BTN-1619, `docs/web/sign-in.md`); absent — the blocked service, where the cookie holds the
   * key itself and the form asks for it.
   */
  book?: DeviceBook
  /** The page's outside addresses (BTN-1661): every request let in notes its `Origin` (`src/access/origins.ts`). */
  origins?: { seen(origin: string | undefined): void }
  /** The owner key's wrong tries (BTN-1853), shared with the sign-in form; absent — not counted. */
  keyTries?: KeyTries
  /**
   * The name beside loopback the sessions' hooks ask the page by (`hookHostOf`): a hook route by it passes from this
   * machine without a sign-in, by a proxy's name it does not (BTN-1872).
   */
  hookHost?: string
}

/** The device tokens the guard checks a request against, held in memory (`src/access/book.ts`). */
export interface DeviceBook {
  /** The live token of this secret; a revoked or unknown one is `undefined`. */
  find(secret: string): AccessToken | undefined
  /** Notes the token was used now from this address. */
  seen(token: AccessToken, address: string): void
  /** The hub's first owner: a request let in with no device's token acts as them. */
  readonly person: string
  /** What the token's person may do now. */
  rightsOf(token: AccessToken): Rights
  /** Issues a device a token of its own, the first owner's; `keyMark` — signed in with the owner key. */
  signIn(entry: { device: string; address: string; keyMark: string | null }): Promise<{ token: AccessToken; secret: string }>
  /** An invitation turned the sign-in on (BTN-1656): without the key a proxy's name is asked as with it. */
  signInOn(): boolean
}

const TOKEN_FORM = {
  en: { title: 'Even Keel', ask: 'The page needs the access token: EVEN_KEEL_TOKEN in the .env of Even Keel.', open: 'Open' },
  ru: { title: 'Even Keel', ask: 'Странице нужен токен доступа: EVEN_KEEL_TOKEN в .env самого Even Keel.', open: 'Открыть' },
}

/** The page a browser gets without a valid token: a form that opens the same address with `?token=`. */
export function tokenForm(language: 'en' | 'ru' = 'en'): string {
  const text = TOKEN_FORM[language]
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${text.title}</title>
<style>body{font:15px system-ui,sans-serif;background:#16181d;color:#e6e6e6;display:grid;place-items:center;min-height:100vh;margin:0}form{display:grid;gap:12px;max-width:360px;padding:24px}input,button{font:inherit;padding:8px 10px;border-radius:6px;border:1px solid #3a3f4b;background:#20232a;color:inherit}button{cursor:pointer}</style></head>
<body><form method="get"><p>${text.ask}</p><input name="token" type="password" autocomplete="current-password" required autofocus><button type="submit">${text.open}</button></form></body></html>`
}

const HOST_PAGE = {
  en: {
    refused: (name: string) => `The page does not answer by the name ${name}.`,
    add: (host: string) => `To open it by this name, add ${host} under Settings → Sign-in and devices → Other names of the page in a browser that already opens it.`,
  },
  ru: {
    refused: (name: string) => `Страница не отвечает по имени ${name}.`,
    add: (host: string) => `Чтобы открыть её по этому имени, добавьте ${host} в «Настройки → Вход и устройства → Другие имена страницы» в браузере, где страница уже открывается.`,
  },
}

/** The 403 of a `Host` the page does not answer by: the name to enter and the field, as the page labels it (BTN-1980). */
function hostRefusal(header: string | undefined, host: string | undefined): string {
  if (host === undefined) return `host ${header ?? '(none)'} is not a host name the page answers by`
  return `host ${header} is not allowed; add ${host} under Settings → Sign-in and devices → Other names of the page`
}

/**
 * The same refusal as a page, for a browser (BTN-1980): a plain-text answer at an address such as `/invite` made
 * Chrome on iOS offer it as a file to download.
 */
export function hostRefusalPage(header: string | undefined, language: 'en' | 'ru' = 'en'): string {
  const text = HOST_PAGE[language]
  const host = hostnameOf(header)
  const code = (value: string) => `<code>${escapeHtml(value)}</code>`
  const add = host === undefined ? '' : `<p>${text.add(code(host))}</p>`
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Even Keel</title>
<style>body{font:15px system-ui,sans-serif;background:#16181d;color:#e6e6e6;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:420px;padding:24px}code{overflow-wrap:anywhere}</style></head>
<body><main><p>${text.refused(code(header ?? ''))}</p>${add}</main></body></html>`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

export interface GuardRequest {
  method: string
  url: string
  host: string | undefined
  origin: string | undefined
  contentType: string | undefined
  cookie: string | undefined
  authorization: string | undefined
  /** Socket addresses; equal ones mean a connection from this machine to its own address. */
  remote: string | undefined
  local: string | undefined
  /** The `X-Forwarded-For` header, for the key's tries (`peerOf`). */
  forwardedFor?: string
  /** The `X-Forwarded-Proto` header: a proxy on this machine that took the page over HTTPS (`overHttps`). */
  forwardedProto?: string
}

export type GuardVerdict =
  /** `device` — the device token the request came with; none — this machine, the owner key or the OAuth callback. */
  | { kind: 'pass'; device?: AccessToken }
  /** Not signed in, with a book: only the page's files, to draw its sign-in screen, and the sign-in routes. */
  | { kind: 'visit' }
  | { kind: 'refuse'; status: 401 | 403 | 415; reason: string }
  /**
   * `GET /api/state` from this machine by the address `EVEN_KEEL_HOST` names, with no valid sign-in: an update process
   * of an older version, which sends no key, waiting for the service (EKR-167). It gets `updateProbeOf`, nothing else.
   */
  | { kind: 'probe' }
  /** The blocked service's first visit with `?token=`: set the cookie and send the browser to the address without it. */
  | { kind: 'enter'; location: string; cookie: string }
  /** An old link with the owner key in `?token=`: sign the device in with the key and send it to the address without it. */
  | { kind: 'signIn'; location: string }
  /** An owner key offered past the limit of wrong ones (`KeyTries`): 429, right or wrong. */
  | { kind: 'slowed'; waitMs: number }

/** Who the guard let in, for the routes: the sign-in routes and a device's event stream. */
export interface Visitor {
  /** `false` — a visit: the page's files and the sign-in routes only. */
  signedIn: boolean
  device: AccessToken | undefined
  /** What the visitor may do (BTN-2299): the device's person's; the hub's owner's without a device; nothing on a visit. */
  rights: Rights
  /** Where the request came from: a proxy's on this machine is the first `X-Forwarded-For`. */
  address: string
  /** The guard's `probe`: not signed in, answered with `updateProbeOf` alone. */
  probe?: boolean
}

export const TOKEN_COOKIE = 'even-keel-token'
export const OAUTH_CALLBACK_PATH = '/api/profiles/oauth/callback'
const ATTACH_PATH = '/api/builtin/attach'
/** A person's file for a session's tab (`server-tab.ts`), its bytes the body itself. */
export const TAB_FILE = '/api/tab/file'
/** A record of a tab the desktop app shows elsewhere (`server-app.ts`), its bytes the body itself. */
export const APP_TAB_FRAME = '/api/app/tab/frame'
const INBOX_PATH = /^\/api\/sessions\/[^/]+\/inbox$/
export const AUTH_PREFIX = '/api/auth/'
const OAUTH_COOKIE = 'even-keel-oauth'
const OAUTH_SECONDS = 600
const TOKEN_SHAPE = /^[A-Za-z0-9._~+/=-]{16,}$/
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60
const PROCESS_SECRET = randomBytes(32)
const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '::1']
const WILDCARDS = ['0.0.0.0', '::']

export function guardHosts(host: string, allowed: readonly string[]): Set<string> {
  const hosts = new Set(LOOPBACK_NAMES)
  if (!WILDCARDS.includes(host)) hosts.add(bare(host))
  for (const name of allowed) hosts.add(pageHostOf(name) ?? bare(name))
  return hosts
}

export function isLoopbackHost(host: string): boolean {
  const name = bare(host)
  return name === 'localhost' || name === '::1' || /^127\.\d+\.\d+\.\d+$/.test(name)
}

/**
 * The address the sessions' `EVEN_KEEL_URL` names (`localUrlOf`) when it is not loopback: `EVEN_KEEL_HOST` itself;
 * a wildcard one gives them 127.0.0.1.
 */
export function hookHostOf(listenHost: string): string | undefined {
  const name = bare(listenHost)
  return name === '' || WILDCARDS.includes(name) || isLoopbackHost(name) ? undefined : name
}

/** The token from the environment; a host the network reaches cannot go without one. */
export function guardToken(env: NodeJS.ProcessEnv, host: string): string | null {
  const token = env.EVEN_KEEL_TOKEN?.trim() ?? ''
  if (token === '') {
    if (isLoopbackHost(host)) return null
    throw fail('config.token', { host })
  }
  if (!TOKEN_SHAPE.test(token)) throw fail('config.tokenShape', {})
  return token
}

export function guard(settings: GuardSettings, request: GuardRequest): GuardVerdict {
  const host = hostnameOf(request.host)
  if (host === undefined || !settings.hosts.has(host)) {
    return { kind: 'refuse', status: 403, reason: hostRefusal(request.host, host) }
  }
  // What a mirrored tab shows (BTN-2369): asked for by a frame with no origin, let in by the key in the address alone.
  if (request.method === 'GET' && request.url.startsWith(`${TAB_ASSET}?`)) return { kind: 'pass' }
  // Firefox names `Origin: null` for the script of that frame (BTN-2815): let past this check alone.
  const frameScript = request.method === 'GET' && request.url === FRAME_SCRIPT && request.origin === 'null'
  // The whole origin, port included: another app on an allowed name is another site (BTN-1080).
  if (!frameScript && request.origin !== undefined && !sameOrigin(request.origin, request.host!)) {
    return { kind: 'refuse', status: 403, reason: `origin ${request.origin} is not the page's own (${request.host})` }
  }
  const admitted = typeVerdict(request)
  const token = settings.token
  const book = settings.book
  // Without the key a hub asks nobody until an invitation let a device in (BTN-1656).
  const asks = token !== null || book?.signInOn() === true
  // A proxy on this machine sends its own name (BTN-1619): only loopback names go without a sign-in, and the hooks by
  // the address the sessions are given; by a proxy's name a session's id alone would open its mail (BTN-1872).
  // The Windows tray polls that address too, with no key, and an update does not rebuild its exe (EKR-177).
  const url = new URL(request.url, 'http://localhost')
  const tray = request.method === 'GET' && url.pathname === '/api/tray'
  // The inbox socket's key is no route of the link (BTN-1322), yet a hook on this machine asks it by that address (EKR-197).
  const inbox = request.method === 'POST' && INBOX_PATH.test(url.pathname)
  const hook = host === settings.hookHost && (tray || inbox || hookRouteOf(request.method, request.url) !== undefined)
  if (fromThisMachine(request) && (!asks || isLoopbackHost(host) || hook)) return admitted
  if (!asks) return { kind: 'refuse', status: 401, reason: `${request.remote} is not on this machine and no token is set` }

  // The owner key as a request offers it: a bearer, `?token=` or the blocked service's cookie, which holds the key itself.
  const bearer = bearerOf(request.authorization)
  const keyCookie = book === undefined ? cookieOf(request.cookie) || undefined : undefined
  const inUrl = request.method === 'GET' ? (url.searchParams.get('token') ?? undefined) : undefined
  const offersKey = token !== null && (bearer !== undefined || keyCookie !== undefined || inUrl !== undefined)
  // Past the limit of wrong keys the key is not even compared (BTN-1853); a device's token still lets it in.
  const peer = peerOf(request, request.forwardedFor)
  const wait = offersKey ? (settings.keyTries?.wait(peer) ?? 0) : 0
  if (wait === 0 && (same(bearer, token) || same(keyCookie, token))) return admitted
  const device = book === undefined ? undefined : deviceOf(book, request)
  if (device !== undefined) return admitted.kind === 'pass' ? { kind: 'pass', device } : admitted
  // Before the key's tries: an update process with a stale key must not lock this machine out.
  if (fromThisMachine(request) && host === settings.hookHost && request.method === 'GET' && url.pathname === '/api/state') return { kind: 'probe' }

  if (isOAuthCallback(request) && validOAuthCookie(request.cookie, token)) return { kind: 'pass' }
  if (wait > 0) return { kind: 'slowed', waitMs: wait }
  if (token !== null && same(inUrl, token)) {
    url.searchParams.delete('token')
    const location = url.pathname + url.search
    if (book !== undefined) return { kind: 'signIn', location }
    return { kind: 'enter', location, cookie: tokenCookie(token, overHttps(request)) }
  }
  if (offersKey) settings.keyTries?.failed(peer)
  if (book !== undefined && ((request.method === 'GET' && !url.pathname.startsWith('/api/')) || url.pathname.startsWith(AUTH_PREFIX))) {
    return admitted.kind === 'pass' ? { kind: 'visit' } : admitted
  }
  return { kind: 'refuse', status: 401, reason: `${request.remote} came without a valid sign-in; sign in on the page` }
}

/** The cookie a signed-in device keeps its token's secret in; `secure` — the page came over HTTPS (`overHttps`). */
export function deviceCookie(secret: string, secure: boolean): string {
  return tokenCookie(secret, secure)
}

/** The cookie that drops it: signing out. */
export function signedOutCookie(secure: boolean): string {
  return `${TOKEN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`
}

function tokenCookie(value: string, secure: boolean): string {
  return `${TOKEN_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE}${secure ? '; Secure' : ''}`
}

/**
 * Whether the browser reached the page over HTTPS (BTN-1875): its `Origin` says so, or a proxy on this machine does in
 * `X-Forwarded-Proto` — a top-level GET carries no `Origin`. Its cookies then get `Secure`, so a later visit by a plain
 * `http://` address never sends them; `localhost` and a bare address go without, or the sign-in would not hold.
 */
export function overHttps(request: Pick<GuardRequest, 'origin' | 'remote' | 'local' | 'forwardedProto'>): boolean {
  if (request.origin?.toLowerCase().startsWith('https://') === true) return true
  const proto = request.forwardedProto?.split(',')[0]?.trim().toLowerCase()
  return proto === 'https' && fromThisMachine(request)
}

/** `overHttps` of a request as Node hands it. */
export function requestOverHttps(request: IncomingMessage): boolean {
  return overHttps({
    origin: request.headers.origin,
    remote: request.socket.remoteAddress,
    local: request.socket.localAddress,
    forwardedProto: forwardedOf(request.headers['x-forwarded-proto']),
  })
}

function deviceOf(book: DeviceBook, request: GuardRequest): AccessToken | undefined {
  for (const secret of [cookieOf(request.cookie), bearerOf(request.authorization)]) {
    const device = secret === undefined || secret === '' ? undefined : book.find(secret)
    if (device !== undefined) return device
  }
  return undefined
}

export function isOAuthCallback(request: Pick<GuardRequest, 'method' | 'url'>): boolean {
  return request.method === 'GET' && request.url.split('?')[0] === OAUTH_CALLBACK_PATH
}

/** A short-lived credential with no authority outside the browser callback. */
export function oauthCallbackCookie(token: string | null): string {
  const expires = Date.now() + OAUTH_SECONDS * 1000
  return `${OAUTH_COOKIE}=${expires}.${oauthSignature(token, expires)}; Path=${OAUTH_CALLBACK_PATH}; HttpOnly; SameSite=Lax; Max-Age=${OAUTH_SECONDS}`
}

function validOAuthCookie(header: string | undefined, token: string | null): boolean {
  const [expiry, signature] = cookieOf(header, OAUTH_COOKIE)?.split('.') ?? []
  const expires = Number(expiry)
  return Number.isSafeInteger(expires) && expires > Date.now() && same(signature, oauthSignature(token, expires))
}

/** Signed with the key; a hub without one signs with a secret of this process, so a restart drops the cookie. */
function oauthSignature(token: string | null, expires: number): string {
  return createHmac('sha256', token ?? PROCESS_SECRET).update(`oauth-callback:${expires}`).digest('base64url')
}

function bare(host: string): string {
  return host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '')
}

/**
 * A name of "Other names of the page" as a person copies it — a name, a name with a port, a bare IPv6 address or a
 * whole `http(s)://` address (BTN-1980) — as the bare host name the guard compares; `undefined` — no name.
 */
export function pageHostOf(value: string): string | undefined {
  const text = value.trim()
  if (!/^https?:\/\//i.test(text)) return hostnameOf(/^[^[\]]*:[^[\]]*:[^[\]]*$/.test(text) ? `[${text}]` : text)
  try {
    const url = new URL(text)
    return url.username === '' && url.password === '' && url.hostname !== '' ? bare(url.hostname) : undefined
  } catch {
    return undefined
  }
}

/** The bare host name of a `Host` header: the passkeys' RP ID. */
export function hostnameOf(header: string | undefined): string | undefined {
  if (header === undefined || header === '' || /[/\\@?#\s]/.test(header)) return undefined
  try {
    return bare(new URL(`http://${header}`).hostname)
  } catch {
    return undefined
  }
}

/**
 * `Origin` names the same host and port as `Host`, the port read by the origin's scheme: an HTTPS proxy sends the
 * name without a port and the browser's origin is `https://name`.
 */
function sameOrigin(origin: string, host: string): boolean {
  try {
    const url = new URL(origin)
    return url.origin !== 'null' && new URL(`${url.protocol}//${host}`).host === url.host
  } catch {
    return false
  }
}

/**
 * A POST to the API only as JSON (BTN-1080): another type is a request a foreign page sends without a preflight.
 * An attached file's bytes come as their own type, a tab's as `application/octet-stream`, which asks for a preflight too.
 */
function typeVerdict({ method, url, contentType }: GuardRequest): GuardVerdict {
  const path = url.split('?')[0]!
  if (method !== 'POST' || !path.startsWith('/api/') || path === ATTACH_PATH) return { kind: 'pass' }
  if (/^application\/json\s*(;|$)/i.test(contentType ?? '')) return { kind: 'pass' }
  if ((path === TAB_FILE || path === APP_TAB_FRAME) && /^application\/octet-stream\s*(;|$)/i.test(contentType ?? '')) return { kind: 'pass' }
  return { kind: 'refuse', status: 415, reason: `POST ${path} came as ${contentType ?? '(no type)'}; the API takes application/json` }
}

/** Loopback, or a connection to this machine's own address from that same address. */
export function fromThisMachine({ remote, local }: Pick<GuardRequest, 'remote' | 'local'>): boolean {
  if (remote === undefined) return false
  const address = unmapped(remote)
  return address === '::1' || /^127\./.test(address) || (local !== undefined && address === unmapped(local))
}

/** A socket's address as a person reads it: an IPv4 one mapped into IPv6 (`::ffff:192.0.2.10`) as plain IPv4. */
export function unmapped(address: string): string {
  return address.replace(/^::ffff:(?=\d{1,3}(\.\d{1,3}){3}$)/i, '')
}

/**
 * The address a request came from, as the devices list shows it: behind a proxy on this machine the first
 * `X-Forwarded-For`; from elsewhere the socket's, which a header cannot fake. Behind a proxy that appends to the header
 * the first entry is the client's own word: only shown, never counted — limits go by `peerOf` (BTN-1874).
 */
export function addressOf(request: Pick<GuardRequest, 'remote' | 'local'>, forwardedFor: string | undefined): string {
  const forwarded = forwardedFor?.split(',')[0]?.trim()
  if (fromThisMachine(request) && forwarded !== undefined && forwarded !== '') return forwarded.slice(0, 64)
  return unmapped(request.remote ?? '')
}

/**
 * The address the key's tries are counted by (BTN-1853): behind a proxy on this machine the last `X-Forwarded-For`, the
 * hop the proxy itself saw — a client's own header only comes before it; from elsewhere the socket's.
 */
export function peerOf(request: Pick<GuardRequest, 'remote' | 'local'>, forwardedFor: string | undefined): string {
  const last = forwardedFor?.split(',').at(-1)?.trim()
  if (fromThisMachine(request) && last !== undefined && last !== '') return last.slice(0, 64)
  return unmapped(request.remote ?? '')
}

/** An `X-Forwarded-For` as one line: Node may hand repeated ones as a list. */
export function forwardedOf(header: string | string[] | undefined): string | undefined {
  return Array.isArray(header) ? header.join(', ') : header
}

function cookieOf(header: string | undefined, cookieName = TOKEN_COOKIE): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const [name, ...value] = part.trim().split('=')
    if (name === cookieName) return value.join('=')
  }
  return undefined
}

function bearerOf(header: string | undefined): string | undefined {
  return /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1]
}

function same(offered: string | undefined, token: string | null): boolean {
  if (offered === undefined || token === null) return false
  const digest = (text: string) => createHash('sha256').update(text).digest()
  return timingSafeEqual(digest(offered), digest(token))
}
