import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { stillMotion } from '../ui/landing.js'
import { FAST_MS } from '../ui/motion.js'
import { type Place, placeShifts, type Point } from '../ui/reorder.js'

const GLIDE = 'place-glide'

/**
 * The home page's cards and rows (`data-place`, the project's id) glide to their new places when the server changes
 * their order, such as a started project going up (BTN-2234). In a render that changes `view` — the grouping, the
 * filters — they stand at once: the user asked for another page, not for a move.
 */
export function usePlaceGlide(ref: RefObject<HTMLElement | null>, view: string): void {
  const places = useRef<Place[]>([])
  const lastView = useRef(view)

  useLayoutEffect(() => {
    const container = ref.current
    if (container === null) return
    const elements = new Map([...container.querySelectorAll<HTMLElement>('[data-place]')].map((each) => [each.dataset.place!, each]))
    if ([...elements.keys()].join() !== places.current.map((each) => each.id).join()) holdPage(container)
    const after = placesOf(container, elements)
    if (lastView.current === view) {
      // One still gliding starts again from where it stands on screen.
      const before = places.current.map((each) => {
        const element = elements.get(each.id)
        const { x, y } = element === undefined ? { x: 0, y: 0 } : shiftOf(element)
        return { id: each.id, x: each.x + x, y: each.y + y }
      })
      for (const { id, shift, lifted } of placeShifts(before, after, stillMotion())) {
        const element = elements.get(id)!
        for (const animation of element.getAnimations()) if (animation.id === GLIDE) animation.cancel()
        const zIndex = lifted ? 2 : 1
        const frames = [
          { translate: `${shift.x}px ${shift.y}px`, zIndex },
          { translate: '0 0', zIndex },
        ]
        element.animate(frames, { duration: FAST_MS, easing: 'ease-out', fill: 'backwards' }).id = GLIDE
      }
    }
    lastView.current = view
    places.current = after
  })

  useEffect(() => {
    const container = ref.current
    if (container === null) return
    const observer = new ResizeObserver(() => {
      const elements = new Map([...container.querySelectorAll<HTMLElement>('[data-place]')].map((each) => [each.dataset.place!, each]))
      places.current = placesOf(container, elements)
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [ref])
}

/**
 * The browser's scroll anchoring would follow the card that moved and throw the page with it; it is off only while the
 * new order is laid out, so what appears above the cards later still leaves them in place.
 */
function holdPage(container: HTMLElement) {
  container.style.overflowAnchor = 'none'
  requestAnimationFrame(() => requestAnimationFrame(() => (container.style.overflowAnchor = '')))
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
  if (!element.getAnimations().some((animation) => animation.id === GLIDE && animation.playState === 'running')) return { x: 0, y: 0 }
  const [x = '0', y = '0'] = getComputedStyle(element).translate.split(' ')
  return { x: Number.parseFloat(x) || 0, y: Number.parseFloat(y) || 0 }
}
