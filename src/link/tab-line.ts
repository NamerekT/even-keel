import { Agent, request, type ClientRequest, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { encodeRecord, MAX_RECORD_BYTES, type TabChannel, type TabSink } from '../browser/live.js'
import { noticeOf } from '../notice/notice.js'
import { connectPinned, frameReader } from './machine-transport.js'
import { bearerOf, HEARTBEAT_MS, MISSED_PULSES, TAB_CHANNEL_HEADER, TAB_FRAME_PATH, TAB_PATH, type ConnectionToken, type TabLine } from './protocol.js'

const TIMEOUT_MS = 15_000

/** Carries a tab of this machine to its hub over a channel the hub named; resolves once the tab is shown there, throws why not. */
export type CarryTab = (channel: string, watch: (sink: TabSink) => Promise<TabChannel>) => Promise<void>

/** Frames go one after another over a connection of their own, kept while they go. */
class PinnedAgent extends Agent {
  constructor(private readonly token: ConnectionToken, private readonly timeoutMs: number) {
    super({ keepAlive: true, maxSockets: 1 })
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

/** The watched tab's way to a hub over HTTPS (BTN-2208, `docs/browser/live.md`), apart from the link's stream and posts. */
export function httpsTabs(token: ConnectionToken, options: { heartbeatMs?: number; timeoutMs?: number } = {}): CarryTab {
  const { heartbeatMs = HEARTBEAT_MS, timeoutMs = TIMEOUT_MS } = options
  const url = new URL(token.hub)
  const post = (path: string, agent: Agent, headers: Record<string, string | number>, body: string | Uint8Array): ClientRequest => {
    const sent = request({
      agent,
      // The agent keeps its connections by the name asked, not by where `connectPinned` goes.
      host: url.hostname,
      method: 'POST',
      path: `${url.pathname.replace(/\/+$/, '')}${path}`,
      headers: { Host: url.host, Authorization: bearerOf(token), 'Content-Length': Buffer.byteLength(body), ...headers },
    })
    sent.end(body)
    return sent
  }
  const answered = (sent: ClientRequest) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      sent.setTimeout(timeoutMs, () => sent.destroy(new Error(`no answer from the hub in ${timeoutMs} ms`)))
      sent.once('response', resolve)
      sent.once('error', reject)
    })

  return async (channel, watch) => {
    const down = new PinnedAgent(token, timeoutMs)
    const up = new PinnedAgent(token, timeoutMs)
    let shown: TabChannel | undefined
    let over = false
    let quiet: NodeJS.Timeout | undefined
    const close = () => {
      if (over) return
      over = true
      clearTimeout(quiet)
      down.destroy()
      up.destroy()
      shown?.close()
    }
    const heard = () => {
      clearTimeout(quiet)
      if (!over) quiet = setTimeout(close, heartbeatMs * MISSED_PULSES)
    }
    const record = async (body: Uint8Array, again = true): Promise<void> => {
      const sent = post(TAB_FRAME_PATH, up, { 'Content-Type': 'application/octet-stream', [TAB_CHANNEL_HEADER]: channel }, body)
      let response: IncomingMessage
      try {
        response = await answered(sent)
      } catch (error) {
        // The hub closes a connection idle for a few seconds, maybe just as a frame goes.
        if (over || !again || !sent.reusedSocket) throw error
        return record(body, false)
      }
      response.resume()
      await new Promise<void>((resolve, reject) => void response.once('end', resolve).once('error', reject))
      if (response.statusCode !== 200) throw new Error(`the hub answered ${response.statusCode} to a frame`)
    }

    try {
      const opened = post(TAB_PATH, down, { 'Content-Type': 'application/json; charset=utf-8', Accept: 'text/event-stream' }, JSON.stringify({ channel }))
      const stream = await answered(opened)
      opened.setTimeout(0)
      opened.on('error', close)
      if (stream.statusCode !== 200) throw new Error(`the hub answered ${stream.statusCode} to a tab's channel`)
      const read = frameReader<TabLine>((line) => {
        if (!over && line.kind === 'input') shown?.input(line.input)
      })
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => {
        heard()
        read(chunk)
      })
      stream.once('close', close).once('error', close)
      heard()
      const watched = await watch({
        frame: async (frame) => {
          const body = encodeRecord({ info: frame.info }, frame.jpeg)
          if (over || body.length > MAX_RECORD_BYTES) return
          try {
            await record(body)
          } catch (error) {
            close()
            throw error
          }
        },
        ended: (why) => void record(encodeRecord({ end: why })).catch(() => {}).finally(close),
      }).catch(async (error: unknown) => {
        // By the channel itself: closed without a word, it would reach the hub as a broken one before the command's answer.
        await record(encodeRecord({ end: noticeOf(error) })).catch(() => {})
        throw error
      })
      if (over) {
        watched.close()
        throw new Error('the way to the hub broke while the tab was opening')
      }
      shown = watched
    } catch (error) {
      close()
      throw error
    }
  }
}
