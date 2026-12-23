import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { holdPage } from '../ui/holdPage.js'
import { stillMotion } from '../ui/landing.js'
import { FAST_MS } from '../ui/motion.js'
import { overtakers, type Place, placeShifts, type PlaceShift, type Point, raiseMs } from '../ui/reorder.js'

const GLIDE = 'place-glide'
const SHADE = 'place-shade'
/** The layer of the topmost raised card; each lower place is a layer lower. */
const RAISED_LAYER = 100

/**
 * The home page's cards and rows (`data-place`, the project's id) glide to their new places when the server changes
 * their order, such as a started project going up (BTN-2234). In a render that changes `view` — the grouping, the
 * filters — they stand at once: the user asked for another page, not for a move.
 *
 * `raise` — the selector of the card inside a place, for a list whose card may cross it whole (the chats, BTN-2271): the
 * glide takes longer the farther it goes (`raiseMs`), and the cards going up fly over the rest with a shadow.
 */
export function usePlaceGlide(ref: RefObject<HTMLElement | null>, view: string, raise?: string): void {
  const places = useRef<Place[]>([])
  const lastView = useRef(view)

  useLayoutEffect(() => {
    const container = ref.current
    if (container === null) return
    const elements = elementsOf(container)
    if ([...elements.keys()].join() !== places.current.map((each) => each.id).join()) holdPage(container)
    const after = placesOf(container, elements)
    if (lastView.current === view) {
      // One still gliding starts again from where it stands on screen.
      const before = places.current.map((each) => {
        const element = elements.get(each.id)
        const { x, y } = element === undefined ? { x: 0, y: 0 } : shiftOf(element)
        return { id: each.id, x: each.x + x, y: each.y + y }
      })
      const shifts = placeShifts(before, after, stillMotion())
      settle(before, after, elements)
      if (raise === undefined) glide(shifts, elements)
      else glideRaised(shifts, elements, before.map((each) => each.id), after.map((each) => each.id), raise)
    }
    lastView.current = view
    places.current = after
  })

  useEffect(() => {
    const container = ref.current
    if (container === null) return
    const observer = new ResizeObserver(() => (places.current = placesOf(container, elementsOf(container))))
    observer.observe(container)
    return () => observer.disconnect()
  }, [ref])
}

/** A card a new order finds where it now belongs has no way to go: the rest of its old glide would throw it off. */
function settle(before: readonly Place[], after: readonly Place[], elements: ReadonlyMap<string, HTMLElement>): void {
  const seen = new Map(before.map((each) => [each.id, each]))
  for (const { id, x, y } of after) {
    const was = seen.get(id)
    if (was !== undefined && Math.hypot(was.x - x, was.y - y) < 1) running(elements.get(id)!, GLIDE)?.cancel()
  }
}

function glide(shifts: readonly PlaceShift[], elements: ReadonlyMap<string, HTMLElement>): void {
  for (const { id, shift, lifted } of shifts) glideOne(elements.get(id)!, shift, lifted ? 2 : 1, FAST_MS)
}

function glideRaised(shifts: readonly PlaceShift[], elements: ReadonlyMap<string, HTMLElement>, was: readonly string[], order: readonly string[], card: string): void {
  const rising = overtakers(was, order)
  const duration = raiseMs(shifts)
  for (const { id, shift } of shifts) {
    const element = elements.get(id)!
    const face = element.querySelector<HTMLElement>(card)
    // One overtaken on its way up stays over the cards it still has to pass.
    const raised = rising.has(id) || (face !== null && running(face, SHADE) !== undefined)
    // Of two going up at once the one that ends higher lies on top: else it dives under the other on its way.
    glideOne(element, shift, raised ? RAISED_LAYER - order.indexOf(id) : 1, duration)
    if (!raised) continue
    showWhole(element)
    if (face !== null) shade(face, duration)
  }
}

function glideOne(element: HTMLElement, shift: Point, zIndex: number, duration: number): void {
  running(element, GLIDE)?.cancel()
  const frames = [
    { translate: `${shift.x}px ${shift.y}px`, zIndex },
    { translate: '0 0', zIndex },
  ]
  element.animate(frames, { duration, easing: 'ease-out', fill: 'backwards' }).id = GLIDE
}

/** The shadow of a card in the air; one still there goes on from what it is now. */
function shade(card: HTMLElement, duration: number): void {
  const now = running(card, SHADE)
  const from = now === undefined ? '0 0 0 transparent' : getComputedStyle(card).boxShadow
  now?.cancel()
  const boxShadow = 'var(--shadow-raised)'
  const frames = [{ boxShadow: from }, { boxShadow, offset: 0.15 }, { boxShadow, offset: 0.75 }, { boxShadow: '0 0 0 transparent' }]
  card.animate(frames, { duration, easing: 'linear' }).id = SHADE
}

/** A faded card that came to life goes up opaque at once: through one still fading in the cards under it show. */
function showWhole(element: HTMLElement): void {
  element.style.transition = 'none'
  void element.offsetWidth
  requestAnimationFrame(() => (element.style.transition = ''))
}

function running(element: HTMLElement, id: string): Animation | undefined {
  return element.getAnimations().find((animation) => animation.id === id && animation.playState === 'running')
}

function elementsOf(container: HTMLElement): Map<string, HTMLElement> {
  return new Map([...container.querySelectorAll<HTMLElement>('[data-place]')].map((each) => [each.dataset.place!, each]))
}

/** The places in the container's layout, a running glide's shift not counted. */
function placesOf(container: HTMLElement, elements: ReadonlyMap<string, HTMLElement>): Place[] {
  const base = container.getBoundingClientRect()
  return [...elements].map(([id, element]) => {
    const rect = element.getBoundingClientRect()
    const shift = shiftOf(element)
    return { id, x: rect.left - base.left - shift.x, y: rect.top - base.top - shift.y }
  })
}

/** Where an element gliding now stands against its place. */
function shiftOf(element: HTMLElement): Point {
  if (running(element, GLIDE) === undefined) return { x: 0, y: 0 }
  const [x = '0', y = '0'] = getComputedStyle(element).translate.split(' ')
  return { x: Number.parseFloat(x) || 0, y: Number.parseFloat(y) || 0 }
}
