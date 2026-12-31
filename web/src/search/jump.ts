import { stillMotion } from '../ui/landing.js'

/**
 * The landing of a search result that leads to a page or a panel (BTN-2087): the page starts at its top, scrolls softly
 * but fast until the found thing sits in the middle of what the sticky header leaves visible, and the thing winks from
 * 50 ms before the scroll ends until the pointer reaches it or for 10 s (`docs/web/search.md`, "Landing").
 */

const WINK_CLASS = 'search-target'
const OUT_CLASS = 'search-target-out'
const WINK_MS = 10_000
const WINK_LEAD_MS = 50
const FIND_MS = 2_000
const SHORT_MS = 300
const LONG_MS = 600

/** The latest landing: a new one stops the scroll of the one before. */
let landing = 0

/** Waits for `find` to return an element, a frame at a time, up to two seconds (the page may still be rendering). */
function waitFor(find: () => HTMLElement | null, mine: number): Promise<HTMLElement | null> {
  const start = performance.now()
  return new Promise((resolve) => {
    const step = () => {
      if (mine !== landing) return resolve(null)
      const found = find()
      if (found !== null || performance.now() - start > FIND_MS) resolve(found)
      else requestAnimationFrame(step)
    }
    step()
  })
}

function scrollerOf(element: HTMLElement): HTMLElement {
  for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && parent.scrollHeight > parent.clientHeight) return parent
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement
}

/** Soft at both ends, quick in the middle. */
export const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)

/** 300 ms for a short way, up to 600 ms for a long one. */
export const scrollMs = (distance: number) => Math.min(LONG_MS, SHORT_MS + distance * 0.15)

/**
 * How far to scroll `scroller` from its top so the target's middle meets the middle of the visible box, or, of a target
 * taller than the box, their tops meet; clamped to what the scroller allows, so a target at the page's end goes as far
 * as the end lets it.
 */
export function goalOf(target: { top: number; height: number }, box: { top: number; height: number }, room: number): number {
  return Math.max(0, Math.min(target.top - box.top - Math.max(0, box.height - target.height) / 2, room))
}

function wink(target: HTMLElement) {
  document.querySelectorAll(`.${WINK_CLASS}, .${OUT_CLASS}`).forEach((each) => each.classList.remove(WINK_CLASS, OUT_CLASS))
  target.classList.add(WINK_CLASS)
  const stop = () => {
    target.removeEventListener('pointerenter', stop)
    window.clearTimeout(timer)
    if (!target.classList.contains(WINK_CLASS)) return
    if (stillMotion()) return target.classList.remove(WINK_CLASS)
    target.classList.replace(WINK_CLASS, OUT_CLASS)
    target.addEventListener('animationend', () => target.classList.remove(OUT_CLASS), { once: true })
  }
  const timer = window.setTimeout(stop, WINK_MS)
  // A mouse reaching it, or a finger touching it on a phone: `pointerenter` comes for both.
  target.addEventListener('pointerenter', stop)
}

/** Puts the page back at its top: a result that leads to a page starts there, however the page was scrolled. */
export function startAtTop() {
  landing += 1
  const page = document.scrollingElement ?? document.documentElement
  page.scrollTop = 0
}

/** Brings `find`'s element to the middle of its scroller from the scroller's top, then makes it wink. */
export async function land(find: () => HTMLElement | null) {
  startAtTop()
  const mine = landing
  const target = await waitFor(find, mine)
  if (target === null || mine !== landing) return
  const scroller = scrollerOf(target)
  scroller.scrollTop = 0
  const page = scroller === document.scrollingElement || scroller === document.documentElement
  const header = page ? (document.querySelector('.header')?.getBoundingClientRect().bottom ?? 0) : 0
  const box = page ? { top: header, height: window.innerHeight - header } : scroller.getBoundingClientRect()
  const goal = goalOf(target.getBoundingClientRect(), box, scroller.scrollHeight - scroller.clientHeight)
  if (goal < 1 || stillMotion()) {
    scroller.scrollTop = goal
    return wink(target)
  }
  const duration = scrollMs(goal)
  const start = performance.now()
  let winked = false
  const step = (now: number) => {
    if (mine !== landing) return
    const spent = now - start
    scroller.scrollTop = goal * ease(Math.min(1, spent / duration))
    if (!winked && spent >= duration - WINK_LEAD_MS) {
      winked = true
      wink(target)
    }
    if (spent < duration) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
