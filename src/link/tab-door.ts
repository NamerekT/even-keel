import { randomUUID } from 'node:crypto'
import type { TabChannel, TabFrame, TabSink } from '../browser/live.js'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import type { TabLine } from './protocol.js'

/** How long a machine may take to open the channel and find the tab. */
const OPEN_MS = 10_000

/** The machine's stream of one channel, as the hub's server holds it. */
export interface TabStream {
  /** The `Authorization` that opened it: the frames come under the same one. */
  authorization: string
  send(line: TabLine): void
  close(): void
}

interface Channel {
  machine: string
  name: string
  sink: TabSink
  stream: TabStream | undefined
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
      this.channels.set(id, { machine, name, sink, stream: undefined, refuse: reject })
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
    return {
      input: (input) => this.channels.get(id)?.stream?.send({ kind: 'input', input }),
      close: () => this.forget(id),
    }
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
  }
}
