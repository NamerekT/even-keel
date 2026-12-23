import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** How long the order waits after the pointer's last move over the list. */
const MOVE_MS = 600
/** How long it waits after a scroll, a finger lifted or a button let go. */
const REST_MS = 300
/** How often a waiting order asks again. */
const RETRY_MS = 100

/** `wanted` in the order on screen, `shown`: what is new stands after its neighbour in the wanted order, what is gone is dropped. */
export function inShownOrder<T extends { id: string }>(shown: readonly string[], wanted: readonly T[]): T[] {
  const byId = new Map(wanted.map((each) => [each.id, each]))
  const held = shown.flatMap((id) => byId.get(id) ?? [])
  const known = new Set(shown)
  for (const [at, each] of wanted.entries()) {
    if (known.has(each.id)) continue
    const neighbour = wanted[at - 1]
    held.splice(neighbour === undefined ? 0 : held.indexOf(neighbour) + 1, 0, each)
  }
  return held
}

/**
 * The list's items in the order to show (BTN-2271): a new order waits while the mouse moves over the list, a finger or a
 * pressed button is on it, or it scrolls, so that a press never lands on another card. The content is always the fresh one.
 */
export function useHeldOrder<T extends { id: string }>(ref: RefObject<HTMLElement | null>, wanted: readonly T[]): readonly T[] {
  const [watch] = useState(() => new PressWatch())
  const shown = useRef<string[]>([])
  const [, retry] = useState(0)
  const items = watch.busy() ? inShownOrder(shown.current, wanted) : wanted
  const waits = items.some((each, at) => each.id !== wanted[at]!.id)

  useLayoutEffect(() => {
    shown.current = items.map((each) => each.id)
  })
  useEffect(() => (ref.current === null ? undefined : watch.follow(ref.current)), [ref, watch])
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => watch.busy() || retry((count) => count + 1), RETRY_MS)
    return () => clearInterval(timer)
  }, [waits, watch])
  return items
}

/** Whether a person is about to press something in a list. */
class PressWatch {
  private list: HTMLElement | null = null
  private until = 0
  private pressed = false
  private touched: readonly EventTarget[] = []
  private at = ''

  busy(): boolean {
    // A touch whose card is gone ends out of the page: its end never comes.
    return this.pressed || this.touched.some((target) => this.holds(target)) || performance.now() < this.until
  }

  follow(list: HTMLElement): () => void {
    this.list = list
    const stop = new AbortController()
    const options = { signal: stop.signal, capture: true, passive: true }
    window.addEventListener('pointermove', (event) => this.moved(event), options)
    window.addEventListener('pointerdown', (event) => (this.pressed = event.pointerType !== 'touch' && this.holds(event.target)), options)
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, () => this.released(), options)
    // A finger that scrolls gives up its pointer events, its touch events go on until it is lifted.
    for (const type of ['touchstart', 'touchend', 'touchcancel'] as const) window.addEventListener(type, (event) => this.touches(event), options)
    window.addEventListener('scroll', (event) => event.target instanceof Node && event.target.contains(list) && this.rest(REST_MS), options)
    return () => stop.abort()
  }

  private holds(target: EventTarget | null): boolean {
    return target instanceof Node && this.list?.contains(target) === true
  }

  private moved(event: PointerEvent): void {
    // A browser may repeat the move of a still mouse as the page under it changes.
    const at = `${event.clientX} ${event.clientY}`
    if (event.pointerType === 'touch' || at === this.at) return
    this.at = at
    if (this.holds(event.target)) this.rest(MOVE_MS)
  }

  private released(): void {
    if (this.pressed) this.rest(REST_MS)
    this.pressed = false
  }

  private touches(event: TouchEvent): void {
    const had = this.touched.length > 0
    this.touched = [...event.touches].map((touch) => touch.target).filter((target) => this.holds(target))
    if (had && this.touched.length === 0) this.rest(REST_MS)
  }

  private rest(ms: number): void {
    this.until = Math.max(this.until, performance.now() + ms)
  }
}
