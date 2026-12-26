import type { EvenKeelState } from '../../../src/state.js'
import { language } from '../i18n/index.js'
import { sameData } from '../ui/still.js'
import { railView, type RailView } from './railRows.js'

let last: { state: EvenKeelState; language: string; view: RailView } | null = null

/** The rail's part of the state for `useLivePart`: the same object until something it shows changed; `null` — no state yet. */
export function readRail(state: EvenKeelState | null): RailView | null {
  if (state === null) return null
  if (last?.state === state && last.language === language) return last.view
  const view = railView(state, new Date())
  // A row holds texts already said (an error), so another language is another view.
  last = { state, language, view: last !== null && last.language === language && sameData(last.view, view) ? last.view : view }
  return last.view
}
