import type { TabDownload } from './browser/download-list.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { AppDown, AppUp, KeptTabs } from './browser/app-call.js'
import { MAX_RECORD_BYTES } from './browser/live.js'
import { acceptTunnel, asksTunnel, refuseTunnel } from './browser/tunnel.js'
import type { EventHub } from './events.js'
import { APP_TAB_FRAME, type Visitor } from './guard.js'
import type { TabDoor } from './link/tab-door.js'
import { frameChannel, holdTab, tabFile, tabFrame } from './link/tab-server.js'
import { fail } from './notice/notice.js'
import { textOf } from './server-request.js'
import { readBytes, readJsonBody, sendFailure, sendJson } from './server-response.js'
import type { AppLine } from './service/apps.js'

export const APP_LINE = '/api/app/line'
export const APP_SAY = '/api/app/say'
export const APP_MOVE = '/api/app/move'
export const APP_TUNNEL = '/api/app/tunnel'
export const APP_TAB = '/api/app/tab'
export const APP_TAB_FILE = '/api/app/tab/file'
const LIVE = new Set([APP_TAB, APP_TAB_FRAME, APP_TAB_FILE])
/** How often an idle line says it is alive; the app gives it up after two missed (`desktop/src/hub-line.ts`). */
export const APP_PULSE_MS = 20_000
/** An answer with the files of `CARRIED_LIMIT` in base64 and a screenshot beside them. */
const MAX_SAID_BYTES = 128 * 1024 * 1024
const MAX_JSON_BYTES = 64 * 1024

export const APP_BODY_LIMITS: Record<string, number> = { [APP_SAY]: MAX_SAID_BYTES }

/** The desktop apps as the server knows them (BTN-2365, `docs/browser/app.md`). */
export interface AppRoutes {
  /** The app's line is up; what its end calls. `live` — the app shows its tabs elsewhere; one of an earlier version cannot. */
  join(app: string, device: string | undefined, line: AppLine, live: boolean): () => void
  /** The person wrote to the chat, from the app `app` or, without one, from elsewhere (`Apps.wrote`). */
  wrote(project: string, chat: string, app?: string, device?: string): void
  /** `false` — no such app of this device: it is to open its line anew. */
  take(app: string, device: string | undefined, up: AppUp): boolean
  /** The person takes a session's tab into their app; whose it is, as the app names it. Throws why it stays. */
  move(sessionId: string, name: string, app: string, device: string | undefined): Promise<{ machine: string; project: string; chat: string }>
  /** Leads a tunnel of the app to the `localhost` of the machine; `undefined` — it has no tab of a session there. */
  tunnel(app: string, device: string | undefined, machine: string, project: string): Promise<((tunnel: Duplex) => void) | undefined>
  /** Where the app's tabs are awaited to be shown elsewhere, and the app's name there; `undefined` — no such app of this device. */
  live(app: string, device: string | undefined): { door: TabDoor; machine: string } | undefined
}

const UP_KINDS = new Set<AppUp['kind']>(['presence', 'answer', 'cards', 'secret', 'tabs', 'downloads', 'part', 'log'])

function upOf(body: Record<string, unknown>): AppUp {
  const { kind } = body
  const whole =
    typeof kind === 'string' && UP_KINDS.has(kind as AppUp['kind'])
    && (kind !== 'presence' || (typeof body.idleMs === 'number' && Array.isArray(body.chats)))
    && (kind !== 'answer' || (typeof body.id === 'string' && Array.isArray(body.tabs) && Array.isArray(body.files)))
    && (kind !== 'cards' || Array.isArray(body.cards))
    && (kind !== 'downloads' || (Array.isArray(body.files) && body.files.every((each: Partial<TabDownload> | null) => typeof each?.id === 'string' && typeof each.project === 'string' && typeof each.chat === 'string' && typeof each.name === 'string' && typeof each.site === 'string')))
    && (kind !== 'part' || typeof body.id === 'string')
    && (kind !== 'log' || typeof body.line === 'string')
    && (kind !== 'tabs' || (Array.isArray(body.tabs) && body.tabs.every((each: Partial<KeptTabs> | null) => typeof each?.machine === 'string' && typeof each.scope?.project === 'string' && Array.isArray(each.names))))
    && (kind !== 'secret' || ['id', 'machine', 'project', 'name', 'origin'].every((field) => typeof body[field] === 'string'))
  if (!whole) throw fail('request.required', { field: 'kind' })
  return body as unknown as AppUp
}

/** The app a message of the page came from, as its body names it. */
export const writerOf = (body: Record<string, unknown>): string | undefined => (typeof body.app === 'string' && body.app !== '' ? body.app : undefined)

/** The desktop app's end of the hub: `false` — the request is not for it. */
export async function appRoute(
  { apps, hub }: { apps?: AppRoutes; hub: Pick<EventHub, 'alongside'> },
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  device: string | undefined,
): Promise<boolean> {
  if (apps === undefined) return false
  const app = url.searchParams.get('app')
  try {
    if (request.method === 'GET' && url.pathname === APP_LINE) openLine(apps, hub, response, textOf(app, 'app'), device, url.searchParams.get('live') === '1')
    else if (request.method === 'POST' && LIVE.has(url.pathname)) await showTab(apps, hub, request, response, url.pathname, textOf(app, 'app'), device)
    else if (request.method === 'POST' && url.pathname === APP_SAY) {
      const known = apps.take(textOf(app, 'app'), device, upOf(await readJsonBody(request, MAX_SAID_BYTES)))
      sendJson(response, 200, known ? {} : { gone: true })
    } else if (request.method === 'POST' && url.pathname === APP_MOVE) {
      const { session, tab, app: to } = await readJsonBody(request, MAX_JSON_BYTES)
      sendJson(response, 200, await apps.move(textOf(session, 'session'), textOf(tab, 'tab'), textOf(to, 'app'), device))
    } else return false
  } catch (error) {
    if (!response.headersSent) sendFailure(response, error)
  }
  return true
}

/** A tab of the app shown elsewhere (BTN-2435): the same channel as a machine's (`src/link/tab-line.ts`), under the sign-in of the app. */
async function showTab(apps: AppRoutes, hub: Pick<EventHub, 'alongside'>, request: IncomingMessage, response: ServerResponse, path: string, app: string, device: string | undefined): Promise<void> {
  const live = apps.live(app, device)
  const gone = () => sendJson(response, 409, {})
  if (live === undefined) return gone()
  const { door, machine } = live
  const authorization = JSON.stringify([app, device ?? null])
  if (path === APP_TAB) {
    const channel = textOf((await readJsonBody(request, MAX_JSON_BYTES)).channel, 'channel')
    if (!holdTab(door, channel, { machine, authorization }, response)) return gone()
    response.once('close', hub.alongside(() => void response.end(), device))
    return
  }
  const channel = frameChannel(door, request, authorization)
  if (channel === undefined) return gone()
  if (path === APP_TAB_FILE) return (await tabFile(door, channel, request, response)) ? undefined : gone()
  const taken = await tabFrame(door, channel, await readBytes(request, MAX_RECORD_BYTES))
  if (taken === undefined) throw fail('request.required', { field: 'frame' })
  if (taken) sendJson(response, 200, {})
  else gone()
}

/** The hub's words to the app, a JSON a line. */
function openLine(apps: AppRoutes, hub: Pick<EventHub, 'alongside'>, response: ServerResponse, app: string, device: string | undefined, live: boolean): void {
  const send = (down: AppDown) => {
    if (!response.writableEnded && !response.destroyed) response.write(`${JSON.stringify(down)}\n`)
  }
  response.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
  response.socket?.setNoDelay(true)
  const leave = apps.join(app, device, { send, close: () => void response.end() }, live)
  const apart = hub.alongside(() => void response.end(), device)
  const pulse = setInterval(() => send({ kind: 'ping' }), APP_PULSE_MS)
  response.once('close', () => {
    clearInterval(pulse)
    apart()
    leave()
  })
}

/** An `Upgrade` the guard let in: only the app's tunnel to the `localhost` of a session's machine. */
export async function appTunnel({ apps, hub }: { apps?: AppRoutes; hub: Pick<EventHub, 'alongside'> }, request: IncomingMessage, socket: Duplex, head: Buffer, visitor: Visitor): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const [app, machine, project] = ['app', 'machine', 'project'].map((name) => url.searchParams.get(name) ?? '') as [string, string, string]
  if (apps === undefined || !visitor.signedIn || url.pathname !== APP_TUNNEL || !asksTunnel(request)) return refuseTunnel(socket, 404, 'Not Found')
  const device = visitor.device?.id
  let lead: ((tunnel: Duplex) => void) | undefined
  try {
    lead = await apps.tunnel(app, device, machine, project)
  } catch {
    return refuseTunnel(socket, 502, 'Bad Gateway')
  }
  if (lead === undefined) return refuseTunnel(socket, 403, 'Forbidden')
  if (socket.destroyed) return
  const tunnel = acceptTunnel(socket, head)
  tunnel.once('close', hub.alongside(() => tunnel.destroy(), device))
  lead(tunnel)
}
