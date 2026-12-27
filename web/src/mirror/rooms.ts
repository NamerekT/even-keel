import type { Room } from '../../../src/browser/mirror-shape.js'
import { isElement } from './dom.js'

/** On the root of a document whose bar this browser itself keeps a room for. */
const MARK = 'data-even-keel-room'
const WIDTH = '--even-keel-room'
const COLOR = '--even-keel-room-color'
const BAR = `[${MARK}]::-webkit-scrollbar`

/** Headless Chromium draws no scroll bars, and one here would make the page narrower. */
export const BAR_RULES = [
  `:not([${MARK}]) { scrollbar-width: none !important; }`,
  `:not([${MARK}])::-webkit-scrollbar { display: none !important; }`,
  `[${MARK}] { scrollbar-width: auto !important; scrollbar-color: auto !important; }`,
  `${BAR} { display: block !important; width: var(${WIDTH}) !important; height: 0 !important; background: var(${COLOR}) !important; }`,
  ...['-track', '-track-piece', '-thumb', '-button', '-corner'].map((part) => `${BAR}${part} { visibility: hidden !important; }`),
]

/** A made sheet serves one document only. */
const sheets = new WeakMap<Document, CSSStyleSheet>()

/** The document's rules do not reach into a shadow root: it wears them as a sheet of its own, after those the page gave it. */
export function hideBars(root: ShadowRoot): void {
  const document = root.ownerDocument
  let sheet = sheets.get(document)
  if (sheet === undefined) {
    sheet = new (document.defaultView as Window & typeof globalThis).CSSStyleSheet()
    sheet.replaceSync(BAR_RULES.join('\n'))
    sheets.set(document, sheet)
  }
  if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet)
}

/** Whether this browser keeps a room of the width we say: Safari and Firefox do not. */
function keepsRoom(): boolean {
  const probe = document.createElement('div')
  probe.setAttribute(MARK, '')
  probe.style.cssText = `position:absolute;visibility:hidden;width:50px;height:50px;overflow:hidden;scrollbar-gutter:stable;${WIDTH}:7px`
  const style = document.createElement('style')
  style.textContent = `${BAR} { width: var(${WIDTH}) }`
  document.body.append(style, probe)
  const { clientWidth } = probe
  style.remove()
  probe.remove()
  return clientWidth === 43
}

/** What the page paints the room with: the colour of the whole document. */
function colorOf({ documentElement, body }: Document): string {
  const colors = [documentElement, body].map((each: HTMLElement | null) => (each === null ? '' : getComputedStyle(each).backgroundColor))
  return colors.find((each) => each !== '' && each !== 'rgba(0, 0, 0, 0)') ?? 'Canvas'
}

/** Gives the elements of the mirror the room the page keeps for their scroll bars, whatever this browser does of itself. */
export class Rooms {
  private readonly all = new Map<number, Room>()
  private readonly given = new WeakMap<Element, { room: Room; animations: Animation[] }>()
  private keeps: boolean | undefined

  constructor(private readonly nodeOf: (id: number) => Node | null) {}

  clear(): void {
    this.all.clear()
  }

  set(room: Room): void {
    this.all.set(room.id, room)
  }

  /** After each batch: an element may have been drawn anew, and its attributes written over. */
  fit(): void {
    for (const [id, room] of this.all) {
      const node = this.nodeOf(id)
      if (!isElement(node)) this.all.delete(id)
      else this.give(node as HTMLElement, room)
    }
  }

  private give(node: HTMLElement, room: Room): void {
    const { left, right } = room
    // The root's own room narrows what is fixed to the view too, and a padding would not.
    if (node === node.ownerDocument.documentElement && (this.keeps ??= keepsRoom())) {
      if (left + right === 0) return void node.removeAttribute(MARK)
      const own = { [WIDTH]: `${/both/.test(getComputedStyle(node).scrollbarGutter) ? left : left + right}px`, [COLOR]: colorOf(node.ownerDocument) }
      const stale = Object.entries(own).filter(([name, value]) => node.style.getPropertyValue(name) !== value)
      if (stale.length > 0 || !node.hasAttribute(MARK)) rebuildBar(node, stale)
      return
    }
    const given = this.given.get(node)
    if (given?.room === room) return
    for (const each of given?.animations ?? []) each.cancel()
    this.given.set(node, { room, animations: [...pad(node, room)] })
  }
}

/**
 * Chromium keeps the bar of the view as it was first built: a new value of the variable alone leaves its width, and a
 * bar built before the variable was there stays the browser's own. So it goes and comes back with the values in place.
 */
function rebuildBar(root: HTMLElement, values: [string, string][]): void {
  const view = root.ownerDocument.defaultView!
  const { scrollX, scrollY } = view
  root.removeAttribute(MARK)
  for (const [name, value] of values) root.style.setProperty(name, value)
  // Laid out without the bar, or the browser sees no change.
  void root.offsetWidth
  root.setAttribute(MARK, '')
  // The wider view without it may have pulled the scroll back.
  view.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' })
}

/** Animations that are over from the start: they leave the page's own styles as they are, reach into a shadow root and add to a padding of any unit. */
function* pad(node: HTMLElement, { left, right, width }: Room): Generator<Animation> {
  const timing = { duration: 0, fill: 'forwards' } as const
  if (left + right > 0) yield node.animate({ paddingLeft: `${left}px`, paddingRight: `${right}px` }, { ...timing, composite: 'add' })
  if (width === undefined) return
  const style = getComputedStyle(node)
  const edges = style.boxSizing === 'border-box' ? [] : [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth]
  yield node.animate({ width: `${edges.reduce((rest, each) => rest - parseFloat(each), width)}px` }, timing)
}
