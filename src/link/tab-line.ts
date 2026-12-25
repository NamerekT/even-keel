import { Agent, request, type ClientRequest, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { encodeRecord, MAX_RECORD_BYTES, type FilesDone, type RecordHead, type TabChannel, type TabSink } from '../browser/live.js'
import type { MirrorHead } from '../browser/mirror-shape.js'
import { fail, noticeOf } from '../notice/notice.js'
import { connectPinned, frameReader } from './machine-transport.js'
import { bearerOf, HEARTBEAT_MS, MISSED_PULSES, TAB_CHANNEL_HEADER, TAB_FILE_HEADER, TAB_FILE_PATH, TAB_FRAME_PATH, TAB_PATH, type ConnectionToken, type TabLine } from './protocol.js'

const TIMEOUT_MS = 15_000
const ASSETS_AT_ONCE = 3

/** Carries a tab of this machine to its hub over a channel the hub named; resolves once the tab is shown there, throws why not. */
export type CarryTab = (channel: string, watch: (sink: TabSink) => Promise<TabChannel>) => Promise<void>

/** Frames go one after another over a connection of their own, kept while they go. */
class PinnedAgent extends Agent {
  constructor(private readonly token: ConnectionToken, private readonly timeoutMs: number, maxSockets = 1) {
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
    const files = new PinnedAgent(token, timeoutMs)
    // Apart from the frames and the mirror: a large picture must not hold up a press.
    const assets = new PinnedAgent(token, timeoutMs, ASSETS_AT_ONCE)
    let shown: TabChannel | undefined
    let over = false
    let quiet: NodeJS.Timeout | undefined
    const close = () => {
      if (over) return
      over = true
      clearTimeout(quiet)
      down.destroy()
      up.destroy()
      files.destroy()
      assets.destroy()
      shown?.close()
    }
    const heard = () => {
      clearTimeout(quiet)
      if (!over) quiet = setTimeout(close, heartbeatMs * MISSED_PULSES)
    }
    const record = async (body: Uint8Array, way: Agent = up, again = true): Promise<void> => {
      const sent = post(TAB_FRAME_PATH, way, { 'Content-Type': 'application/octet-stream', [TAB_CHANNEL_HEADER]: channel }, body)
      let response: IncomingMessage
      try {
        response = await answered(sent)
      } catch (error) {
        // The hub closes a connection idle for a few seconds, maybe just as a frame goes.
        if (over || !again || !sent.reusedSocket) throw error
        return record(body, way, false)
      }
      response.resume()
      await new Promise<void>((resolve, reject) => void response.once('end', resolve).once('error', reject))
      if (response.statusCode !== 200) throw new Error(`the hub answered ${response.statusCode} to a frame`)
    }
    const newest = new Map<string, Pick<RecordHead, 'files' | 'page'>>()
    let telling = false
    /** Tells the hub the tab's files and its state: only the newest of each while an earlier one is on its way. */
    const tell = async (what: 'files' | 'page', head: Pick<RecordHead, 'files' | 'page'>): Promise<void> => {
      newest.set(what, head)
      if (telling) return
      telling = true
      try {
        for (let next = newest.entries().next().value; next !== undefined && !over; next = newest.entries().next().value) {
          newest.delete(next[0])
          await record(encodeRecord(next[1]))
        }
      } catch {
        close()
      } finally {
        telling = false
      }
    }
    /** Takes a person's file from the hub as it comes. */
    const uploaded = async (to: TabChannel, { id, ask, name, size }: Extract<TabLine, { kind: 'upload' }>): Promise<string> => {
      const sent = post(TAB_FILE_PATH, files, { [TAB_CHANNEL_HEADER]: channel, [TAB_FILE_HEADER]: id }, '')
      sent.on('error', () => {})
      try {
        const response = await answered(sent).catch(() => {
          throw fail('browser.uploadBroken', { name })
        })
        // The person's own connection sets the pace from here; a dead way is the channel's to notice.
        sent.setTimeout(0)
        response.on('error', () => {})
        if (response.statusCode !== 200) throw new Error(`the hub answered ${response.statusCode} to a file`)
        return await to.upload({ ask, name, size }, response)
      } finally {
        sent.destroy()
      }
    }
    const answer = async (id: string, work: Promise<string | void>): Promise<void> => {
      const done: FilesDone = await work.then((file) => ({ id, ...(typeof file === 'string' && { file }) }), (error: unknown) => ({ id, failed: noticeOf(error) }))
      if (!over) await record(encodeRecord({ done })).catch(close)
    }

    const give = async (to: TabChannel, { id, url }: Extract<TabLine, { kind: 'asset' }>): Promise<void> => {
      const found = await to.asset?.(url).catch(() => undefined)
      const body = found === undefined ? undefined : encodeRecord({ asset: { id, type: found.type } }, found.body)
      if (!over) await record(body === undefined || body.length > MAX_RECORD_BYTES ? encodeRecord({ asset: { id } }) : body, assets).catch(close)
    }

    try {
      const opened = post(TAB_PATH, down, { 'Content-Type': 'application/json; charset=utf-8', Accept: 'text/event-stream' }, JSON.stringify({ channel }))
      const stream = await answered(opened)
      opened.setTimeout(0)
      opened.on('error', close)
      if (stream.statusCode !== 200) throw new Error(`the hub answered ${stream.statusCode} to a tab's channel`)
      const read = frameReader<TabLine>((line) => {
        if (over || shown === undefined) return
        if (line.kind === 'input') shown.input(line.input)
        else if (line.kind === 'cast') shown.cast?.(line.cast)
        else if (line.kind === 'asset') void give(shown, line)
        else if (line.kind === 'upload') void answer(line.id, uploaded(shown, line))
        else if (line.kind === 'choose') void answer(line.id, shown.choose(line.ask, line.files))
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
        mirror: async (batch) => {
          if (over) return
          const { body, ...mirror } = batch ?? { body: undefined }
          try {
            await record(encodeRecord({ mirror: batch === null ? null : (mirror as MirrorHead) }, body))
          } catch (error) {
            close()
            throw error
          }
        },
        files: (files) => void tell('files', { files }),
        page: (page) => void tell('page', { page }),
        // An answer, not a state: a newer one does not stand for it.
        place: (place, jpeg) => void (over || record(encodeRecord({ place }, jpeg)).catch(close)),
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
