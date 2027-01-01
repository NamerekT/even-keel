import type { DropAt, OnElement, TabInput, TouchPoint } from '../../../src/browser/live.js'
import { ADDRESS, type FramedField } from '../../../src/browser/mirror-shape.js'
import { comboOf } from '../../../src/hotkeys.js'
import { carriesOwnFiles, draggedTypes, refuseFiles, takenFiles } from '../pages/chatFiles.js'
import { buttonOf, heldMods, keyMeaning, keyUp, typedInputs, wheelPixels } from '../pages/liveInput.js'
import { elementOf, isEditable, isElement, isForeign, isTextField, outermost, parentOf, scrolls, takesTouch } from './dom.js'
import type { Drawn } from './drawn.js'
import type { FromFrame, KeyDown } from './messages.js'
import { fieldInputs } from './typing.js'

/** A longer press selects text in the person's own browser and is nothing for the page. */
const TAP_MS = 500
const TAP_PX = 10
/** The mouse events a browser makes of a tap come this soon after it. */
const AFTER_TOUCH_MS = 1_000
/** A drag that has left the frame and not come back is gone: `dragover` comes again sooner than this. */
const DRAG_LEFT_MS = 700
/** What the hidden field holds while nothing is typed: something for a phone's Backspace to erase. */
const NOTHING_TYPED = '  '

interface Tap {
  x: number
  y: number
  at: number
  target: Element | null
}

interface Options {
  drawn: Drawn
  tell: (message: FromFrame) => void
  phone: () => boolean
  mac: () => boolean
  /** The combinations that are Even Keel's, not the page's. */
  own: () => readonly string[]
  /** The person has pressed something in the page. */
  pressed: () => void
}

/** The person's mouse, fingers and keyboard in the mirrored page, as the input of the real one. */
export class Acts {
  private button: number | undefined
  private clicks = 1
  private moved: TabInput | undefined
  private touchedAt = -Infinity
  private tap: Tap | undefined
  /** The fingers are the page's own until the last one is lifted. */
  private fingers = false
  private readonly pressed = new Map<string, KeyDown>()
  private composed: MutationObserver | undefined
  private records: MutationRecord[] = []
  /** Takes a phone's keyboard for an editor of the page: typed right into it, the text would come twice. */
  private readonly catcher = document.createElement('textarea')
  private caught = NOTHING_TYPED
  private keys = false
  private leaving: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly deps: Options) {
    this.catcher.className = 'catcher'
    this.catcher.value = NOTHING_TYPED
    this.catcher.setAttribute('autocapitalize', 'off')
    this.catcher.addEventListener('input', () => {
      for (const input of typedInputs(this.caught, this.catcher.value)) this.send(input)
      this.caught = this.catcher.value
    })
    this.catcher.addEventListener('blur', () => (this.catcher.value = this.caught = NOTHING_TYPED))
    document.body.append(this.catcher)
    this.keyboard(document)
    this.presence(window)
    this.files(document)
  }

  /** A scroll and a load inside a shadow root do not come out to its document. One listener each: added twice, it is there once. */
  wireRoot(root: ShadowRoot): void {
    root.addEventListener('scroll', this.scrolled, { capture: true })
    root.addEventListener('load', this.loaded, { capture: true })
    // A frame in a shadow root is not among its document's frames.
    for (const frame of root.querySelectorAll('iframe')) if (frame.contentDocument !== null) this.wire(frame.contentDocument)
  }

  private readonly scrolled = (event: Event): void => this.deps.drawn.scrolled(event.target as Document | Element)

  /** A style or a font that came late moves the page from where it stood. */
  private readonly loaded = (): void => this.deps.drawn.settle()

  /**
   * Listens in a document of the mirrored page, and in the empty one that stands for a frame of another site, whose
   * events stay in it. The same listeners each time, so a document wired again gets them once.
   */
  wire(page: Document): void {
    for (const [type, listener, active] of this.pageListeners) page.addEventListener(type, listener, { capture: true, ...(active && { passive: false }) })
    this.keyboard(page)
    this.presence(page.defaultView!)
    this.files(page)
  }

  private readonly pageListeners = [
    listener('mousedown', (event) => this.mousedown(event)),
    listener('mousemove', (event) => this.mousemove(event)),
    listener('mouseup', (event) => this.mouseup(event)),
    listener('click', (event) => this.click(event)),
    listener('contextmenu', (event) => this.menu(event)),
    ...(['auxclick', 'submit', 'dragstart', 'reset'] as const).map((type) => listener(type, (event) => event.preventDefault())),
    listener('wheel', (event) => this.wheel(event), true),
    listener('scroll', (event) => this.scrolled(event)),
    listener('touchstart', (event) => this.touch(event, 'start'), true),
    listener('touchmove', (event) => this.touch(event, 'move'), true),
    listener('touchend', (event) => this.touch(event, 'end'), true),
    listener('touchcancel', (event) => this.touch(event, 'cancel')),
    listener('load', () => this.loaded()),
    listener('focusin', (event) => {
      const at = elementOf(event)
      if (isTextField(at)) this.deps.drawn.note(at)
    }),
  ]

  /**
   * The drags of a frame do not reach Even Keel's page, so its files are taken here (BTN-2814); a picture or a link
   * dragged off a page is refused, as elsewhere. Left alone, the browser opens the file dropped there.
   */
  files(page: Document): void {
    page.addEventListener('dragover', this.dragover, true)
    page.addEventListener('dragleave', this.dragleave, true)
    page.addEventListener('drop', this.drop, true)
  }

  private readonly dragover = (event: DragEvent): void => {
    const data = event.dataTransfer
    if (data === null || !carriesOwnFiles([...data.types])) return refuseFiles(event)
    event.preventDefault()
    data.dropEffect = 'copy'
    clearTimeout(this.leaving)
    this.send({ kind: 'drag', type: 'over', types: draggedTypes(data.items), ...this.dragged(event) })
  }

  /** Out of the frame: a way into a frame of the page looks the same, and its next `dragover` calls this off. */
  private readonly dragleave = (event: DragEvent): void => {
    if (event.relatedTarget !== null || !carriesOwnFiles([...(event.dataTransfer?.types ?? [])])) return
    clearTimeout(this.leaving)
    this.leaving = setTimeout(() => this.send({ kind: 'drag', type: 'leave' }), DRAG_LEFT_MS)
  }

  private readonly drop = (event: DragEvent): void => {
    const data = event.dataTransfer
    if (data === null || !carriesOwnFiles([...data.types])) return refuseFiles(event)
    event.preventDefault()
    clearTimeout(this.leaving)
    const files = takenFiles(data.items, null)
    if (files.length === 0) return this.send({ kind: 'drag', type: 'leave' })
    this.deps.tell({ t: 'drop', files, at: this.dragged(event) })
  }

  private dragged(event: DragEvent): DropAt {
    const target = elementOf(event)
    return { ...this.point(event, target ?? document), ...heldMods(event), ...this.on(event, target) }
  }

  /** The frame of another site in whose empty document the element is: the page knows only the frame's element. */
  private standsFor(node: Element | null): Element | null {
    const inside = node?.ownerDocument
    const frame = inside?.defaultView?.frameElement
    return frame && !(this.deps.drawn.mirror.getId(inside!) > 0) ? frame : null
  }

  private send(input: TabInput): void {
    if (this.moved !== undefined && input !== this.moved) this.flush()
    this.deps.tell({ t: 'input', input })
  }

  private point(event: { clientX: number; clientY: number }, node: Node): { x: number; y: number } {
    return outermost(node, event.clientX, event.clientY, this.deps.drawn.window)
  }

  /** The nearest element the page knows, and the place inside it. */
  private on(event: { clientX: number; clientY: number }, target: Element | null): { on?: OnElement } {
    const frame = this.standsFor(target)
    if (frame !== null) {
      const box = frame.getBoundingClientRect()
      event = { clientX: box.x + frame.clientLeft + event.clientX, clientY: box.y + frame.clientTop + event.clientY }
    }
    for (let node = frame ?? target; node !== null; node = parentOf(node)) {
      const id = this.deps.drawn.mirror.getId(node)
      if (!(id > 0)) continue
      const box = node.getBoundingClientRect()
      const part = (at: number, from: number, size: number) => (size === 0 ? 0 : Math.min(1, Math.max(0, (at - from) / size)))
      return { on: { id, fx: part(event.clientX, box.x, box.width), fy: part(event.clientY, box.y, box.height) } }
    }
    return {}
  }

  private ofTouch(): boolean {
    return performance.now() - this.touchedAt < AFTER_TOUCH_MS
  }

  private mousedown(event: MouseEvent): void {
    const target = elementOf(event)
    // Its list is the page's, drawn by Even Keel.
    if (target?.localName === 'select' || target?.localName === 'option') {
      event.preventDefault()
      ;(target.closest('select') as HTMLElement).focus({ preventScroll: true })
    }
    // The menu of the right button is the person's browser's: to copy a text, an address.
    if (this.ofTouch() || event.button === 2) return
    // A wheel pressed would scroll here by itself, and the side buttons leave Even Keel.
    if (event.button !== 0) event.preventDefault()
    this.press()
    this.button = event.button
    this.clicks = Math.min(3, event.detail || 1)
    this.deps.drawn.held = true
    this.send({ kind: 'mouse', type: 'down', ...this.point(event, target ?? document), button: buttonOf(event.button), clicks: this.clicks, ...heldMods(event), ...this.on(event, target) })
  }

  private press(): void {
    this.deps.drawn.pressedAt = performance.now()
    this.deps.drawn.settle()
  }

  private mousemove(event: MouseEvent): void {
    if (this.ofTouch()) return
    const waits = this.moved !== undefined
    this.moved = { kind: 'mouse', type: 'move', ...this.point(event, elementOf(event) ?? document), ...heldMods(event) }
    if (!waits) requestAnimationFrame(() => this.flush())
  }

  private flush(): void {
    const { moved } = this
    this.moved = undefined
    if (moved !== undefined) this.deps.tell({ t: 'input', input: moved })
  }

  private mouseup(event: MouseEvent): void {
    if (this.button === undefined || event.button !== this.button) return
    if (event.button !== 0) event.preventDefault()
    this.button = undefined
    this.deps.drawn.held = false
    this.send({ kind: 'mouse', type: 'up', ...this.point(event, elementOf(event) ?? document), button: buttonOf(event.button), clicks: this.clicks, ...heldMods(event) })
    this.deps.pressed()
  }

  /** Nothing happens here by a click: the page answers it. Only a label's field gets the keyboard at once. */
  private click(event: MouseEvent): void {
    event.preventDefault()
    const label = elementOf(event)?.closest('label')
    const field = label?.control ?? null
    if (isTextField(field) && !event.composedPath().includes(field)) field.focus({ preventScroll: true })
  }

  /** The person's own menu reads a link's address as the event ends: the whole one stands there only until then. */
  private menu(event: MouseEvent): void {
    const link = event.composedPath().find((each): each is Element => isElement(each) && each.hasAttribute(ADDRESS))
    if (!link) return
    const written = link.getAttribute('href')
    if (written === null) return
    link.setAttribute('href', link.getAttribute(ADDRESS)!)
    setTimeout(() => link.setAttribute('href', written))
  }

  /** What handles the hands by itself, out of the mirror's reach. */
  private foreign(target: Element | null): boolean {
    return target !== null && (isForeign(target) || this.standsFor(target) !== null)
  }

  private wheel(event: WheelEvent): void {
    // The person's own zoom of the whole page.
    if (event.ctrlKey) return
    const target = elementOf(event)
    const own = target?.localName === 'canvas' || this.foreign(target)
    if (!own && scrolls(target, event.shiftKey ? event.deltaY : event.deltaX, event.shiftKey ? 0 : event.deltaY)) return
    event.preventDefault()
    this.send({ kind: 'wheel', ...this.point(event, target ?? document), ...wheelPixels(event, this.deps.drawn.window.innerHeight), ...heldMods(event) })
  }

  private touch(event: TouchEvent, type: 'start' | 'move' | 'end' | 'cancel'): void {
    const target = elementOf(event)
    this.touchedAt = performance.now()
    if (type === 'start' && event.touches.length === 1) this.fingers = this.foreign(target) || takesTouch(target)
    const tap = this.tapOf(event, type, target)
    if (this.fingers) {
      if (this.foreign(target)) event.preventDefault()
      const points: TouchPoint[] = [...event.touches].map((each) => ({ id: each.identifier, ...this.point(each, each.target as Node) }))
      this.send({ kind: 'touch', type, points: type === 'cancel' ? [] : points, ...(type === 'start' && points.length === 1 && this.on(event.touches[0]!, target)) })
      if (event.touches.length === 0) this.fingers = false
      if (tap !== undefined) this.tappedFrame(tap)
      return
    }
    if (tap !== undefined) this.tapped(event, tap)
  }

  /** The tap this event ends: one finger that neither went far nor stayed long. */
  private tapOf(event: TouchEvent, type: 'start' | 'move' | 'end' | 'cancel', target: Element | null): Tap | undefined {
    const [finger] = event.changedTouches
    if (type === 'start') {
      this.tap = event.touches.length === 1 && finger !== undefined ? { x: finger.clientX, y: finger.clientY, at: performance.now(), target } : undefined
      return
    }
    const { tap } = this
    if (tap === undefined) return
    const far = finger === undefined || Math.hypot(finger.clientX - tap.x, finger.clientY - tap.y) > TAP_PX
    if (type === 'cancel' || far || performance.now() - tap.at > TAP_MS) return void (this.tap = undefined)
    if (type === 'move') return
    this.tap = undefined
    return tap
  }

  /** A tap goes to the page whole at its end: until then it may be a scroll, which is the person's own. */
  private tapped(event: TouchEvent, { x, y, target }: Tap): void {
    this.press()
    const at = { clientX: x, clientY: y }
    this.send({ kind: 'touch', type: 'start', points: [{ id: 0, ...this.point(at, target ?? document) }], ...this.on(at, target) })
    this.send({ kind: 'touch', type: 'end', points: [] })
    this.deps.pressed()
    if (!isEditable(target)) return
    event.preventDefault()
    this.bringKeyboard()
  }

  /**
   * The finger of a frame of another site has gone to the page already. The keyboard comes up only inside the tap, so
   * it goes by where the fields of the frame were told to stand (BTN-2819); a tap beside them puts it away.
   */
  private tappedFrame({ x, y, target }: Tap): void {
    const frame = this.standsFor(target)
    if (frame === null) return
    this.press()
    const field = this.deps.drawn.fieldAt(frame, x, y)
    if (field === undefined) this.catcher.blur()
    else this.bringKeyboard(field)
  }

  /** Brings up a phone's keyboard over the hidden field; `framed` — for a field of a frame of another site. */
  private bringKeyboard(framed?: FramedField): void {
    const mode = framed?.mode ?? ''
    // A keyboard that is up keeps its kind until it comes anew.
    if (this.catcher.inputMode !== mode) this.catcher.blur()
    this.catcher.inputMode = mode
    // Such a field may be a password or a card's number: nothing of it is to be corrected.
    this.catcher.spellcheck = framed === undefined
    this.catcher.setAttribute('autocorrect', framed === undefined ? 'on' : 'off')
    this.catcher.focus({ preventScroll: true })
  }

  private readonly keyListeners = [
    listener('keydown', (event) => this.keydown(event)),
    listener('keyup', (event) => this.keyup(event)),
    listener('paste', (event) => {
      event.preventDefault()
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (text !== '') this.send({ kind: 'text', text })
    }),
    // The key itself has gone to the page, which cuts its own text.
    listener('cut', (event) => {
      event.preventDefault()
      const at = elementOf(event)
      const text = isTextField(at) ? at.value.slice(at.selectionStart ?? 0, at.selectionEnd ?? 0) : String((event.currentTarget as Document).getSelection() ?? '')
      if (text !== '') event.clipboardData?.setData('text/plain', text)
    }),
  ]

  private readonly typingListeners = [
    listener('beforeinput', (event) => this.beforeinput(event)),
    listener('input', (event) => this.input(event as InputEvent)),
    listener('compositionstart', (event) => this.compose(elementOf(event))),
    listener('compositionend', (event) => this.composedText(event)),
  ]

  private keyboard(page: Document): void {
    // In Even Keel's own document the only field is the hidden one, which reads its text itself.
    for (const [type, listener] of page === document ? this.keyListeners : [...this.keyListeners, ...this.typingListeners]) page.addEventListener(type, listener, true)
  }

  private keydown(event: KeyboardEvent): void {
    event.stopPropagation()
    // Before the meaning of the key: a Mac's Option+E is a dead key, which would go on to the field.
    const combo = comboOf(event, this.deps.mac())
    if (combo !== null && this.deps.own().includes(combo)) {
      event.preventDefault()
      if (!event.repeat) this.deps.tell({ t: 'own', combo })
      return
    }
    const meaning = keyMeaning(event, this.deps.mac())
    if (meaning.is === 'field' || meaning.is === 'none') return
    const at = elementOf(event)
    // A phone's keyboard corrects and completes words, which it can only in the field itself.
    if (this.deps.phone() && meaning.is === 'send' && !event.ctrlKey && !event.metaKey && (isTextField(at) || at === this.catcher)) {
      if ([...event.key].length === 1 || event.key === 'Backspace' || (event.key === 'Enter' && at.localName === 'textarea' && at !== this.catcher)) return
    }
    const copies = meaning.is === 'send' && meaning.also === 'copy'
    // Outside a field the person selects the page's text in their own browser.
    const selectsAll = meaning.is === 'send' && meaning.input.primary === true && event.code === 'KeyA' && !isTextField(at) && !isEditable(at)
    if (!copies && !selectsAll) event.preventDefault()
    if (meaning.is === 'leave') return this.deps.tell({ t: 'leave' })
    if (meaning.is === 'go') return this.send({ kind: 'go', to: meaning.to })
    this.pressed.set(meaning.input.code, meaning.input)
    this.flush()
    const { key, isComposing, altKey, ctrlKey, metaKey, shiftKey } = event
    this.deps.tell({ t: 'key', pressed: { key, isComposing, altKey, ctrlKey, metaKey, shiftKey }, input: meaning.input })
  }

  private keyup(event: KeyboardEvent): void {
    event.stopPropagation()
    // A Mac tells of no key let go of while Cmd is held.
    if (event.key === 'Meta' || event.key === 'Control') this.letGo()
    const down = this.pressed.get(event.code)
    if (down === undefined) return
    this.pressed.delete(event.code)
    this.send(keyUp(down))
    // A button pressed by the keyboard.
    if (event.code === 'Enter' || event.code === 'Space') this.deps.pressed()
  }

  private letGo(): void {
    for (const down of this.pressed.values()) this.send(keyUp(down))
    this.pressed.clear()
  }

  /** What an editor of the page gets not by a key, such as a corrected word, is typed there and comes back as its change. */
  private beforeinput(event: InputEvent): void {
    const at = elementOf(event)
    if (isTextField(at) || !isEditable(at) || event.isComposing || !event.cancelable) return
    event.preventDefault()
    const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
    if (event.inputType.startsWith('delete')) for (const input of typedInputs('x', '')) this.send(input)
    else if (text !== '') this.send({ kind: 'text', text })
  }

  private input(event: InputEvent): void {
    const at = elementOf(event)
    if (!isTextField(at)) return
    // A phone composes every word for as long as it is typed; a desktop's composition is a phrase chosen from a list.
    if (event.isComposing && !this.deps.phone()) return
    this.typed(at)
  }

  private typed(field: HTMLInputElement | HTMLTextAreaElement): void {
    const id = this.deps.drawn.mirror.getId(field)
    const before = this.deps.drawn.typed(field)
    if (id > 0) for (const input of fieldInputs(id, before, field.value, field.selectionStart)) this.send(input)
  }

  /** The browser writes a composition right into the editor: what it did is undone at its end, and the page writes it. */
  private compose(at: Element | null): void {
    if (!isEditable(at) || isTextField(at)) return
    this.records = []
    this.composed = new MutationObserver((records) => this.records.push(...records))
    this.composed.observe(at.ownerDocument, { subtree: true, childList: true, characterData: true, characterDataOldValue: true })
  }

  private composedText(event: CompositionEvent): void {
    const at = elementOf(event)
    if (isTextField(at)) return this.typed(at)
    if (this.composed === undefined) return
    this.records.push(...this.composed.takeRecords())
    this.composed.disconnect()
    this.composed = undefined
    for (const { type, target, oldValue, addedNodes, removedNodes, nextSibling } of this.records.reverse()) {
      if (type === 'characterData') (target as CharacterData).data = oldValue ?? ''
      for (const node of addedNodes) if (node.parentNode === target) target.removeChild(node)
      for (const node of removedNodes) target.insertBefore(node, nextSibling?.parentNode === target ? nextSibling : null)
    }
    if (event.data !== '') this.send({ kind: 'text', text: event.data })
  }

  /** The keyboard comes to the frame and leaves it by any of its windows. */
  private presence(of: Window): void {
    of.addEventListener('focus', this.presentLater)
    of.addEventListener('blur', this.presentLater)
  }

  private readonly presentLater = (): void => {
    setTimeout(() => {
      const on = document.hasFocus()
      if (on === this.keys) return
      this.keys = on
      if (!on) this.letGo()
      this.deps.tell({ t: 'keys', on })
      if (on) this.deps.drawn.settle()
    })
  }
}

/** A listener of a document, typed by its event and added by any name. */
function listener<K extends keyof DocumentEventMap>(type: K, act: (event: DocumentEventMap[K]) => void, active = false): [K, EventListener, boolean] {
  return [type, act as EventListener, active]
}
