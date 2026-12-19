import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ArchivePage, EvenKeelState, ProjectTask } from '../../../src/state.js'
import { isLeaf, isOpen, type Task } from '../../../src/tracker/model.js'
import { useLive } from '../live/context.js'
import { projectTasks, type ChainBlock } from '../state.js'
import { taskLamp } from '../taskLamp.js'
import type { OlderRows } from '../ui/archive.js'
import { ArchiveFeed, type ArchiveBusy } from '../ui/archiveFeed.js'

export interface ArchivePages extends Pick<ArchiveFeed, 'press' | 'ahead' | 'seek'> {
  older: OlderRows<ChainBlock>
  busy: ArchiveBusy
}

/**
 * The chain's archive beyond the state's tasks (BTN-1445, BTN-2111): a feed for each project, kept by the project's page
 * rather than the chain's list, which goes away with a switch of the view and while a restarted service has no tasks yet.
 * Its reads go past the page's loader: the pressed button spins instead.
 */
export function useArchivePages(state: EvenKeelState, project: string): ArchivePages {
  const { read } = useLive()
  const reading = useRef(read)
  reading.current = read
  const feed = useMemo(
    () =>
      new ArchiveFeed({
        page: (after, focus) => reading.current<ArchivePage>('archive/page', { project, after, ...(focus !== undefined && { focus }) }),
        has: (tasks) => reading.current<Task[]>('archive/has', { project, tasks }),
      }),
    [project],
  )
  useEffect(() => {
    feed.closed = false
    return () => void (feed.closed = true)
  }, [feed])
  const version = useSyncExternalStore(feed.subscribe, feed.version)
  const held = useMemo(() => new Set([...projectTasks(state, project), ...(state.parents?.[project] ?? [])].map((task) => task.id)), [state.tasks, state.parents, project])

  const last = useRef<{ feed: ArchiveFeed; tasks: ProjectTask[] } | null>(null)
  // Before the paint, so a row that moves from the state to the feed never blinks.
  useLayoutEffect(() => {
    if (state.chain.projects[project] === undefined) return
    const before = last.current
    last.current = { feed, tasks: projectTasks(state, project).filter((task) => task.status.category !== 'Lost' && isLeaf(task)) }
    if (before?.feed !== feed) return
    const left = before.tasks.filter((task) => !held.has(task.id))
    feed.depart(
      left.filter((task) => !isOpen(task.status)),
      left.flatMap((task) => (isOpen(task.status) ? [task.id] : [])),
    )
  }, [feed, held, state.chain.projects[project] === undefined])

  const more = state.archiveMore?.[project] ?? 0
  const older = useMemo(() => {
    const { rows, left, spare } = feed.rows(held, more)
    return { rows: rows.map((task) => archivedBlock(task, state.taskSessions)), left, spare }
  }, [feed, version, held, more, state.taskSessions])
  return {
    older,
    busy: feed.busy,
    press: (missing, which) => feed.press(missing, which),
    ahead: () => feed.ahead(),
    seek: (focus) => {
      if (more > 0 && !held.has(focus)) feed.seek(focus)
    },
  }
}

/** A row of the archive for a closed task the state does not hold: its lamp by its status, its runs where the state has them. */
export function archivedBlock(task: Task, taskSessions: EvenKeelState['taskSessions']): ChainBlock {
  return {
    id: task.id,
    title: task.title,
    status: task.status.name,
    stage: task.status.category,
    lamp: taskLamp(task, null),
    open: false,
    locked: false,
    blockedBy: [],
    milestone: task.milestone?.label ?? null,
    after: [],
    current: false,
    skipped: false,
    question: false,
    priority: task.priority,
    estimate: task.estimate,
    parent: task.parent,
    labels: task.labels,
    run: null,
    session: null,
    sessions: taskSessions[task.id] ?? [],
    limit: null,
    start: null,
  }
}
