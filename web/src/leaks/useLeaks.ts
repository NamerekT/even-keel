import { useSyncExternalStore } from 'react'
import { DEFAULT_LEAK_NORMS, type LeaksQuery } from '../../../src/stats/leaks.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { DayRange } from '../stats/period.js'

const STORED = 'even-keel.leaks.project'
const PICKED = 'even-keel:leaks-project'

export function storedProject(): string | null {
  try {
    return localStorage.getItem(STORED)
  } catch {
    return null
  }
}

export function storeProject(project: string): void {
  try {
    localStorage.setItem(STORED, project)
  } catch {
    // A browser without storage starts from the first project each time.
  }
  window.dispatchEvent(new Event(PICKED))
}

function subscribe(changed: () => void): () => void {
  window.addEventListener(PICKED, changed)
  window.addEventListener('storage', changed)
  return () => {
    window.removeEventListener(PICKED, changed)
    window.removeEventListener('storage', changed)
  }
}

export const useStoredProject = (): string | null => useSyncExternalStore(subscribe, storedProject)

export function testProjects(state: EvenKeelState): Set<string> {
  return new Set(state.projects.filter((id) => state.config.projects[id]?.testProject))
}

/**
 * The key of a read: the query, the norms the project ends up with and its Leaks choices, so that a save of the Norms
 * or an "Apply" reads again — the service judges by them, the query does not carry them.
 */
export function leaksKey(state: EvenKeelState, query: LeaksQuery): string {
  const norms = state.config.projects[query.project]?.leaks ?? state.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS
  return JSON.stringify([query, norms, state.leakChoices?.[query.project] ?? []])
}

/** The query of the page's read. */
export function leaksQuery(project: string, range: DayRange, includeTests: boolean, machine?: string): LeaksQuery {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return { scope: 'all', account: null, tz, ...(includeTests ? { includeTests: true } : {}), ...(machine === undefined ? {} : { machine }), ...range, project }
}
