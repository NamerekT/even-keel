import { useSyncExternalStore } from 'react'

/** A backlog task that came into the chain while the backlog covered it on a narrow screen (BTN-2257), for a toast. */
export interface EnteredChain {
  task: string
  /** Its number in the chain in sight; none — that chain does not have it, as another machine's view. */
  place: number | undefined
  /** Closes the backlog and scrolls the chain to the task. */
  show: () => void
}

let entered: EnteredChain | null = null
const listeners = new Set<() => void>()

export const enteredChain = {
  get: (): EnteredChain | null => entered,
  set(next: EnteredChain | null): void {
    if (next === entered) return
    entered = next
    for (const listener of listeners) listener()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

export function useEnteredChain(): EnteredChain | null {
  return useSyncExternalStore(enteredChain.subscribe, enteredChain.get)
}
