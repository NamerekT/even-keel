import { useSyncExternalStore } from 'react'

/** As in `cardNarrow.css`. */
const STACKED = '(max-width: 900px)'

function subscribe(onChange: () => void) {
  const query = window.matchMedia(STACKED)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** The width at which the task card is one column, its fields in a panel (BTN-2253). */
export function useCardStacked(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(STACKED).matches)
}
