import type { Box } from '../../../src/browser/place.js'
import type { AppTabCover } from './bridge.js'

/**
 * What of our page stands over a tab of the desktop app (docs/desktop/tabs.md). The app draws the tab over the page or
 * under a hole in it, never between its layers, so the page has to say when something of it needs to be on top. Found by
 * what menus, tips and dialogs are to the browser: the files that draw them know nothing of it.
 */
export interface OverThing {
  box: Box
  /** The mouse beside it is still the tab's; under anything else it is ours, so that a press beside a menu closes it. */
  passes: boolean
}

const crosses = (a: Box, b: Box): boolean => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)

/** `pointing` — a place of the site is being pointed at: every press is ours. */
export function coverFrom(place: Box, things: readonly OverThing[], pointing: boolean): AppTabCover {
  if (pointing) return { boxes: null }
  const over = things.filter(({ box }) => box.width > 0 && box.height > 0 && crosses(place, box))
  if (over.length === 0) return null
  return over.some(({ passes }) => !passes) ? { boxes: null } : { boxes: over.map(({ box }) => box) }
}

/** Everything of an element but the tab's place; `at` — the element's own corner. */
export function holePath({ x, y, width, height }: Box, at: { x: number; y: number }): string {
  const [left, top] = [x - at.x, y - at.y]
  const [right, bottom] = [left + width, top + height]
  const points = [[-9999, -9999], [99999, -9999], [99999, 99999], [-9999, 99999], [-9999, -9999], [left, top], [right, top], [right, bottom], [left, bottom], [left, top]]
  return `polygon(evenodd, ${points.map((each) => each.map((value) => `${value}px`).join(' ')).join(', ')})`
}

/** Parts of the chat's window that stand over the panel with no layer of the browser's own. */
const PARTS = '.transcript__frame--full:not(.transcript__frame--folded) > .transcript__chat, .chat-bubble, .drop-zone, .tile-ghost'

export const boxOf = (element: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { x, y, width, height }
}

/** Everything on the page that may stand over `place`; `home` — the window of the chat it is in. */
export function thingsOver(place: Element, home: Element | null): OverThing[] {
  const things: OverThing[] = []
  for (const element of document.querySelectorAll(':popover-open')) things.push({ box: boxOf(element), passes: element.matches('[role=tooltip]') })
  for (const dialog of document.querySelectorAll('dialog[open]')) {
    if (dialog === home || dialog.contains(place)) continue
    // Its backdrop covers the whole page. A window under the chat's has no point of its own on the screen.
    if (dialog.matches(':modal')) {
      const { x, y } = dialog.getBoundingClientRect()
      if (dialog.contains(document.elementFromPoint(Math.max(x, 0) + 1, Math.max(y, 0) + 1))) things.push({ box: boxOf(place), passes: false })
    } else things.push({ box: boxOf(dialog), passes: false })
  }
  for (const part of home?.querySelectorAll(PARTS) ?? []) things.push({ box: boxOf(part), passes: !part.matches('.drop-zone, .tile-ghost') })
  return things
}
