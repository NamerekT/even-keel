import { useSyncExternalStore } from 'react'

/** The rows on a page of every table and list cut into pages (BTN-2790): one choice, kept in this browser. */
export const PAGE_SIZES = [16, 32, 50, 100] as const

const KEY = 'even-keel.page-size'

const listeners = new Set<() => void>()

function read(): number {
  try {
    const kept = Number(localStorage.getItem(KEY))
    return PAGE_SIZES.find((size) => size === kept) ?? PAGE_SIZES[0]
  } catch {
    return PAGE_SIZES[0]
  }
}

let size: number | null = null

export function setPageSize(next: number): void {
  size = next
  try {
    localStorage.setItem(KEY, String(next))
  } catch {}
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function usePageSize(): number {
  return useSyncExternalStore(
    subscribe,
    () => (size ??= read()),
    () => PAGE_SIZES[0],
  )
}
