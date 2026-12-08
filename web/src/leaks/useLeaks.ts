import { useSyncExternalStore } from 'react'
import { DEFAULT_LEAK_NORMS, overCount, type LeaksInventory, type LeaksQuery, type StatsLeaks } from '../../../src/stats/leaks.js'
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
 * The key of a read: the query, the norms the project ends up with and its Leaks choices, so that a save of the Norms
 * or an "Apply" reads again — the service judges by them, the query does not carry them.
 */
export function leaksKey(state: EvenKeelState, query: LeaksQuery): string {
  const norms = state.config.projects[query.project]?.leaks ?? state.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS
  return JSON.stringify([query, norms, state.leakChoices?.[query.project] ?? []])
}

function shared<T>(kept: Map<string, { at: number; answer: Promise<StatsAnswer<T>> }>, load: (query: LeaksQuery) => Promise<StatsAnswer<T>>, query: LeaksQuery, key: string): Promise<StatsAnswer<T>> {
  const now = Date.now()
  const found = kept.get(key)
  if (found !== undefined && now - found.at < SHARED_MS) return found.answer
  const answer = load(query)
  kept.set(key, { at: now, answer })
  answer.catch(() => kept.delete(key))
  return answer
}

export const sharedLeaks = (load: (query: LeaksQuery) => Promise<StatsAnswer<StatsLeaks>>, query: LeaksQuery, key: string): Promise<StatsAnswer<StatsLeaks>> =>
  shared(reads, load, query, key)

const inventories = new Map<string, { at: number; answer: Promise<StatsAnswer<LeaksInventory>> }>()

/** What the machines tell (BTN-2031): asked of every machine, so the page and the header share one read too. */
export const sharedInventory = (load: (query: LeaksQuery) => Promise<StatsAnswer<LeaksInventory>>, query: LeaksQuery, key: string): Promise<StatsAnswer<LeaksInventory>> =>
  shared(inventories, load, query, key)

/** One shape for the page and the header, so that their keys agree and one read serves both. */
export function leaksQuery(project: string, range: DayRange, includeTests: boolean, machine?: string): LeaksQuery {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return { scope: 'all', account: null, tz, ...(includeTests ? { includeTests: true } : {}), ...(machine === undefined ? {} : { machine }), ...range, project }
}

/** The header's count: findings over the norm of the project the page last showed, over its default period. */
export function useLeaksCount(state: EvenKeelState | null): number | null {
  const { statsLeaks, leaksInventory } = useLive()
  const stored = useStoredProject()
  const includeTests = state?.showTests.stats ?? false
  const project = state === null ? null : pickProject(state.projects, testProjects(state), includeTests, stored)
  const range = resolvePeriod({ preset: '30d' }, localDay(new Date()), null)
  const query = project === null ? null : leaksQuery(project, range, includeTests)
  const key = state === null || query === null ? null : leaksKey(state, query)
  const loaded = useStatsAnswer(key, () => sharedLeaks(statsLeaks, query!, key!))
  const leaks = loadedData(loaded)
  const inventory = loadedData(useStatsAnswer(key === null ? null : `inventory|${key}`, () => sharedInventory(leaksInventory, query!, key!)))
  return query === null || (leaks === null && inventory === null) ? null : overCount(leaks, inventory)
}
