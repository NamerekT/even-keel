import type { Dispatcher } from '../chain/dispatcher.js'
import type { DoneMove } from '../chain/moves.js'
import { isTerminal, outsideReason, ownsMilestone, type ChainRules } from '../chain/rules.js'
import { MilestoneFiller } from '../chain/milestones.js'
import { landedCommits } from '../git/merged.js'
import { NoticeError } from '../notice/notice.js'
import { runGit } from '../git/run.js'
import type { PendingCloses } from './close.js'
import { MergeCloser } from './closer.js'
import type { MergeMarks } from './closes.js'
import { worthBroadcast, type TrackerView } from './health.js'
import { errorText, TrackerLink } from './link.js'
import { isLeaf, isOpen, type Task } from './model.js'
import { ParentCloser, parentRows } from './parents.js'
import type { ReaderTasks } from './readers.js'
import { StatusPoller } from './poller.js'
import { trackerOf, type ChainTasks, type TrackerSetup } from './source.js'
import { templateHits, type IssueTemplate } from './templates.js'

const TRACKER_POLL_MS = 5_000
const TASKS_REFRESH_MS = 30_000
/** How long a task the chain ran stays on the page once closed, whatever its milestone. */
export const RAN_SHOWN_MS = 7 * 24 * 60 * 60_000
const TRACKER_TIMEOUT_MS = 15_000
/** How long the count of a reader's closed tasks holds while the live read's closed tasks stay the same (BTN-1445). */
const CLOSED_RECOUNT_MS = 5 * 60_000

/**
 * What a tracker reads is a reader (BTN-66): a project or one of its feeds, each of its own id. The deps take a reader
 * where they say `project`; `tasksByProject` and `dispatcher` join the readers of a project (`ReaderTasks`).
 */
export interface TrackerStartDeps {
  /** Path to the main checkout of the project. */
  repoOf: (project: string) => string
  /** A reader of a project without git (BTN-883): no branch of its folder is ever a task's, so no merge closes one. */
  plain?: (project: string) => boolean
  /**
   * A task run on a machine elsewhere (BTN-1313): the own commits of its branches that machine's main has, which the
   * hub's checkout learns only after that machine's push at the cleanup; `undefined` — not on one, the checkout tells.
   */
  elsewhere?: (project: string, task: string) => Promise<string[]> | undefined
  /** The reader's project is in PR mode: a merge into the local main closes, as the forge lands it (BTN-1581). */
  pullRequests?: (project: string) => boolean
  rulesOf: (project: string) => ChainRules
  links: Map<string, TrackerLink>
  tasksByProject: { get(project: string): Task[] | undefined; has(project: string): boolean; set(project: string, tasks: Task[]): void }
  /** The tasks of the reader the chain started since then, closed ones included. */
  ranSince: (project: string, since: Date) => string[]
  dispatcher: Pick<Dispatcher, 'setTasks' | 'setOutside' | 'released' | 'setReleased' | 'held' | 'preview'>
  /** Takes the reader's parents, open and closed, for the page's "Parents" view (BTN-1041). */
  parents?: Pick<ReaderTasks, 'setParents'>
  /** The done status the reader's source closes into (BTN-554); none — the tracker's first. */
  doneOf?: (project: string) => DoneMove | undefined
  /** The tasks the merge closer closed, of every tracker and kept in the state database (BTN-689); none — in memory. */
  marks?: MergeMarks
  /** The merged pull requests' tasks whose close was refused, of every tracker (BTN-1163). */
  pending?: PendingCloses
  /** The project's `fillMilestone` setting. */
  fillsMilestone: (project: string) => boolean
  /** The project's main branch, where a merged task branch lands. */
  mainBranch: (project: string) => string
  /** The place in the tracker the project reads (`TrackerProjectKey.placeOf`); projects with the same one read it once. */
  readKey: (project: string) => string
  /** Sends the page a fresh state. */
  broadcast: () => void
  /** Filled here: a read of the project's tasks out of turn, for each project of the tracker. */
  refreshers: Map<string, () => Promise<void>>
  /** The link turned live, by the tracker's `view.name` (its profile's id): a profile check that got no answer is redone. */
  recovered?: (name: string) => void
  /**
   * The issue templates of the reader's repository, read off the project's main branch (BTN-1130); `null` — not known:
   * the folder is not that repository, or its branch cannot be read. Asked only of a tracker with `isPublic`.
   */
  issueTemplates?: (project: string) => Promise<IssueTemplate[] | null>
  /** What the log names a reader by (`readerLabel`, BTN-1210); none — its id. */
  labelOf?: (project: string) => string
}

/** A running tracker: its credentials change on the fly, and it stops when its projects or variables are gone. */
export interface TrackerHandle {
  /** Closes the connection; the next call connects with `setup`. */
  update(setup: TrackerSetup): void
  stop(): void
}

/** Connects a tracker, polls the statuses of its projects' tasks and refreshes them, closing merged tasks and done parents. */
export function startTracker(view: TrackerView, setup: TrackerSetup, deps: TrackerStartDeps): TrackerHandle {
  const { repoOf, rulesOf, links, tasksByProject, ranSince, dispatcher, fillsMilestone, mainBranch, readKey, broadcast, refreshers } = deps
  const { name, title, projects } = view
  const label = deps.labelOf ?? ((project: string) => project)
  let current = setup
  let stopped = false
  let timer: NodeJS.Timeout | undefined
  let completes = false
  let closesParents = false
  let setsMilestones = false
  let forge = false
  let pagesClosed = false
  const unfilled = new Set<string>()
  const link = new TrackerLink({
    name: title,
    connect: async () => {
      const tracker = trackerOf(await current.connect(TRACKER_TIMEOUT_MS))
      completes = tracker.complete !== undefined
      closesParents = completes && tracker.children !== undefined
      setsMilestones = tracker.setMilestone !== undefined
      forge = tracker.isPublic !== undefined
      pagesClosed = tracker.closedPage !== undefined
      view.ready = tracker.ready !== undefined
      view.relabel = tracker.relabel !== undefined
      view.unready = tracker.unready !== undefined
      view.searches = tracker.search !== undefined
      return tracker
    },
    timeoutMs: TRACKER_TIMEOUT_MS,
    silentSince: () => current.silentSince?.(),
    onHealth: (health) => {
      const before = view.health
      view.health = health
      if (health.state === 'live' && before.state !== 'live') view.liveSince = health.lastOkAt ?? new Date().toISOString()
      if (worthBroadcast(before, health)) broadcast()
      if (health.state === 'live' && before.state !== 'live' && !stopped) deps.recovered?.(name)
    },
  })
  links.set(name, link)
  view.health = link.health
  const report = (error: unknown) => {
    if (!stopped) console.error(`${title}: ${errorText(error)}`)
  }
  const ownTasks = () => projects.flatMap((project) => tasksByProject.get(project) ?? [])

  const closer = new MergeCloser({
    merged: async (project, task) => {
      if (deps.plain?.(project) === true) return []
      return deps.elsewhere?.(project, task) ?? landedCommits(runGit, repoOf(project), task, mainBranch(project), deps.pullRequests?.(project) === true)
    },
    complete: (task, status) => link.run((tracker) => tracker.complete!(task, status)),
    done: (project) => deps.doneOf?.(project),
    onError: report,
    ...(deps.marks !== undefined && { marks: deps.marks }),
    ...(deps.pending !== undefined && { pending: deps.pending }),
  })

  const parentCloser = new ParentCloser({
    children: (task) => link.run((tracker) => tracker.children!(task)),
    complete: (task, status) => link.run((tracker) => tracker.complete!(task, status)),
    onError: report,
  })

  const filler = new MilestoneFiller({
    enabled: fillsMilestone,
    assign: (task, like) => link.run((tracker) => tracker.setMilestone!(task, like)),
    onError: report,
  })

  /**
   * The list with the milestone the filler gives each task it would bring into the chain without one, assigned in the
   * tracker before the list is set: the page never shows such a task outside its milestone.
   */
  const withMilestones = async (project: string, tasks: Task[]): Promise<Task[]> => {
    if (!setsMilestones) {
      if (fillsMilestone(project) && !unfilled.has(project)) {
        unfilled.add(project)
        console.warn(`config: ${view.title} cannot set the milestone of a task, fillMilestone of ${project} does nothing`)
      }
      return tasks
    }
    const filled = await filler.sweep(project, dispatcher.preview(project, tasks))
    for (const { task, like, milestone } of filled) {
      console.log(`${title}: put ${task} into the milestone ${milestone} of ${like}, it entered the chain without one`)
    }
    if (filled.length === 0) return tasks
    const milestones = new Map(filled.map(({ task, like }) => [task, tasks.find((each) => each.id === like)?.milestone]))
    return tasks.map((task) => {
      const milestone = milestones.get(task.id)
      return milestone == null ? task : { ...task, milestone }
    })
  }

  /** By project: the open parents and the other projects' blockers the chain was last given as outside it. */
  const outsideByProject = new Map<string, { parents: Task[]; others: Task[] }>()
  const setOutside = (project: string, parents: Task[], others: Task[]): void => {
    outsideByProject.set(project, { parents, others })
    dispatcher.setOutside(project, [...parents, ...others])
  }
  /**
   * Closes the parents all of whose subtasks are closed, before the chain follows the tasks: one still open would hold the
   * tasks it blocks and end the chain after its last subtask's Done (BTN-1236).
   */
  const closeParents = async (project: string, parents: Task[], tasks: Task[]): Promise<string[]> => {
    const done = deps.doneOf?.(project)
    // A done status the rules do not take closes no parent either; the merge closer says so.
    if (!closesParents || done?.fits === false || parents.length === 0) return []
    const closed = await parentCloser.sweep(parents, tasks, done?.status)
    for (const task of closed) console.log(`${title}: closed ${task}, all its subtasks are closed`)
    return closed
  }

  const refreshing = new Map<string, Promise<void>>()
  /** One job on the project at a time: a read or a status change during another goes after it, so it works on the newer list. */
  const queued = (project: string, job: () => Promise<void>): Promise<void> => {
    const next = (refreshing.get(project) ?? Promise.resolve()).then(job)
    refreshing.set(project, next)
    return next
  }

  const poller = new StatusPoller({
    link,
    watched: () => ownTasks().map((task) => task.id),
    intervalMs: TRACKER_POLL_MS,
    onChange: (changes) => {
      const byId = new Map(changes.map((change) => [change.id, change.to]))
      const apply = async (project: string): Promise<void> => {
        const tasks = tasksByProject.get(project)
        if (tasks === undefined) return
        const updated = await withMilestones(
          project,
          tasks.flatMap((task) => {
            const status = byId.has(task.id) ? byId.get(task.id) : task.status
            return status ? [{ ...task, status }] : []
          }),
        )
        if (stopped) return
        const outside = outsideByProject.get(project)
        const freed = outside?.parents.filter((parent) => updated.some((task) => task.parent === parent.id && byId.has(task.id) && !isOpen(task.status))) ?? []
        const closed = await closeParents(project, freed, updated)
        if (stopped) return
        if (outside !== undefined && closed.length > 0) setOutside(project, outside.parents.filter((task) => !closed.includes(task.id)), outside.others)
        tasksByProject.set(project, updated)
        dispatcher.setTasks(project, updated)
        broadcast()
      }
      for (const project of projects) {
        if (tasksByProject.get(project)?.some((task) => byId.has(task.id))) void queued(project, () => apply(project).catch(report))
      }
    },
    onError: report,
    onRecovered: () => {
      if (!stopped) console.log(`${title}: reads again`)
    },
  })

  const unknownByProject = new Map<string, string>()
  const refreshProject = (project: string): Promise<void> => queued(project, () => readProject(project))
  const reads = new Map<string, Promise<ChainTasks>>()
  /** The tracker's open tasks of the project; a read of the same tracker project by the same statuses under way is joined. */
  const chainTasks = (project: string, rules: ChainRules): Promise<ChainTasks> => {
    const key = JSON.stringify([readKey(project), rules.active, rules.terminal])
    const running = reads.get(key)
    if (running !== undefined) return running
    const read = link.run((tracker) => tracker.chainTasks(project, rules), `chainTasks:${key}`).finally(() => reads.delete(key))
    reads.set(key, read)
    return read
  }
  const failures = new Map<string, string>()
  /** A read that fails the same way on every refresh is logged once, and once more when it goes through again. */
  const noteRead = (project: string, failure: { error: unknown } | null): void => {
    const before = failures.get(project)
    if (failure === null) {
      failures.delete(project)
      if (before !== undefined && !stopped) console.log(`${title}: ${label(project)} reads again`)
      return
    }
    const text = errorText(failure.error)
    if (text === before) return
    failures.set(project, text)
    if (!stopped) console.error(`${title}: ${label(project)}: ${text}`)
  }
  const visibilityFailures = new Map<string, string>()
  /** Whether anyone may open a task the reader takes; a failed check keeps the last answer and is logged once a failure. */
  const checkOpenToAll = async (project: string, rules: ChainRules): Promise<void> => {
    try {
      const open = await link.run(async (tracker) => (tracker.isPublic === undefined ? null : await tracker.isPublic(project)), `isPublic:${readKey(project)}`)
      visibilityFailures.delete(project)
      if (open === null || stopped) return
      view.openToAll ??= {}
      view.openToAll[project] = open && rules.requiredLabels.length === 0
    } catch (error) {
      const text = errorText(error)
      if (visibilityFailures.get(project) === text) return
      visibilityFailures.set(project, text)
      if (!stopped) console.error(`${title}: ${label(project)}: visibility: ${text}`)
    }
  }
  /** The required labels an issue template puts on for any author (BTN-1130); a failed read keeps the last answer. */
  const checkTemplates = async (project: string, rules: ChainRules): Promise<void> => {
    if (!forge || deps.issueTemplates === undefined) return
    let templates: IssueTemplate[] | null
    try {
      templates = await deps.issueTemplates(project)
    } catch (error) {
      if (!stopped) console.error(`${title}: ${label(project)}: issue templates: ${errorText(error)}`)
      return
    }
    if (stopped) return
    const hits = templates === null ? [] : templateHits(templates, rules.requiredLabels)
    if (hits.length > 0) (view.templateHits ??= {})[project] = hits
    else if (view.templateHits !== undefined) delete view.templateHits[project]
  }
  const termsReadSince = new Map<string, string | undefined>()
  const termsFailures = new Map<string, string>()
  /**
   * The reader's vocabulary, once a live period (EKR-106): a new token resets the link, so its refusal is read again then.
   * The refusal stays for the page; a failure without a notice is retried on the next read. Each text is logged once.
   */
  const checkTerms = async (project: string): Promise<void> => {
    if (termsReadSince.has(project) && termsReadSince.get(project) === view.liveSince) return
    termsReadSince.set(project, view.liveSince)
    try {
      await link.aside(async (tracker) => (tracker.vocabulary === undefined ? null : await tracker.vocabulary(project)), `vocabulary:${readKey(project)}`)
      termsFailures.delete(project)
      if (view.termsRefused !== undefined) delete view.termsRefused[project]
    } catch (error) {
      if (stopped) return
      if (error instanceof NoticeError) (view.termsRefused ??= {})[project] = error.notice
      else termsReadSince.delete(project)
      const text = errorText(error)
      if (termsFailures.get(project) === text) return
      termsFailures.set(project, text)
      console.error(`${title}: ${label(project)}: vocabulary: ${text}`)
    }
  }
  const counted = new Map<string, { closed: string; at: number }>()
  const countFailures = new Map<string, string>()
  /**
   * How many closed tasks the tracker has for the reader (BTN-1445), by a page of one, less those an excluding label keeps
   * out (BTN-2000): recounted only when the closed tasks of the live read change or `CLOSED_RECOUNT_MS` passed. A failed
   * count keeps the last and is logged once.
   */
  const countClosed = async (project: string, rules: ChainRules, shown: readonly Task[]): Promise<void> => {
    if (!pagesClosed) return
    const closed = shown.filter((task) => !isOpen(task.status)).map((task) => task.id).sort().join(' ')
    const last = counted.get(project)
    if (last !== undefined && last.closed === closed && Date.now() - last.at < CLOSED_RECOUNT_MS) return
    try {
      const key = JSON.stringify(['closedPage', readKey(project), rules.active, rules.terminal, rules.excludedLabels])
      const request = { after: null, limit: 1, ...(rules.excludedLabels.length > 0 && { uncounted: rules.excludedLabels }) }
      const page = await link.run(async (tracker) => (tracker.closedPage === undefined ? null : await tracker.closedPage(project, rules, request)), key)
      countFailures.delete(project)
      if (page === null || stopped) return
      counted.set(project, { closed, at: Date.now() })
      ;(view.closedTotal ??= {})[project] = page.total
    } catch (error) {
      const text = errorText(error)
      if (countFailures.get(project) === text) return
      countFailures.set(project, text)
      if (!stopped) console.error(`${title}: ${label(project)}: closed tasks: ${text}`)
    }
  }
  const readProject = async (project: string): Promise<void> => {
    let failure: { error: unknown } | null = null
    try {
      const rules = rulesOf(project)
      const read = await chainTasks(project, rules)
      // A closed task an excluding label keeps out is in the "Outside the chain" archive alone (BTN-2000); one the chain
      // still holds stays, so it sees the task close.
      const held = new Set(dispatcher.held(project))
      const archived = (task: Task) => !isTerminal(rules, task.status) || held.has(task.id) || outsideReason(rules, task)?.reason !== 'label'
      const tasks = read.tasks.filter((task) => ownsMilestone(rules, task) && archived(task))
      const parents = read.parents.filter((task) => ownsMilestone(rules, task))
      const closedParents = read.closedParents.filter((task) => ownsMilestone(rules, task))
      const { unknownStatuses } = read
      const unknown = unknownStatuses.join('", "')
      if (unknown !== (unknownByProject.get(project) ?? '') && unknown !== '') {
        console.warn(`config: ${view.title} has no status "${unknown}" named in the chain rules of ${label(project)}`)
      }
      unknownByProject.set(project, unknown)
      view.missingStatuses ??= {}
      if (unknownStatuses.length > 0) view.missingStatuses[project] = unknownStatuses
      else delete view.missingStatuses[project]
      const listed = new Set([...tasks, ...parents, ...closedParents].map((task) => task.id))
      const missing = [...new Set(tasks.filter((task) => isOpen(task.status)).flatMap((task) => task.blockedBy))].filter((id) => !listed.has(id))
      const others = missing.length === 0 ? [] : await link.run((tracker) => tracker.tasks(missing), JSON.stringify(['tasks', ...missing]))
      const unlisted = ranSince(project, new Date(Date.now() - RAN_SHOWN_MS)).filter((id) => !listed.has(id))
      const ran = unlisted.length === 0 ? [] : (await link.run((tracker) => tracker.tasks(unlisted), JSON.stringify(['tasks', ...unlisted]))).filter((task) => !isOpen(task.status) && archived(task))
      if (stopped) return
      const closed = await closeParents(project, parents, tasks)
      if (stopped) return
      setOutside(project, parents.filter((task) => !closed.includes(task.id)), others)
      // A task the chain ran that has subtasks since stands among the parents, not in the chain's archive.
      deps.parents?.setParents(project, parentRows([...parents, ...closedParents, ...ran.filter((task) => !isLeaf(task))], [...read.tasks, ...read.parents]))
      const shown = await withMilestones(project, [...tasks, ...ran.filter(isLeaf)])
      if (stopped) return
      tasksByProject.set(project, shown)
      dispatcher.setTasks(project, shown)
      view.readAt[project] = new Date().toISOString()
      await countClosed(project, rules, shown)
      await checkOpenToAll(project, rules)
      await checkTemplates(project, rules)
      await checkTerms(project)
      if (stopped) return
      // Taken before the chain has followed the list just set: a task it releases meanwhile is not in this read (BTN-766).
      const released = dispatcher.released(project)
      if (released.length > 0) dispatcher.setReleased(project, await link.run((tracker) => tracker.tasks(released), JSON.stringify(['tasks', ...released])), released)
      if (!completes) return
      const open = shown.filter((task) => isOpen(task.status)).map((task) => task.id)
      for (const task of await closer.sweep(project, dispatcher.held(project), open)) {
        console.log(`${title}: closed ${task}, its branch is merged into ${mainBranch(project)}`)
      }
      if (stopped) return
      view.completionFailures ??= {}
      view.completionFailures[project] = closer.failures(project)
    } catch (error) {
      failure = { error }
    } finally {
      noteRead(project, failure)
    }
  }
  const own = new Map<string, () => Promise<void>>()
  for (const project of projects) {
    const refresh = async () => {
      await refreshProject(project)
      broadcast()
    }
    own.set(project, refresh)
    refreshers.set(project, refresh)
  }
  const refreshTasks = async (): Promise<void> => {
    await Promise.all(projects.map(refreshProject))
    if (stopped) return
    broadcast()
    poller.start()
    timer = setTimeout(() => void refreshTasks(), projects.some((project) => tasksByProject.has(project)) ? TASKS_REFRESH_MS : TRACKER_POLL_MS)
  }
  void refreshTasks()
  return {
    update: (next) => {
      current = next
      link.reset()
    },
    stop: () => {
      stopped = true
      clearTimeout(timer)
      void poller.stop()
      for (const [project, refresh] of own) if (refreshers.get(project) === refresh) refreshers.delete(project)
      if (links.get(name) === link) links.delete(name)
      void link.close()
    },
  }
}
