import { Agent, request } from 'node:http'
import type { Duplex } from 'node:stream'
import { connectPinned } from './machine-transport.js'
import { bearerOf, TAB_FILE_PATH, TAB_FRAME_PATH, TAB_PATH, type ConnectionToken } from './protocol.js'
import { carryTabs, TAB_TIMEOUT_MS, type CarryTab } from './tab-line.js'

const PATHS = { open: TAB_PATH, frame: TAB_FRAME_PATH, file: TAB_FILE_PATH }

/** Its connections go only to the token's hub. */
class PinnedAgent extends Agent {
  constructor(private readonly token: ConnectionToken, private readonly timeoutMs: number, maxSockets: number) {
    super({ keepAlive: true, maxSockets })
  }

  override createConnection(_options: unknown, made?: (error: Error | null, socket: Duplex) => void): undefined {
    connectPinned(this.token, this.timeoutMs).then(
      (socket) => {
        socket.setNoDelay(true)
        made?.(null, socket)
      },
      (error: Error) => made?.(error, undefined as never),
    )
    return undefined
  }
}

/** A machine's way of a watched tab to its hub over HTTPS. */
export function httpsTabs(token: ConnectionToken, options: { heartbeatMs?: number; timeoutMs?: number } = {}): CarryTab {
  const url = new URL(token.hub)
  return carryTabs(
    {
      agent: (maxSockets) => new PinnedAgent(token, options.timeoutMs ?? TAB_TIMEOUT_MS, maxSockets),
      post: (what, agent, headers) =>
        request({
          agent,
          // The agent keeps its connections by the name asked, not by where `connectPinned` goes.
          host: url.hostname,
          method: 'POST',
          path: `${url.pathname.replace(/\/+$/, '')}${PATHS[what]}`,
          headers: { Host: url.host, Authorization: bearerOf(token), ...headers },
        }),
    },
    options,
  )
}
