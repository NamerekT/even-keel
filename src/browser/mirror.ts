import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { deflate } from 'node:zlib'
import type { CDPSession, Page } from 'playwright-core'
import { Hidden } from './hidden.js'
import type { Look } from './mirror-look.js'
import { BOXES, caretAt, DOC, fetched, fileOf, full, LOOK, pending, placeOf, recording, scrollTo, STOP, type Told } from './mirror-page.js'
import { isAssetType, type MirrorBatch, type PageAsset, type PicturedBox } from './mirror-shape.js'
import type { OnElement } from './tab-input.js'
import { within } from './wait.js'

/** A page that says nothing in this long is on its way to another one. */
const ASK_MS = 1_000
const FETCH_MS = 15_000
/** A page too busy to say what it shows is not checked. */
const LOOK_MS = 5_000
/** A longer batch, characters or bytes on the way, is a page to be shown as a picture. */
const MAX_CHARS = 64_000_000
const MAX_BYTES = 7 * 1024 * 1024
/** More than this waiting for a slow way is dropped, and the page is told whole again once the way is free. */
const MAX_WAITING = 24_000_000

const packed = promisify<Buffer, { level: number }, Buffer>(deflate)

interface Deps {
  /** Carries a batch on; resolves when the next one may come. `null` — the page cannot be mirrored. */
  batch: (batch: MirrorBatch | null) => Promise<void>
  /** `pictures` is another now. */
  changed: () => void
}

type Waiting = Omit<Told, 'pictures' | 'failed' | 'files'> & { chars: number }

/**
 * The markup of a page and its changes for as long as somebody watches the mirror (BTN-2369, `docs/browser/mirror.md`):
 * recorded in the page itself, scrubbed here, one batch on its way at a time.
 */
export class Mirror {
  /** A part of the page that only a picture shows is in view. */
  pictures = false
  private readonly name = `ek${randomBytes(12).toString('hex')}`
  private readonly pieces: string[] = []
  private chars = 0
  private script: string | undefined
  private waiting: Waiting[] = []
  private sending = false
  /** What the password fields held when the page last spoke. */
  private typing: readonly string[] = []
  private over = false
  /** What waited was dropped: nothing goes until the page is told whole again. */
  private behind = false
  private readonly onCalled = ({ name, payload }: { name: string; payload: string }) => {
    if (name === this.name) this.took(payload)
  }

  constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly hidden: Hidden | undefined,
    private readonly deps: Deps,
  ) {}

  async start(): Promise<void> {
    this.cdp.on('Runtime.bindingCalled', this.onCalled)
    await this.cdp.send('Runtime.enable')
    await this.cdp.send('Page.enable')
    await this.cdp.send('Runtime.addBinding', { name: this.name })
    const source = recording(this.name)
    this.script = (await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier
    await this.run(source)
  }

  async stop(): Promise<void> {
    this.over = true
    this.waiting = []
    this.typed([])
    this.cdp.off('Runtime.bindingCalled', this.onCalled)
    if (this.script !== undefined) await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.script }).catch(() => {})
    await this.run(STOP).catch(() => {})
    await this.cdp.send('Runtime.removeBinding', { name: this.name }).catch(() => {})
    await this.cdp.send('Runtime.disable').catch(() => {})
  }

  /** The page whole once more; `anew` — for everybody, not only for who joins. */
  async full(anew = false): Promise<void> {
    await this.run(full(anew)).catch(() => {})
  }

  /** What the check of the mirror sees of the page; `undefined` — it does not say. */
  async look(): Promise<Look | undefined> {
    const asked = this.cdp.send('Runtime.evaluate', { expression: LOOK, awaitPromise: true, returnByValue: true }).then(({ result }) => result.value as Look | undefined)
    return within(asked.catch(() => undefined), LOOK_MS)
  }

  /** Tells the page whole again, for everybody; the id of its document then. */
  async redraw(): Promise<string | undefined> {
    await this.full(true)
    return (await this.ask(DOC)) as string | undefined
  }

  async boxes(): Promise<PicturedBox[]> {
    return ((await this.ask(BOXES)) as PicturedBox[] | undefined) ?? []
  }

  /** `null` — the element is gone; `undefined` — the page does not say. */
  async placeOf(on: OnElement): Promise<{ x: number; y: number } | null | undefined> {
    return (await this.ask(placeOf(on))) as { x: number; y: number } | null | undefined
  }

  async scroll({ id, x, y }: { id: number; x: number; y: number }): Promise<void> {
    await this.ask(scrollTo(id, x, y))
  }

  async caret({ id, start, end }: { id: number; start: number; end: number }): Promise<void> {
    await this.ask(caretAt(id, start, end))
  }

  /** What the page has loaded by this address, else what it is given when it asks again itself: nothing goes out in its stead. */
  async asset(url: string): Promise<PageAsset | undefined> {
    const kept = await this.kept(url).catch(() => undefined)
    if (kept !== undefined) return kept
    // Fetched while the page's picture is on its way, the answer takes the picture's place in what the page has loaded,
    // and one of another site it may not read.
    if ((await this.settled(pending(url, FETCH_MS))) === true) return undefined
    const late = await this.kept(url).catch(() => undefined)
    if (late !== undefined) return late
    const found = (await this.settled(fetched(url))) as { type: string; data: string } | null | undefined
    return found == null || !isAssetType(found.type) ? undefined : { type: found.type, body: Buffer.from(found.data, 'base64') }
  }

  /** What a promise of the page comes to; `undefined` — the page does not say. */
  private async settled(expression: string): Promise<unknown> {
    const { result } = await this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: FETCH_MS }).catch(() => ({ result: undefined }))
    return result?.value as unknown
  }

  private async file(url: string): Promise<void> {
    const found = await this.asset(url).catch(() => undefined)
    await this.run(fileOf(url, found?.type === 'text/css' ? Buffer.from(found.body).toString('utf8') : null)).catch(() => {})
  }

  private async kept(url: string): Promise<PageAsset | undefined> {
    const { frameTree } = await this.cdp.send('Page.getResourceTree')
    const trees = [frameTree]
    for (let tree = trees.pop(); tree !== undefined; tree = trees.pop()) {
      trees.push(...(tree.childFrames ?? []))
      const found = tree.resources.find((each) => each.url === url)
      if (found === undefined || found.failed === true || !isAssetType(found.mimeType)) continue
      const { content, base64Encoded } = await this.cdp.send('Page.getResourceContent', { frameId: tree.frame.id, url })
      if (content !== '') return { type: found.mimeType, body: Buffer.from(content, base64Encoded ? 'base64' : 'utf8') }
    }
    return undefined
  }

  private took(payload: string): void {
    if (this.over) return
    this.pieces.push(payload.slice(1))
    this.chars += payload.length
    if (this.chars > MAX_CHARS) return this.fail()
    if (payload.startsWith('+')) return
    const chars = this.chars
    const text = this.pieces.join('')
    this.pieces.length = 0
    this.chars = 0
    let told: Told
    try {
      told = JSON.parse(text) as Told
    } catch {
      return
    }
    if (told.failed !== undefined) return this.fail()
    this.typed(told.secrets)
    for (const url of told.files ?? []) void this.file(url)
    if (told.pictures !== this.pictures) {
      this.pictures = told.pictures
      this.deps.changed()
    }
    if (told.events.length === 0) return
    if (told.full) this.behind = false
    if (this.behind) return
    const last = this.waiting.at(-1)
    if (!told.full && last !== undefined && !last.full && last.doc === told.doc) {
      last.events.push(...told.events)
      last.secrets.push(...told.secrets)
      last.chars += chars
    } else this.waiting.push({ doc: told.doc, full: told.full, width: told.width, height: told.height, dark: told.dark, secrets: told.secrets, events: told.events, chars })
    if (this.waiting.length > 1 && this.waiting.reduce((sum, each) => sum + each.chars, 0) > MAX_WAITING) {
      this.waiting = []
      this.behind = true
    }
    void this.send()
  }

  /** A password is remembered once it is typed whole: each of its beginnings would hide the words of every page alike. */
  private typed(now: readonly string[]): void {
    for (const last of this.typing) if (!now.some((value) => value.startsWith(last) || last.startsWith(value))) this.hidden?.add(last)
    this.typing = now
  }

  private async send(): Promise<void> {
    if (this.sending) return
    this.sending = true
    try {
      for (let next = this.waiting.shift(); next !== undefined; next = this.waiting.shift()) {
        const { events, secrets, chars: _, ...head } = next
        const typing = new Hidden()
        for (const each of secrets) typing.add(each)
        const clean = scrubbed(events, { scrub: (text) => typing.scrub(this.hidden?.scrub(text) ?? text) })
        const body = await packed(Buffer.from(JSON.stringify(clean)), { level: 4 })
        if (this.over) return
        if (body.length > MAX_BYTES) return this.fail()
        await this.deps.batch({ ...head, checks: true, body })
        if (this.behind && this.waiting.length === 0) await this.full(true)
      }
    } catch {
      // The way of the batches broke: whoever carries them closes the channel.
    } finally {
      this.sending = false
    }
  }

  private fail(): void {
    this.pieces.length = 0
    this.chars = 0
    this.waiting = []
    void this.deps.batch(null).catch(() => {})
  }

  private async run(expression: string): Promise<unknown> {
    return (await this.cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value as unknown
  }

  private ask(expression: string): Promise<unknown> {
    return within(this.run(expression).catch(() => undefined), ASK_MS)
  }
}

/** The names the mirror is built by: a password that happens to be one of them must not break it. */
const BUILT_BY = new Set(['tagName', 'tag', 'type'])

/** Every text of the events without the passwords: value by value, for in the JSON a password of digits would be an id too. */
export function scrubbed(events: unknown[], hidden: Pick<Hidden, 'scrub'>): unknown[] {
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') return value === '' ? value : hidden.scrub(value)
    if (Array.isArray(value)) return value.map(clean)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, BUILT_BY.has(key) ? each : clean(each)]))
  }
  return events.map(clean)
}
