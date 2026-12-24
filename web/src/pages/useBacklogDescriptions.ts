import { useEffect, useMemo, useRef, useState } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { TaskSearch } from '../../../src/tracker/search.js'
import type { Task } from '../../../src/tracker/model.js'
import { useLive } from '../live/context.js'
import { NO_ANSWER, RemoteSearch, remoteText } from '../search/remote.js'

export interface BacklogDescriptions {
  /** The pieces of description of the backlog's tasks the tracker found, by task; `null` — it gives no text. */
  snippets: ReadonlyMap<string, string | null>
  notices: readonly Notice[]
  waiting: boolean
  /** The tracker is asked about the query on screen. */
  asking: boolean
}

/**
 * The backlog's search by descriptions (BTN-2348): the search bar's request, told the backlog's tasks, so the trackers'
 * limit counts only them. `on` — the switch, where a tracker searches descriptions.
 */
export function useBacklogDescriptions(query: string, project: string, tasks: readonly Task[], on: boolean): BacklogDescriptions {
  const { read } = useLive()
  const among = useRef<string[]>([])
  among.current = tasks.map((task) => task.id)
  const [answer, setAnswer] = useState(NO_ANSWER)
  const search = useMemo(
    () =>
      new RemoteSearch(
        (text, project, descriptions, signal) => read<TaskSearch>('tasks/search', { text, project, descriptions, among: among.current }, { signal }),
        setAnswer,
      ),
    [],
  )
  const text = on ? remoteText(query) : null
  useEffect(() => () => search.stop(), [search])
  useEffect(() => search.query(text, project, true), [search, text, project])
  // An answer to an older text is stale: a task found by its description matches no query but its own.
  const answered = text !== null && !answer.waiting && answer.text === text
  return useMemo(
    () => ({
      snippets: new Map(answered ? answer.tasks.flatMap((task) => (task.snippet === undefined ? [] : [[task.id, task.snippet] as const])) : []),
      notices: answered ? answer.notices : [],
      waiting: text !== null && !answered,
      asking: text !== null,
    }),
    [answer, answered, text],
  )
}
