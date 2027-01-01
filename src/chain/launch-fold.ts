/**
 * The launch journal read once, each entry as it comes (BTN-2810): the page's state asks for the tasks' sessions, the
 * fixes and the days' launches at every build, while the journal gains an entry now and then. What is given out is a
 * copy that later entries leave as it was.
 */
import type { LaunchEntry, ReleaseReason } from './dispatcher.js'
import { fixEpisodeId, fixTaskOf, isOwnName, liveFixId } from './fix.js'
import type { FixEpisode, LiveSession, TaskSession } from './launches.js'
import type { FixOutcome } from './model.js'

/** The fixes and carries of the journal's entries; `fixEpisodes` says what an episode is. */
class FixFold {
  private readonly episodes: Record<string, FixEpisode[]> = {}
  private copy: Record<string, FixEpisode[]> | undefined

  /** The episode the next entry belongs to; `undefined` — none. */
  take(entry: LaunchEntry): string | undefined {
    if (!isOwnName(entry.task)) return undefined
    this.copy = undefined
    const name = fixTaskOf(entry.task)
    const list = (this.episodes[entry.project] ??= [])
    const own = list.filter((episode) => fixTaskOf(episode.id) === name)
    let open = own.at(-1)
    if (open?.end !== null) open = undefined
    const start = () => {
      const episode: FixEpisode = { id: fixEpisodeId(name, own.length + 1), red: entry.commit ?? null, at: entry.at, end: null }
      list.push(episode)
      return episode
    }
    if (isOutcome(entry)) {
      if (open === undefined) return undefined
      open.end = { at: entry.at, how: entry.reason, commit: entry.commit ?? null, ...(entry.commits !== undefined && { commits: entry.commits }) }
      return open.id
    }
    if (entry.reason === 'limitStop') return open?.id
    if (entry.reason === undefined && (open === undefined || open.red === null || open.red !== entry.commit)) {
      if (open !== undefined) open.end = { at: entry.at, how: 'lost', commit: null }
      open = start()
    }
    return (open ?? start()).id
  }

  of(project: string): readonly FixEpisode[] {
    return this.episodes[project] ?? []
  }

  all(): Record<string, FixEpisode[]> {
    return (this.copy ??= Object.fromEntries(Object.entries(this.episodes).map(([project, list]) => [project, list.map((episode) => ({ ...episode }))])))
  }
}

/** The launches of one day of a project, with the prefix of their tasks. */
export interface DayLaunches {
  project: string
  prefix: string
  count: number
}

class JournalFold {
  private length = 0
  private first: LaunchEntry | undefined
  private last: LaunchEntry | undefined
  readonly fixes = new FixFold()
  /** The episode of each entry of a fix or a carry. */
  readonly episodeOfEntry = new Map<LaunchEntry, string>()
  private readonly days = new Map<string, Map<string, DayLaunches>>()
  /** By row (a task, or an episode of a fix), its sessions in the journal's order. */
  private readonly rows = new Map<string, Map<string, TaskSession>>()
  /** By row and session, how the chain let go of it. */
  private readonly left = new Map<string, Map<string, NonNullable<TaskSession['left']>>>()
  /** A row's sessions as given out, newest first, until an entry touches the row. */
  private readonly given = new Map<string, TaskSession[]>()
  private readonly episodeOf = new Map<string, string>()
  private readonly projectOfName = new Map<string, string>()

  /**
   * Whether `entries` are those read so far, with or without more after them. The journal grows by `push` and loses
   * entries by `splice`, never changed in place: a removal moves the last one read to an earlier place.
   */
  continuedBy(entries: LaunchEntry[]): boolean {
    return this.length === 0 || (entries.length >= this.length && entries[0] === this.first && entries[this.length - 1] === this.last)
  }

  read(entries: LaunchEntry[]): void {
    for (let at = this.length; at < entries.length; at++) this.take(entries[at]!)
    this.length = entries.length
    this.first = entries[0]
    this.last = entries.at(-1)
  }

  launchesOn(day: string): Iterable<DayLaunches> {
    return this.days.get(day)?.values() ?? []
  }

  /** The tasks' sessions the journal names and the live ones it does not, each row's newest first. */
  sessions(live: LiveSession[]): Record<string, TaskSession[]> {
    const result: Record<string, TaskSession[]> = {}
    for (const row of this.rows.keys()) result[row] = this.sessionsOf(row)
    const manual = new Map<string, Map<string, TaskSession>>()
    for (const view of live) {
      const row = this.liveRowOf(view)
      if (this.rows.get(row)?.has(view.sessionId)) continue
      let added = manual.get(row)
      if (added === undefined) manual.set(row, (added = new Map()))
      if (!added.has(view.sessionId)) added.set(view.sessionId, { sessionId: view.sessionId, at: view.startedAt, how: 'manual', resumed: 0, answers: 0 })
    }
    for (const [row, added] of manual) {
      result[row] = newestFirst([...(result[row] ?? []), ...[...added.values()].map((session) => this.givenOut(row, session))])
    }
    return result
  }

  private take(entry: LaunchEntry): void {
    const episode = this.fixes.take(entry)
    if (episode !== undefined) {
      this.episodeOfEntry.set(entry, episode)
      this.episodeOf.set(entry.sessionId, episode)
    }
    if (isOwnName(entry.task)) this.projectOfName.set(fixTaskOf(entry.task), entry.project)
    this.count(entry)
    if (isOutcome(entry) || entry.reason === 'changeMachine') return
    const row = episode ?? entry.task
    this.given.delete(row)
    if (isRelease(entry)) {
      let sessions = this.left.get(row)
      if (sessions === undefined) this.left.set(row, (sessions = new Map()))
      sessions.set(entry.sessionId, { at: entry.at, reason: entry.reason, blockers: entry.blockers ?? [] })
      return
    }
    let rows = this.rows.get(row)
    if (rows === undefined) this.rows.set(row, (rows = new Map()))
    const known = rows.get(entry.sessionId)
    if (entry.reason === 'limitStop') {
      if (known !== undefined) (known.limitStops ??= []).push({ at: entry.at })
      return
    }
    const before = entry.previous === undefined ? undefined : rows.get(entry.previous)
    for (const stop of before?.limitStops ?? []) stop.next ??= entry.sessionId
    if (known !== undefined) {
      if (entry.reason === 'resume') known.resumed++
      if (entry.reason === 'answer') {
        known.answers++
        if (!entry.approval) known.answeredAt = entry.at
      }
      return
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

  private count(entry: LaunchEntry): void {
    if (!isLaunch(entry)) return
    const at = new Date(entry.at)
    if (Number.isNaN(at.getTime())) return
    const day = localDay(at)
    let projects = this.days.get(day)
    if (projects === undefined) this.days.set(day, (projects = new Map()))
    const prefix = entry.task.replace(/-[^-]*$/, '')
    const key = `${entry.project}\n${prefix}`
    const known = projects.get(key)
    if (known === undefined) projects.set(key, { project: entry.project, prefix, count: 1 })
    else known.count++
  }

  // The agent lists a session long after its episode is over: one the journal names stays in that episode (EKR-247), one
  // it does not know in the first that was not over when the session started (EKR-249).
  private liveRowOf({ task, sessionId, startedAt }: LiveSession): string {
    if (!isOwnName(task)) return task
    const known = this.episodeOf.get(sessionId)
    if (known !== undefined) return known
    const fix = fixTaskOf(task)
    const project = this.projectOfName.get(fix)
    const episodes = project === undefined ? [] : this.fixes.of(project)
    const over = episodes.find(({ id, end }) => fixTaskOf(id) === fix && end !== null && Date.parse(startedAt) < Date.parse(end.at))
    return over?.id ?? liveFixId(fix, episodes)
  }

  private sessionsOf(row: string): TaskSession[] {
    let sessions = this.given.get(row)
    if (sessions === undefined) {
      this.given.set(row, (sessions = newestFirst([...this.rows.get(row)!.values()].map((session) => this.givenOut(row, session)))))
    }
    return sessions
  }

  private givenOut(row: string, session: TaskSession): TaskSession {
    const left = this.left.get(row)?.get(session.sessionId)
    return {
      ...session,
      ...(session.limitStops !== undefined && { limitStops: session.limitStops.map((stop) => ({ ...stop })) }),
      ...(left !== undefined && { left }),
    }
  }
}

const folds = new WeakMap<LaunchEntry[], JournalFold>()

/** The journal of this array read up to its end: anew only for another array, or once entries were taken out of it. */
export function foldOf(entries: LaunchEntry[]): JournalFold {
  let fold = folds.get(entries)
  if (fold === undefined || !fold.continuedBy(entries)) folds.set(entries, (fold = new JournalFold()))
  fold.read(entries)
  return fold
}

/** An entry of a session the chain started or continued: not a release, not the outcome of a fix, not a pull request opened, not a stop on the limit, not a task given back for another machine. */
export function isLaunch(entry: LaunchEntry): boolean {
  return !isRelease(entry) && !isOutcome(entry) && entry.reason !== 'opened' && entry.reason !== 'limitStop' && entry.reason !== 'changeMachine'
}

export function isRelease(entry: LaunchEntry): entry is LaunchEntry & { reason: ReleaseReason } {
  return entry.reason === 'postpone' || entry.reason === 'skip'
}

function isOutcome(entry: LaunchEntry): entry is LaunchEntry & { reason: FixOutcome } {
  return entry.reason === 'landed' || entry.reason === 'dropped' || entry.reason === 'unneeded' || entry.reason === 'carried'
}

export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function newestFirst(sessions: TaskSession[]): TaskSession[] {
  return sessions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}
