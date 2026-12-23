import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { leftToGlide } from './useHeightGlide.js'

/**
 * Where the scroller goes when something unfolds in the page flow (BTN-2322): the block — what opened with its own line,
 * or a text from its first line — always keeps its start in view, and the scroller moves only as far as its end needs.
 */

/** What stands or will stand on the screen, px. */
export interface Span {
  top: number
  bottom: number
}

/** How far to scroll down: until the block's end shows or its start reaches the top, whichever is first; 0 for one that already began above. */
export function wayOf(block: Span, view: Span): number {
  return Math.max(0, Math.min(block.bottom - view.bottom, block.top - view.top))
}

/** The box that scrolls a fold, and its visible edges: the closest scrolling parent, else the page under its header. `edge` — the box's own top, where a line sticks. */
export function viewOf(node: HTMLElement): Span & { scroller: Element; edge: number } {
  let parent = node.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  if (parent !== null) {
    // A faded edge is the box's `scroll-padding`: what is under it does not count as shown.
    const box = parent.getBoundingClientRect()
    const style = getComputedStyle(parent)
    return { scroller: parent, edge: box.top, top: box.top + px(style.scrollPaddingTop), bottom: box.top + parent.clientHeight - px(style.scrollPaddingBottom) }
  }
  const header = px(getComputedStyle(document.documentElement).getPropertyValue('--header-height'))
  return { scroller: document.scrollingElement ?? document.documentElement, edge: 0, top: header, bottom: window.innerHeight }
}

const px = (value: string | undefined) => parseFloat(value ?? '') || 0

export const triggerOf = (id: string) => document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)

/**
 * The last press, by a mouse, a finger or a key: a fold that opens right after a press on its line was opened by the
 * reader. The focus does not tell it: Safari gives none to a pressed button. Kept with all that held it at the time: a
 * line drawn anew as it opens may drop the very words pressed.
 */
let pressed: ReadonlySet<EventTarget> = new Set()
if (typeof document !== 'undefined') {
  const onPress = (event: Event) => {
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return
    pressed = new Set(event.composedPath())
  }
  document.addEventListener('click', onPress, true)
  document.addEventListener('keydown', onPress, true)
}

/** Whether the last press was on the fold's line: its toggle or the header around it. Each press counts once. */
export function takePress(trigger: HTMLElement, body: HTMLElement): boolean {
  const own = pressed.has(trigger) || (!pressed.has(body) && body.parentElement !== null && pressed.has(body.parentElement))
  if (own) pressed = new Set()
  return own
}

/** Whether the last press was in the open body: "Show all" and "Try again" ask for its content once more. */
export const pressedInside = (body: HTMLElement) => pressed.has(body)

/** The fold's line that stays at the top while the body scrolls under it, and the room it keeps from the box's edge; none — the toggle itself. */
function lineOf(trigger: HTMLElement, body: HTMLElement): { line: HTMLElement; stuck: number | null } {
  for (let node: HTMLElement | null = trigger; node !== null && !node.contains(body); node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.position === 'sticky' && style.top !== '' && style.top !== 'auto') return { line: node, stuck: px(style.top) }
  }
  return { line: trigger, stuck: null }
}

/** The block as it stands now; a toggle under the body counts by its height, for it may be stuck to the view's bottom. */
function blockOf(body: HTMLElement, trigger: HTMLElement, line: HTMLElement): Span {
  const box = body.getBoundingClientRect()
  if ((body.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING) === 0) return { top: Math.min(line.getBoundingClientRect().top, box.top), bottom: box.bottom }
  const gap = body.parentElement === null ? 0 : px(getComputedStyle(body.parentElement).rowGap)
  return { top: box.top, bottom: box.bottom + gap + trigger.getBoundingClientRect().height }
}

/**
 * How much the body has yet to grow, px: its own opening, and a height glide of what is inside. Counted from the body's
 * height, not the clip's: midway Safari reports a clip lower than the body it fills, and the feed would go too far.
 */
function restOf(body: HTMLElement): number {
  const clip = body.firstElementChild
  const opening = clip !== null && body.getAnimations().length > 0 ? Math.max(0, clip.scrollHeight - body.getBoundingClientRect().height) : 0
  return opening + leftToGlide(body)
}

/** With the growth not over by then, ms, the scroll is over. */
const GUARD_MS = 1500

/** The scroll of one opening: `follow` goes along with the body's growth, unless the reader has scrolled since; `stop` lets go of the scroller. */
export interface Unfolding {
  follow: () => void
  stop: () => void
}

/**
 * The scroll takes the same part of its way as the body has of its growth, so the two are one movement whatever the
 * height, and there is always room to scroll. The reader's scroll ends it for good.
 */
export function unfoldingOf(body: HTMLElement, trigger: HTMLElement): Unfolding {
  const { scroller } = viewOf(trigger)
  const source = scroller === document.scrollingElement ? window : scroller
  let left = scroller.scrollTop
  let over = false
  let frame = 0
  const stop = () => {
    over = true
    cancelAnimationFrame(frame)
    source.removeEventListener('wheel', stop)
    source.removeEventListener('touchmove', stop)
  }
  source.addEventListener('wheel', stop, { passive: true })
  source.addEventListener('touchmove', stop, { passive: true })

  const follow = () => {
    cancelAnimationFrame(frame)
    const from = body.getBoundingClientRect().height
    const start = performance.now()
    let moved = 0
    const step = () => {
      // Keys and the scrollbar show only by the place itself.
      if (!over && Math.abs(scroller.scrollTop - left) > 1) stop()
      if (over) return
      const rest = restOf(body)
      const height = body.getBoundingClientRect().height
      const whole = height + rest - from
      // Less than 0 where a glide shrinks the block: a cut output's button goes as its whole text comes.
      const part = Math.abs(whole) < 0.5 ? 1 : Math.min(1, Math.max(0, (height - from) / whole))
      const { line, stuck } = lineOf(trigger, body)
      const view = viewOf(trigger)
      const block = blockOf(body, trigger, line)
      const top = stuck === null ? view.top : Math.max(view.top, view.edge + stuck)
      const by = (moved + wayOf({ top: block.top, bottom: block.bottom + rest }, { top, bottom: view.bottom })) * part - moved
      if (by > 0.5) {
        const was = scroller.scrollTop
        scroller.scrollTop = was + by
        moved += scroller.scrollTop - was
      }
      left = scroller.scrollTop
      if (Math.abs(rest) >= 0.5 && performance.now() - start < GUARD_MS) frame = requestAnimationFrame(step)
    }
    step()
  }
  return { follow, stop }
}

/** What a fold gives its content that comes later than it opens. */
export interface LateContent {
  /** The content is asked for: from now on a scroll of the reader's leaves the feed to them. */
  wait: () => void
  arrive: () => void
}

export const LateContents = createContext<LateContent | null>(null)

/**
 * For content a fold reads after it opens: each time `waiting` ends, the scroller goes on to where the grown block
 * needs it, by the same rule. Called after the `useHeightGlide` of the same content, whose glide it goes along with.
 */
export function useLateContent(waiting: boolean): void {
  const late = useContext(LateContents)
  const was = useRef(false)
  useLayoutEffect(() => {
    if (waiting) late?.wait()
    else if (was.current) late?.arrive()
    was.current = waiting
  }, [waiting])
}
