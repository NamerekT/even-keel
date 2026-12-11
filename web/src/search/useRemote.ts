import { useEffect, useMemo, useState } from 'react'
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
export function useRemoteTasks(query: string, scope: Scope, tab: string): RemoteAnswer {
  const { read } = useLive()
  const [answer, setAnswer] = useState(NO_ANSWER)
  const search = useMemo(() => new RemoteSearch((text, project, signal) => read<TaskSearch>('tasks/search', { text, project }, { signal }), setAnswer), [])
  useEffect(() => () => search.stop(), [search])
  const wants = scope?.kind !== 'settings' && (tab === 'all' || tab === 'task')
  const project = scope?.kind === 'project' ? scope.project : null
  useEffect(() => search.query(wants ? remoteText(query) : null, project), [search, query, wants, project])
  return answer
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
