import type { Hidden } from './hidden.js'
import { pick, placed, showPlace, type PickAsk, type Placed, type RawPlace } from './pick-page.js'
import type { Box, NoShot, PickedPlace, PlaceAnchor, PlaceMark, PlaceSpot, TabPlace } from './place.js'
import type { TabInput } from './tab-input.js'
import { within } from './wait.js'

const PICK_MS = 3_000
const PLACED_MS = 1_000
/** A page on its way to another answers nothing: it is asked again after this. */
const AGAIN_MS = 300
/** What a place may take in a message of the person. */
export const TEXT_CHARS = 400
export const ITEMS = 40
export const ITEMS_CHARS = 2_000
const ITEM_CHARS = 80
export const WHERE_CHARS = 60
const SELECTOR_CHARS = 100
const ADDRESS_CHARS = 2_000
/** Around a small thing, so that its picture says where it is. */
const MARGIN = 8

/** The page as the picking needs it: a tab of a session's browser, or one of the desktop app. */
export interface PlacePage {
  isClosed(): boolean
  evaluate(code: string): Promise<unknown>
  /** Whether the agent's steps find by the selector the element picked under `id`, and no other. */
  reaches(selector: string, id: string): Promise<boolean>
}

/** `why` — what failed, for the log. */
type Picked = (picked: PickedPlace, jpeg: Uint8Array, why?: string) => void

interface Said {
  at: { x: number; y: number } | null
  marks: readonly PlaceMark[]
}

interface Deps {
  page: PlacePage
  hidden: Hidden
  /** Reads the passwords of the page as they stand, to be hidden from now on. */
  collect: () => Promise<void>
  /** A picture of a part of what is seen, or why there is none. */
  shot: (clip: Box) => Promise<Buffer | NoShot>
}

/** The places of a tab that a person points at (BTN-2222, `docs/browser/places.md`): the picking, and where the marks are as the page moves. */
export class Places {
  under: Box | null = null
  spots: PlaceSpot[] = []
  /** What each who watches points at and keeps marked; who pointed last is the last. */
  private readonly said = new Map<unknown, Said>()
  private changed = 0
  private asking = false
  private stale = false
  private picking: Promise<void> = Promise.resolve()
  private readonly changes = new Set<() => void>()
  private readonly answers = new Set<Picked>()

  constructor(private readonly deps: Deps) {}

  /** Tells every change of `under` and `spots`; the returned function ends it. */
  onChange(listener: () => void): () => void {
    this.changes.add(listener)
    return () => this.changes.delete(listener)
  }

  onPicked(listener: Picked): () => void {
    this.answers.add(listener)
    return () => this.answers.delete(listener)
  }

  /** The input that points at a place; the queue of the page's own input waits for none of it. `by` — who of those who watch. */
  take(input: TabInput, by?: unknown): void {
    const said = this.said.get(by) ?? { at: null, marks: [] }
    switch (input.kind) {
      case 'look':
        this.said.delete(by)
        this.said.set(by, { ...said, at: input.at })
        this.changed++
        return this.moved()
      case 'marks':
        this.said.set(by, { ...said, marks: input.marks })
        this.changed++
        return this.moved()
      case 'point':
        this.picking = this.picking.then(() => this.pick(input)).catch(() => {})
        return
      case 'show': {
        const mark = this.wanted().marks.find(({ id }) => id === input.id)
        if (mark !== undefined) void this.ask(showPlace(mark), PLACED_MS)
      }
    }
  }

  /** The page may look another way now: finds the marks again, one look at a time. */
  moved(): void {
    this.stale = true
    if (this.asking) return
    this.asking = true
    void this.follow().finally(() => (this.asking = false))
  }

  /** This one watches no more. */
  left(by?: unknown): void {
    if (!this.said.delete(by)) return
    this.changed++
    this.moved()
  }

  /** A place marked by two is one: they look at the same chat. */
  private wanted(): Said {
    const all = [...this.said.values()]
    return { at: all.findLast(({ at }) => at !== null)?.at ?? null, marks: [...new Map(all.flatMap(({ marks }) => marks.map((mark) => [mark.id, mark]))).values()] }
  }

  private async follow(): Promise<void> {
    while (this.stale && !this.deps.page.isClosed()) {
      this.stale = false
      const { at, marks } = this.wanted()
      const { changed } = this
      const idle = at === null && marks.length === 0
      const now = idle ? { under: null, spots: [] } : ((await this.ask(placed(at, marks), PLACED_MS)) as Placed | undefined)
      if (now === undefined) {
        this.stale = true
        await new Promise((resolve) => setTimeout(resolve, AGAIN_MS).unref())
        continue
      }
      // Asked of the marks and the point of before.
      if (changed !== this.changed) this.stale = true
      else if (JSON.stringify(now) !== JSON.stringify({ under: this.under, spots: this.spots })) {
        Object.assign(this, { under: now.under, spots: now.spots })
        for (const each of [...this.changes]) each()
      }
    }
  }

  private async pick(ask: PickAsk): Promise<void> {
    try {
      await this.deps.collect()
      const raw = (await within(this.deps.page.evaluate(pick(ask, ITEMS)), PICK_MS)) as RawPlace | null | undefined
      if (raw === undefined) throw new Error(`no answer in ${PICK_MS / 1000} s`)
      if (raw === null) return this.answer({ id: ask.id, place: null })
      const shot = await this.deps.shot(around(raw.box, raw.page))
      const jpeg = typeof shot === 'string' ? undefined : shot
      this.answer({ id: ask.id, place: await this.placeOf(ask, raw, typeof shot === 'string' ? shot : null) }, jpeg)
    } catch (error) {
      // The page's own words may be in it.
      const why = this.deps.hidden.scrub((error as Error).message.split('\n')[0]!)
      this.answer({ id: ask.id, place: null, failed: true }, undefined, why)
    }
  }

  private answer(picked: PickedPlace, jpeg: Uint8Array = new Uint8Array(), why?: string): void {
    for (const each of [...this.answers]) each(picked, jpeg, why)
  }

  private async placeOf(ask: PickAsk, raw: RawPlace, noShot: NoShot | null): Promise<TabPlace> {
    const { hidden } = this.deps
    const clean = (path: string[]) => path.every((each) => hidden.scrub(each) === each)
    const items: string[] = []
    let size = 0
    for (const { role, text, on } of raw.items) {
      const line = `${role} ${JSON.stringify(this.cut(text, ITEM_CHARS))}${on.length <= SELECTOR_CHARS && clean([on]) ? ` ${on}` : ''}`
      size += line.length
      if (size > ITEMS_CHARS) break
      items.push(line)
    }
    return {
      of: ask.area === undefined ? 'element' : 'area',
      url: this.cut(raw.url, ADDRESS_CHARS),
      title: this.cut(raw.title, TEXT_CHARS),
      scroll: raw.scroll,
      page: raw.page,
      box: raw.box,
      where: raw.where.map((each) => this.cut(each, WHERE_CHARS)),
      on: await this.reaching(ask.id, raw.on.filter((each) => clean([each]))),
      role: raw.role,
      text: this.cut(raw.text, TEXT_CHARS),
      items,
      more: raw.more + raw.items.length - items.length,
      anchor: anchorTold(raw.anchor),
      noShot,
    }

    /** A selector that holds a password gives way to the path by order alone. */
    function anchorTold({ nodes, around, ...anchor }: RawPlace['anchor']): PlaceAnchor {
      const told = <T extends { path: string[]; whole: string[] }>({ path, whole, ...node }: T) => ({ ...node, path: clean(path) ? path : whole })
      return { ...anchor, nodes: nodes.map(told), ...(around && { around: told(around) }) }
    }
  }

  /** The first selector the agent's steps find this very element by. */
  private async reaching(id: string, selectors: string[]): Promise<string | null> {
    for (const selector of selectors) {
      if ((await within(this.deps.page.reaches(selector, id).catch(() => false), PLACED_MS)) === true) return selector
    }
    return null
  }

  /** Cut only after the scrub: a cut through a password would leave a part of it. */
  private cut(text: string, chars: number): string {
    const said = this.deps.hidden.scrub(text)
    return said.length > chars ? `${said.slice(0, chars)}…` : said
  }

  private ask(code: string, ms: number): Promise<unknown> {
    return within(this.deps.page.evaluate(code).catch(() => undefined), ms)
  }
}

function around(box: Box, page: { width: number; height: number }): Box {
  const [x, y] = [Math.max(box.x - MARGIN, 0), Math.max(box.y - MARGIN, 0)]
  return { x, y, width: Math.max(Math.min(box.x + box.width + MARGIN, page.width) - x, 1), height: Math.max(Math.min(box.y + box.height + MARGIN, page.height) - y, 1) }
}
