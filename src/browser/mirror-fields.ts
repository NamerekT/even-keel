/**
 * Where the text fields of the frames of other sites stand (BTN-2819, `docs/browser/mirror.md`): the mirror draws such a
 * frame empty, and a phone brings up its keyboard only inside the tap itself, so it has to know them ahead.
 */
import type { Frame, Page } from 'playwright-core'
import { functionOf } from './in-page.js'
import type { FramedField, PicturedBox } from './mirror-shape.js'
import { within } from './wait.js'

/** A frame that says nothing in this long is busy or gone. */
const ASK_MS = 500
/** Not read again sooner than this: a page that moves gives many pictures. */
const AGAIN_MS = 300
const MAX_FIELDS = 100

/** The mirror's id of a frame's element; the handle is on the top window, which a frame of another site may not read. */
const ID_OF = functionOf<number>(`(node) => {
  try {
    const mirror = window.top[Symbol.for('even-keel.mirror')]
    return mirror ? mirror.idOf(node) : 0
  } catch {
    return 0
  }
}`)

/** Where a frame's view starts inside its element. */
const EDGE = functionOf<{ x: number; y: number }>('(node) => ({ x: node.clientLeft, y: node.clientTop })')

/** Runs in a frame: its fields and their labels, in its own view. */
const FIELDS = `(() => {
  const found = []
  const modes = { email: 'email', tel: 'tel', number: 'decimal', url: 'url', search: 'search' }
  const noText = /^(button|checkbox|color|date|datetime-local|file|hidden|image|month|radio|range|reset|submit|time|week)$/
  const add = (node, mode) => {
    const { x, y, width, height } = node.getBoundingClientRect()
    if (width >= 1 && height >= 1 && found.length < ${MAX_FIELDS} && node.checkVisibility({ visibilityProperty: true })) found.push({ box: { x, y, width, height }, mode })
  }
  const walk = (root) => {
    for (const each of root.querySelectorAll('*')) {
      if (each.shadowRoot) walk(each.shadowRoot)
      const field = each.localName === 'textarea' || (each.localName === 'input' && !noText.test(each.type))
      if (field ? each.disabled || each.readOnly : !(each.isContentEditable && !each.parentElement?.isContentEditable)) continue
      const mode = each.inputMode || (each.localName === 'input' && modes[each.type]) || ''
      for (const node of [each, ...(each.labels || [])]) add(node, mode)
    }
  }
  walk(document)
  return found
})()`

const idOf = async (frame: Frame): Promise<number> => {
  const element = await frame.frameElement()
  try {
    return await element.evaluate(ID_OF)
  } finally {
    await element.dispose()
  }
}

/** Where the frame's view starts in the page's. */
const originOf = async (frame: Frame): Promise<{ x: number; y: number } | undefined> => {
  const element = await frame.frameElement()
  try {
    const box = await element.boundingBox()
    const inside = await element.evaluate(EDGE)
    return box === null ? undefined : { x: box.x + inside.x, y: box.y + inside.y }
  } finally {
    await element.dispose()
  }
}

/** The fields of a frame and of those inside it, in the view of `root`. */
async function fieldsIn(root: Frame): Promise<FramedField[]> {
  const from = await originOf(root)
  const found: FramedField[] = []
  const frames = [root]
  for (let frame = frames.pop(); frame !== undefined; frame = frames.pop()) {
    frames.push(...frame.childFrames())
    try {
      const own = (await frame.evaluate(FIELDS)) as FramedField[]
      if (own.length === 0) continue
      const at = frame === root ? from : await originOf(frame)
      if (at === undefined || from === undefined) continue
      for (const { box, mode } of own) found.push({ box: { ...box, x: box.x + at.x - from.x, y: box.y + at.y - from.y }, mode })
    } catch {
      // On its way to another document.
    }
  }
  return found.slice(0, MAX_FIELDS)
}

/** Reads the fields beside the pictures, which do not wait: what was read last goes with them, and a change is told. */
export class FramedFields {
  private read = new Map<number, FramedField[]>()
  private wanted: number[] = []
  private timer: NodeJS.Timeout | undefined
  private reading = false
  private again = false
  private over = false
  private last = 0

  constructor(
    private readonly page: Page,
    private readonly changed: () => void,
  ) {}

  /** The boxes with their fields as they were read last; reads anew soon. */
  of(boxes: PicturedBox[]): PicturedBox[] {
    this.wanted = boxes.map(({ id }) => id)
    if (boxes.length > 0 && this.page.frames().length > 1) this.later()
    return this.with(boxes)
  }

  with(boxes: PicturedBox[]): PicturedBox[] {
    return boxes.map(({ fields: _, ...box }) => {
      const fields = this.read.get(box.id)
      return fields === undefined ? box : { ...box, fields }
    })
  }

  stop(): void {
    this.over = true
    clearTimeout(this.timer)
  }

  private later(): void {
    if (this.reading) return void (this.again = true)
    this.timer ??= setTimeout(() => void this.readAll(), Math.max(0, this.last + AGAIN_MS - Date.now()))
  }

  private async readAll(): Promise<void> {
    this.timer = undefined
    this.reading = true
    this.last = Date.now()
    const read = new Map<number, FramedField[]>()
    const main = this.page.mainFrame()
    await Promise.all(
      this.page.frames().map(async (frame) => {
        if (frame === main) return
        const id = (await within(idOf(frame).catch(() => 0), ASK_MS)) ?? 0
        if (!this.wanted.includes(id)) return
        const fields = await within(fieldsIn(frame).catch(() => []), ASK_MS)
        if (fields !== undefined && fields.length > 0) read.set(id, fields)
      }),
    )
    this.reading = false
    if (this.over) return
    const differs = JSON.stringify([...read].sort(([a], [b]) => a - b)) !== JSON.stringify([...this.read].sort(([a], [b]) => a - b))
    this.read = read
    if (this.again) {
      this.again = false
      this.later()
    }
    if (differs) this.changed()
  }
}
