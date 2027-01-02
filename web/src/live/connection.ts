import type { Patch } from '../../../src/patch.js'
import type { CallIo, CallIoQuery } from '../../../src/sessions/callIo.js'
import type { FeedCut } from '../../../src/sessions/feed-cut.js'
import type { Feed } from '../../../src/sessions/transcript.js'
import type { EvenKeelState, ProjectCheck, ProjectDraft, SessionRecord } from '../../../src/state.js'
import type { BlockedNotice } from '../../../src/storage/move-model.js'
import type { AccountSpend, AccountTokens, PeriodQuery, StatsAnswer, StatsFilter, StatsHistory, StatsPeriod, StatsTaskDetail } from '../../../src/stats/model.js'
import type { CompareQuery, RuleDiffFile, RulesQuery, StatsCompare, StatsRules } from '../../../src/stats/rules.js'
import type { CheckpointThreshold, SessionCheckpoint } from '../../../src/stats/checkpoint.js'
import type { StatsSteps } from '../../../src/stats/steps.js'
import { fileAskParams, type LeakFile, type LeakFileQuery, type LeakGrowth } from '../../../src/leaks/file-model.js'
import type { LeakInside, LeakInsideQuery, LeaksInventory, LeaksQuery, StatsLeaks } from '../../../src/stats/leaks.js'
import type { ToolsView } from '../../../src/tools/model.js'
import type { TaskCard } from '../../../src/tracker/card.js'
import type { TrackerVocabulary } from '../../../src/tracker/source.js'
import { applyPatch } from './patch.js'

export type Link = 'connecting' | 'live' | 'stale'

/** A file the service took as an attachment of a built-in task (BTN-773): `type` is what it found in the bytes. */
export interface AttachedFile {
  name: string
  type: string
  url: string
}

export interface LiveSnapshot {
  state: EvenKeelState | null
  link: Link
  /** Why the service started nothing: its storage is from a newer Even Keel or could not be migrated. */
  blocked?: BlockedNotice
}

export interface EventStream {
  readonly readyState: number
  onopen: ((event: Event) => void) | null
  onerror: ((event: Event) => void) | null
  addEventListener(type: string, listener: (event: MessageEvent) => void): void
  close(): void
}

export interface LiveSource {
  subscribe(listener: () => void): () => void
  snapshot(): LiveSnapshot
  retryNow(): void
  command(name: string, body?: Record<string, unknown>, options?: Pick<QueryOptions, 'keepalive'>): Promise<void>
  /** `signal` closes the request, here and in `transcript`: the hub then waits for the session's machine no more. */
  session(sessionId: string, signal?: AbortSignal): Promise<SessionRecord | null>
  /** Lines of the whole transcript from index `after` on, and its last turn; `cut` — a part by its compactions (BTN-1920). */
  transcript(sessionId: string, after: number, signal?: AbortSignal, cut?: FeedCut): Promise<Feed | null>
  /** Calls `listener` each time the service says the session's transcript changed; returns the unsubscribe. */
  onTranscript(sessionId: string, listener: () => void): () => void
  /** The arguments and output of call `tool`, read when the chat opens it (BTN-2079); `null` — no such call. */
  call(sessionId: string, tool: string, query: CallIoQuery): Promise<CallIo | null>
  /** Calls `listener` each time a machine elsewhere joined, connected or went away (BTN-1056) and once after a phone's rest in the background, when that may have been missed; returns the unsubscribe. */
  onMachines(listener: () => void): () => void
  /** Calls `listener` each time the signed-in devices or the device invitations changed (BTN-1655), and after a rest as `onMachines`; returns the unsubscribe. */
  onDevices(listener: () => void): () => void
  /** Calls `listener` each time a project got a report or a report got numbers it lacked (BTN-2430), and after a rest as `onMachines`; returns the unsubscribe. */
  onReports(listener: () => void): () => void
  /** The checkpoint thresholds of a session the chain started; `null` — it started none. */
  checkpoint(sessionId: string): Promise<SessionCheckpoint | null>
  /** The address of picture `index` of the result of call `tool`, for an image line of the transcript. */
  imageUrl(sessionId: string, tool: string, index: number): string
  /** The address of a picture the user sent the session, by its file name. */
  sentFileUrl(sessionId: string, name: string): string
  /** The address of file `index` the session sent the user by call `tool` (`SendUserFile`). */
  sharedUrl(sessionId: string, tool: string, index: number): string
  /**
   * The address of the project's README badge as the service draws it now, for the badge dialog's preview (BTN-917);
   * `still` — without animation, for its PNG (BTN-920).
   */
  badgeUrl(project: string, theme: 'dark' | 'light', still?: boolean): string
  tools(project: string): Promise<ToolsView | null>
  card(task: string): Promise<TaskCard | null>
  /** The statuses and labels the project's tracker names, by the project's id; `null` — it names none. */
  vocabulary(projectId: string): Promise<TrackerVocabulary | null>
  /** What the project wizard's draft would come to; changes nothing. `askTracker: false` — the tracker is not asked, its answer is `null`. */
  checkProject(draft: ProjectDraft, askTracker?: boolean): Promise<ProjectCheck>
  /** A request that answers with its own result instead of the state (`profiles/check` and the like); changes no state. */
  query<T>(name: string, body: Record<string, unknown>, options?: QueryOptions): Promise<T>
  /** Uploads `file` as an attachment of built-in task `task`. */
  attach(task: string, file: File): Promise<AttachedFile>
  statsHistory(filter: StatsFilter): Promise<StatsAnswer<StatsHistory>>
  statsPeriod(query: PeriodQuery): Promise<StatsAnswer<StatsPeriod>>
  statsSteps(query: PeriodQuery): Promise<StatsAnswer<StatsSteps>>
  statsLeaks(query: LeaksQuery): Promise<StatsAnswer<StatsLeaks>>
  /** What is inside one row of a finding, read when a person opens it (BTN-2524). */
  leakInside(query: LeakInsideQuery): Promise<StatsAnswer<LeakInside>>
  leaksInventory(query: LeaksQuery): Promise<StatsAnswer<LeaksInventory>>
  /** A file of a finding, the lines around `line` when it is too long to come whole (BTN-2523). */
  leakFile(query: LeakFileQuery, line: number): Promise<LeakFile>
  leakGrowth(query: LeakFileQuery): Promise<LeakGrowth>
  statsCheckpoints(): Promise<StatsAnswer<CheckpointThreshold[]>>
  statsSpend(tz: string): Promise<StatsAnswer<Record<string, AccountSpend>>>
  statsTokens(tz: string): Promise<StatsAnswer<Record<string, AccountTokens>>>
  statsTask(task: string): Promise<StatsAnswer<StatsTaskDetail>>
  statsRules(query: RulesQuery): Promise<StatsAnswer<StatsRules>>
  statsRuleDiff(changes: string[]): Promise<StatsAnswer<RuleDiffFile[]>>
  statsCompare(query: CompareQuery): Promise<StatsAnswer<StatsCompare>>
}

export interface QueryOptions {
  /** Sent as the card or the tab closes: the browser carries a small enough body through even after the page is gone. */
  keepalive?: boolean
  /** Cancels the request: the search bar's older query once a newer one goes (BTN-2085). */
  signal?: AbortSignal
}

export interface LiveDeps {
  /**
   * Whether this browser lost its sign-in: a revoked device, a changed key. Asked on a failed stream and when the page
   * comes back into view, since EventSource never says why it failed; a failed request is no answer.
   */
  signedOut: () => Promise<boolean>
  /** Leaves the page for the sign-in screen. */
  showSignIn: () => void
  openEvents: () => EventStream
  /** Answers the number of the state build that serves the command (`stateBuilt`); none — do not wait for one. */
  sendCommand: (name: string, body: Record<string, unknown>, options?: Pick<QueryOptions, 'keepalive'>) => Promise<number | undefined | void>
  fetchSession: (sessionId: string, signal?: AbortSignal) => Promise<SessionRecord | null>
  fetchTranscript: (sessionId: string, after: number, signal?: AbortSignal, cut?: FeedCut) => Promise<Feed | null>
  fetchCheckpoint: (sessionId: string) => Promise<SessionCheckpoint | null>
  fetchCall: (sessionId: string, tool: string, query: CallIoQuery) => Promise<CallIo | null>
  fetchTools: (project: string) => Promise<ToolsView | null>
  fetchCard: (task: string) => Promise<TaskCard | null>
  fetchVocabulary: (projectId: string) => Promise<TrackerVocabulary | null>
  checkProject: (draft: ProjectDraft, askTracker: boolean) => Promise<ProjectCheck>
  sendQuery: (name: string, body: Record<string, unknown>, options?: QueryOptions) => Promise<unknown>
  sendFile: (task: string, file: File) => Promise<AttachedFile>
  fetchStats: <T>(path: string, search: URLSearchParams) => Promise<StatsAnswer<T>>
  /** `/api/leaks/inventory` (BTN-2031). */
  fetchLeaksInventory: (search: URLSearchParams) => Promise<LeaksInventory>
  /** `/api/leaks/file` and `/api/leaks/growth` (BTN-2523). */
  fetchLeakFile: <T>(path: 'file' | 'growth', search: URLSearchParams) => Promise<T>
}

const leakFileSearch = ({ project, machine, ask }: LeakFileQuery): URLSearchParams => new URLSearchParams({ project, ...(machine !== null && { machine }), ...fileAskParams(ask) })

function leaksSearch(query: LeaksQuery): URLSearchParams {
  const search = filterSearch(query)
  search.set('from', query.from)
  search.set('to', query.to)
  search.set('project', query.project)
  return search
}

const CLOSED = 2
const FIRST_RETRY_MS = 1_000
const MAX_RETRY_MS = 10_000
const SILENCE_MS = 45_000
/** How long a command waits for the stream's mark of the state build serving it before it lets go anyway. */
export const COMMAND_SETTLE_MS = 5_000
/** How long a phone's page stays in the background with its stream open: a reply in a messenger does not reopen it. */
export const REST_MS = 60_000

export class LiveConnection implements LiveSource {
  private current: LiveSnapshot = { state: null, link: 'connecting' }
  /** The state as the stream last sent it: the base its patches apply to. */
  private base: EvenKeelState | null = null
  private readonly listeners = new Set<() => void>()
  private readonly transcriptListeners = new Map<string, Set<() => void>>()
  private readonly machineListeners = new Set<() => void>()
  private readonly deviceListeners = new Set<() => void>()
  private readonly reportListeners = new Set<() => void>()
  /** `null` before the start, after `stop` and while a phone's page rests in the background. */
  private stream: EventStream | null = null
  /** When a phone's page went to the background; `null` — it is in view, or on a computer. */
  private leftAt: number | null = null
  private restTimer: ReturnType<typeof setTimeout> | undefined
  /** The page rested and no whole state has come since: what comes by events alone may be out of date. */
  private missed = false
  private retryMs = FIRST_RETRY_MS
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private silenceTimer: ReturnType<typeof setTimeout> | undefined
  private stopped = false
  private asking = false
  /** The latest state build this stream marked (`stateBuilt`), and the commands waiting for a later one. */
  private built = 0
  private readonly settling = new Set<{ call: number; done: () => void }>()

  constructor(private readonly deps: LiveDeps) {}

  start(): void {
    this.open()
  }

  stop(): void {
    this.stopped = true
    this.close()
  }

  private close(): void {
    clearTimeout(this.restTimer)
    clearTimeout(this.retryTimer)
    clearTimeout(this.silenceTimer)
    this.stream?.close()
    this.stream = null
    this.settle(Infinity)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  snapshot(): LiveSnapshot {
    return this.current
  }

  retryNow(): void {
    if (this.current.link !== 'stale' || this.stream === null) return
    this.open()
  }

  /**
   * A phone's page went to the background (BTN-2109): `REST_MS` later, or as soon as the stream breaks, the stream is
   * closed until `wake`. A stream closed so is no lost link: the page keeps its last state and link.
   */
  leave(): void {
    if (this.stopped || this.leftAt !== null) return
    this.leftAt = Date.now()
    this.restTimer = setTimeout(() => this.rest(), REST_MS)
  }

  private rest(): void {
    this.close()
    this.missed = true
  }

  /**
   * The page came back into view: a stream left in the background may be dead without an error yet (Safari), so the
   * sign-in is asked at once and a stale link is reopened, as is the stream of a page that rested.
   */
  wake(): void {
    if (this.stopped) return
    clearTimeout(this.restTimer)
    // A frozen tab ran no timers: the clock says how long it was away.
    if (this.leftAt !== null && Date.now() - this.leftAt >= REST_MS) this.rest()
    this.leftAt = null
    this.askSignIn()
    if (this.stream === null) this.open()
    else this.retryNow()
  }

  /**
   * Finishes once the page's state carries the command, not at its answer (BTN-2066): the stream marks the build that
   * serves it, or sends a whole state; `COMMAND_SETTLE_MS` at most, and no wait while the link is not live.
   */
  async command(name: string, body: Record<string, unknown> = {}, options?: Pick<QueryOptions, 'keepalive'>): Promise<void> {
    const call = await (options === undefined ? this.deps.sendCommand(name, body) : this.deps.sendCommand(name, body, options))
    if (typeof call !== 'number' || call <= this.built || this.current.link !== 'live' || this.stream === null) return
    await new Promise<void>((resolve) => {
      const waiter = {
        call,
        done: () => {
          clearTimeout(timer)
          this.settling.delete(waiter)
          resolve()
        },
      }
      const timer = setTimeout(waiter.done, COMMAND_SETTLE_MS)
      this.settling.add(waiter)
    })
  }

  private settle(upTo: number): void {
    for (const waiter of [...this.settling]) if (waiter.call <= upTo) waiter.done()
  }

  session(sessionId: string, signal?: AbortSignal): Promise<SessionRecord | null> {
    return this.deps.fetchSession(sessionId, signal)
  }

  transcript(sessionId: string, after: number, signal?: AbortSignal, cut?: FeedCut): Promise<Feed | null> {
    return this.deps.fetchTranscript(sessionId, after, signal, cut)
  }

  call(sessionId: string, tool: string, query: CallIoQuery): Promise<CallIo | null> {
    return this.deps.fetchCall(sessionId, tool, query)
  }

  onTranscript(sessionId: string, listener: () => void): () => void {
    const set = this.transcriptListeners.get(sessionId) ?? new Set()
    this.transcriptListeners.set(sessionId, set.add(listener))
    return () => {
      set.delete(listener)
      if (set.size === 0 && this.transcriptListeners.get(sessionId) === set) this.transcriptListeners.delete(sessionId)
    }
  }

  onMachines(listener: () => void): () => void {
    this.machineListeners.add(listener)
    return () => this.machineListeners.delete(listener)
  }

  onDevices(listener: () => void): () => void {
    this.deviceListeners.add(listener)
    return () => this.deviceListeners.delete(listener)
  }

  onReports(listener: () => void): () => void {
    this.reportListeners.add(listener)
    return () => this.reportListeners.delete(listener)
  }

  checkpoint(sessionId: string): Promise<SessionCheckpoint | null> {
    return this.deps.fetchCheckpoint(sessionId)
  }

  imageUrl(sessionId: string, tool: string, index: number): string {
    return `/api/sessions/${encodeURIComponent(sessionId)}/images/${encodeURIComponent(tool)}/${index}`
  }

  sentFileUrl(sessionId: string, name: string): string {
    return `/api/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(name)}`
  }

  sharedUrl(sessionId: string, tool: string, index: number): string {
    return `/api/sessions/${encodeURIComponent(sessionId)}/shared/${encodeURIComponent(tool)}/${index}`
  }

  badgeUrl(project: string, theme: 'dark' | 'light', still = false): string {
    return `/api/projects/${encodeURIComponent(project)}/badge.svg?theme=${theme}${still ? '&still=1' : ''}`
  }

  tools(project: string): Promise<ToolsView | null> {
    return this.deps.fetchTools(project)
  }

  card(task: string): Promise<TaskCard | null> {
    return this.deps.fetchCard(task)
  }

  vocabulary(projectId: string): Promise<TrackerVocabulary | null> {
    return this.deps.fetchVocabulary(projectId)
  }

  checkProject(draft: ProjectDraft, askTracker = true): Promise<ProjectCheck> {
    return this.deps.checkProject(draft, askTracker)
  }

  async query<T>(name: string, body: Record<string, unknown>, options?: QueryOptions): Promise<T> {
    return (await this.deps.sendQuery(name, body, options)) as T
  }

  attach(task: string, file: File): Promise<AttachedFile> {
    return this.deps.sendFile(task, file)
  }

  statsHistory(filter: StatsFilter): Promise<StatsAnswer<StatsHistory>> {
    return this.deps.fetchStats('history', filterSearch(filter))
  }

  statsPeriod(query: PeriodQuery): Promise<StatsAnswer<StatsPeriod>> {
    return this.deps.fetchStats('period', periodSearch(query))
  }

  statsSteps(query: PeriodQuery): Promise<StatsAnswer<StatsSteps>> {
    return this.deps.fetchStats('steps', periodSearch(query))
  }

  statsLeaks(query: LeaksQuery): Promise<StatsAnswer<StatsLeaks>> {
    return this.deps.fetchStats('leaks', leaksSearch(query))
  }

  leakInside({ of, ...query }: LeakInsideQuery): Promise<StatsAnswer<LeakInside>> {
    const search = leaksSearch(query)
    for (const [name, value] of Object.entries(of)) search.set(name, value)
    return this.deps.fetchStats('leaks/inside', search)
  }

  /** Even Keel's own findings answer with Tally off too: an answer that came is always `ok`. */
  async leaksInventory(query: LeaksQuery): Promise<StatsAnswer<LeaksInventory>> {
    return { state: 'ok', data: await this.deps.fetchLeaksInventory(leaksSearch(query)) }
  }

  leakFile(query: LeakFileQuery, line: number): Promise<LeakFile> {
    const search = leakFileSearch(query)
    search.set('line', String(line))
    return this.deps.fetchLeakFile('file', search)
  }

  leakGrowth(query: LeakFileQuery): Promise<LeakGrowth> {
    return this.deps.fetchLeakFile('growth', leakFileSearch(query))
  }

  statsCheckpoints(): Promise<StatsAnswer<CheckpointThreshold[]>> {
    return this.deps.fetchStats('checkpoints', new URLSearchParams())
  }

  statsSpend(tz: string): Promise<StatsAnswer<Record<string, AccountSpend>>> {
    return this.deps.fetchStats('spend', new URLSearchParams({ tz }))
  }

  statsTokens(tz: string): Promise<StatsAnswer<Record<string, AccountTokens>>> {
    return this.deps.fetchStats('tokens', new URLSearchParams({ tz }))
  }

  statsTask(task: string): Promise<StatsAnswer<StatsTaskDetail>> {
    return this.deps.fetchStats(`task/${encodeURIComponent(task)}`, new URLSearchParams())
  }

  statsRules(query: RulesQuery): Promise<StatsAnswer<StatsRules>> {
    const search = filterSearch(query)
    if (query.projects !== null) search.set('projects', query.projects.join(','))
    if (query.kinds !== null) search.set('kinds', query.kinds.join(','))
    if (query.purposes !== null) search.set('purposes', query.purposes.join(','))
    if (query.places !== null) search.set('places', query.places.join(','))
    return this.deps.fetchStats('rules', search)
  }

  statsRuleDiff(changes: string[]): Promise<StatsAnswer<RuleDiffFile[]>> {
    return this.deps.fetchStats('rules/diff', new URLSearchParams({ changes: changes.join(',') }))
  }

  statsCompare(query: CompareQuery): Promise<StatsAnswer<StatsCompare>> {
    const search = filterSearch(query)
    search.set('before', query.before)
    search.set('after', query.after)
    if (query.days !== null) search.set('days', String(query.days))
    if (query.projects !== null) search.set('projects', query.projects.join(','))
    if (query.beforeModels != null) search.set('beforeModels', query.beforeModels.join(','))
    if (query.afterModels != null) search.set('afterModels', query.afterModels.join(','))
    if (query.from !== undefined) search.set('from', query.from)
    if (query.to !== undefined) search.set('to', query.to)
    return this.deps.fetchStats('rules/compare', search)
  }

  private open(): void {
    clearTimeout(this.retryTimer)
    this.stream?.close()
    const stream = this.deps.openEvents()
    this.stream = stream
    this.base = null
    this.watchSilence()

    stream.addEventListener('state', (event) => {
      if (stream !== this.stream) return
      this.retryMs = FIRST_RETRY_MS
      this.watchSilence()
      this.base = JSON.parse(event.data as string) as EvenKeelState
      this.update({ state: this.base, link: 'live' })
      // A whole state carries every command answered so far; a restarted service numbers its builds from one again.
      this.built = 0
      this.settle(Infinity)
      if (!this.missed) return
      this.missed = false
      for (const listener of [...this.machineListeners, ...this.deviceListeners, ...this.reportListeners]) listener()
    })
    stream.addEventListener('stateBuilt', (event) => {
      if (stream !== this.stream) return
      this.built = Math.max(this.built, (JSON.parse(event.data as string) as { call: number }).call)
      this.settle(this.built)
    })
    // After the whole state the service sends only what changed (BTN-695), against what it sent, not a command's answer.
    stream.addEventListener('statePatch', (event) => {
      if (stream !== this.stream || this.base === null) return
      this.watchSilence()
      this.base = applyPatch(this.base, JSON.parse(event.data as string) as Patch)
      this.update({ state: this.base, link: 'live' })
    })
    // The service started nothing and only says why; it sends no pings, so its silence is no sign of a lost link.
    stream.addEventListener('blocked', (event) => {
      if (stream !== this.stream) return
      clearTimeout(this.silenceTimer)
      this.update({ state: null, link: 'live', blocked: JSON.parse(event.data as string) as BlockedNotice })
    })
    stream.addEventListener('transcript', (event) => {
      if (stream !== this.stream) return
      const { sessionId } = JSON.parse(event.data as string) as { sessionId: string }
      for (const listener of this.transcriptListeners.get(sessionId) ?? []) listener()
    })
    stream.addEventListener('machines', () => {
      if (stream !== this.stream) return
      for (const listener of this.machineListeners) listener()
    })
    stream.addEventListener('devices', () => {
      if (stream !== this.stream) return
      for (const listener of this.deviceListeners) listener()
    })
    stream.addEventListener('reports', () => {
      if (stream !== this.stream) return
      for (const listener of this.reportListeners) listener()
    })
    stream.addEventListener('ping', () => {
      if (stream !== this.stream) return
      this.watchSilence()
      if (this.current.state !== null) this.update({ ...this.current, link: 'live' })
    })
    stream.onerror = () => {
      if (stream !== this.stream) return
      if (this.leftAt !== null) return this.rest()
      this.markStale()
      // The browser reopens a stream the service ended after a 200 by itself: a revoked device's included (BTN-1629).
      this.askSignIn()
      if (stream.readyState === CLOSED) this.scheduleRetry()
    }
  }

  private askSignIn(): void {
    if (this.asking) return
    this.asking = true
    this.deps
      .signedOut()
      .then((out) => {
        if (!out || this.stopped) return
        this.stop()
        this.deps.showSignIn()
      })
      .catch(() => {})
      .finally(() => (this.asking = false))
  }

  private scheduleRetry(): void {
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.open(), this.retryMs)
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS)
  }

  private watchSilence(): void {
    clearTimeout(this.silenceTimer)
    this.silenceTimer = setTimeout(() => {
      if (this.leftAt !== null) return this.rest()
      this.markStale()
      this.open()
    }, SILENCE_MS)
  }

  private markStale(): void {
    this.update({ ...this.current, link: 'stale' })
  }

  private update(next: LiveSnapshot): void {
    if (next.state === this.current.state && next.link === this.current.link && next.blocked === this.current.blocked) return
    this.current = next
    for (const listener of this.listeners) listener()
  }
}

function filterSearch(filter: StatsFilter): URLSearchParams {
  const search = new URLSearchParams({ scope: filter.scope, tz: filter.tz })
  if (filter.includeTests) search.set('tests', '1')
  if (filter.account !== null) search.set('account', filter.account)
  if (filter.machine !== undefined) search.set('machine', filter.machine)
  return search
}

function periodSearch(query: PeriodQuery): URLSearchParams {
  const search = filterSearch(query)
  search.set('from', query.from)
  search.set('to', query.to)
  if (query.projects !== null) search.set('projects', query.projects.join(','))
  return search
}
