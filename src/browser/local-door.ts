import { constants, performServerHandshake, type ServerHttp2Stream } from 'node:http2'
import { connect } from 'node:net'
import type { Duplex } from 'node:stream'
import { isLoopbackAddress, type Addresses } from './addresses.js'
import { parsed } from './sites.js'

const CONNECT_MS = 10_000
/**
 * Resets of streams a tunnel takes, at once and a second: the most there is. By default a session ends past 1000 resets
 * and 33 a second, and the proxy resets about a stream a request, of which a dev server's page has hundreds (BTN-2779).
 */
const ANY_RESETS = 2 ** 32 - 1

/**
 * The end of a tunnel at a session's machine (BTN-2365, `docs/browser/app.md`, "`localhost` of the machine"): each stream is
 * one connection of a tab in the desktop app to this machine's own `localhost`. Nothing else opens by it, and Even Keel's
 * own ports are closed as they are to the browser here.
 */
export function serveLocal(tunnel: Duplex, addresses: Pick<Addresses, 'placeOf'>): void {
  const session = performServerHandshake(tunnel, { streamResetBurst: ANY_RESETS, streamResetRate: ANY_RESETS })
  session.on('error', () => tunnel.destroy())
  session.on('stream', (stream, headers) => {
    stream.on('error', () => {})
    open(stream, headers[constants.HTTP2_HEADER_METHOD], headers[constants.HTTP2_HEADER_AUTHORITY], addresses).catch(() => stream.destroy())
  })
}

async function open(stream: ServerHttp2Stream, method: unknown, authority: unknown, addresses: Pick<Addresses, 'placeOf'>): Promise<void> {
  // A second answer, and one to a stream that is over, throws where nobody catches it and ends the service.
  const spoken = () => stream.destroyed || stream.closed || stream.headersSent
  const refuse = (status: number) => void (spoken() || stream.respond({ ':status': status }, { endStream: true }))
  // The port is read by hand: `URL` drops the usual one of a scheme.
  const port = Number(/:(\d{1,5})$/.exec(String(authority))?.[1])
  const url = parsed(`http://${String(authority)}`)
  if (method !== 'CONNECT' || url === undefined || !Number.isInteger(port) || port < 1 || port > 65_535) return refuse(400)
  if (!isLoopbackAddress(url)) return refuse(403)
  if ((await addresses.placeOf(url.href, { own: [], allowed: [] })) !== 'free') return refuse(403)
  if (stream.destroyed) return
  const named = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  // `app.localhost` is known to browsers alone; `localhost` itself is tried as both of its addresses.
  const host = named.endsWith('.localhost') ? 'localhost' : named
  const socket = connect({ host, port, autoSelectFamily: true, allowHalfOpen: true })
  socket.setNoDelay(true)
  const timer = setTimeout(() => socket.destroy(), CONNECT_MS)
  socket.once('connect', () => {
    clearTimeout(timer)
    if (spoken()) return void socket.destroy()
    stream.respond({ ':status': 200 })
    join(stream, socket)
  })
  socket.once('error', () => refuse(502))
  socket.once('close', () => {
    clearTimeout(timer)
    refuse(504)
  })
  stream.once('close', () => socket.destroy())
}

/**
 * Two connections as one, each side ending on its own: two `pipeline`s would take the usual end of one side for a break
 * and drop what the other has not sent yet.
 */
export function join(one: Duplex, other: Duplex): void {
  for (const [from, to] of [[one, other], [other, one]] as const) {
    from.pipe(to)
    from.once('error', () => to.destroy())
    from.once('close', () => {
      if (!from.readableEnded) to.destroy()
    })
  }
}
