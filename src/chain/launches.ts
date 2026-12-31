import type { SessionView } from '../state.js'
import type { LaunchEntry, ReleaseReason } from './dispatcher.js'
import { fixEpisodeId, fixTaskOf, isOwnName, liveFixId } from './fix.js'
import type { FixOutcome, RelayCause } from './model.js'

export interface LaunchDay {
  day: string
  counts: Record<string, number>
}

/** `known` — whether a project is in the config; a removed one has no label, so it is counted by the prefix of its tasks. */
export function launchDays(entries: LaunchEntry[], now: Date, days: number, known: (project: string) => boolean = () => true): LaunchDay[] {
  const result: LaunchDay[] = []
  for (let back = days - 1; back >= 0; back--) {
    result.push({ day: localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back)), counts: {} })
  }
  const byDay = new Map(result.map((entry) => [entry.day, entry.counts]))
  for (const entry of entries) {
    if (!isLaunch(entry)) continue
    const at = new Date(entry.at)
    if (Number.isNaN(at.getTime())) continue
    const counts = byDay.get(localDay(at))
    if (counts === undefined) continue
    const project = known(entry.project) ? entry.project : entry.task.replace(/-[^-]*$/, '')
    counts[project] = (counts[project] ?? 0) + 1
  }
  return result
}

export interface TaskSession {
  sessionId: string
  at: string
  how: 'launch' | 'relay' | HandOver | 'manual'
  /** Why a `relay` session started; absent in an older journal, which only knew the limit. */
  cause?: RelayCause
  resumed: number
  /** The user's answers that resumed it. */
  answers: number
  /** When the service began delivering the last of them that resumed it: a decision on a waiting tool call did not (BTN-2131). */
  answeredAt?: string
  left?: { at: string; reason: ReleaseReason; blockers: string[] }
  replaced?: { at: string; how: HandOver | 'relay'; cause?: RelayCause }
  /** When Even Keel stopped it on a spent allowance (EKR-246), oldest first; absent — never. */
  limitStops?: LimitStop[]
  /** How many times its context was compacted, from its transcript while the service tails it; absent — none seen. */
  compactions?: number
  /** The e-mail of the account the session ran on; `null` when it is not known. */
  account?: string | null
  /** The agent the session ran on, which names `account` where one e-mail is signed in to two agents; absent — not known. */
  agent?: string
  /** The machine the session started on (`LaunchEntry.machine`); absent — not known, the own one before machines. */
  machine?: string
}

/** `next` — the session the work went on in, the same one after a resume in place; absent — nothing went on yet. */
export interface LimitStop {
  at: string
  next?: string
}

type HandOver = 'restart' | 'checkpoint'

/** A fix of a red main (BTN-153) or a carry of a release (BTN-369) from its first launch to its outcome. */
export interface FixEpisode {
  /** `ABC-FIX.<n>`, the row of the episode on the page. */
  id: string
  /** The red commit the fix was started for, of a carry the release's head; `null` in a log from before the commit was kept. */
  red: string | null
  at: string
  /** `null` while the fix is not over. */
  end: FixEnd | null
}

export interface FixEnd {
  at: string
  /** `lost` — another fix started without a word of how this one ended. */
  how: FixOutcome | 'lost'
  /**
   * The commit main went out at when the fix landed; for an `unneeded` fix, the commit main is green at: the red one
   * after a rerun, or a later one main was fixed at outside the chain (BTN-1328).
   */
  commit: string | null
  /** The release commits a carry brought (BTN-369). */
  commits?: number
}

/**
 * The fixes of each project's red main and the carries of releases into it (BTN-369) in the launch log, oldest first,
 * and the episode of each of their entries; each name is numbered on its own. An episode is a launch with its handovers,
 * resumes and answers up to its outcome; a launch for the same commit (red, or the release's) is part of it.
 */
export function fixEpisodes(entries: LaunchEntry[]): { episodes: Record<string, FixEpisode[]>; of: Map<LaunchEntry, string> } {
  const episodes: Record<string, FixEpisode[]> = {}
  const of = new Map<LaunchEntry, string>()
  for (const entry of entries) {
    if (!isOwnName(entry.task)) continue
    const name = fixTaskOf(entry.task)
    const list = (episodes[entry.project] ??= [])
    const own = list.filter((episode) => fixTaskOf(episode.id) === name)
    let open = own.at(-1)
    if (open?.end !== null) open = undefined
    const start = () => {
      const episode: FixEpisode = { id: fixEpisodeId(name, own.length + 1), red: entry.commit ?? null, at: entry.at, end: null }
      list.push(episode)
      return episode
    }
    if (isOutcome(entry)) {
      if (open === undefined) continue
      open.end = { at: entry.at, how: entry.reason, commit: entry.commit ?? null, ...(entry.commits !== undefined && { commits: entry.commits }) }
      of.set(entry, open.id)
      continue
    }
    if (entry.reason === 'limitStop') {
      if (open !== undefined) of.set(entry, open.id)
      continue
    }
    if (entry.reason === undefined && (open === undefined || open.red === null || open.red !== entry.commit)) {
      if (open !== undefined) open.end = { at: entry.at, how: 'lost', commit: null }
      open = start()
    }
    of.set(entry, (open ?? start()).id)
  }
  return { episodes, of }
}

export function taskSessions(
  entries: LaunchEntry[],
  live: Pick<SessionView, 'task' | 'sessionId' | 'startedAt'>[],
  accountOf?: (sessionId: string, at: string) => string | null,
  compactionsOf?: (sessionId: string) => number,
  agentOf?: (sessionId: string) => string | null,
): Record<string, TaskSession[]> {
  const byTask = new Map<string, Map<string, TaskSession>>()
  const rowsOf = (task: string) => {
    let rows = byTask.get(task)
    if (rows === undefined) byTask.set(task, (rows = new Map()))
    return rows
  }
  const fixes = fixEpisodes(entries)
  const rowOf = (entry: LaunchEntry) => fixes.of.get(entry) ?? entry.task
  const releases: (LaunchEntry & { reason: ReleaseReason })[] = []
  for (const entry of entries) {
    if (isRelease(entry)) {
      releases.push(entry)
      continue
    }
    if (isOutcome(entry) || entry.reason === 'changeMachine') continue
    const rows = rowsOf(rowOf(entry))
    const known = rows.get(entry.sessionId)
    if (entry.reason === 'limitStop') {
      if (known !== undefined) (known.limitStops ??= []).push({ at: entry.at })
      continue
    }
    const before = entry.previous === undefined ? undefined : rows.get(entry.previous)
    for (const stop of before?.limitStops ?? []) stop.next ??= entry.sessionId
    if (known !== undefined) {
      if (entry.reason === 'resume') known.resumed++
      if (entry.reason === 'answer') {
        known.answers++
        if (!entry.approval) known.answeredAt = entry.at
      }
      continue
    }
    const relayed = entry.reason === 'relay' || (entry.reason === 'review' && entry.cause !== undefined)
    const how = relayed ? 'relay' : entry.reason === 'restart' || entry.reason === 'checkpoint' ? entry.reason : 'launch'
    const cause = relayed || (entry.reason === 'restart' && (entry.cause === 'message' || entry.cause === 'relaunch' || entry.cause === 'recovered')) ? entry.cause : undefined
    rows.set(entry.sessionId, {
      sessionId: entry.sessionId,
      at: entry.at,
      how,
      ...(cause === undefined ? {} : { cause }),
      resumed: 0,
      answers: 0,
      ...(entry.machine === undefined ? {} : { machine: entry.machine }),
      // A resume that made a copy: the same talk, its feed shows the lines before the stop too (EKR-243).
      ...((entry.reason === 'resume' || entry.reason === 'answer') && before?.limitStops !== undefined && { limitStops: before.limitStops.map((stop) => ({ ...stop })) }),
    })
    if ((how === 'restart' || how === 'checkpoint' || how === 'relay') && entry.previous !== undefined) {
      const old = rows.get(entry.previous)
      if (old !== undefined) old.replaced = { at: entry.at, how, ...(cause === undefined ? {} : { cause }) }
    }
  }
  // The agent lists a session long after its episode is over: one the journal names stays in that episode (EKR-247), one
  // it does not know in the first that was not over when the session started (EKR-249).
  const episodeOf = new Map([...fixes.of].map(([entry, id]) => [entry.sessionId, id]))
  const liveRowOf = ({ task, sessionId, startedAt }: Pick<SessionView, 'task' | 'sessionId' | 'startedAt'>): string => {
    if (!isOwnName(task)) return task
    const known = episodeOf.get(sessionId)
    if (known !== undefined) return known
    const fix = fixTaskOf(task)
    const project = entries.findLast((entry) => fixTaskOf(entry.task) === fix)?.project
    const episodes = (project === undefined ? undefined : fixes.episodes[project]) ?? []
    const over = episodes.find(({ id, end }) => fixTaskOf(id) === fix && end !== null && Date.parse(startedAt) < Date.parse(end.at))
    return over?.id ?? liveFixId(fix, episodes)
  }
  for (const view of live) {
    const rows = rowsOf(liveRowOf(view))
    if (!rows.has(view.sessionId)) rows.set(view.sessionId, { sessionId: view.sessionId, at: view.startedAt, how: 'manual', resumed: 0, answers: 0 })
  }
  for (const entry of releases) {
    const row = byTask.get(rowOf(entry))?.get(entry.sessionId)
    if (row !== undefined) row.left = { at: entry.at, reason: entry.reason, blockers: entry.blockers ?? [] }
  }
  const result: Record<string, TaskSession[]> = {}
  for (const [task, rows] of byTask) {
    if (accountOf !== undefined) for (const row of rows.values()) row.account = accountOf(row.sessionId, row.at)
    if (compactionsOf !== undefined) {
      for (const row of rows.values()) {
        const compactions = compactionsOf(row.sessionId)
        if (compactions > 0) row.compactions = compactions
      }
    }
    if (agentOf !== undefined) {
      for (const row of rows.values()) {
        const agent = agentOf(row.sessionId)
        if (agent !== null) row.agent = agent
      }
    }
    result[task] = [...rows.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  }
  return result
}

export interface TaskRun {
  project: string
  task: string
  /** Sessions of the task started from a handoff, up to and including this one. */
  handoffs: number
}

/**
 * The machine a session of the journal ran on (`LaunchEntry.machine`), else the newest its task's entries name: an entry a
 * machine's move wrote before BTN-1800 has none, and a launched task never moves (`docs/machines/pool.md`).
 */
export function sessionLaunchMachine(entries: LaunchEntry[], sessionId: string): string | undefined {
  const own = entries.findLast((entry) => entry.sessionId === sessionId)
  if (own === undefined) return undefined
  return own.machine ?? entries.findLast((entry) => entry.project === own.project && entry.task === own.task && entry.machine !== undefined)?.machine
}

/** A machine's journal entry as the hub keeps it: one without a machine is the sender's; `''` — the own one not known yet. */
export function withLaunchMachine(entry: LaunchEntry, machine: string): LaunchEntry {
  return entry.machine !== undefined || machine === '' ? entry : { ...entry, machine }
}

interface HandoffIndex {
  length: number
  first: LaunchEntry | undefined
  last: LaunchEntry | undefined
  runs: Map<string, TaskRun>
}

/**
 * The index of each journal by the array: the page and the machine's facts ask once per session at every pass (BTN-2153).
 * A journal only grows by `push` or is replaced whole by `splice` (`MachineRecords.restore`), and its entries are never
 * changed in place, so its length and its first and last entries tell whether the index still holds.
 */
const handoffIndexes = new WeakMap<LaunchEntry[], HandoffIndex>()

/** The task of a session the chain started and how many handoffs it had had by then; `undefined` for any other session. */
export function handoffsOf(entries: LaunchEntry[], sessionId: string): TaskRun | undefined {
  let index = handoffIndexes.get(entries)
  if (index === undefined || index.length !== entries.length || index.first !== entries[0] || index.last !== entries.at(-1)) {
    index = { length: entries.length, first: entries[0], last: entries.at(-1), runs: handoffRuns(entries) }
    handoffIndexes.set(entries, index)
  }
  const run = index.runs.get(sessionId)
  return run === undefined ? undefined : { ...run }
}

/**
 * Each launched session's run: its first launch entry's task, and the handoffs among that task's sessions up to it,
 * each session counted by its first launch entry.
 */
function handoffRuns(entries: LaunchEntry[]): Map<string, TaskRun> {
  const runs = new Map<string, TaskRun>()
  const tasks = new Map<string, { seen: Set<string>; handoffs: number }>()
  for (const entry of entries) {
    if (!isLaunch(entry)) continue
    let task = tasks.get(entry.task)
    if (task === undefined) tasks.set(entry.task, (task = { seen: new Set(), handoffs: 0 }))
    if (task.seen.has(entry.sessionId)) continue
    task.seen.add(entry.sessionId)
    if (entry.reason === 'relay' || entry.reason === 'restart' || entry.reason === 'checkpoint') task.handoffs++
    if (!runs.has(entry.sessionId)) runs.set(entry.sessionId, { project: entry.project, task: entry.task, handoffs: task.handoffs })
  }
  return runs
}

/** The tasks of a project the chain started a session on since `since`, each once, in launch order; fix sessions of main are not tasks. */
export function ranSince(entries: LaunchEntry[], project: string, since: Date): string[] {
  const ran = new Set<string>()
  for (const entry of entries) {
    if (entry.project !== project || isRelease(entry) || isOwnName(entry.task) || !(Date.parse(entry.at) >= since.getTime())) continue
    ran.add(entry.task)
  }
  return [...ran]
}

/**
 * The readers the chain has started a task of, each once: their tracker and profile are fixed, since the ids of their tasks
 * would no longer reach their records. `readerOf` gives the project, or its feed by the task's prefix (BTN-66).
 */
export function launchedProjects(entries: LaunchEntry[], readerOf: (project: string, task: string) => string = (project) => project): string[] {
  return [...new Set(entries.filter((entry) => !isRelease(entry) && !isOwnName(entry.task)).map((entry) => readerOf(entry.project, entry.task)))]
}

export interface TaskSource {
  task: string
  profile: string | null
  url: string | null
  title: string | null
}

/** Where each task was read from, by the latest launch that recorded it, field by field (BTN-66): Tally's `tasks`. */
export function taskSources(entries: LaunchEntry[]): TaskSource[] {
  const sources = new Map<string, TaskSource>()
  for (const entry of entries) {
    if (!isLaunch(entry) || (entry.profile === undefined && entry.url === undefined && entry.title === undefined)) continue
    const known = sources.get(entry.task) ?? { task: entry.task, profile: null, url: null, title: null }
    sources.set(entry.task, { task: entry.task, profile: entry.profile ?? known.profile, url: entry.url ?? known.url, title: entry.title ?? known.title })
  }
  return [...sources.values()]
}

/** An entry of a session the chain started or continued: not a release, not the outcome of a fix, not a pull request opened, not a stop on the limit, not a task given back for another machine. */
export function isLaunch(entry: LaunchEntry): boolean {
  return !isRelease(entry) && !isOutcome(entry) && entry.reason !== 'opened' && entry.reason !== 'limitStop' && entry.reason !== 'changeMachine'
}

function isRelease(entry: LaunchEntry): entry is LaunchEntry & { reason: ReleaseReason } {
  return entry.reason === 'postpone' || entry.reason === 'skip'
}

function isOutcome(entry: LaunchEntry): entry is LaunchEntry & { reason: FixOutcome } {
  return entry.reason === 'landed' || entry.reason === 'dropped' || entry.reason === 'unneeded' || entry.reason === 'carried'
}

function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
