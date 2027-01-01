import type { SessionView } from '../state.js'
import type { LaunchEntry, ReleaseReason } from './dispatcher.js'
import { isOwnName } from './fix.js'
import { foldOf, isLaunch, isRelease, localDay } from './launch-fold.js'
import type { FixOutcome, RelayCause } from './model.js'

export { isLaunch }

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
  const fold = foldOf(entries)
  for (const { day, counts } of result) {
    for (const { project, prefix, count } of fold.launchesOn(day)) {
      const name = known(project) ? project : prefix
      counts[name] = (counts[name] ?? 0) + count
    }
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
 * The fixes of each project's red main and the carries of releases into it (BTN-369) in the launch log, oldest first;
 * each name is numbered on its own. An episode is a launch with its handovers, resumes and answers up to its outcome; a
 * launch for the same commit (red, or the release's) is part of it. `of` is the episode of each of their entries.
 */
export function fixEpisodes(entries: LaunchEntry[]): { episodes: Record<string, FixEpisode[]>; of: ReadonlyMap<LaunchEntry, string> } {
  const fold = foldOf(entries)
  return { episodes: fold.fixes.all(), of: fold.episodeOfEntry }
}

export type LiveSession = Pick<SessionView, 'task' | 'sessionId' | 'startedAt'>

/**
 * Each task's sessions, newest first, as the journal and the live ones give them: without what a machine tells of a
 * session now (`withSessionFacts`). The lists are shared between calls and read only.
 */
export function journalSessions(entries: LaunchEntry[], live: LiveSession[]): Record<string, TaskSession[]> {
  return foldOf(entries).sessions(live)
}

/** The sessions with what their machines tell of each now: copies, so call it for the tasks that are shown. */
export function withSessionFacts(
  sessions: Record<string, TaskSession[]>,
  accountOf?: (sessionId: string, at: string) => string | null,
  compactionsOf?: (sessionId: string) => number,
  agentOf?: (sessionId: string) => string | null,
): Record<string, TaskSession[]> {
  return Object.fromEntries(Object.entries(sessions).map(([task, rows]) => [task, rows.map((session) => {
    const row = { ...session }
    if (accountOf !== undefined) row.account = accountOf(row.sessionId, row.at)
    const compactions = compactionsOf?.(row.sessionId) ?? 0
    if (compactions > 0) row.compactions = compactions
    const agent = agentOf?.(row.sessionId) ?? null
    if (agent !== null) row.agent = agent
    return row
  })]))
}

export function taskSessions(
  entries: LaunchEntry[],
  live: LiveSession[],
  accountOf?: (sessionId: string, at: string) => string | null,
  compactionsOf?: (sessionId: string) => number,
  agentOf?: (sessionId: string) => string | null,
): Record<string, TaskSession[]> {
  return withSessionFacts(journalSessions(entries, live), accountOf, compactionsOf, agentOf)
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

