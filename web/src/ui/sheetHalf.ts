import { FLICK, letOut } from './letGo.js'

/** Where a sheet with two places rests: whole, or half-way up with its content cut. */
export type SheetPlace = 'whole' | 'half'

/** Less than this between the two places, px, and they are one: a pull would hardly show. About a row of a list. */
const NEAR = 48

/** A sheet as the finger lets go of it: `down` px below its whole place, the half-way one being `half` px below it (0 — it has none). */
export interface LetGo {
  from: SheetPlace
  down: number
  /** px a ms, down is positive. */
  speed: number
  half: number
  height: number
}

/** Where the sheet goes when let go: a flick decides by its direction, a slow pull by the nearer place. */
export function placeAfter({ from, down, speed, half, height }: LetGo): SheetPlace | 'out' {
  if (down > half) return letOut(down - half, speed, height - half) ? 'out' : half > 0 ? 'half' : 'whole'
  if (down <= 0) return 'whole'
  if (speed > FLICK) return from === 'whole' ? 'out' : 'half'
  if (speed < -FLICK) return 'whole'
  return down > half / 2 ? 'half' : 'whole'
}

/**
 * The half-way place of a sheet (BTN-2413). At rest there the sheet is really that low and carries `data-half`, not
 * moved down past the screen's edge: the browser then scrolls it to a focused row below the cut, which opens it whole.
 * `peek` gives the height that shows, px, `null` when there is nothing to cut.
 */
export function halfPlace(sheet: HTMLElement, peek: () => number | null) {
  let two = false
  const whole = () => {
    const content = sheet.firstElementChild instanceof HTMLElement ? sheet.firstElementChild.offsetHeight : 0
    return Math.min(content + sheet.clientTop, Number.parseFloat(getComputedStyle(sheet).maxHeight) || Infinity)
  }
  /** The height of the half-way place, `null` when the sheet has only one. */
  const height = () => {
    const shown = peek()
    // Two places stay two while anything is left between them: a line that comes must not open the sheet.
    if (shown === null || whole() - shown < (two ? 1 : NEAR)) return null
    two = true
    return Math.round(shown)
  }
  const cutTo = (shown: number | null) => {
    sheet.style.height = shown === null ? '' : `${shown}px`
    if (shown === null) delete sheet.dataset.half
    else sheet.dataset.half = ''
  }
  return {
    height,
    /** Lays the sheet out whole. */
    uncut: () => cutTo(null),
    /** Cuts the sheet at rest anew: it grows up by a line that came over the rows, so what was scrolled to hold them goes back. */
    cut() {
      const before = sheet.offsetHeight
      cutTo(height())
      const grown = sheet.offsetHeight - before
      if (grown > 0 && sheet.scrollTop > 0) sheet.scrollTop = Math.max(0, sheet.scrollTop - grown)
    },
  }
}
