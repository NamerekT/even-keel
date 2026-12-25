import { useSyncExternalStore } from 'react'
import type { Notice } from '../../src/notice/notice.js'

/** A task's launch picked on its card and not saved, the card gone by then (BTN-2511), for a toast. */
export interface LostRun {
  project: string
  task: string
  notice: Notice
}

let lost: LostRun | null = null
const listeners = new Set<() => void>()

export const lostRun = {
  get: (): LostRun | null => lost,
  set(next: LostRun | null): void {
    if (next === lost) return
    lost = next
    for (const listener of listeners) listener()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

export function useLostRun(): LostRun | null {
  return useSyncExternalStore(lostRun.subscribe, lostRun.get)
}
