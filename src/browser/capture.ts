import { randomUUID } from 'node:crypto'
import type { BrowserContext, CDPSession, Page } from 'playwright-core'
import { CAPTURE, CAPTURE_URL, TOLD, type CaptureSize, type CaptureSource, type Told } from './capture-page.js'

/** The hidden page stays this long after its last capture: a person goes from tab to tab. */
const KEEP_MS = 10_000

export type CapturedFrame = Extract<Told, { is: 'frame' }> & { body: Uint8Array }

export interface CaptureEvents {
  /** The tab is being taken, anew at each new size and at some wakes: its frames wait until this is done. */
  opened(): Promise<void>
  frame(frame: CapturedFrame): void
  still(): void
  /** Opus packets of its sound (`soundPackets`), while it is heard and not silent. */
  sound?(packets: Uint8Array): void
  /** It is over, and gives nothing more. */
  failed(why: string): void
}

/** One tab as video, with its sound, or as sound alone. */
export interface Capturing {
  /** Frames up to number `limit` may be made; `slow` — they wait in the way, so a moving page goes at the plain density. */
  grant(limit: number, slow: boolean): void
  /** The next frame is a key one, of the page as it stands if nothing moves. */
  key(): void
  /** `null` — no picture is taken. */
  resize(size: CaptureSize | null): void
  /** The tab's sound is taken too (BTN-2481). */
  hear(on: boolean): void
  sleep(): void
  wake(): void
  hold(on: boolean): void
  close(): void
}

/** The page the captures live in: its CDP session, and what it captures a tab by. */
export interface CaptureRoom {
  cdp: Pick<CDPSession, 'send' | 'on'>
  sourceOf(page: Page): Promise<CaptureSource>
  onClose(gone: () => void): void
  close(): Promise<void>
}

const call = (cdp: CaptureRoom['cdp'], ...given: unknown[]) =>
  void cdp.send('Runtime.evaluate', { expression: `evenKeelCapture(${given.map((each) => JSON.stringify(each)).join(', ')})` }).catch(() => {})

/** The captures of one browser (BTN-2480, `docs/browser/live.md`). Their page is opened for the first and goes after the last. */
export class Capture {
  private room: Promise<CaptureRoom> | undefined
  private readonly events = new Map<string, CaptureEvents>()
  private readonly sources = new Map<string, CaptureSource>()
  private readonly ears = new Map<string, (audible: boolean) => void>()
  private idle: NodeJS.Timeout | undefined

  constructor(
    private readonly open: () => Promise<CaptureRoom>,
    private readonly log: (line: string) => void,
    private readonly keepMs = KEEP_MS,
  ) {}

  /** Tells whether the tab makes sound (BTN-2481), at once and at each change, until what it returns is called. */
  listen(page: Page, told: (audible: boolean) => void): () => void {
    const id = randomUUID()
    clearTimeout(this.idle)
    this.ears.set(id, told)
    const say = (room: CaptureRoom, what: string, ...given: unknown[]) => call(room.cdp, id, what, ...given)
    void (async () => {
      const room = await (this.room ?? this.enter())
      const source = await room.sourceOf(page)
      if (this.ears.has(id)) say(room, 'listen', source)
    })().catch(() => {})
    return () => {
      if (!this.ears.delete(id)) return
      void this.room?.then((room) => say(room, 'deaf')).catch(() => {})
      this.rest()
    }
  }

  async start(page: Page, size: CaptureSize | null, events: CaptureEvents, hear = false): Promise<Capturing> {
    const id = randomUUID()
    clearTimeout(this.idle)
    this.events.set(id, events)
    try {
      const room = await (this.room ?? this.enter())
      const say = (what: string, ...given: unknown[]) => call(room.cdp, id, what, ...given)
      const source = await room.sourceOf(page)
      this.sources.set(id, source)
      say('start', source, size, hear)
      return {
        grant: (limit, slow) => say('grant', limit, slow),
        key: () => say('key'),
        resize: (next) => say('begin', next),
        hear: (on) => say('hear', on),
        sleep: () => say('sleep'),
        wake: () => say('wake'),
        hold: (on) => say('hold', on),
        close: () => {
          say('end')
          this.left(id)
        },
      }
    } catch (error) {
      this.left(id)
      this.fell((error as Error).message)
      throw error
    }
  }

  private fell(why: string): void {
    this.log(`browser: a tab goes as pictures, its video failed: ${why.split('\n', 1)[0]}`)
  }

  private left(id: string): void {
    this.events.delete(id)
    this.done(id)
    this.rest()
  }

  /** With nobody to capture or listen to, the page goes in a while. */
  private rest(): void {
    if (this.events.size > 0 || this.ears.size > 0) return
    clearTimeout(this.idle)
    this.idle = setTimeout(() => {
      const { room } = this
      this.room = undefined
      void room?.then((each) => each.close()).catch(() => {})
    }, this.keepMs).unref()
  }

  private done(id: string): void {
    const source = this.sources.get(id)
    this.sources.delete(id)
    if (source !== undefined && 'done' in source) source.done?.()
  }

  private enter(): Promise<CaptureRoom> {
    const room: Promise<CaptureRoom> = this.open().then(async (made) => {
      made.cdp.on('Runtime.bindingCalled', ({ name, payload }) => void (name === TOLD && this.told(payload)))
      made.onClose(() => {
        if (this.room !== room) return
        this.room = undefined
        const left = [...this.events.values()]
        if (left.length > 0) this.fell('the page of the captures is gone')
        this.events.clear()
        for (const id of [...this.sources.keys()]) this.done(id)
        for (const events of left) events.failed('the page of the captures is gone')
        for (const told of this.ears.values()) told(false)
        this.ears.clear()
      })
      await made.cdp.send('Runtime.enable')
      await made.cdp.send('Runtime.addBinding', { name: TOLD })
      await made.cdp.send('Runtime.evaluate', { expression: CAPTURE })
      return made
    })
    this.room = room
    room.catch(() => {
      if (this.room === room) this.room = undefined
    })
    return room
  }

  private told(payload: string): void {
    const [space, line] = [payload.indexOf(' '), payload.indexOf('\n')]
    const [id, head] = [payload.slice(0, space), JSON.parse(payload.slice(space + 1, line)) as Told]
    if (head.is === 'audible') return this.ears.get(id)?.(head.on)
    const events = this.events.get(id)
    if (events === undefined) return
    if (head.is === 'frame') return events.frame({ ...head, body: Buffer.from(payload.slice(line + 1), 'base64') })
    if (head.is === 'sound') return events.sound?.(Buffer.from(payload.slice(line + 1), 'base64'))
    if (head.is === 'still') return events.still()
    if (head.is === 'wants') {
      const source = this.sources.get(id)
      if (source === undefined || !('stream' in source)) return
      let stream = ''
      try {
        stream = source.stream()
      } catch {
        // The view is gone: with no id the page fails the capture and says so.
      }
      return void this.room?.then(({ cdp }) => call(cdp, id, 'take', stream)).catch(() => {})
    }
    if (head.is === 'opened') {
      const go = () => void this.room?.then(({ cdp }) => call(cdp, id, 'laid', head.at)).catch(() => {})
      return void events.opened().then(go, go)
    }
    this.left(id)
    this.fell(head.why)
    events.failed(head.why)
  }
}

/** The hidden page of a launched browser: one of the extension that `captureFlags` brought. */
export async function captureRoom(context: BrowserContext, opened: (page: Page) => void): Promise<CaptureRoom> {
  const page = await context.newPage()
  opened(page)
  try {
    await page.goto(CAPTURE_URL)
    return {
      cdp: await context.newCDPSession(page),
      sourceOf: async (tab) => {
        const cdp = await context.newCDPSession(tab)
        try {
          return { target: (await cdp.send('Target.getTargetInfo')).targetInfo.targetId }
        } finally {
          await cdp.detach().catch(() => {})
        }
      },
      onClose: (gone) => void page.once('close', gone).once('crash', gone),
      close: () => page.close(),
    }
  } catch (error) {
    await page.close().catch(() => {})
    throw error
  }
}
