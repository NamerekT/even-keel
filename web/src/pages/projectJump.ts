import { stillMotion } from '../ui/landing.js'
import type { Spot } from './projectGaps.js'

/** Kept clear between the header or the window's foot and a field jumped to. */
const EDGE = 16

/** The control of a spot; `machine` — whose folder, for the `machine` spot. */
export function fieldOf(root: ParentNode, spot: Spot, machine: string | null): HTMLElement | null {
  if (spot === 'machine') return root.querySelector(`[data-machine="${machine}"] input:not([type="checkbox"])`)
  if (spot === 'milestones') return root.querySelector('#wizard-milestones .tag-list__input')
  return root.querySelector(`#wizard-${spot}`)
}

/**
 * Focuses a wizard's field and brings it into sight with its label and the line under it. On a touch screen it goes
 * right under the header, where a keyboard opening from below cannot cover it; else it moves only when out of sight.
 */
export function jumpTo(field: HTMLElement): void {
  // A focus the page gives opens no list of suggestions over the reason (`SuggestField`).
  field.dataset.quietFocus = ''
  field.focus({ preventScroll: true })
  delete field.dataset.quietFocus
  const box = field.closest<HTMLElement>('[data-machine], .settings__field') ?? field
  const header = document.querySelector('.app__header')?.getBoundingClientRect().bottom ?? 0
  const touch = window.matchMedia('(pointer: coarse)').matches
  const at = box.getBoundingClientRect()
  if (!touch && at.top >= header + EDGE && at.bottom <= window.innerHeight - EDGE) return
  box.style.scrollMarginTop = `${header + EDGE}px`
  box.scrollIntoView({ block: touch ? 'start' : 'center', behavior: stillMotion() ? 'auto' : 'smooth' })
}
