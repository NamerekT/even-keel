import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { AppDown, AppUp } from './browser/app-call.js'
import { acceptTunnel, asksTunnel, refuseTunnel } from './browser/tunnel.js'
import type { EventHub } from './events.js'
import type { Visitor } from './guard.js'
import { fail } from './notice/notice.js'
import { textOf } from './server-request.js'
import { readJsonBody, sendFailure, sendJson } from './server-response.js'
import type { AppLine } from './service/apps.js'

export const APP_LINE = '/api/app/line'
export const APP_SAY = '/api/app/say'
export const APP_MOVE = '/api/app/move'
export const APP_TUNNEL = '/api/app/tunnel'
/** How often an idle line says it is alive; the app gives it up after two missed (`desktop/src/hub-line.ts`). */
export const APP_PULSE_MS = 20_000
/** An answer with the files of `CARRIED_LIMIT` in base64 and a screenshot beside them. */
const MAX_SAID_BYTES = 128 * 1024 * 1024
const MAX_JSON_BYTES = 64 * 1024

export const APP_BODY_LIMITS: Record<string, number> = { [APP_SAY]: MAX_SAID_BYTES }

/** The desktop apps as the server knows them (BTN-2365, `docs/browser/app.md`). */
export interface AppRoutes {
  /** The app's line is up; what its end calls. */
  join(app: string, device: string | undefined, line: AppLine): () => void
  /** `false` — no such app of this device: it is to open its line anew. */
  take(app: string, device: string | undefined, up: AppUp): boolean
  /** The person takes a session's tab into their app; whose it is, as the app names it. Throws why it stays. */
  move(sessionId: string, name: string, app: string, device: string | undefined): Promise<{ machine: string; project: string; chat: string }>
  /** Leads a tunnel of the app to the `localhost` of the machine; `undefined` — it has no tab of a session there. */
  tunnel(app: string, device: string | undefined, machine: string, project: string): Promise<((tunnel: Duplex) => void) | undefined>
}

const UP_KINDS = new Set<AppUp['kind']>(['presence', 'answer', 'cards', 'secret'])

function upOf(body: Record<string, unknown>): AppUp {
  const { kind } = body
  const whole =
    typeof kind === 'string' && UP_KINDS.has(kind as AppUp['kind'])
    && (kind !== 'presence' || (typeof body.idleMs === 'number' && Array.isArray(body.chats)))
    && (kind !== 'answer' || (typeof body.id === 'string' && Array.isArray(body.tabs) && Array.isArray(body.files)))
    && (kind !== 'cards' || Array.isArray(body.cards))
    && (kind !== 'secret' || ['id', 'machine', 'project', 'name', 'origin'].every((field) => typeof body[field] === 'string'))
  if (!whole) throw fail('request.required', { field: 'kind' })
  return body as unknown as AppUp
}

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
    if (request.method === 'GET' && url.pathname === APP_LINE) openLine(apps, hub, response, textOf(app, 'app'), device)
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

/** The hub's words to the app, a JSON a line. */
function openLine(apps: AppRoutes, hub: Pick<EventHub, 'alongside'>, response: ServerResponse, app: string, device: string | undefined): void {
  const send = (down: AppDown) => {
    if (!response.writableEnded && !response.destroyed) response.write(`${JSON.stringify(down)}\n`)
  }
  response.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
  response.socket?.setNoDelay(true)
  const leave = apps.join(app, device, { send, close: () => void response.end() })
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
