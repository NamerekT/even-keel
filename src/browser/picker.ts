import { randomUUID } from 'node:crypto'
import type { ElementHandle, Frame, Page } from 'playwright-core'
import { functionOf } from './in-page.js'
import type { PagePicker } from './live.js'
import { CLOSE_LIST, OFFERS, OPEN_FIELD, PICK } from './person-page.js'
import { within } from './wait.js'

/** A page that does not say in this long what is open in it is asked again later. */
const READ_MS = 300
/** After an input: a list opens at once, under a finger only when its tap is told from other gestures. */
const LOOKS_MS = [40, 120, 300]
/** An open list is read again this often: it closes by itself, and its page may change it. */
const POLL_MS = 300
/** A page too busy to answer after an input is asked this many times more. */
const MORE_LOOKS = 5

/**
 * The list, the calendar or the palette a person opened in a tab (BTN-2316). The browser draws them outside the page, so
 * neither the picture nor the page's own events have them; it does say of the field that it is `:open`.
 */
export class Picker {
  now: PagePicker | null = null
  private field: ElementHandle | undefined
  private looks: number[] = []
  private more = 0
  private timer: NodeJS.Timeout | undefined
  /** One thing at a time: a read that ends after a pick would bring the closed list back. */
  private turn: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly page: Page,
    private readonly watched: () => boolean,
    private readonly changed: (open: boolean) => void,
  ) {}

  /** The person did something that may open or close it. */
  look(): void {
    this.looks = [...LOOKS_MS]
    this.more = MORE_LOOKS
    this.next()
  }

  /** Closes it, with a value or with none; whether the page took the value. */
  pick(id: string, value: string | null): Promise<boolean> {
    return this.inTurn(async () => {
      const field = this.field
      if (field === undefined || this.now?.id !== id) return false
      // The browser's window takes the key; with the window closed meanwhile it would be the page's.
      if ((await this.openIn(await field.ownerFrame())) != null && !(await field.evaluate(functionOf<boolean>(CLOSE_LIST)))) await this.page.keyboard.press('Escape')
      const taken = value !== null && (await field.evaluate(functionOf<boolean>(PICK), value))
      this.tell(null, undefined)
      return taken
    }).catch(() => false)
  }

  private next(): void {
    clearTimeout(this.timer)
    const ms = this.looks.shift() ?? (this.now === null ? undefined : POLL_MS)
    if (ms === undefined || !this.watched()) return
    this.timer = setTimeout(() => void this.inTurn(() => this.read()).catch(() => {}).finally(() => this.next()), ms).unref()
  }

  private async read(): Promise<void> {
    const found = await Promise.all(this.page.frames().map((frame) => this.openIn(frame)))
    const field = found.find((each) => each != null)
    if (field == null) {
      if (found.includes(undefined)) return this.again()
      if (this.now !== null) this.tell(null, undefined)
      return
    }
    const about = Promise.all([field.evaluate(functionOf<Omit<PagePicker, 'id' | 'box'>>(OFFERS)), field.boundingBox(), this.field?.evaluate((before, now) => before === now, field).catch(() => false)])
    const read = await within(about, READ_MS)
    if (read === undefined) return this.again()
    const [offers, box, same] = read
    if (box === null) return
    this.tell({ id: same === true ? this.now!.id : randomUUID(), box, ...offers }, field)
  }

  private again(): void {
    if (this.looks.length === 0 && this.more-- > 0) this.looks.push(POLL_MS)
  }

  private tell(now: PagePicker | null, field: ElementHandle | undefined): void {
    void this.field?.dispose().catch(() => {})
    this.field = field
    if (JSON.stringify(now) === JSON.stringify(this.now)) return
    this.now = now
    this.changed(now !== null)
  }

  /** `null` — nothing is open there; `undefined` — it did not say. */
  private async openIn(frame: Frame | null): Promise<ElementHandle | null | undefined> {
    if (frame === null) return null
    return within(frame.evaluateHandle(OPEN_FIELD).then((found) => found.asElement(), () => null), READ_MS)
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.turn.then(work)
    this.turn = mine.catch(() => {})
    return mine
  }
}
