import { randomUUID } from 'node:crypto'
import type { ElementHandle, Frame, Page } from 'playwright-core'
import { functionOf } from './in-page.js'
import type { PagePicker, TabInput } from './live.js'
import { CLOSE_LIST, OFFERS, openField, PICK } from './person-page.js'
import { within } from './wait.js'

/** A page that does not say in this long what is open in it is asked again later. */
const READ_MS = 300
/** After an input: a list opens at once, under a finger only when its tap is told from other gestures. */
const LOOKS_MS = [40, 120, 300]
/** An open list is read again this often: it closes by itself, and its page may change it. */
const POLL_MS = 300
/** A page too busy to answer after an input, or one that may still be finding its suggestions, is asked this many times more. */
const MORE_LOOKS = 5

/**
 * A headless Chromium on macOS cancels the list of a `<select>` at once: the menu is the system's, and such a window
 * shows none. There a list goes by the person's inputs, as the suggestions of a field do.
 */
export const NO_MENUS = process.platform === 'darwin'

/** TEMPORARY (BTN-2690). */
const probe = (line: string) => void (globalThis as { probe?: string[] }).probe?.push(`${Date.now() % 100_000} ${line}`)

interface Point {
  x: number
  y: number
}

/** An input that asks for a field's list or suggestions, `at` — by a press there; `null` — one that sends them away; `undefined` — neither. */
function askOf(input: TabInput): { at?: Point } | null | undefined {
  if (input.kind === 'text') return {}
  if (input.kind === 'mouse' && input.type === 'down') return (input.button ?? 'left') === 'left' ? { at: input } : null
  if (input.kind === 'touch' && input.type === 'start' && input.points.length === 1) return { at: input.points[0]! }
  if (input.kind !== 'key' || input.type !== 'down') return undefined
  if (/^(Escape|Enter|Tab)$/.test(input.key)) return null
  return input.text !== undefined || /^(Backspace|Delete|ArrowUp|ArrowDown)$/.test(input.key) ? {} : undefined
}

const holds = (box: NonNullable<Awaited<ReturnType<ElementHandle['boundingBox']>>>, { x, y }: Point) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height

/**
 * The list, the calendar or the palette a person opened in a tab (BTN-2316). The browser draws them outside the page, so
 * neither the picture nor the page's own events have them; it does say of the field that it is `:open`. It says nothing
 * of a field's suggestions (BTN-2317), nor of a list it has cancelled (`NO_MENUS`): whether they show goes by the
 * person's inputs.
 */
export class Picker {
  now: PagePicker | null = null
  /** The person's last press or key asked for a list or suggestions. */
  private asked: { at?: Point } | null = null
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
    private readonly noMenus = NO_MENUS,
  ) {}

  /** The person's input, right before the page gets it. */
  heard(input: TabInput): void {
    probe(`heard ${input.kind} ${'type' in input ? input.type : ''}`)
    const asked = askOf(input)
    if (asked !== undefined) this.asked = asked
  }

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
      if ((await this.openIn(await field.ownerFrame(), false)) != null && !(await field.evaluate(functionOf<boolean>(CLOSE_LIST)))) await this.page.keyboard.press('Escape')
      this.asked = null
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
    const { asked } = this
    probe(`read asked=${asked !== null} more=${this.more} looks=${this.looks.join(',')}`)
    const found = await Promise.all(this.page.frames().map((frame) => this.openIn(frame, asked !== null)))
    const field = found.find((each) => each != null)
    probe(`found ${found.map((each) => (each === undefined ? 'silent' : each === null ? 'none' : 'field')).join(',')}`)
    if (field == null) {
      if (found.includes(undefined)) return this.again()
      if (this.now !== null) this.tell(null, undefined)
      return
    }
    const about = Promise.all([field.evaluate(functionOf<Omit<PagePicker, 'id' | 'box'>>(OFFERS)), field.boundingBox(), this.field?.evaluate((before, now) => before === now, field).catch(() => false)])
    const read = await within(about, READ_MS)
    probe(`about ${read === undefined ? 'silent' : JSON.stringify([read[0].type, read[0].options.length, read[1]])} same=${this.asked === asked}`)
    if (read === undefined) return this.again()
    const [offers, box, same] = read
    if (box === null) return
    // What goes by the person's inputs, and not by what the browser says.
    if (offers.type === 'datalist' || (offers.type === 'select' && this.noMenus)) {
      // The person went on meanwhile: the looks after that input tell.
      if (this.asked !== asked) return
      // A press elsewhere that left the focus in the field.
      const away = asked?.at !== undefined && !holds(box, asked.at)
      if (away || offers.options.length === 0) {
        this.tell(null, undefined)
        return away ? undefined : this.again()
      }
      // The press has done its work: a page scrolled since takes the field away from under it.
      this.asked = {}
    }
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
  private async openIn(frame: Frame | null, asked: boolean): Promise<ElementHandle | null | undefined> {
    if (frame === null) return null
    return within(frame.evaluateHandle(openField(asked, this.noMenus)).then((found) => found.asElement(), () => null), READ_MS)
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.turn.then(work)
    this.turn = mine.catch(() => {})
    return mine
  }
}
