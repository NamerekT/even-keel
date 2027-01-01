import { randomUUID } from 'node:crypto'
import type { AccountHome } from '../account/homes.js'
import type { AccountStatus } from '../account/model.js'
import { runGit } from '../git/run.js'
import type { SessionLimits } from '../limits/model.js'
import { samePath } from '../paths.js'
import type { AgentEntry } from '../sessions/agents.js'
import type { ApprovalDecision } from '../sessions/approvals.js'
import type { MailEvent } from '../sessions/mail.js'
import { hungEntry } from '../sessions/silence.js'
import { type CacheTtl, checkpointOf, type FeedLine, type MachineMark, messageNoteOf, type Stage, TranscriptFold, type TranscriptSummary, TTL_MS, userLine } from '../sessions/transcript.js'
import type { SessionRecord } from '../state.js'
import type { Agent, AgentAdapter, AgentOptions, SessionHandle, SessionMcp, SessionStart } from './contract.js'

/** What a turn of a scripted session sees: its task, its folder, the prompt it got and the main checkout to merge into. */
export interface TurnContext {
  task: string
  sessionId: string
  cwd: string
  prompt: string
  /** The project's main checkout. */
  repo: string
  /** Runs git in the session's folder; throws on a non-zero exit. */
  git(...args: string[]): Promise<string>
  /** Works on until the gate opens: the turn stays mid-turn and `settled` does not wait for it. */
  park(gate: Gate): Promise<void>
  /** Waits `ms` on the service's clock, mid-turn, the way `park` does. */
  pause(ms: number): Promise<void>
  /** The turn is still the session's own: no stop or forget has let it go. */
  live(): boolean
  /** Shows a step of the turn, as a transcript line would: the action, the stage and how full the context is. */
  show(step: TurnStep): void
  /** Asks the service for the chat's mail on `event`, as the `agent-bridge` plugin's mailbox hook does; `null` — none. */
  mail(event: MailEvent): Promise<string | null>
  /** Asks for the project's standards, rules switches and guards, as the `agent-bridge` plugin's `gates.mjs` does; `null` — not 200. */
  gates(): Promise<{ standards: unknown[]; rules: Record<string, unknown>[]; git?: false; ownAddress?: true; refuse?: string[] } | null>
  /**
   * Waits to have the call approved, as the `agent-bridge` plugin's permission hook does while the CLI shows its dialog:
   * the session is `waiting` and the hook asks the service every second until it decides.
   */
  permission(tool: string, input: Record<string, unknown>): Promise<ApprovalDecision>
  /**
   * Reports the check before the merge passed on the folder's `HEAD`, with the commands the service gives, as the
   * `agent-bridge` plugin's merge hook does once they pass (EKR-103); the hook's own run is `merges.test.mjs`'s.
   */
  reportCheck(): Promise<void>
  /** Starts a background command that outlives the turn: the turn ends in `shell`, its process alive until a stop. */
  background(): void
  /** The turn's requests wrote a prompt cache of `ttl`: its window runs from the turn's end, as the last request's would. */
  cache(ttl: CacheTtl): void
  /** Reports the account's windows mid-turn, as a Claude SDK session's `rate_limit_event` does (`AgentOptions.onLimits`). */
  limits(reported: SessionLimits): void
  /** Calls a tool of the session's gateway server `server`, as the CLI does over HTTP; the text of its answer, thrown when an error. */
  tool(server: string, name: string, args: Record<string, unknown>): Promise<string>
}

/** One step a turn shows: a tool call (`tool` names it) or the model's text, and where the work is. */
export interface TurnStep {
  text: string
  tool?: string
  stage?: Stage
  /** The context's tokens after the step. */
  context?: number
  /** The step changed a file of the project (`TranscriptSummary.edited`). */
  edited?: true
}

/** How a turn ends, as a session's transcript would show it. */
export type TurnEnd =
  | { say: string }
  | { checkpoint: string }
  | { noChanges: string }
  | { changeMachine: MachineMark }
  /** The answer of a project without git, ended with the last line `TASK DONE` (BTN-883). */
  | { done: string }
  /** PR mode's mark: the path of the pull request's note in the session's folder. */
  | { pullRequest: string }
  /**
   * A question with its options; none — Yes and No. `also` — more questions of the same ask, with the same options.
   * `turnOver` — asked through the tasks server's `ask_user`: the turn has ended and only the transcript holds it.
   */
  | { ask: string; options?: string[]; also?: string[]; turnOver?: true }
  | { limit: string }
  /** The API refuses for spent credit (`billing_error`): an account signed in by a key waits for money, not for a reset. */
  | { credit: string }
  /** The API refuses before the model's first answer (a bad key): only the error reaches the transcript. */
  | { fail: string }
  /** The process dies mid-turn. */
  | { crash: true }

export type Turn = (turn: TurnContext) => Promise<TurnEnd>

/** A launch or a resume of a task's session, with the prompt it went with. */
export interface Call {
  kind: 'launch' | 'resume' | 'stop'
  task: string
  sessionId: string
  cwd: string
  prompt: string
  /** The account's agent and the model the service asked for; `null` — the agent's configured default. */
  provider: string
  /** The account folder it ran on. */
  account: string
  model: string | null
  /** The effort the service asked for; absent — none was passed. */
  effort?: string
  /** A launch's plugin packages, as the page names them; absent — none were passed. */
  plugins?: string[]
}

/** A session as the script keeps it: what its listing and transcript show. */
export interface ScriptedSession {
  entry: AgentEntry
  summary: TranscriptSummary
  /** Every line of its transcript; the summary's feed is the last of them. */
  lines: FeedLine[]
  /** How many turns it has begun. */
  plays: number
  /** The prompt of its last turn. */
  prompt: string
  /** Turns of this session still running: a stop lets theirs go unsaid. */
  turn: number
  /** When the running turn last wrote to its transcript: its start. */
  wroteAt: number
  /** The gateway's servers of its last start. */
  mcp: SessionMcp[]
  /** The account folder it was launched in; absent — any folder of its account's key (the demo's seeded sessions). */
  folder?: string
}

/**
 * The session is the folder's, as a CLI's transcript is: the e2e hub and its machine elsewhere share one scripted agent
 * and name their account folders alike, and a key alone would show a machine's session in the hub's own folders.
 */
const ranIn = (session: ScriptedSession, home: AccountHome): boolean =>
  session.entry.account === home.key && (session.folder === undefined || samePath(session.folder, home.dir))

export const SCRIPT_PID = 4242
const FEED_SIZE = 30
/** The lines a record keeps, as `readSessionRecord`'s fold does. */
const RECORD_FEED = 5_000
/** Captured before a scenario fakes the timers: `settled` polls in real time. */
const realTimeout = globalThis.setTimeout

/** What a parked turn waits for; the scenario opens it. */
export class Gate {
  readonly passed: Promise<void>
  open!: () => void

  constructor() {
    this.passed = new Promise((resolve) => (this.open = resolve))
  }
}

/**
 * A provider-neutral agent whose sessions play a script: each launch or resume of a task's session runs the task's
 * next turn. The turns do real git in the folder the chain gave; what the session ends with is put into its summary
 * the way an adapter's transcript reading would. The e2e tests drive it (`src/e2e/agent.fixture.ts`) and the demo plays
 * its scenario on it (`src/demo/agent.ts`).
 */
export class ScriptedAgent implements Agent {
  readonly mode = 'script'
  readonly calls: Call[] = []
  protected readonly known = new Map<string, ScriptedSession>()
  private readonly scripts = new Map<string, Turn[]>()
  private readonly running = new Set<Promise<void>>()
  private parked = 0
  private onLimits: AgentOptions['onLimits']

  constructor(
    /** The project checkout of a session's folder. */
    private readonly repo: (cwd: string) => string,
    /** Where the hooks of a session in the folder ask: the service's page, or a machine's receiver; none — a turn asks for no mail. */
    private readonly address?: (cwd: string) => { host: string; port: number },
    private readonly title = 'Script',
  ) {}

  /** The turn of a session whose task has no script left, as a renewed chat under an id the test cannot know ahead. */
  unscripted?: (task: string) => Turn | undefined

  /** The turns the task's sessions play, in order, across launches and resumes. */
  script(task: string, ...turns: Turn[]): void {
    this.scripts.set(task, [...(this.scripts.get(task) ?? []), ...turns])
  }

  /** The adapter to register in `AGENTS`. */
  adapter(): AgentAdapter {
    return {
      title: this.title,
      checked: '1.0.0',
      latest: async () => '1.0.0',
      setup: (options) => {
        this.setUp(options)
        return this
      },
    }
  }

  protected setUp(options: AgentOptions): void {
    this.onLimits = options.onLimits
  }

  /** Waits for every turn under way but the parked ones. */
  async settled(): Promise<void> {
    while (this.running.size > this.parked) await new Promise((resolve) => realTimeout(resolve, 5))
  }

  /** The sessions of a task, oldest first. */
  sessionsOf(task: string): AgentEntry[] {
    return [...this.known.values()].filter((session) => session.entry.name === task).map((session) => session.entry)
  }

  env(): NodeJS.ProcessEnv {
    return {}
  }

  async launch(home: AccountHome, start: SessionStart): Promise<string> {
    const sessionId = randomUUID()
    const summary = new TranscriptFold().summary()
    const entry: AgentEntry = { id: sessionId, cwd: start.cwd, kind: 'script', startedAt: Date.now(), sessionId, name: start.name, account: home.key }
    this.known.set(sessionId, { entry, summary: { ...summary, workdir: start.cwd }, lines: [], plays: 0, prompt: start.prompt, turn: 0, wroteAt: Date.now(), mcp: start.mcp ?? [], folder: home.dir })
    this.calls.push({ kind: 'launch', task: start.name, sessionId, cwd: start.cwd, prompt: start.prompt, provider: home.agent, account: home.key, model: start.model, ...(start.effort !== undefined && { effort: start.effort }), ...(start.plugins !== undefined && { plugins: start.plugins.map((each) => each.package) }) })
    this.play(sessionId, start.prompt)
    return sessionId
  }

  async resume(home: AccountHome, session: SessionHandle, start: SessionStart): Promise<string> {
    const known = this.known.get(session.sessionId)
    if (known === undefined) throw new Error(`script: no session ${session.sessionId}`)
    known.mcp = start.mcp ?? []
    this.calls.push({ kind: 'resume', task: start.name, sessionId: session.sessionId, cwd: start.cwd, prompt: start.prompt, provider: home.agent, account: home.key, model: start.model, ...(start.effort !== undefined && { effort: start.effort }) })
    this.goOn(known, start.prompt)
    return session.sessionId
  }

  /** The session's next turn with `prompt`, by a resume or typed into the live session. */
  protected goOn(known: ScriptedSession, prompt: string): void {
    // The prompt goes into the transcript as a CLI writes it: an answer to the pending question, or the user's own words
    // (EKR-116). The question outlives the stop that passes the answer on in the summary, as in a transcript's fold.
    const line = userLine(new Date().toISOString(), prompt, known.summary.ask, true)
    if (line !== null) {
      known.lines.push(line)
      known.summary = { ...known.summary, feed: known.lines.slice(-FEED_SIZE) }
    }
    this.play(known.entry.sessionId, prompt)
  }

  async stop(home: AccountHome, session: SessionHandle): Promise<void> {
    const known = this.known.get(session.sessionId)
    if (known === undefined) return
    known.turn++
    this.calls.push({ kind: 'stop', task: known.entry.name ?? '', sessionId: session.sessionId, cwd: known.entry.cwd, prompt: '', provider: home.agent, account: home.key, model: null })
    const { pid: _, resting: __, status: ___, ask: ____, ...rest } = known.entry
    known.entry = { ...rest, state: 'stopped' }
    this.changed()
  }

  async sessions(home: AccountHome): Promise<AgentEntry[]> {
    return this.listed(home)
  }

  protected listed(home: AccountHome): AgentEntry[] {
    // A busy turn carries the time of its last write, as the adapters' transcript reading gives it (`TurnActivity`).
    return [...this.known.values()].filter((session) => ranIn(session, home)).map((session) => hungEntry({ ...session.entry }, session.wroteAt, Date.now()))
  }

  tail(_home: AccountHome, agent: AgentEntry) {
    const session = () => this.known.get(agent.sessionId)
    return {
      path: undefined,
      follow: () => {},
      read: async () => {},
      summary: () => session()?.summary ?? new TranscriptFold().summary(),
    }
  }

  /** The session's record from what the script keeps of it, as an adapter's would be read from its transcript (EKR-114). */
  async record(home: AccountHome, sessionId: string): Promise<Omit<SessionRecord, 'agent'> | undefined> {
    const session = this.known.get(sessionId)
    if (session === undefined || !ranIn(session, home)) return undefined
    const { summary } = session
    return {
      sessionId,
      startedAt: new Date(session.entry.startedAt).toISOString(),
      lastActivityAt: summary.lastActivityAt,
      model: summary.model,
      effort: summary.effort ?? null,
      contextTokens: summary.contextTokens,
      contextWindow: summary.contextWindow,
      tokens: summary.tokens,
      stage: summary.stage,
      feed: session.lines.slice(-RECORD_FEED),
      workdir: summary.workdir,
      branch: summary.gitBranch,
      apiError: summary.apiError?.text ?? null,
      account: null,
    }
  }

  async feed(_home: AccountHome, _sessionId: string, _after: number): Promise<{ lines: FeedLine[]; turn: TranscriptSummary['turn'] } | undefined> {
    return undefined
  }

  async transcripts(home: AccountHome): Promise<string[]> {
    return this.listed(home).map((entry) => entry.sessionId)
  }

  async authStatus(home: AccountHome): Promise<AccountStatus> {
    return { loggedIn: true, authMethod: 'claude.ai', email: `${home.key}@example.com`, orgName: null, subscriptionType: 'max' }
  }

  login(): never {
    throw new Error('script: no sign-in')
  }

  async logout(): Promise<void> {}

  /** The turn the session plays next; `undefined` — the script has none left. */
  protected nextTurn(session: ScriptedSession): Turn | undefined {
    return this.scripts.get(session.entry.name!)?.shift() ?? this.unscripted?.(session.entry.name!)
  }

  /** A session's listing or transcript changed. */
  protected changed(): void {}

  /** Plays the session's last turn again, as a session the service found mid-turn after its restart goes on. */
  protected replay(sessionId: string): void {
    const session = this.known.get(sessionId)!
    session.plays--
    this.play(sessionId, session.prompt)
  }

  private play(sessionId: string, prompt: string): void {
    const session = this.known.get(sessionId)!
    const task = session.entry.name!
    const turn = this.nextTurn(session)
    if (turn === undefined) throw new Error(`script: ${task} has no turn left`)
    session.plays++
    session.prompt = prompt
    const id = ++session.turn
    session.wroteAt = Date.now()
    let background = false
    let cache: CacheTtl | null = null
    const at = () => new Date().toISOString()
    session.entry = { ...session.entry, pid: SCRIPT_PID, status: 'busy', state: 'working', resting: false }
    delete session.entry.ask
    delete session.entry.cutOff
    session.summary = { ...session.summary, apiError: null, checkpoint: null, noChanges: null, pullRequest: null, ask: null, asking: false, lastActivityAt: at(), turn: { startedAt: at(), tool: null } }
    delete session.summary.changeMachine
    this.changed()
    const cwd = session.entry.cwd
    const waiting = async (until: Promise<unknown>) => {
      this.parked++
      try {
        await until
      } finally {
        this.parked--
      }
    }
    const context: TurnContext = {
      task,
      sessionId,
      cwd,
      prompt,
      repo: this.repo(cwd),
      git: async (...args) => {
        const result = await runGit(cwd, args)
        if (result.code !== 0) throw new Error(`script: git ${args.join(' ')} in ${cwd}: ${result.out}`)
        return result.out
      },
      park: (gate) => waiting(gate.passed),
      pause: (ms) => waiting(new Promise((resolve) => setTimeout(resolve, ms))),
      live: () => session.turn === id && this.known.get(sessionId) === session,
      show: (step) => {
        if (session.turn !== id) return
        this.writeLine(session, { at: at(), kind: step.tool === undefined ? 'text' : 'tool', text: step.text, ...(step.tool === undefined ? {} : { name: step.tool }) }, step)
      },
      mail: async (event) => {
        if (this.address === undefined) throw new Error('script: no address for the mail')
        const { host, port } = this.address(cwd)
        const response = await fetch(`http://${host}:${port}/api/sessions/${sessionId}/mail`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ event }),
        })
        if (!response.ok) throw new Error(`script: mail on ${event}: ${response.status}`)
        return ((await response.json()) as { message: string | null }).message
      },
      gates: async () => {
        if (this.address === undefined) throw new Error('script: no address for the standards')
        const { host, port } = this.address(cwd)
        const response = await fetch(`http://${host}:${port}/api/sessions/${sessionId}/standards`)
        return response.ok ? ((await response.json()) as { standards: unknown[]; rules: Record<string, unknown>[]; git?: false; ownAddress?: true; refuse?: string[] }) : null
      },
      permission: async (tool, input) => {
        if (this.address === undefined) throw new Error('script: no address for the permission hook')
        const { host, port } = this.address(cwd)
        const since = Date.now()
        const ask = async (): Promise<ApprovalDecision | null> => {
          const response = await fetch(`http://${host}:${port}/api/sessions/${sessionId}/permission`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ tool, input, since }),
          })
          if (!response.ok) throw new Error(`script: permission for ${tool}: ${response.status}`)
          return ((await response.json()) as { decision: ApprovalDecision | null }).decision
        }
        session.entry = { ...session.entry, status: 'waiting', state: 'blocked' }
        this.changed()
        try {
          for (;;) {
            const decision = await ask()
            if (decision !== null) return decision
            await waiting(new Promise((resolve) => setTimeout(resolve, 1000)))
          }
        } finally {
          if (session.turn === id) session.entry = { ...session.entry, status: 'busy', state: 'working' }
          this.changed()
        }
      },
      reportCheck: async () => {
        if (this.address === undefined) throw new Error('script: no address for the check report')
        const { host, port } = this.address(cwd)
        const url = `http://${host}:${port}/api/sessions/${sessionId}/check`
        const asked = await fetch(url)
        if (!asked.ok) throw new Error(`script: check asked: ${asked.status}`)
        const { commands } = (await asked.json()) as { commands: string[] }
        const tree = (await runGit(cwd, ['rev-parse', 'HEAD^{tree}'])).out.trim()
        const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tree, commands }) })
        if (!response.ok) throw new Error(`script: check report: ${response.status}`)
      },
      background: () => void (background = true),
      cache: (ttl) => void (cache = ttl),
      limits: (reported) => this.onLimits?.(session.entry.account!, reported),
      tool: async (server, name, args) => {
        const url = session.mcp.find((each) => each.name === server)?.url
        if (url === undefined) throw new Error(`script: the session has no server ${server}`)
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        })
        if (!response.ok) throw new Error(`script: ${server}/${name}: ${response.status}`)
        // A call the gateway held comes as an event stream (`HeldAnswer`): its one message is the last `data:` line.
        const body = await response.text()
        const events = response.headers.get('content-type')?.startsWith('text/event-stream') === true
        const reply = events ? body.slice(body.lastIndexOf('data: ') + 'data: '.length) : body
        const { result } = JSON.parse(reply) as { result: { content: { text: string }[]; isError?: boolean } }
        const text = result.content.map((each) => each.text).join('\n')
        if (result.isError === true) throw new Error(`script: ${server}/${name} refused: ${text}`)
        return text
      },
    }
    const running = turn(context)
      .catch((error: unknown): TurnEnd => {
        console.error(`script: ${task}: ${error instanceof Error ? error.message : String(error)}`)
        return { crash: true }
      })
      .then((end) => {
        if (session.turn !== id) return
        const endedAt = at()
        this.end(session, end, endedAt)
        if (cache !== null) session.summary = { ...session.summary, cache: { ttl: cache, until: new Date(Date.parse(endedAt) + TTL_MS[cache]).toISOString() } }
        if (background && session.entry.resting === true) session.entry = { ...session.entry, pid: SCRIPT_PID, status: 'shell', resting: false }
        this.changed()
      })
      .finally(() => this.running.delete(running))
    this.running.add(running)
  }

  /** A line of the transcript, with what a step says about the stage and the context. */
  private writeLine(session: ScriptedSession, line: FeedLine, step: Partial<TurnStep> = {}): void {
    session.lines.push(line)
    session.wroteAt = Date.now()
    const tool = line.kind === 'tool' ? line : null
    session.summary = {
      ...session.summary,
      feed: session.lines.slice(-FEED_SIZE),
      action: line,
      stage: step.stage ?? session.summary.stage,
      contextTokens: step.context ?? session.summary.contextTokens,
      ...(step.edited && { edited: true as const }),
      lastActivityAt: line.at,
      turn: session.summary.turn === null ? null : { ...session.summary.turn, tool: tool === null ? null : tool.text },
    }
    this.changed()
  }

  private end(session: ScriptedSession, end: TurnEnd, at: string): void {
    const { pid: _, ...rest } = session.entry
    const resting: AgentEntry = { ...rest, resting: true, status: 'idle', state: 'done' }
    const said = (text: string) => {
      this.writeLine(session, { at, kind: 'text', text })
      return { ...session.summary, lastMessage: text, lastReplyAt: at, lastActivityAt: at }
    }
    if ('crash' in end) {
      const { resting: __, status: ___, ...gone } = rest
      session.entry = { ...gone, state: 'failed' }
    } else if ('ask' in end) {
      const options = (end.options ?? ['Yes', 'No']).map((label) => ({ label, description: '' }))
      const questions = [end.ask, ...(end.also ?? [])].map((question) => ({ question, header: 'Question', multiSelect: false, options }))
      const ask = { id: `ask-${randomUUID()}`, questions }
      session.entry = end.turnOver === true ? resting : { ...session.entry, status: 'waiting', state: 'blocked', ask }
      session.summary = { ...said(end.ask), ask, asking: true }
    } else if ('limit' in end) {
      session.entry = resting
      session.summary = { ...said(end.limit), apiError: { kind: 'limit', text: end.limit, at } }
    } else if ('credit' in end) {
      session.entry = resting
      session.summary = { ...said(end.credit), apiError: { kind: 'credit', text: end.credit, at } }
    } else if ('fail' in end) {
      session.entry = resting
      session.lines.push({ at, kind: 'error', text: end.fail })
      const feed = [...session.summary.feed, { at, kind: 'error' as const, text: end.fail }]
      session.summary = { ...session.summary, feed, lastActivityAt: at, apiError: { kind: 'error', text: end.fail, at } }
    } else if ('checkpoint' in end) {
      session.entry = resting
      session.summary = { ...said(`CHECKPOINT: ${end.checkpoint}`), checkpoint: end.checkpoint }
    } else if ('noChanges' in end) {
      session.entry = resting
      session.summary = { ...said(`NO CHANGES: ${end.noChanges}`), noChanges: end.noChanges }
    } else if ('changeMachine' in end) {
      session.entry = resting
      session.summary = { ...said(`CHANGE MACHINE: ${end.changeMachine.to} — ${end.changeMachine.why}`), changeMachine: end.changeMachine }
    } else if ('done' in end) {
      // A bare `TASK DONE` gives an empty reason, as `noChangesOf` reads it from a real transcript.
      session.entry = resting
      session.summary = { ...said(`${end.done}\n\nTASK DONE`), noChanges: '' }
    } else if ('pullRequest' in end) {
      session.entry = resting
      session.summary = { ...said(`PULL REQUEST: ${end.pullRequest}`), pullRequest: end.pullRequest }
    } else {
      session.entry = resting
      // A text may be a handoff note with its mark (BTN-2124), read as a real transcript's fold reads it.
      const note = messageNoteOf(end.say)
      session.summary = { ...said(end.say), checkpoint: checkpointOf(end.say), ...(note === null ? {} : { note }) }
    }
  }
}
