import { useSyncExternalStore } from 'react'
import { COARSE } from './useCoarsePointer.js'
import { NARROW } from './useNarrow.js'

const PHONE = `${NARROW} and ${COARSE}`

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** A narrow screen under a finger: neither a narrow window with a mouse nor a tablet. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false,
  )
}
