/**
 * The machine's half of the check of a mirror after a press (BTN-2483, `docs/browser/mirror.md`): the page is looked at
 * beside the viewer's mirror; one that differs is told whole again, and one that differs then too is said to be inexact.
 */
import { bareAddress, differences, steady, STILL_MS, type Difference, type Look } from './mirror-look.js'

/** Between the two looks at the page, as the frame's own: what changes meanwhile is not compared. */
export const APART_MS = 700
/** So many differences are named in one line of the log. */
const NAMED = 5

export interface VerifyDeps {
  url: () => string
  /** `undefined` — the page does not say. */
  look: () => Promise<Look | undefined>
  /** Tells the page whole again; the id of its document then. */
  redraw: () => Promise<string | undefined>
  /** Never the page's words nor what was typed: the address without its parameters and the kinds of elements. */
  log: (line: string) => void
  /** Whether the mirror of the page at this address is like it. */
  exact: (address: string, exact: boolean) => void
}

const told = (each: Difference): string => {
  const what = each.what || 'element'
  if (each.kind === 'lost') return `${what} on top at ${each.points} points of the page and at none of the mirror`
  return `${what} open as ${each.layer} in the ${each.side} only`
}

export class Verify {
  private busy = false
  /** The document told whole again for a difference: its next check says whether that helped. */
  private redrawn: string | undefined

  constructor(private readonly deps: VerifyDeps) {}

  async check(theirs: Look): Promise<void> {
    if (this.busy) return
    this.busy = true
    const came = Date.now()
    try {
      const first = await this.deps.look()
      await new Promise((done) => setTimeout(done, APART_MS))
      const second = await this.deps.look()
      const mine = first && second && steady(first, second)
      // The mirror is behind the page, or ahead: there is nothing to compare.
      if (!mine || mine.doc !== theirs.doc || mine.width !== theirs.width || mine.height !== theirs.height) return
      // The mirror was looked at while still, a moment before its look came: what was scrolled since it could not show.
      if ((mine.scrolled ?? Infinity) < Date.now() - came + STILL_MS) return
      const address = bareAddress(this.deps.url())
      const found = differences(mine, theirs)
      const again = theirs.doc === this.redrawn
      this.redrawn = undefined
      if (found.length === 0) {
        if (again) this.deps.log(`the redraw helped the mirror at ${address}`)
        return this.deps.exact(address, true)
      }
      const list = found.slice(0, NAMED).map(told).join('; ')
      if (again) {
        this.deps.log(`the mirror still differs after a redraw at ${address}: ${list}`)
        return this.deps.exact(address, false)
      }
      this.deps.log(`the mirror differs at ${address}: ${list}; redrawing it`)
      this.redrawn = await this.deps.redraw()
    } finally {
      this.busy = false
    }
  }
}
