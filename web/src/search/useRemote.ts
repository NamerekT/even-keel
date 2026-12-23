import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { TaskSearch } from '../../../src/tracker/search.js'
import { useLive } from '../live/context.js'
import type { Hit } from './match.js'
import { readFound } from './pageStore.js'
import { NO_ANSWER, RemoteSearch, remoteText, type RemoteAnswer } from './remote.js'
import type { Scope } from './sources.js'

/**
 * The trackers' tasks for the bar's query (BTN-2085): asked only where tasks are shown — not in the settings' scope or
 * on another kind's tab — in the scope's project, or everywhere.
 */
export function useRemoteTasks(query: string, scope: Scope, tab: string, descriptions: boolean): RemoteAnswer {
  const { read } = useLive()
  const [answer, setAnswer] = useState(NO_ANSWER)
  const search = useMemo(
    () => new RemoteSearch((text, project, descriptions, signal) => read<TaskSearch>('tasks/search', { text, project, descriptions }, { signal }), setAnswer),
    [],
  )
  useEffect(() => () => search.stop(), [search])
  const wants = scope?.kind !== 'settings' && (tab === 'all' || tab === 'task')
  const project = scope?.kind === 'project' ? scope.project : null
  useEffect(() => search.query(wants ? remoteText(query) : null, project, descriptions), [search, query, wants, project, descriptions])
  return answer
}

const DESCRIPTIONS_KEY = 'even-keel.search.descriptions'

const switchPlaces = new Set<() => void>()
/** The choice the browser refused to store: it holds for this opening only. */
let unstored: boolean | null = null

function subscribeSwitch(changed: () => void): () => void {
  switchPlaces.add(changed)
  window.addEventListener('storage', changed)
  return () => {
    switchPlaces.delete(changed)
    window.removeEventListener('storage', changed)
  }
}

function switchOn(): boolean {
  if (unstored !== null) return unstored
  try {
    return localStorage.getItem(DESCRIPTIONS_KEY) === '1'
  } catch {
    return false
  }
}

function setSwitch(next: boolean): void {
  try {
    if (next) localStorage.setItem(DESCRIPTIONS_KEY, '1')
    else localStorage.removeItem(DESCRIPTIONS_KEY)
    unstored = null
  } catch {
    unstored = next
  }
  for (const changed of switchPlaces) changed()
}

/**
 * The "Search descriptions" switch (BTN-2096): off by default, kept in the browser across reloads and openings, and one
 * for the search bar and the backlog (BTN-2348).
 */
export function useDescriptionsSwitch(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribeSwitch, switchOn), setSwitch]
}

/**
 * The found tasks of "Recent" the service still knows, asked once as the bar opens: a task deleted since, or copied into
 * another tracker under a new key, drops out.
 */
export function useKeptFound(recent: readonly string[]): Hit[] {
  const { read } = useLive()
  const [kept, setKept] = useState<Hit[]>([])
  useEffect(() => {
    const stored = readFound().filter((hit) => recent.includes(hit.id))
    if (stored.length === 0) return
    let live = true
    read<{ tasks: string[] }>('tasks/known', { tasks: stored.map((hit) => hit.key!) }).then(
      ({ tasks }) => live && setKept(stored.filter((hit) => tasks.includes(hit.key!))),
      () => {},
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return kept
}
