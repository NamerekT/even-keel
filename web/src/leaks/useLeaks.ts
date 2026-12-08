import { useSyncExternalStore } from 'react'
import { DEFAULT_LEAK_NORMS, overCount, type LeaksQuery, type StatsLeaks } from '../../../src/stats/leaks.js'
import type { StatsAnswer } from '../../../src/stats/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { useLive } from '../live/context.js'
import { loadedData, useStatsAnswer } from '../stats/common.js'
import { localDay, resolvePeriod, type DayRange } from '../stats/period.js'
import { pickProject } from './findings.js'

const STORED = 'even-keel.leaks.project'
const PICKED = 'even-keel:leaks-project'
/** The page and the header's count ask for the same answer: one read serves both for this long. */
const SHARED_MS = 60_000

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

const reads = new Map<string, { at: number; answer: Promise<StatsAnswer<StatsLeaks>> }>()

/**
 * The key of a read: the query and the norms the project ends up with, so that a save of the Norms reads again — the
 * service judges by them, the query does not carry them.
 */
export function leaksKey(state: EvenKeelState, query: LeaksQuery): string {
  const norms = state.config.projects[query.project]?.leaks ?? state.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS
  return JSON.stringify([query, norms])
}

export function sharedLeaks(load: (query: LeaksQuery) => Promise<StatsAnswer<StatsLeaks>>, query: LeaksQuery, key: string): Promise<StatsAnswer<StatsLeaks>> {
  const now = Date.now()
  const kept = reads.get(key)
  if (kept !== undefined && now - kept.at < SHARED_MS) return kept.answer
  const answer = load(query)
  reads.set(key, { at: now, answer })
  answer.catch(() => reads.delete(key))
  return answer
}

/** One shape for the page and the header, so that their keys agree and one read serves both. */
export function leaksQuery(project: string, range: DayRange, includeTests: boolean, machine?: string): LeaksQuery {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return { scope: 'all', account: null, tz, ...(includeTests ? { includeTests: true } : {}), ...(machine === undefined ? {} : { machine }), ...range, project }
}

/** The header's count: findings over the norm of the project the page last showed, over its default period. */
export function useLeaksCount(state: EvenKeelState | null): number | null {
  const { statsLeaks } = useLive()
  const stored = useStoredProject()
  const includeTests = state?.showTests.stats ?? false
  const project = state === null ? null : pickProject(state.projects, testProjects(state), includeTests, stored)
  const range = resolvePeriod({ preset: '30d' }, localDay(new Date()), null)
  const query = project === null ? null : leaksQuery(project, range, includeTests)
  const key = state === null || query === null ? null : leaksKey(state, query)
  const loaded = useStatsAnswer(key, () => sharedLeaks(statsLeaks, query!, key!))
  const leaks = loadedData(loaded)
  return query === null || leaks === null ? null : overCount(leaks)
}
