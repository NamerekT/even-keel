import type { AccountHome } from '../account/homes.js'
import { GLOBAL_ACCOUNT } from '../account/model.js'
import type { Agent, SessionTail } from '../agent/contract.js'
import type { HandoffSession, LimitedSession } from '../chain/relay.js'
import type { SessionView } from '../state.js'
import { SESSION_WINDOWS_KEPT } from '../storage/context-windows.js'
import { asksThroughTasks } from '../taskmcp/asks.js'
import { backgroundWait, isLive, lampOf, sessionsByTask, steadyJobs, type AgentEntry, type JobIds } from './agents.js'
import type { Ask } from './ask.js'
import { WARM_CACHE_MS } from './cache.js'
import type { TokenTotals } from './feed.js'
import { ResumeHolds } from './holds.js'
import { remoteLink } from './remote.js'
import { TurnActivity } from './activity.js'
import { rareEvents } from './rare.js'
import { wakeOf } from './wake.js'

export interface SessionMonitorOptions {
  /** The agent of an account folder, by `AccountHome.agent`. */
  agentOf: (home: AccountHome) => Pick<Agent, 'sessions' | 'tail' | 'remote' | 'warmMs'>
  homes: () => AccountHome[]
  emailOf: (account: string) => string | null
  /** An API account waits out spent credit and spending caps, with no subscription usage window (`docs/accounts.md`). */
  apiKey: (account: string) => boolean
  /** Optional. A subscription account on a long token: it waits out limits as any subscription, but has no Remote Control (BTN-1005). */
  longToken?: (account: string) => boolean
  /** Optional. A key account with a usage window (Copilot's token, BTN-341): it waits out a spent quota as well as spent credit. */
  keyLimits?: (account: string) => boolean
  projectKeys: () => string[]
  /** Optional. The project chat a session is bound to (`ChatSessions`, BTN-1772). */
  chatOf?: (sessionId: string) => string | undefined
  /** Optional. The window the agent itself gives for a task's session of the account on the model; `null` — not known yet. */
  contextWindow?: (account: string, model: string, task: string, settings?: string) => number | null
  /** Optional. Where the agent itself compacts a session of the account on the model; `null` — it does not say. */
  compactionPoint?: (account: string, sessionId: string, model: string) => Promise<number | null>
  /** Optional. The sessions' windows kept before this start, oldest first (BTN-946). */
  sessionWindows?: [string, number][]
  /** Optional. The windows seen for the first time or changed in one poll, a session once, to keep through a restart. */
  onSessionWindows?: (windows: [string, number][]) => void
  /**
   * Optional. The tool call a session's permission hook holds, as a question (BTN-269); `waiting` — the last read found
   * the session waiting. A call given without it makes the session a waiting one: its status lags the dialog (BTN-2132).
   */
  approval?: (sessionId: string, waiting: boolean) => Ask | null
  intervalMs: number
  onAgents: (agents: AgentEntry[]) => void
  onChange: (views: SessionView[]) => void
  onError: (error: unknown) => void
}

interface Tracked {
  agent: AgentEntry
  /** The agent the session runs on: its account's. */
  runsOn: string
  /** Its agent's `warmMs`. */
  warmMs: Agent['warmMs']
  present: boolean
  transcript: SessionTail
  bridge: string | null
}

export class SessionMonitor {
  private readonly tracked = new Map<string, Tracked>()
  private readonly tails = new Map<string, SessionTail>()
  /** The last read of each tail, under way or done (`readTail`). */
  private readonly reading = new WeakMap<SessionTail, Promise<void>>()
  private readonly jobIds: JobIds = new Map()
  private readonly activity = new TurnActivity()
  /** The sessions the chain is resuming: shown working, not finished, while the daemon respawns them. */
  readonly holds = new ResumeHolds(Date.now, () => this.refresh())
  /** By account; `null` when its agent has no Remote Control. */
  private readonly remoteEnabled = new Map<string, boolean | null>()
  /** The compactions seen in each transcript followed since the start, kept after its session leaves the agents' list. */
  private readonly compactions = new Map<string, number>()
  /** Last non-null windows in first-observed order: of every session shown and up to `SESSION_WINDOWS_KEPT` in all; kept through a restart (`session_windows`). */
  private readonly contextWindows: Map<string, number>
  private lastSnapshot = ''
  private timer: NodeJS.Timeout | undefined
  private running: Promise<void> | undefined
  private stopped = true

  constructor(private readonly options: SessionMonitorOptions) {
    this.contextWindows = new Map(options.sessionWindows)
  }

  /** Before the first poll: include windows replayed from the machine's retained outbox during startup. */
  restoreWindows(windows: [string, number][]): void {
    this.contextWindows.clear()
    for (const [session, window] of windows) this.contextWindows.set(session, window)
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.schedule(0)
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.timer)
    await this.running
  }

  /** The tasks whose session the monitor follows. */
  tasks(): string[] {
    return [...this.tracked.keys()]
  }

  views(): SessionView[] {
    const now = Date.now()
    return [...this.tracked].map(([task, tracked]) => {
      const account = tracked.agent.account ?? GLOBAL_ACCOUNT
      const enabled = this.remoteEnabled.has(account) ? this.remoteEnabled.get(account)! : false
      const remote = { enabled, apiKey: this.options.apiKey(account), longToken: this.options.longToken?.(account) === true }
      const kept = isLive(tracked.agent) ? null : this.contextWindowOf(tracked.agent.sessionId)
      const windowOf = (model: string | null) =>
        kept ?? (model === null ? null : (this.options.contextWindow?.(account, model, task, tracked.agent.settings) ?? null))
      const waiting = tracked.agent.status === 'waiting'
      const approval = tracked.present ? (this.options.approval?.(tracked.agent.sessionId, waiting) ?? null) : null
      const shown = approval === null || waiting ? tracked : { ...tracked, agent: { ...tracked.agent, status: 'waiting' as const, waitingFor: 'permission prompt' } }
      const email = this.options.emailOf(account)
      const copyOf = this.holds.copyOf(tracked.agent.sessionId)
      const asked = tracked.transcript.summary().ask
      // Until the resume returns, the agent's list still has the stopped turn while the new one writes the transcript (BTN-2355).
      const anew = asked !== null && tracked.agent.state === 'stopped' && this.holds.asksAnew(tracked.agent.sessionId, asked.id)
      const told = { ...toView(task, shown, remote, email, now, windowOf, approval, anew), ...(copyOf !== undefined && { copyOf }) }
      const refused = tracked.transcript.summary().apiError
      // The chat's sign-in card starts a sign-in into this folder (BTN-2024).
      // With no e-mail to tell, the folder is what still names the session's account (BTN-2116).
      const placed = refused?.kind === 'auth' || email === null ? { ...told, folder: account } : told
      // A refusal goes by its own time: later lines of the session leave it standing until the model answers (BTN-2709).
      const timed = refused?.kind === 'auth' || refused?.kind === 'plan' || refused?.kind === 'model' || refused?.kind === 'error'
      const view = timed ? { ...placed, apiErrorAt: refused.at } : placed
      const starting = view.startupDialog === null && this.holds.starting(view.sessionId, view.ask?.id ?? null)
      const lamp = view.lamp === 'finished' && this.holds.held(view.sessionId) ? ('working' as const) : view.lamp
      return { ...view, lamp, ...(starting && { starting }) }
    })
  }

  /** Tells the views anew between two reads, as `approval` has changed; before the first read is over there are none to tell. */
  refresh(): void {
    if (this.stopped || this.lastSnapshot === '') return
    try {
      this.tellViews(this.views())
    } catch (error) {
      this.options.onError(error)
    }
  }

  /**
   * The context of a live session now: what its transcript got since the last poll is read first, or a hook's question
   * right after a compaction would get the size before it (EKR-206). `undefined` — its transcript is not followed, or
   * the model has not answered since the compaction.
   */
  async contextOf(sessionId: string): Promise<number | undefined> {
    const tail = this.tails.get(sessionId)
    if (tail === undefined) return undefined
    await this.readTail(tail).catch(this.options.onError)
    const summary = tail.summary()
    return summary.contextEstimated === true ? undefined : summary.contextTokens
  }

  /** Whether a live session has changed a project file, as of the last read; `undefined` — as `tokensOf`. */
  editedOf(sessionId: string): boolean | undefined {
    const summary = this.tails.get(sessionId)?.summary()
    return summary === undefined ? undefined : summary.edited === true
  }

  /** The tokens a live session has used in all its requests, as of the last read; `undefined` — its transcript is not followed. */
  tokensOf(sessionId: string): TokenTotals | undefined {
    return this.tails.get(sessionId)?.summary().tokens
  }

  /** One read of a tail at a time: two at once would take the same lines twice. */
  private readTail(tail: SessionTail): Promise<void> {
    const before = this.reading.get(tail) ?? Promise.resolve()
    const next = before.catch(() => {}).then(() => tail.read())
    this.reading.set(tail, next)
    return next
  }

  contextWindowOf(sessionId: string): number | null {
    return this.contextWindows.get(sessionId) ?? null
  }

  compactionsOf(sessionId: string): number {
    return this.compactions.get(sessionId) ?? 0
  }

  /** By session id, the sessions with any compaction. */
  compactionCounts(): Record<string, number> {
    return Object.fromEntries(this.compactions)
  }

  /**
   * Where the session compacts: where Even Keel set it to (`AgentEntry.compactAt`), else where its agent says it does on
   * the model it answers on; `null` — neither, and the checkpoint's rule for the agent stands (`withinWindow`).
   */
  async compactAtOf(sessionId: string): Promise<number | null> {
    for (const { agent, transcript } of this.tracked.values()) {
      if (agent.sessionId !== sessionId) continue
      if (agent.compactAt !== undefined) return agent.compactAt
      const { model } = transcript.summary()
      if (model === null) return null
      return (await this.options.compactionPoint?.(agent.account ?? GLOBAL_ACCOUNT, sessionId, model)) ?? null
    }
    return null
  }

  handoff(task: string): HandoffSession | undefined {
    const tracked = this.tracked.get(task)
    if (tracked === undefined) return undefined
    const { agent, transcript } = tracked
    const summary = transcript.summary()
    const account = agent.account ?? GLOBAL_ACCOUNT
    // As the page's `cutOff`: a waiting session without an API error. The turn's last activity names the turn (BTN-1970).
    const cut = tracked.present && agent.cutOff === true && summary.apiError === null && lampOf(agent, null) === 'waiting'
    const wake = tracked.present ? wakeOf(agent, summary, Date.now()) : null
    return {
      sessionId: agent.sessionId,
      agentId: agent.id ?? agent.sessionId,
      account,
      cwd: agent.cwd,
      workdir: summary.workdir ?? agent.cwd,
      branch: summary.gitBranch,
      transcript: transcript.path ?? null,
      lastReplyAt: summary.lastReplyAt,
      recent: summary.feed,
      lastMessage: summary.lastMessage,
      checkpoint: summary.checkpoint,
      ...(summary.note !== undefined && { note: summary.note }),
      pullRequest: summary.pullRequest,
      noChanges: summary.noChanges,
      ...(summary.changeMachine !== undefined && { changeMachine: summary.changeMachine }),
      warmMs: tracked.warmMs?.(summary.cache, this.options.apiKey(account)) ?? WARM_CACHE_MS,
      ...(cut && { cutOff: summary.lastActivityAt ?? new Date(agent.startedAt).toISOString() }),
      ...(wake !== null && { wake }),
    }
  }

  limited(task: string): LimitedSession | undefined {
    const tracked = this.tracked.get(task)
    const session = this.handoff(task)
    if (tracked === undefined || session === undefined || !tracked.present) return undefined
    const account = tracked.agent.account ?? GLOBAL_ACCOUNT
    const apiKey = this.options.apiKey(account)
    const waited = apiKey ? (this.options.keyLimits?.(account) === true ? ['credit', 'spend', 'limit'] : ['credit', 'spend']) : ['limit']
    const { apiError } = tracked.transcript.summary()
    if (apiError?.kind === 'transient' && !this.holds.held(session.sessionId) && lampOf(tracked.agent, apiError.kind) === 'waiting') {
      return { ...session, transient: true, limit: { at: apiError.at, text: apiError.text } }
    }
    if (apiError === null || !waited.includes(apiError.kind) || lampOf(tracked.agent, apiError.kind) !== 'limit') return undefined
    return { ...session, limit: { at: apiError.at, text: apiError.text, ...(apiError.kind === 'credit' ? { credit: true as const } : {}) } }
  }

  private schedule(delay: number): void {
    this.timer = setTimeout(() => {
      this.running = this.tick().finally(() => {
        if (!this.stopped) this.schedule(this.options.intervalMs)
      })
    }, delay)
  }

  private async tick(): Promise<void> {
    try {
      const homes = this.options.homes()
      const homeOf = new Map(homes.map((home) => [home.key, home]))
      const listed = this.holds.mark()
      const agents = steadyJobs((await Promise.all(homes.map((home) => this.agentsOf(home)))).flat(), this.jobIds)
      const liveOf = (sessionId: string) => agents.find((agent) => agent.sessionId === sessionId && isLive(agent))
      this.holds.sweep(
        (sessionId) => liveOf(sessionId) !== undefined,
        // A turn over between two polls is never listed busy: its agent rests, or, under a daemon, its transcript says.
        (sessionId, since) => {
          const agent = liveOf(sessionId)
          return agent !== undefined && (agent.status === 'busy' || agent.resting === true || this.turnOver(sessionId, since))
        },
        listed,
      )
      for (const agent of agents) {
        const tail = this.tails.get(agent.sessionId)
        const home = homeOf.get(agent.account ?? GLOBAL_ACCOUNT)!
        if (tail === undefined) this.tails.set(agent.sessionId, this.options.agentOf(home).tail(home, agent))
        else tail.follow(agent)
      }
      const tracked = new Set([...this.tracked.values()].map(({ agent }) => agent.sessionId))
      const live = new Set(agents.map((agent) => agent.sessionId))
      for (const id of this.tails.keys()) if (!live.has(id) && !tracked.has(id)) this.tails.delete(id)
      const reads = await Promise.allSettled([...this.tails.values()].map((tail) => this.readTail(tail)))
      for (const read of reads) if (read.status === 'rejected') this.options.onError(read.reason)
      this.activity.sweep(live)
      const dated = await Promise.all(agents.map((agent) => this.activity.read(agent, this.tails.get(agent.sessionId)!, Date.now())))
      this.options.onAgents(dated)
      for (const [id, tail] of this.tails) {
        const compactions = tail.summary().compactions
        if (compactions > 0) this.compactions.set(id, compactions)
      }

      for (const home of homes) {
        const remote = this.options.agentOf(home).remote
        this.remoteEnabled.set(home.key, remote === undefined ? null : await remote.enabled(home))
      }
      const branchOf = (agent: AgentEntry) => this.tails.get(agent.sessionId)?.summary().gitBranch ?? null
      const byTask = sessionsByTask(dated, this.options.projectKeys(), branchOf, this.options.chatOf)
      for (const [task, agent] of byTask) {
        const home = homeOf.get(agent.account ?? GLOBAL_ACCOUNT)!
        const { remote, warmMs } = this.options.agentOf(home)
        const live = (await remote?.bridge(home, agent)) ?? null
        const before = this.tracked.get(task)
        const bridge = live ?? before?.bridge ?? null
        if (before !== undefined) this.holds.follow(before.agent.sessionId, agent.sessionId)
        this.tracked.set(task, { agent: withLaunch(agent, before?.agent), runsOn: home.agent, warmMs, present: true, transcript: this.tails.get(agent.sessionId)!, bridge })
      }
      for (const [task, known] of this.tracked) if (!byTask.has(task)) known.present = false

      const views = this.views()
      const changed = new Map<string, number>()
      for (const view of views) {
        if (byTask.has(view.task) && view.contextWindow !== null && this.contextWindows.get(view.sessionId) !== view.contextWindow) {
          this.contextWindows.set(view.sessionId, view.contextWindow)
          changed.set(view.sessionId, view.contextWindow)
        }
        rareEvents.observe(view, this.tails.get(view.sessionId)?.path !== undefined)
        const agent = byTask.get(view.task)
        if (view.lamp === 'waiting' && agent?.backgroundBlock !== undefined) {
          rareEvents.once('46', agent.backgroundBlock.event, view,
            `background-blocked detail=${JSON.stringify(agent.backgroundBlock.detail)}; treating the session as waiting`)
        }
      }
      if (changed.size > 0) {
        this.options.onSessionWindows?.([...changed])
        this.forgetWindows(new Set(views.map((view) => view.sessionId)))
      }
      this.tellViews(views)
    } catch (error) {
      this.options.onError(error)
    }
  }

  /** Whether the transcript, as last read, has a turn begun at `since` or later and already closed. */
  private turnOver(sessionId: string, since: number): boolean {
    const turn = this.tails.get(sessionId)?.summary().turn
    return turn?.ended === true && Date.parse(turn.startedAt) >= since
  }

  private tellViews(views: SessionView[]): void {
    const snapshot = JSON.stringify([views, [...this.compactions]])
    if (snapshot === this.lastSnapshot) return
    this.lastSnapshot = snapshot
    this.options.onChange(views)
  }

  /** Drops the oldest windows past the limit; a session the page still shows keeps its own, or it would be written again every poll (BTN-951). */
  private forgetWindows(shown: Set<string>): void {
    for (const id of this.contextWindows.keys()) {
      if (this.contextWindows.size <= SESSION_WINDOWS_KEPT) return
      if (!shown.has(id)) this.contextWindows.delete(id)
    }
  }

  private async agentsOf(home: AccountHome): Promise<AgentEntry[]> {
    try {
      return await this.options.agentOf(home).sessions(home)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${home.agent} sessions in ${home.key}: ${message}`, { cause: error })
    }
  }
}

/** A Claude job without a process is listed without its launch model and settings: they stay as they were while it ran (EKR-266). */
function withLaunch(agent: AgentEntry, before: AgentEntry | undefined): AgentEntry {
  if (isLive(agent) || before?.sessionId !== agent.sessionId) return agent
  const model = agent.model ?? before.model
  const settings = agent.settings ?? before.settings
  return { ...agent, ...(model !== undefined && { model }), ...(settings !== undefined && { settings }) }
}

function toView(
  task: string,
  { agent, runsOn, present, transcript, bridge }: Tracked,
  remoteOf: { enabled: boolean | null; apiKey: boolean; longToken?: boolean },
  email: string | null,
  now: number,
  windowOf: (model: string | null) => number | null,
  approval: Ask | null,
  anew: boolean,
): SessionView {
  const summary = transcript.summary()
  const model = agent.model ?? summary.model
  const remote = remoteLink({
    bridge,
    transcriptUrl: summary.remoteUrl,
    lost: summary.remoteLost,
    ...remoteOf,
    startedAt: agent.startedAt,
    now,
  })
  // `ask_user` does not wait for its answer: the question is the user's once the turn that asked it is over (BTN-2138).
  const early = (agent.status === 'busy' || anew) && asksThroughTasks(runsOn)
  const ask = present ? (approval ?? (early ? null : summary.ask) ?? agent.ask ?? null) : null
  const rested = lampOf(present ? agent : undefined, summary.apiError?.kind ?? null, now)
  // Asleep until its own alarm, the session waits for nobody (BTN-2462): at work, as one that waits for its command.
  const wake = rested === 'waiting' && ask === null ? wakeOf(agent, summary, now) : null
  const lamp = wake === null ? rested : 'working'
  return {
    task,
    sessionId: agent.sessionId,
    agent: runsOn,
    model: summary.model,
    ...(summary.modelTitle === undefined ? {} : { modelTitle: summary.modelTitle }),
    effort: summary.effort ?? null,
    cwd: agent.cwd,
    branch: summary.gitBranch,
    lamp,
    ...(lamp === 'error' && !isLive(agent) && { ended: true as const }),
    ...(present && agent.cutOff === true && lamp === 'waiting' && summary.apiError === null && { cutOff: true as const }),
    background: backgroundWait(present ? agent : undefined, lamp, summary.lastActivityAt, summary.backgroundCommand ?? null),
    ...(wake !== null && { wake: { at: wake.at } }),
    checkpoint: summary.checkpoint !== null,
    ...((summary.noChanges !== null || summary.pullRequest !== null || summary.changeMachine !== undefined) && { marked: true as const }),
    waitingFor: present && agent.status === 'waiting' ? (agent.waitingFor ?? null) : null,
    startupDialog: present ? (agent.startupDialog ?? null) : null,
    hungSince: present && agent.hungSince !== undefined ? new Date(agent.hungSince).toISOString() : null,
    silentSince: present && agent.silentSince !== undefined ? new Date(agent.silentSince).toISOString() : null,
    asking: ask !== null,
    ask,
    ...((summary.expiredApprovals?.length ?? 0) > 0 && { expiredApprovals: summary.expiredApprovals }),
    ...(summary.unansweredMail != null && { unansweredMail: summary.unansweredMail }),
    ...(summary.secretsHeard !== undefined && { secretsHeard: summary.secretsHeard }),
    apiError: summary.apiError?.text ?? null,
    apiErrorKind: summary.apiError?.kind ?? null,
    ...(summary.apiError?.notice === undefined ? {} : { apiErrorNotice: summary.apiError.notice }),
    startedAt: new Date(agent.startedAt).toISOString(),
    lastActivityAt: summary.lastActivityAt,
    contextTokens: summary.contextTokens,
    contextWindow: summary.contextWindow ?? agent.contextWindow ?? windowOf(model),
    cache: summary.cache,
    ...(summary.toolsBreakCache === true && { toolsBreakCache: true as const }),
    tokens: summary.tokens,
    stage: summary.stage,
    action: summary.action,
    ...(present && summary.turn?.tool != null && { onTool: true }),
    ...(present && summary.turn?.ended === true && { turnEnded: true }),
    feed: summary.feed,
    ...(summary.badgeStatus === undefined ? {} : { badgeStatus: summary.badgeStatus }),
    ...(summary.push != null && { push: summary.push }),
    remoteUrl: remote.url,
    remoteOff: remote.off,
    account: email,
  }
}
