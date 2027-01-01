import type { Agent, ClientRequest, IncomingMessage } from 'node:http'
import { encodeRecord, MAX_RECORD_BYTES, type FilesDone, type RecordHead, type TabChannel, type TabSink, type VideoHead } from '../browser/live.js'
import type { MirrorHead } from '../browser/mirror-shape.js'
import { fail, noticeOf } from '../notice/notice.js'
import { frameReader } from './frames.js'
import { HEARTBEAT_MS, MISSED_PULSES, TAB_CHANNEL_HEADER, TAB_FILE_HEADER, type TabLine } from './protocol.js'

export const TAB_TIMEOUT_MS = 15_000
const ASSETS_AT_ONCE = 3
/** A piece of the video is answered once a viewer has it: over one connection the next would wait for that. */
const VIDEO_AT_ONCE = 6
/** Pieces of sound waiting for their way, of 60 ms each: past them new ones are dropped, for late sound is noise. */
const SOUND_WAITING = 10

/** Carries a tab of this machine to its hub over a channel the hub named; resolves once the tab is shown there, throws why not. */
export type CarryTab = (channel: string, watch: (sink: TabSink) => Promise<TabChannel>) => Promise<void>

/** The three addresses of the hub a tab goes by: its channel, a record of it, a person's file for it. */
export type TabPost = 'open' | 'frame' | 'file'

/** How a computer reaches its hub: a machine by its token (`pinned-tabs.ts`), the desktop app by the sign-in of its page. */
export interface TabWay {
  /** Connections kept while the tab is watched, that many at once. */
  agent(maxSockets: number): Agent
  /** A POST there under the computer's own right, its body not sent yet. */
  post(what: TabPost, agent: Agent, headers: Record<string, string | number>): ClientRequest
}

/** The watched tab's way to its hub (BTN-2208, `docs/browser/live.md`), apart from everything else that goes there. */
export function carryTabs(way: TabWay, options: { heartbeatMs?: number; timeoutMs?: number } = {}): CarryTab {
  const { heartbeatMs = HEARTBEAT_MS, timeoutMs = TAB_TIMEOUT_MS } = options
  const post = (what: TabPost, agent: Agent, headers: Record<string, string | number>, body: string | Uint8Array): ClientRequest => {
    const sent = way.post(what, agent, { 'Content-Length': Buffer.byteLength(body), ...headers })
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
    const down = way.agent(1)
    // Frames go one after another over a connection of their own, kept while they go.
    const up = way.agent(1)
    const files = way.agent(1)
    // Apart from the frames and the mirror: a large picture must not hold up a press.
    const assets = way.agent(ASSETS_AT_ONCE)
    // The pieces come over them in any order: the hub puts them back by their numbers.
    const film = way.agent(VIDEO_AT_ONCE)
    // One connection keeps the sound in its order, and no frame holds it up.
    const voice = way.agent(1)
    let spoken = Promise.resolve()
    let unsaid = 0
    let pieces = 0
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
      film.destroy()
      voice.destroy()
      shown?.close()
    }
    const heard = () => {
      clearTimeout(quiet)
      if (!over) quiet = setTimeout(close, heartbeatMs * MISSED_PULSES)
    }
    const record = async (body: Uint8Array, by: Agent = up, again = true): Promise<void> => {
      const sent = post('frame', by, { 'Content-Type': 'application/octet-stream', [TAB_CHANNEL_HEADER]: channel }, body)
      let response: IncomingMessage
      try {
        response = await answered(sent)
      } catch (error) {
        // The hub closes a connection idle for a few seconds, maybe just as a frame goes.
        if (over || !again || !sent.reusedSocket) throw error
        return record(body, by, false)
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
      // The hub's page server takes a POST only as JSON (`typeVerdict` in `src/guard.ts`).
      const sent = post('file', files, { 'Content-Type': 'application/json', [TAB_CHANNEL_HEADER]: channel, [TAB_FILE_HEADER]: id }, '')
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
      const opened = post('open', down, { 'Content-Type': 'application/json; charset=utf-8', Accept: 'text/event-stream' }, JSON.stringify({ channel }))
      const stream = await answered(opened)
      opened.setTimeout(0)
      opened.on('error', close)
      if (stream.statusCode !== 200) throw new Error(`the hub answered ${stream.statusCode} to a tab's channel`)
      const read = frameReader<TabLine>((line) => {
        if (over || shown === undefined) return
        if (line.kind === 'input') shown.input(line.input)
        else if (line.kind === 'cast') shown.cast?.(line.cast)
        else if (line.kind === 'key') shown.key?.()
        else if (line.kind === 'asset') void give(shown, line)
        else if (line.kind === 'upload') void answer(line.id, uploaded(shown, line))
        else if (line.kind === 'choose') void answer(line.id, shown.choose(line.ask, line.files, line.at))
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
        video: async (piece) => {
          if (over) return
          const { info, body, ...video } = piece ?? { info: undefined, body: undefined }
          const head: RecordHead = piece === null ? { n: ++pieces, video: null } : { n: ++pieces, info: info!, video: video as VideoHead }
          try {
            await record(encodeRecord(head, body), film)
          } catch (error) {
            close()
            throw error
          }
        },
        sound: (packets) => {
          if (over || unsaid >= SOUND_WAITING) return
          unsaid++
          spoken = spoken.then(() => (over ? undefined : record(encodeRecord({ sound: true }, packets), voice))).catch(close).finally(() => void unsaid--)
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
