import type { ClientRequest, IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'

/**
 * A connection that turns from HTTP into plain bytes (BTN-2365, `docs/browser/app.md`, "`localhost` of the machine"). The
 * name is made up: a page of a browser can ask for a `websocket` alone, so none can open a tunnel.
 */
export const TUNNEL = 'even-keel-tunnel'

export const asksTunnel = (request: Pick<IncomingMessage, 'method' | 'headers'>): boolean => request.method === 'GET' && request.headers.upgrade?.toLowerCase() === TUNNEL

export const TUNNEL_HEADERS = { Connection: 'Upgrade', Upgrade: TUNNEL }

/** The connection as a tunnel, with the bytes that came right behind its headers. */
function opened(socket: Duplex, head: Buffer): Duplex {
  const line = socket as Partial<Socket> & Duplex
  line.setTimeout?.(0)
  line.setNoDelay?.(true)
  // A way that is gone without a word, a computer asleep or a cable out, ends by itself.
  line.setKeepAlive?.(true, 30_000)
  socket.on('error', () => socket.destroy())
  // A server's socket stays half open after the other end left.
  socket.once('end', () => socket.end())
  if (head.length > 0) socket.unshift(head)
  return socket
}

/** Says yes to a request for a tunnel. */
export function acceptTunnel(socket: Duplex, head: Buffer): Duplex {
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: ${TUNNEL}\r\n\r\n`)
  return opened(socket, head)
}

/** Says no, and that the connection is over. */
export function refuseTunnel(socket: Duplex, status: number, why: string): void {
  socket.on('error', () => {})
  socket.end(`HTTP/1.1 ${status} ${why}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy())
}

/** Sends `sent`, a request with `TUNNEL_HEADERS`, and gives the tunnel it becomes. */
export function openTunnel(sent: ClientRequest, timeoutMs: number): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    sent.setTimeout(timeoutMs, () => sent.destroy(new Error(`no answer in ${timeoutMs} ms`)))
    sent.once('error', reject)
    sent.once('response', (response) => {
      response.resume()
      reject(new Error(`the tunnel was answered ${response.statusCode}`))
      sent.destroy()
    })
    sent.once('upgrade', (_response, socket, head) => resolve(opened(socket, head)))
    sent.end()
  })
}
