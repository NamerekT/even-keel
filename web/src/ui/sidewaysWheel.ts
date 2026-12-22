import { stillMotion } from './landing.js'

/** The glide covers all but a third of what is left in this time, ms: a notch of the wheel takes about a quarter of a second. */
const EASE_MS = 70
/** A wheel's line, px: three of them are a notch, a tile and a bit. */
const LINE_PX = 40

/**
 * Makes a mouse wheel scroll `box` sideways, for a strip with no scrollbar. A notch is ~100 px at once, so the box glides
 * to it; notches that come mid-glide add up, and one the other way turns the box back from where it is. A sideways gesture,
 * a zoom and a box that fits stay the browser's. Returns the way to take it off.
 */
export function sidewaysWheel(box: HTMLElement): () => void {
  let frame = 0
  let place = 0
  let goal = 0
  let last: number | null = null

  const end = () => {
    cancelAnimationFrame(frame)
    frame = 0
    last = null
  }
  const step = (now: number) => {
    // A finger or the keyboard's focus moved the box meanwhile: it is theirs.
    if (Math.abs(box.scrollLeft - place) > 1) return end()
    const passed = last === null ? 16 : Math.min(now - last, 34)
    last = now
    place += (goal - place) * (1 - Math.exp(-passed / EASE_MS))
    if (Math.abs(goal - place) < 0.5) {
      box.scrollLeft = goal
      return end()
    }
    box.scrollLeft = place
    frame = requestAnimationFrame(step)
  }
  const wheel = (event: WheelEvent) => {
    const room = box.scrollWidth - box.clientWidth
    if (event.ctrlKey || event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY) || room <= 0) return
    event.preventDefault()
    const by = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * LINE_PX : event.deltaY
    if (frame === 0) place = goal = box.scrollLeft
    const from = Math.sign(goal - place) === -Math.sign(by) ? place : goal
    goal = Math.round(Math.max(0, Math.min(from + by, room)))
    if (stillMotion()) {
      end()
      box.scrollLeft = goal
    } else if (frame === 0) {
      frame = requestAnimationFrame(step)
    }
  }

  box.addEventListener('wheel', wheel, { passive: false })
  return () => {
    end()
    box.removeEventListener('wheel', wheel)
  }
}
