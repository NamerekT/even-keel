import { useSyncExternalStore } from 'react'

export const COARSE = '(pointer: coarse)'

function subscribe(onChange: () => void) {
  const query = window.matchMedia(COARSE)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** A phone or a tablet: the main pointer is a finger. */
export function isCoarsePointer(): boolean {
  return window.matchMedia(COARSE).matches
}

export function useCoarsePointer() {
  return useSyncExternalStore(subscribe, isCoarsePointer)
}
