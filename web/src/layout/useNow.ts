import { useEffect, useState, useSyncExternalStore } from 'react'

export function useNow(intervalMs: number): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

const SHARED_TICK_MS = 20_000
const listeners = new Set<() => void>()
let shared = new Date()
let timer: ReturnType<typeof setInterval> | undefined

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    shared = new Date()
    timer = setInterval(() => {
      shared = new Date()
      for (const each of listeners) each()
    }, SHARED_TICK_MS)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) clearInterval(timer)
  }
}

/**
 * The time for "25 minutes ago", one clock for the whole page (BTN-1954): a long chat holds a stamp under each message,
 * and a timer each would wake them apart. It moves on every 20 seconds, so a stamp is at most that late on a new minute.
 */
export function useSharedNow(): Date {
  return useSyncExternalStore(subscribe, () => shared)
}
