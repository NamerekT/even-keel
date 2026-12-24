import { randomUUID } from 'node:crypto'
import { request, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { acceptTunnel, asksTunnel, openTunnel, refuseTunnel, TUNNEL_HEADERS } from '../browser/tunnel.js'
import type { HubEnd } from './hub.js'
import { connectPinned } from './machine-transport.js'
import { bearerOf, TAB_CHANNEL_HEADER, TUNNEL_PATH, type ConnectionToken } from './protocol.js'

/** How long a machine may take to come to the hub with its end. */
const OPEN_MS = 10_000

/** Brings this machine's end of a tunnel to its hub, by the channel the hub named. */
export type CarryTunnel = (channel: string) => Promise<Duplex>

/** The machine's end over HTTPS, on a connection of its own as a watched tab's (BTN-2365, `docs/browser/app.md`). */
export function httpsTunnels(token: ConnectionToken, timeoutMs: number = OPEN_MS): CarryTunnel {
  const url = new URL(token.hub)
  return async (channel) => {
    const socket = await connectPinned(token, timeoutMs)
    try {
      const headers = { Host: url.host, Authorization: bearerOf(token), [TAB_CHANNEL_HEADER]: channel, ...TUNNEL_HEADERS }
      return await openTunnel(request({ createConnection: () => socket, host: url.hostname, path: `${url.pathname.replace(/\/+$/, '')}${TUNNEL_PATH}`, headers }), timeoutMs)
    } catch (error) {
      socket.destroy()
      throw error
    }
  }
}

interface Waited {
  machine: string
  come: (tunnel: Duplex) => void
}

/** The hub's end of the tunnels to machines elsewhere: the hub asks a machine for one, and the machine brings it. */
export class TunnelDoor {
  private readonly waited = new Map<string, Waited>()
  private readonly open = new Map<Duplex, string>()

  constructor(private readonly openMs: number = OPEN_MS) {}

  /** `ask` tells the machine the channel's id; its refusal is thrown on. */
  async to(machine: string, ask: (channel: string) => Promise<void>): Promise<Duplex> {
    const channel = randomUUID()
    let timer: NodeJS.Timeout | undefined
    try {
      return await new Promise<Duplex>((come, refuse) => {
        this.waited.set(channel, { machine, come })
        timer = setTimeout(() => refuse(new Error(`the machine brought no tunnel in ${this.openMs} ms`)), this.openMs)
        ask(channel).catch(refuse)
      })
    } finally {
      clearTimeout(timer)
      this.waited.delete(channel)
    }
  }

  /** An `Upgrade` of the machines' server: only a tunnel the hub waits for, from the machine it was asked of. */
  async take(hub: Pick<HubEnd, 'connectedAs'>, asked: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy())
    const channel = asked.headers[TAB_CHANNEL_HEADER]
    const path = new URL(asked.url ?? '/', 'https://hub').pathname
    if (path !== TUNNEL_PATH || !asksTunnel(asked) || typeof channel !== 'string') return refuseTunnel(socket, 404, 'Not Found')
    const machine = await hub.connectedAs(asked.headers.authorization)
    const waited = this.waited.get(channel)
    if (machine === undefined || waited?.machine !== machine) return refuseTunnel(socket, 409, 'Conflict')
    if (socket.destroyed) return
    this.waited.delete(channel)
    const tunnel = acceptTunnel(socket, head)
    this.open.set(tunnel, machine)
    tunnel.once('close', () => this.open.delete(tunnel))
    waited.come(tunnel)
  }

  /** The machine's connection is gone or its token revoked. */
  drop(machine: string): void {
    for (const [tunnel, each] of [...this.open]) if (each === machine) tunnel.destroy()
  }

  /** The server does not close a connection that became a tunnel. */
  close(): void {
    for (const tunnel of [...this.open.keys()]) tunnel.destroy()
  }
}
