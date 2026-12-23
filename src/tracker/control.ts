import type { ModelNames } from '../agent/models-dev.js'
import { changedAfterEntry, missingLabel, requiredOn, type ChainRules } from '../chain/rules.js'
import { englishOf, fail, NoticeError, noticeOf, type Notice } from '../notice/notice.js'
import type { TaskControl } from '../server.js'
import { cardOf } from './card.js'
import { KNOWN_LIMIT, knownTasks } from './known.js'
import type { LabelChange } from './labels.js'
import type { TrackerLink } from './link.js'
import type { Tracker } from './source.js'
import type { ReaderTasks } from './readers.js'
import { searchTasks, type SearchDeps } from './search.js'
import { toTask, type TaskStatus } from './model.js'
import { keptRun, runProfile, type RunSettings } from '../sessions/launch.js'
import type { ProfileFields } from '../sessions/profiles.js'
import { taskRunOf, type TaskRun } from '../sessions/runs.js'

export interface TaskControlDeps {
  configuredProject(task: string): string | undefined
  /** The key now of the task that had this one in a tracker its project left (`FormerNames`); `null` — none had. */
  nowOf?(task: string): Promise<string | null>
  /** A session of the task is live: "To the backlog" would be a new way to touch it. */
  live(task: string): boolean
  linkFor(project: string, task: string): TrackerLink | undefined
  /** The reader runs on a turned-off profile: its notice (`profiles.disabled`). */
  disabled?(reader: string): Notice | undefined
  rulesOf(project: string, task: string): ChainRules
  readerFor(project: string, task: string): string
  refreshers: Map<string, () => Promise<void>>
  readerTasks: Pick<ReaderTasks, 'get' | 'set' | 'setTasks'>
  refreshProject(project: string): Promise<boolean>
  pollReviews(project: string): Promise<unknown>
  /** Keeps the run of the project's task and tells the page (`TaskRuns`). */
  setRun(project: string, task: string, run: TaskRun | null): void
  /** What the project's sessions run on, with the profiles there are. */
  runSettings(project: string): RunSettings
  modelNames?: ModelNames
  /** Checks fields the task keeps for itself against the accounts (`LaunchProfilesControl.warningOf`); refuses by throwing. */
  checkRun?(fields: ProfileFields, before?: ProfileFields): Promise<unknown>
  /** The run kept for the project's task; its change goes into the tracker's history. */
  runOf?(project: string, task: string): TaskRun | undefined
  broadcast(): void
  /** What the search bar's tasks beyond the page need besides the above (BTN-2085); without it the search finds nothing. */
  search?: Omit<SearchDeps, 'readerTasks' | 'disabled'>
}

export function taskControl(deps: TaskControlDeps): TaskControl {
  const { configuredProject, linkFor, rulesOf, readerFor, refreshers, readerTasks } = deps

  /** A task on a turned-off profile gets its notice at once, with no call to the tracker (BTN-830). */
  const linkOf = (project: string | undefined, task: string): TrackerLink | undefined => {
    if (project === undefined) return undefined
    const off = deps.disabled?.(readerFor(project, task))
    if (off !== undefined) throw new NoticeError(off)
    return linkFor(project, task)
  }

  /** The key to read the task by (BTN-1294): one no tracker gives now may be its former name. */
  const readBy = async (task: string): Promise<string> => (configuredProject(task) === undefined ? ((await deps.nowOf?.(task)) ?? task) : task)

  // A refusal the tracker named itself (a Linear label group) goes to the page as it is; any other is a permission one.
  const refused = (link: TrackerLink, task: string, error: unknown): NoticeError => {
    console.error(`relabel: the labels of ${task} in ${link.name} are not changed; cause: ${englishOf(noticeOf(error))}`)
    return error instanceof NoticeError ? error : fail('task.relabelFailed', { task }, {}, { cause: error })
  }

  const relabeled = async (link: TrackerLink, tracker: Tracker, task: string, change: LabelChange): Promise<string[]> => {
    try { return await tracker.relabel!(task, change) } catch (error) {
      throw refused(link, task, error)
    }
  }

  // The service puts the task's new state in at once. A read when the reader has one, not a patch: a task entering the chain
  // takes the milestone `fillMilestone` gives it.
  const settle = async (reader: string, task: string, moved: { labels?: string[] | undefined; status?: TaskStatus | null | undefined }): Promise<void> => {
    const refresh = refreshers.get(reader)
    if (refresh !== undefined) return refresh()
    const tasks = readerTasks.get(reader)
    if (tasks?.some((each) => each.id === task)) {
      const { labels, status } = moved
      const updated = tasks.map((each) => (each.id === task ? toTask({ ...each, labels: labels ?? each.labels, status: status ?? each.status }) : each))
      readerTasks.set(reader, updated)
      readerTasks.setTasks(reader, updated)
    }
    deps.broadcast()
  }

  return {
    card: async (named) => {
      const task = await readBy(named)
      const project = configuredProject(task)
      const link = linkOf(project, task)
      if (link === undefined) return undefined
      return link.page(async (tracker) => {
        if (tracker.card === undefined) return undefined
        const [card, milestones] = await Promise.all([tracker.card(task), tracker.milestones?.(task) ?? null])
        const can = { ready: tracker.ready !== undefined, unready: tracker.unready !== undefined, relabel: tracker.relabel !== undefined }
        return cardOf(card, rulesOf(project!, task), can, milestones)
      })
    },
    file: async (named, file) => {
      const task = await readBy(named)
      const project = configuredProject(task)
      const link = linkOf(project, task)
      if (link === undefined) return undefined
      return link.page(async (tracker) => (await tracker.file?.(task, file)) ?? undefined)
    },
    // "Into the chain": the missing required label on, then out of the backlog status, whichever the tracker can (BTN-509).
    ready: async (task) => {
      const project = configuredProject(task)
      const link = linkOf(project, task)
      if (link === undefined) throw fail('task.noTracker', { task })
      const reader = readerFor(project!, task)
      const listed = readerTasks.get(reader)?.find((each) => each.id === task)
      const label = listed === undefined ? null : missingLabel(rulesOf(project!, task), listed)
      // Over a text changed since the label (BTN-1124) the label comes off first: a new putting is the person's new word.
      const again = label !== null && listed !== undefined && changedAfterEntry(rulesOf(project!, task), listed) ? requiredOn(rulesOf(project!, task), listed) : []
      const moved = await link.page(async (tracker) => {
        if (again.length > 0 && tracker.relabel !== undefined) await relabeled(link, tracker, task, { add: [], remove: again })
        const labels = label === null || tracker.relabel === undefined ? undefined : await relabeled(link, tracker, task, { add: [label], remove: [] })
        const status = await tracker.ready?.(task)
        if (labels === undefined && (status ?? null) === null) {
          if (label !== null || tracker.ready === undefined) throw fail('task.cannotReady', { task })
          throw fail('task.pastBacklog', { task })
        }
        return { labels, status }
      })
      return settle(reader, task, moved)
    },
    // "To the backlog": the mirror of `ready`, for a task no live session works on (invariant 1).
    unready: async (task) => {
      const project = configuredProject(task)
      const link = linkOf(project, task)
      if (link === undefined) throw fail('task.noTracker', { task })
      if (deps.live(task)) throw fail('task.unreadyLive', { task })
      const reader = readerFor(project!, task)
      const listed = readerTasks.get(reader)?.find((each) => each.id === task)
      const rules = rulesOf(project!, task)
      const remove = listed === undefined ? rules.requiredLabels : requiredOn(rules, listed)
      // A Jira workflow may have no backlog status: a ready task left alone there is not "in the backlog".
      const parked = listed === undefined || listed.status.category === 'UnStarted' || missingLabel(rules, listed) !== null
      const moved = await link.page(async (tracker) => {
        const labels = remove.length === 0 || tracker.relabel === undefined ? undefined : await relabeled(link, tracker, task, { add: [], remove })
        const status = await tracker.unready?.(task)
        if (labels === undefined && (status ?? null) === null) {
          if (remove.length > 0 || tracker.unready === undefined || !parked) throw fail('task.cannotUnready', { task })
          throw fail('task.inBacklog', { task })
        }
        return { labels, status }
      })
      return settle(reader, task, moved)
    },
    relabel: async (task, change) => {
      const project = configuredProject(task)
      const link = linkOf(project, task)
      if (link === undefined) throw fail('task.noTracker', { task })
      let labels: string[] | undefined
      try { labels = await link.page(async (tracker) => tracker.relabel?.(task, change)) } catch (error) {
        throw refused(link, task, error)
      }
      if (labels === undefined) throw fail('task.cannotRelabel', { task })
      // Labels can admit a task to the chain: fill its milestone through the same read as `ready`.
      return settle(readerFor(project!, task), task, { labels })
    },
    setRun: async (task, raw) => {
      const project = configuredProject(task)
      if (project === undefined) throw fail('task.noTracker', { task })
      const settings = deps.runSettings(project)
      const run = keptRun(taskRunOf(raw, settings.profiles), settings, raw.account != null, deps.modelNames)
      const before = deps.runOf?.(project, task) ?? null
      if (run !== null && run.profile === null) await deps.checkRun?.(run, runProfile(before ?? undefined, settings.profiles))
      deps.setRun(project, task, run)
      // A tracker keeping its own history records the change as the person's (BTN-1112); the run is kept either way.
      // A turned-off profile throws before the call to the tracker, so the refusal is caught around both (BTN-2114).
      try {
        await linkOf(project, task)?.page(async (tracker) => tracker.editor?.noteRun?.(task, before, run))
      } catch (error) {
        console.warn(`task run history of ${task} not recorded: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    // The milestone moves the task in the chain's order: the project is read anew rather than patched.
    moveMilestone: async (task, milestone) => {
      const project = configuredProject(task)
      const link = linkOf(project, task)
      if (link === undefined) throw fail('task.noTracker', { task })
      const moved = await link.page(async (tracker) => (tracker.moveMilestone === undefined ? false : (await tracker.moveMilestone(task, milestone), true)))
      if (!moved) throw fail('task.cannotMoveMilestone', { task })
      await refreshers.get(readerFor(project!, task))?.()
    },
    known: (tasks) => knownTasks(deps, tasks.slice(0, KNOWN_LIMIT)),
    search: async (text, project, descriptions = false, among) =>
      deps.search === undefined
        ? { tasks: [], notices: [] }
        : searchTasks({ ...deps.search, readerTasks, ...(deps.disabled !== undefined && { disabled: deps.disabled }) }, text, project, descriptions, among),
    refresh: async (project) => {
      // The page's refresh asks the forges too: otherwise a pull request is seen only by the minute's poll.
      const [read] = await Promise.all([deps.refreshProject(project), deps.pollReviews(project)])
      if (!read) throw fail('tracker.noProject', { project })
    },
  }
}
