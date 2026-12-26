import { useSyncExternalStore } from 'react'

/** The number of the last prompt copied from a window that went on to the project's page, for a toast there (BTN-2522); 0 — none. */
let copied = 0
let last = 0
const listeners = new Set<() => void>()

function put(next: number): void {
  if (next === copied) return
  copied = next
  for (const listener of listeners) listener()
}

export const promptCopied = {
  get: (): number => copied,
  show: (): void => put(++last),
  hide: (): void => put(0),
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

export const usePromptCopied = (): number => useSyncExternalStore(promptCopied.subscribe, promptCopied.get)
