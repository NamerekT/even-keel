import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLive } from '../live/context.js'
import { TaskRefsContext, type TaskRefs } from '../ui/taskRefs.js'
import { prefixesOf } from './CardText.js'
import { knownTasks, type KnownTasks } from './knownTasks.js'

/**
 * Opens a task's card over whatever is open (BTN-2027): the project page gives it, so a chat's key shows the card on top
 * of the chat, which stays open under it. Without it — a page with no card — the chat's keys stay text.
 */
export const CardOverContext = createContext<((task: string) => void) | null>(null)

let shared: KnownTasks | null = null

/** The keys of a chat's feed open their tasks' cards over the chat, once Even Keel knows each task. */
export function ChatTaskRefs({ children }: { children: ReactNode }) {
  const open = useContext(CardOverContext)
  const { state, read } = useLive()
  const known = useMemo(() => (shared ??= knownTasks(async (tasks) => (await read<{ tasks: string[] }>('tasks/known', { tasks })).tasks)), [])
  const [round, setRound] = useState(0)
  useEffect(() => known.subscribe(() => setRound((n) => n + 1)), [known])
  const opens = open !== null
  // The poll's tasks are known without asking; the lists are joined so a state event that left them alone changes nothing.
  const prefixes = opens ? prefixesOf(state).join('\n') : ''
  const listed = opens ? (state?.tasks.map((task) => task.id) ?? []).join('\n') : ''
  // The page gives a new function on every render: read at the click, so a long feed does not draw again for it.
  const opener = useRef(open)
  opener.current = open
  const refs = useMemo((): TaskRefs | null => {
    if (!opens) return null
    const ids = new Set(listed.split('\n'))
    return {
      prefixes: new Set(prefixes.split('\n').filter(Boolean)),
      known: (task) => ids.has(task) || known.has(task),
      want: (tasks) => known.want(tasks.filter((task) => !ids.has(task))),
      open: (task) => opener.current?.(task),
    }
  }, [opens, prefixes, listed, round])
  return <TaskRefsContext.Provider value={refs}>{children}</TaskRefsContext.Provider>
}
