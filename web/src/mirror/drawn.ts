import { Replayer } from '@rrweb/replay'
import type { FrameInfo } from '../../../src/browser/live.js'
import { CARET, DEFINED, FILLED, FOCUS, FULLSCREEN, POPOVER, ROOM, STATE, type Caret, type Filled, type Fullscreen, type FramedField, type MirrorHead, type Popover, type Room, type ScriptState } from '../../../src/browser/mirror-shape.js'
import { focusedIn, isDialog, isDocument, isEditable, isElement, isForeign, isTextField, outermost, type TextField } from './dom.js'
import { Fills } from './filled.js'
import { BAR_RULES, hideBars, Rooms } from './rooms.js'
import { Screen } from './screen.js'
import { States } from './states.js'
import { CHANGE, DOCUMENT, FULL, OWN, rewriter, Source, type Attributes, type Recorded, type Written } from './rewrite.js'

/** The page tells back every scroll the person made here: the echo would pull it to where it was a moment ago. */
const SCROLL_ECHO_MS = 1_000
/** As long after typing right in a field, and after the page's last word on it, its text is the person's, not the page's. */
const TYPED_MS = 700
/** Over a slow line the page has said nothing of the typing yet: its older text would undo it. */
const UNHEARD_MS = 5_000
/** A press takes the focus here at once, and the page's own answer comes later. */
const PRESS_MS = 500
const RULES = [...BAR_RULES, 'html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }']

type Cast = ReturnType<Replayer['getMirror']>
/** What the library keeps to itself and the mirror needs. */
interface Insides {
  cache: { stylesWithHoverClass: { get(css: string): string; set(): void } }
  getCastFn(event: Recorded, isSync: boolean): () => void
}
interface Told {
  /** The person scrolled an element of the page here. */
  scrolled(at: { id: number; x: number; y: number }): void
  /** A document of the mirrored page was written: it has none of the listeners it had. */
  written(document: Document): void
  /** A frame of another site is drawn empty, and this is the document in its place; told of one again and again. */
  blank(document: Document): void
  /** A shadow root of the mirrored page was drawn or added to; told of one root again and again. */
  rooted(root: ShadowRoot): void
}
interface Spot {
  x: number
  y: number
}

/** The page as the person's browser draws it: the recorder's events applied one by one, and what the library does not do for a live page. */
export class Drawn {
  readonly mirror: Cast
  /** The mouse is held down: the selection is the person's. */
  held = false
  pressedAt = -Infinity
  private readonly replayer: Replayer
  private readonly insides: Insides
  private rewrite: (event: Recorded) => void = () => {}
  private readonly places = new Map<number, Spot>()
  private readonly scrolledAt = new Map<number, number>()
  /** Where the mirror itself has just moved a field's text: no scroll of the person's. */
  private readonly moved = new WeakMap<TextField, Spot>()
  /** The fields typed into right here: when, and when the page last told their text. */
  private readonly typing = new Map<TextField, { at: number; heard: number }>()
  /** What a field holds here, and what the page says it does: behind while the person types. */
  private readonly here = new WeakMap<Element, string>()
  private readonly there = new WeakMap<Element, string>()
  private focused = 0
  /** The page tells the caret before the text it stands in: it is put in its place after the whole batch. */
  private stands: Caret | undefined
  private stood = true
  private settling: ReturnType<typeof setTimeout> | undefined
  /** Events are being applied: some of what they tell of is not built yet. */
  private applying = false
  /** What the library noted of each document told of: another note each time it writes the document. */
  private readonly notes = new WeakSet<object>()
  /** The dialogs the event at hand tells open, and whether they are modal. */
  private readonly dialogs = new Map<number, boolean>()
  /** The elements whose shadow root the event at hand makes, or gives another list of styles. */
  private readonly hosts = new Set<number>()
  private readonly rooms: Rooms
  private readonly fills: Fills
  private readonly screen: Screen
  private readonly states: States
  private readonly parts = new Map<number, { canvas: HTMLCanvasElement; dx: number; dy: number }>()
  /** The text fields of the frames of other sites, as the last picture told them. */
  private framed = new Map<number, FramedField[]>()

  constructor(
    private readonly root: HTMLElement,
    private readonly told: Told,
  ) {
    const first = { type: OWN, timestamp: Date.now(), data: { tag: 'start', payload: {} } }
    this.replayer = new Replayer([first as never], {
      root,
      liveMode: true,
      useVirtualDom: false,
      // Of what it allows only listeners of ours run: the frame's policy lets no script of the page in.
      UNSAFE_replayCanvas: true,
      pauseAnimation: false,
      mouseTail: false,
      showWarning: false,
      triggerFocus: false,
      insertStyleRules: RULES,
    })
    this.replayer.enableInteract()
    this.mirror = this.replayer.getMirror()
    this.rooms = new Rooms((id) => this.mirror.getNode(id))
    this.fills = new Fills((id) => this.mirror.getNode(id))
    this.screen = new Screen((id) => this.mirror.getNode(id))
    this.states = new States((id) => this.mirror.getNode(id))
    this.insides = this.replayer as unknown as Insides
    // The library parses every style to act a hover out; here the person's own pointer hovers.
    this.insides.cache = { stylesWithHoverClass: { get: (css) => css, set: () => {} } }
  }

  get document(): Document {
    return this.replayer.iframe.contentDocument!
  }

  get window(): Window {
    return this.replayer.iframe.contentWindow!
  }

  /** Throws when the page cannot be drawn whole. */
  apply({ dark, full }: MirrorHead, events: Recorded[], assetOf: (url: string) => string): void {
    if (full) {
      const tag = (node: Node | null | undefined) => (isElement(node) ? node.localName : undefined)
      this.rewrite = rewriter({ dark, assetOf, tagOf: (id) => tag(this.mirror.getNode(id)), parentOf: (id) => tag(this.mirror.getNode(id)?.parentNode) })
      for (const kept of [this.places, this.scrolledAt, this.rooms, this.screen]) kept.clear()
      this.focused = 0
      this.stands = undefined
    }
    const had = document.hasFocus()
    let documents = full
    this.applying = true
    try {
      for (const event of events) {
        try {
          this.rewrite(event)
          documents = this.take(event) || documents
        } catch (error) {
          if (event.type === FULL) throw error
          console.debug('even keel: the mirror', error)
        }
      }
    } finally {
      this.applying = false
    }
    if (!this.stood && this.stands !== undefined) this.caret(this.stands)
    this.stood = true
    if (documents) this.documents()
    this.rooms.fit()
    // The pictures stand under what has just come over them: each is opened anew.
    if (this.screen.fit()) for (const { canvas } of this.parts.values()) canvas.removeAttribute('popover')
    // A frame of the page that held the keyboard takes it away with itself.
    if (had && !document.hasFocus()) window.focus()
    this.settle()
    this.move()
  }

  /** The person typed right in the field: its text now, and what it was before. */
  typed(field: TextField): string {
    const before = this.here.get(field) ?? ''
    this.here.set(field, field.value)
    this.typing.set(field, { at: performance.now(), heard: -Infinity })
    this.settle()
    return before
  }

  /** Keeps what the field holds, to know later what was typed. */
  note(field: TextField): void {
    this.here.set(field, field.value)
  }

  /** Something was scrolled here, by the person or by the mirror itself. */
  scrolled(target: Document | Element): void {
    this.move()
    const id = this.mirror.getId(target)
    const at = spotOf(target)
    if (isTextField(target)) {
      const moved = this.moved.get(target)
      this.moved.delete(target)
      if (moved !== undefined && isNear(moved, at)) return
    }
    const known = this.places.get(id)
    if (id <= 0 || (known !== undefined && isNear(known, at))) return
    this.places.set(id, at)
    this.scrolledAt.set(id, performance.now())
    this.told.scrolled({ id, ...at })
    this.settle()
  }

  /** Draws what only a picture shows: each part of it over its element. */
  async picture({ width, height, boxes = [] }: FrameInfo, jpeg: Uint8Array<ArrayBuffer>): Promise<void> {
    this.framed = new Map(boxes.flatMap(({ id, fields }) => (fields === undefined ? [] : [[id, fields] as const])))
    const picture = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }))
    const [across, down] = [picture.width / width, picture.height / height]
    const seen = new Set(boxes.map(({ id }) => id))
    for (const [id, { canvas }] of this.parts) {
      if (seen.has(id)) continue
      canvas.remove()
      this.parts.delete(id)
    }
    for (const { id, box, dx, dy } of boxes) {
      const part = this.parts.get(id) ?? { canvas: document.createElement('canvas'), dx, dy }
      const { canvas } = part
      const [w, h] = [Math.max(1, Math.round(box.width * across)), Math.max(1, Math.round(box.height * down))]
      if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
      canvas.getContext('2d')!.drawImage(picture, box.x * across, box.y * down, box.width * across, box.height * down, 0, 0, w, h)
      canvas.className = 'part'
      Object.assign(canvas.style, { width: `${box.width}px`, height: `${box.height}px` })
      Object.assign(part, { dx, dy })
      if (!canvas.isConnected) this.root.append(canvas)
      this.parts.set(id, part)
    }
    picture.close()
    this.move()
  }

  /** The field at this point of the view of a frame of another site. */
  fieldAt(frame: Element, x: number, y: number): FramedField | undefined {
    return this.framed.get(this.mirror.getId(frame))?.find(({ box }) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)
  }

  /** The parts go with their elements. */
  private move(): void {
    for (const [id, { canvas, dx, dy }] of this.parts) {
      const node = this.mirror.getNode(id)
      const there = isElement(node) && node.isConnected
      canvas.hidden = !there
      if (!there) continue
      // Over an element of the top layer only what is in that layer too is seen.
      if (!this.screen.holds(node)) canvas.removeAttribute('popover')
      else if (!canvas.hasAttribute('popover')) {
        canvas.popover = 'manual'
        canvas.showPopover()
      }
      const box = node.getBoundingClientRect()
      const { x, y } = outermost(node, box.x + dx, box.y + dy, this.window)
      Object.assign(canvas.style, { left: `${x}px`, top: `${y}px` })
    }
  }

  /** Marks the frames that cannot be drawn, and tells of the documents written since the last time. */
  private documents(): void {
    const all = [this.document]
    for (const document of all) {
      const note = this.mirror.getMeta(document)
      if (note !== null && !this.notes.has(note)) {
        this.notes.add(note)
        this.told.written(document)
      }
      for (const frame of document.querySelectorAll('iframe')) {
        const inner = frame.contentDocument
        // The library writes a frame's document only for one the recorder could read.
        const known = inner !== null && this.mirror.getId(inner) > 0
        if (known) {
          delete frame.dataset.foreign
          all.push(inner)
        } else {
          frame.dataset.foreign = ''
          if (inner !== null) this.told.blank(inner)
        }
      }
    }
  }

  /** `true` — a frame may have come with it. */
  private take(event: Recorded): boolean {
    const { type, data } = event
    if (type === OWN) {
      const { tag, payload } = data as unknown as { tag: string; payload: Caret & Popover & Room & Filled }
      if (tag === FOCUS) this.focused = payload.id
      else if (tag === CARET) {
        this.stands = payload
        this.stood = false
      }
      else if (tag === POPOVER) this.popover(payload)
      else if (tag === FULLSCREEN) this.screen.set((payload as unknown as Fullscreen).ids)
      else if (tag === ROOM) this.rooms.set(payload)
      else if (tag === FILLED) this.fills.set(payload)
      else if (tag === STATE) this.states.set(payload as unknown as ScriptState)
      else if (tag === DEFINED) this.define((payload as unknown as { ids: number[] }).ids)
      return false
    }
    const { source, id, x, y } = data as { source?: number; id?: number; x?: number; y?: number }
    if (type === CHANGE && source === Source.scroll) {
      if (!this.fallsShort(id!, { x: x!, y: y! })) this.places.set(id!, { x: x!, y: y! })
      return false
    }
    if (type === CHANGE && source === Source.input) {
      this.input(data as unknown as { id: number; text: string; isChecked: boolean })
      return false
    }
    if (type === CHANGE && source === Source.selection) {
      this.selection(data as unknown as { ranges: SelectedRange[] })
      return false
    }
    if (type === CHANGE && (source === Source.pointer || source === Source.media)) return false
    // The page's root may be empty still, and the library makes one only for what is in it: it would lose the styles.
    const wears = type === CHANGE && source === Source.adopted ? this.mirror.getNode(id!) : null
    if (isElement(wears) && !wears.shadowRoot) wears.attachShadow({ mode: 'open' })
    const added = type === CHANGE && source === Source.mutation ? (data.adds ?? []) : []
    for (const { node } of added) if (node.type === DOCUMENT) this.forget(node.id)
    this.dialogs.clear()
    this.hosts.clear()
    if (isElement(wears)) this.hosts.add(id!)
    for (const { parentId, node } of added) if (node.isShadow) this.hosts.add(parentId)
    if (type === FULL) {
      const { left, top } = data.initialOffset ?? { left: 0, top: 0 }
      this.places.set(data.node!.id, { x: left, y: top })
      this.kept(data.node!)
    }
    for (const { node } of added) this.kept(node)
    if (type === CHANGE && source === Source.mutation) {
      for (const { id, attributes } of data.attributes ?? []) {
        if (attributes.open === null) this.shut(id)
        this.opens(id, attributes)
      }
    }
    this.insides.getCastFn(event, true)()
    if (type === FULL) this.document.documentElement.classList.remove('rrweb-paused')
    for (const id of this.hosts) {
      const host = this.mirror.getNode(id)
      if (!isElement(host) || !host.shadowRoot) continue
      hideBars(host.shadowRoot)
      this.told.rooted(host.shadowRoot)
    }
    for (const [id, modal] of this.dialogs) this.open(id, modal)
    return type === FULL || added.length > 0
  }

  /** As the library does for the components known when it was told of them: an empty class, so that `:defined` holds. */
  private define(ids: number[]): void {
    for (const id of ids) {
      const node = this.mirror.getNode(id)
      const view = isElement(node) ? (node.ownerDocument.defaultView as (Window & typeof globalThis) | null) : null
      if (isElement(node) && view && !view.customElements.get(node.localName)) view.customElements.define(node.localName, class extends view.HTMLElement {})
    }
  }

  /**
   * The page's echo of the person's own scroll of a field, stopped sooner than here: by other fonts the text breaks into
   * other lines, so its end is elsewhere, and obeying it would hide the last lines.
   */
  private fallsShort(id: number, { x, y }: Spot): boolean {
    const asked = this.places.get(id)
    const fresh = performance.now() - (this.scrolledAt.get(id) ?? -Infinity) < SCROLL_ECHO_MS
    return fresh && asked !== undefined && x <= asked.x && y <= asked.y && isTextField(this.mirror.getNode(id))
  }

  /** The recorder tells a frame's document once more when it has loaded, and the library would not draw one it knows: it stayed as empty as it came first. */
  private forget(id: number): void {
    const known = this.mirror.getNode(id)
    if (known !== null) this.mirror.removeNodeFromMap(known)
  }

  /** The library only takes `open` off: the browser would hold the dialog modal still, unseen, and no press would reach the page under it. */
  private shut(id: number): void {
    const node = this.mirror.getNode(id)
    if (isDialog(node)) this.quietly(node, () => node.close())
  }

  /** Takes the word of an open dialog from the library, which would open it with the focus going into it. */
  private opens(id: number, attributes: Attributes): void {
    const { rr_open_mode: mode } = attributes
    if (mode === undefined) return
    delete attributes.rr_open_mode
    this.dialogs.set(id, mode === 'modal')
  }

  /** The library has set `open` already, and with it alone a dialog is not modal. */
  private open(id: number, modal: boolean): void {
    const node = this.mirror.getNode(id)
    if (!isDialog(node) || !node.isConnected || node.matches(':modal') === modal) return
    this.quietly(node, () => {
      node.close()
      if (modal) node.showModal()
      else node.show()
    })
  }

  /**
   * Opening moves the focus into the dialog and closing gives it back to the field that had it, out of the chat too.
   * What is inert takes none, and a modal dialog is not inert with its page: both are made so.
   */
  private quietly(dialog: HTMLDialogElement, act: () => void): void {
    const still = document.hasFocus() ? [] : [dialog.ownerDocument.documentElement, dialog].filter((each) => !each.inert)
    for (const each of still) each.inert = true
    try {
      act()
    } finally {
      for (const each of still) each.inert = false
    }
  }

  /** Where the written elements were scrolled to, which of them are open dialogs and which have a shadow root. */
  private kept(node: Written): void {
    if (node.isShadowHost) this.hosts.add(node.id)
    const attributes = node.attributes ?? {}
    const { rr_scrollLeft: x, rr_scrollTop: y } = attributes as { rr_scrollLeft?: number; rr_scrollTop?: number }
    if (x !== undefined || y !== undefined) this.places.set(node.id, { x: x ?? 0, y: y ?? 0 })
    this.opens(node.id, attributes)
    for (const each of node.childNodes ?? []) this.kept(each)
  }

  private caret({ id, start, end }: Caret): void {
    const field = this.mirror.getNode(id)
    if (!isTextField(field) || this.held || focusedIn(this.document) !== field || this.typing.has(field)) return
    try {
      if (field.selectionStart !== start || field.selectionEnd !== end) field.setSelectionRange(start, end)
    } catch {
      // The page may have made it a field without a caret.
    }
  }

  private popover({ id, open }: Popover): void {
    const node = this.mirror.getNode(id)
    if (isElement(node) && node.isConnected && node.matches(':popover-open') !== open) (node as HTMLElement).togglePopover(open)
  }

  private input({ id, text, isChecked }: { id: number; text: string; isChecked: boolean }): void {
    const node = this.mirror.getNode(id) as HTMLInputElement | null
    if (node === null) return
    if (node.checked !== undefined && node.checked !== isChecked) node.checked = isChecked
    this.there.set(node, text)
    // With another text the page scrolls the field by itself: what it says next is no echo.
    this.scrolledAt.delete(id)
    const typed = this.typing.get(node as TextField)
    if (typed === undefined) this.write(node, text)
    else typed.heard = performance.now()
    if (this.stands?.id === id) this.stood = false
  }

  private write(node: TextField, text: string): void {
    if (node.value === text) return
    this.moving(node, () => {
      try {
        node.value = text
      } catch {
        // A file field takes none.
      }
    })
    this.here.set(node, node.value)
  }

  /** Does what may scroll the field, and keeps where it came to. */
  private moving(field: TextField, change: () => void): void {
    const before = spotOf(field)
    change()
    const after = spotOf(field)
    if (!isNear(before, after)) this.moved.set(field, after)
  }

  /** Only of an editor: any other text the person selects here by themselves. */
  private selection({ ranges: [range] }: { ranges: SelectedRange[] }): void {
    if (range === undefined || this.held) return
    const [start, end] = [this.mirror.getNode(range.start), this.mirror.getNode(range.end)]
    if (start === null || end === null || !isEditable(isElement(start) ? start : start.parentElement)) return
    try {
      start.ownerDocument!.getSelection()?.setBaseAndExtent(start, range.startOffset, end, range.endOffset)
    } catch {
      // The text has changed meanwhile.
    }
  }

  /** Brings the page to where it says it is, now and once the person's own scroll, typing and press are over. */
  settle(): void {
    // Writing a document anew closes the old one, whose `load` comes at once: the places of what is not built yet would be dropped.
    if (this.applying) return
    clearTimeout(this.settling)
    this.settling = undefined
    const now = performance.now()
    let wait = Infinity
    for (const [field, { at, heard }] of this.typing) {
      const left = (heard < at ? at + UNHEARD_MS : heard + TYPED_MS) - now
      if (left > 0 && field.isConnected) wait = Math.min(wait, left)
      else {
        this.typing.delete(field)
        this.write(field, this.there.get(field) ?? field.value)
      }
    }
    for (const [id, spot] of this.places) {
      const left = (this.scrolledAt.get(id) ?? -Infinity) + SCROLL_ECHO_MS - now
      if (left > 0) wait = Math.min(wait, left)
      else this.place(id, spot)
    }
    const pressed = this.pressedAt + PRESS_MS - now
    if (pressed > 0) wait = Math.min(wait, pressed)
    else this.focus()
    if (wait < Infinity) this.settling = setTimeout(() => this.settle(), wait + 10)
  }

  private place(id: number, { x, y }: Spot): void {
    const node = this.mirror.getNode(id)
    // A frame that went on to another document has it in the same one here: the place of the old is no place of the new.
    if ((!isElement(node) && !isDocument(node)) || this.mirror.getId(node) !== id) return void this.places.delete(id)
    if (isElement(node) && node === node.ownerDocument.scrollingElement) {
      // It scrolls as its document, and the person's scroll goes by the document's id: kept by its own too, it would undo that.
      const whole = this.mirror.getId(node.ownerDocument)
      if (!this.places.has(whole)) this.places.set(whole, { x, y })
      return
    }
    if (isNear(spotOf(node), { x, y })) return
    const to = isDocument(node) ? node.defaultView : node
    const scroll = () => to?.scrollTo({ left: x, top: y, behavior: 'instant' })
    if (!isTextField(node)) scroll()
    // While the person types, the field follows their caret by itself.
    else if (!this.typing.has(node)) this.moving(node, scroll)
  }

  /** Only while the person's keyboard is here already: the chat beside must not lose it. */
  private focus(): void {
    if (!document.hasFocus()) return
    const now = focusedIn(this.document)
    const wanted = this.focused === 0 ? null : this.mirror.getNode(this.focused)
    if (wanted === now || (wanted === null && (now === null || now === this.document.body))) return
    if (!isElement(wanted)) return void (now as HTMLElement | null)?.blur()
    // A field of a frame of another site is typed into through the hidden field: the empty frame would close the keyboard.
    if (isForeign(wanted) && document.activeElement?.className === 'catcher') return
    ;(wanted as HTMLElement).focus({ preventScroll: true })
    if (this.stands !== undefined) this.caret(this.stands)
  }
}

interface SelectedRange {
  start: number
  startOffset: number
  end: number
  endOffset: number
}

const spotOf = (node: Document | Element): Spot => (isDocument(node) ? { x: node.defaultView!.scrollX, y: node.defaultView!.scrollY } : { x: node.scrollLeft, y: node.scrollTop })
const isNear = (one: Spot, other: Spot): boolean => Math.abs(one.x - other.x) < 1 && Math.abs(one.y - other.y) < 1
