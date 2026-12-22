import { stillMotion } from './landing.js'
import { STEP_MS } from './motion.js'

type Edge = 'top' | 'bottom'

const MARGIN = { top: 'marginTop', bottom: 'marginBottom' } as const
/** How far a block is let out of its own box: a row's shadow, rail or bracket is drawn there. */
const SIDES = 40
const END = 12

const sliding = new WeakMap<HTMLElement, Animation>()

interface Slide {
  /** The side that hides: `top` — under the line above, the content rides; `bottom` — the content stands and is covered. */
  edge: Edge
  /** The room to hide, its gap to the neighbour included; 0 — the block opens to its full height. */
  hide?: number
  /** The room that came with this render and has not been seen yet: the slide starts without it. */
  added?: number
  delay?: number
}

/**
 * Slides a block of the page's flow open or shut, what stands under it with it, in one `--motion-step`. A slide that
 * comes mid-way goes on from where the block is. `false` — nothing moves, so the caller is done at once.
 *
 * The block's own margin on that edge is 0. A shut block stays hidden until it is unmounted or `drop` frees it.
 */
export function slide(node: HTMLElement, { edge, hide = 0, added = 0, delay = 0 }: Slide): boolean {
  if (stillMotion() || document.hidden || typeof node.animate !== 'function') {
    drop(node)
    return false
  }
  const name = MARGIN[edge]
  const at = sliding.has(node) ? Number.parseFloat(getComputedStyle(node)[name]) || 0 : 0
  drop(node)
  const frame = (margin: number): Keyframe => ({ [name]: `${margin}px`, clipPath: clip(edge, margin === 0 ? -END : -margin) })
  const animation = node.animate([frame(at - added), frame(hide === 0 ? 0 : -hide)], { duration: STEP_MS, delay, easing: 'ease-out', fill: hide === 0 ? 'backwards' : 'both' })
  sliding.set(node, animation)
  animation.addEventListener('finish', () => {
    if (hide === 0 && sliding.get(node) === animation) sliding.delete(node)
  })
  return true
}

/** Ends the block's slide: it stands in the flow as laid out. */
export function drop(node: HTMLElement): void {
  sliding.get(node)?.cancel()
  sliding.delete(node)
}

const rising = new WeakMap<HTMLElement, { animation: Animation; margin: string }>()

/** Brings a block up by `by` px in one `--motion-step`, all under it with it: what stood over it is gone. */
export function rise(node: HTMLElement, by: number): void {
  if (stillMotion() || document.hidden || typeof node.animate !== 'function') return
  settle(node)
  const margin = getComputedStyle(node).marginTop
  // The offset is a must: a lone keyframe without one is the end, not the start.
  const animation = node.animate([{ marginTop: `${(Number.parseFloat(margin) || 0) + by}px`, offset: 0 }], { duration: STEP_MS, easing: 'ease-out' })
  rising.set(node, { animation, margin })
  animation.addEventListener('finish', () => {
    if (rising.get(node)?.animation === animation) rising.delete(node)
  })
}

/** Ends the block's rise. */
export function settle(node: HTMLElement): void {
  rising.get(node)?.animation.cancel()
  rising.delete(node)
}

/** The margin over a rising block as laid out: another owner of its size must not take the rise for a change. */
export function restingTop(node: HTMLElement): string | undefined {
  return rising.get(node)?.margin
}

function clip(edge: Edge, cut: number): string {
  return edge === 'top' ? `inset(${cut}px -${SIDES}px -${END}px)` : `inset(-${END}px -${SIDES}px ${cut}px)`
}
