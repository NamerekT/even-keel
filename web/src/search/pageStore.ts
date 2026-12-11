import { useSyncExternalStore } from 'react'
import type { ChatCard } from '../../../src/chats/model.js'
import type { Hit } from './match.js'

/**
 * What the page fetched apart from the state and the search bar finds too (BTN-2084): each project's chats as its page
 * read them last, kept while the page lives.
 */
let chats: ReadonlyMap<string, readonly ChatCard[]> = new Map()
const listeners = new Set<() => void>()

export function publishChats(project: string, list: readonly ChatCard[] | null): void {
  if (list === null || chats.get(project) === list) return
  chats = new Map(chats).set(project, list)
  for (const listener of listeners) listener()
}

export function usePageChats(): ReadonlyMap<string, readonly ChatCard[]> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => chats,
  )
}

const RECENT_KEY = 'even-keel.search.recent'
export const RECENT_MAX = 8

/** The hits opened last, newest first, kept on this device; a thing that is gone drops out when shown. */
export function readRecent(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

export function writeRecent(ids: readonly string[]): void {
  try {
    if (ids.length === 0) localStorage.removeItem(RECENT_KEY)
    else localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, RECENT_MAX)))
  } catch {
    // No storage: the list lives as long as the bar.
  }
}

const FOUND_KEY = 'even-keel.search.found'

/**
 * The tasks of "Recent" a tracker found beyond the page (BTN-2085), as they were then: the page's state does not hold
 * them, so the bar shows these once the service says each still names a task.
 */
export function readFound(): Hit[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(FOUND_KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((hit): hit is Hit => typeof hit?.id === 'string' && typeof hit?.key === 'string' && hit?.kind === 'task') : []
  } catch {
    return []
  }
}

/** Keeps the found task opened now beside the others still in "Recent", newest first. */
export function writeFound(hit: Hit | null, recent: readonly string[]): void {
  try {
    const kept = [...(hit === null ? [] : [hit]), ...readFound().filter((each) => each.id !== hit?.id)].filter((each) => recent.includes(each.id))
    if (kept.length === 0) localStorage.removeItem(FOUND_KEY)
    else localStorage.setItem(FOUND_KEY, JSON.stringify(kept.slice(0, RECENT_MAX)))
  } catch {
    // No storage: the list lives as long as the bar.
  }
}

export function withRecent(ids: readonly string[], id: string): string[] {
  return [id, ...ids.filter((each) => each !== id)].slice(0, RECENT_MAX)
}
