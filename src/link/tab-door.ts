import { randomUUID } from 'node:crypto'
import type { AssetDone, FilesDone, FilesState, PageState, TabChannel, TabFrame, TabSink, TabVideo } from '../browser/live.js'
import type { MirrorBatch, PageAsset } from '../browser/mirror-shape.js'
import type { PickedPlace } from '../browser/place.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import type { TabLine } from './protocol.js'

/** How long a machine may take to open the channel and find the tab. */
const OPEN_MS = 10_000
/** An asset the machine does not give in this long is none. */
const ASSET_MS = 20_000

/** The machine's stream of one channel, as the hub's server holds it. */
export interface TabStream {
  /** The `Authorization` that opened it: the frames come under the same one. */
  authorization: string
  send(line: TabLine): void
  close(): void
}

/** A person's file as the machine takes it. */
export interface FileBody {
  size: number
  bytes: AsyncIterable<Uint8Array>
}

/** An upload or a choice the machine has not answered yet. */
interface Job {
  /** Given to the machine once. */
  body: FileBody | undefined
  resolve: (file: string | undefined) => void
  reject: (error: Error) => void
}

interface Channel {
  machine: string
  name: string
  sink: TabSink
  stream: TabStream | undefined
  jobs: Map<string, Job>
  /** Those waiting for an asset, by the id asked under. */
  assets: Map<string, (asset: PageAsset | undefined) => void>
  /** The number of the video's next piece, and those that came before their turn. */
  video: { next: number; early: Map<number, () => void> }
  /** Lets the opening go with the reason. */
  refuse: (error: Error) => void
}

/** The hub's end of the watched tabs of machines elsewhere (BTN-2208, `docs/browser/live.md`): a stream and its frames by the channel's id. */
export class TabDoor {
  private readonly channels = new Map<string, Channel>()

  constructor(private readonly openMs: number = OPEN_MS) {}

  /** `ask` tells the machine the channel's id and resolves once it shows the tab there; its refusal is thrown on. */
  async open(machine: string, name: string, sink: TabSink, ask: (channel: string) => Promise<void>): Promise<TabChannel> {
    const id = randomUUID()
    let timer: NodeJS.Timeout | undefined
    const refused = new Promise<never>((_, reject) => {
      this.channels.set(id, { machine, name, sink, stream: undefined, jobs: new Map(), assets: new Map(), video: { next: 1, early: new Map() }, refuse: reject })
      timer = setTimeout(() => reject(fail('browser.noPicture', { name })), this.openMs)
    })
    try {
      await Promise.race([ask(id), refused])
      if (this.channels.get(id)?.stream === undefined) throw fail('browser.channelLost', { name })
    } catch (error) {
      this.forget(id)
      throw error
    } finally {
      clearTimeout(timer)
    }
    const job = async (line: (job: string) => TabLine, body?: FileBody): Promise<string | undefined> => {
      const channel = this.channels.get(id)
      if (channel?.stream === undefined) throw fail('browser.channelLost', { name })
      const jobId = randomUUID()
      const done = new Promise<string | undefined>((resolve, reject) => channel.jobs.set(jobId, { body, resolve, reject }))
      channel.stream.send(line(jobId))
      return done
    }
    return {
      input: (input) => this.channels.get(id)?.stream?.send({ kind: 'input', input }),
      cast: (cast) => this.channels.get(id)?.stream?.send({ kind: 'cast', cast }),
      key: () => this.channels.get(id)?.stream?.send({ kind: 'key' }),
      asset: (url) =>
        new Promise((resolve) => {
          const channel = this.channels.get(id)
          if (channel?.stream === undefined) return resolve(undefined)
          const asked = randomUUID()
          const late = setTimeout(() => this.asset(id, { id: asked }, new Uint8Array()), ASSET_MS)
          channel.assets.set(asked, (asset) => {
            clearTimeout(late)
            resolve(asset)
          })
          channel.stream.send({ kind: 'asset', id: asked, url })
        }),
      upload: async (file, bytes) => {
        const came = await job((each) => ({ kind: 'upload', id: each, ...file }), { size: file.size, bytes })
        if (came === undefined) throw fail('browser.uploadBroken', { name: file.name })
        return came
      },
      choose: async (ask, files, at) => void (await job((each) => ({ kind: 'choose', id: each, ask, files, ...(at !== undefined && { at }) }))),
      close: () => this.forget(id),
    }
  }

  /** The files of the tab as the machine told them; `false` — nobody waits for them any more. */
  files(id: string, state: FilesState): boolean {
    this.channels.get(id)?.sink.files(state)
    return this.channels.has(id)
  }

  /** What the tab is and who drives it, as `files`. */
  page(id: string, state: PageState): boolean {
    this.channels.get(id)?.sink.page(state)
    return this.channels.has(id)
  }

  /** The answer to a `point`, as `files`. */
  place(id: string, picked: PickedPlace, jpeg: Uint8Array): boolean {
    this.channels.get(id)?.sink.place(picked, jpeg)
    return this.channels.has(id)
  }

  /** The machine's answer to an upload or a choice; `false` — nobody waits for the tab any more. */
  done(id: string, { id: jobId, file, failed }: FilesDone): boolean {
    const channel = this.channels.get(id)
    const job = channel?.jobs.get(jobId)
    channel?.jobs.delete(jobId)
    if (failed === undefined) job?.resolve(file)
    else job?.reject(new NoticeError(failed))
    return channel !== undefined
  }

  /** The bytes of the upload `job`, once; `undefined` — the channel waits for none by this id. */
  body(id: string, job: string): FileBody | undefined {
    const upload = this.channels.get(id)?.jobs.get(job)
    const body = upload?.body
    if (upload !== undefined) upload.body = undefined
    return body
  }

  /** The machine's stream of a channel; `undefined` — nobody waits for it, or not from this machine. Returns what its end calls. */
  stream(id: string, machine: string, stream: TabStream): (() => void) | undefined {
    const channel = this.channels.get(id)
    if (channel === undefined || channel.machine !== machine || channel.stream !== undefined) return undefined
    channel.stream = stream
    return () => this.lost(id)
  }

  /** Whether a frame may be read at all: no query of the database a frame. */
  takes(id: string, authorization: string | undefined): boolean {
    const stream = this.channels.get(id)?.stream
    return stream !== undefined && stream.authorization === authorization
  }

  /** Resolves when the next frame may come; `false` — nobody waits for it any more. */
  async frame(id: string, frame: TabFrame): Promise<boolean> {
    const channel = this.channels.get(id)
    if (channel === undefined) return false
    await channel.sink.frame(frame)
    return this.channels.has(id)
  }

  /** A piece of the tab's sound, as `files`. */
  sound(id: string, packets: Uint8Array): boolean {
    this.channels.get(id)?.sink.sound?.(packets)
    return this.channels.has(id)
  }

  /** The mirror's next batch, as `frame`. */
  async mirror(id: string, batch: MirrorBatch | null): Promise<boolean> {
    const channel = this.channels.get(id)
    if (channel === undefined) return false
    await channel.sink.mirror?.(batch)
    return this.channels.has(id)
  }

  /** Piece `n` of the video, given on in its turn; resolves as `TabSink.video` does. */
  async video(id: string, n: number, piece: TabVideo | null): Promise<boolean> {
    const film = this.channels.get(id)?.video
    // Sent once more, for its first answer was lost.
    if (film !== undefined && n < film.next) return true
    if (film !== undefined && n > film.next) {
      await new Promise<void>((resolve) => {
        film.early.get(n)?.()
        film.early.set(n, resolve)
      })
    }
    const channel = this.channels.get(id)
    if (channel === undefined) return false
    if (n < channel.video.next) return true
    channel.video.next = n + 1
    const taken = channel.sink.video?.(piece)
    channel.video.early.get(n + 1)?.()
    channel.video.early.delete(n + 1)
    await taken
    return this.channels.has(id)
  }

  /** The machine's answer to an asset asked for; no `type` — it has none. */
  asset(id: string, { id: asked, type }: AssetDone, body: Uint8Array): boolean {
    const channel = this.channels.get(id)
    const taken = channel?.assets.get(asked)
    channel?.assets.delete(asked)
    taken?.(type === undefined ? undefined : { type, body })
    return channel !== undefined
  }

  /** The machine told why the tab is over, or why it does not open. */
  ended(id: string, why: Notice): void {
    const channel = this.channels.get(id)
    if (channel === undefined) return
    channel.refuse(new NoticeError(why))
    this.forget(id)
    channel.sink.ended(why)
  }

  /** The machine's connection is gone or its token revoked. */
  drop(machine: string): void {
    for (const [id, channel] of [...this.channels]) if (channel.machine === machine) this.lost(id)
  }

  private lost(id: string): void {
    const channel = this.channels.get(id)
    if (channel !== undefined) this.ended(id, notice('browser.channelLost', { name: channel.name }))
  }

  private forget(id: string): void {
    const channel = this.channels.get(id)
    this.channels.delete(id)
    channel?.stream?.close()
    for (const taken of channel?.assets.values() ?? []) taken(undefined)
    for (const turn of channel?.video.early.values() ?? []) turn()
    for (const job of channel?.jobs.values() ?? []) job.reject(fail('browser.channelLost', { name: channel!.name }))
  }
}
