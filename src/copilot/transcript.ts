import { AskCalls, isAskCall } from '../sessions/ask-call.js'
import { ttlWithin } from '../sessions/cache.js'
import { describeTool, diffSize, flatten, lineCount, type EditSize } from '../sessions/entry.js'
import { mailIn, type DeliveredMail } from '../sessions/mail.js'
import { ProjectChanges } from '../sessions/project-changes.js'
import { tookOf } from '../sessions/took.js'
import { callEnd } from '../sessions/checks.js'
import { isTransientError } from '../sessions/transient.js'
import { refusedStatus } from '../sessions/refused-status.js'
import { secretLineOf } from '../secret-requests/outcome.js'
import {
  callFacts,
  changeMachineOf,
  checkpointOf,
  messageNoteOf,
  failureText,
  feedText,
  MESSAGE_LIMIT,
  noChangesOf,
  pullRequestOf,
  stageOfCommand,
  userLine,
  type ApiErrorKind,
  type CacheWindow,
  type FeedLine,
  type MachineMark,
  type Stage,
  type SubagentFeed,
  type TokenTotals,
  type TranscriptSummary,
} from '../sessions/transcript.js'
import { RunningShells } from './running-shells.js'
import { copilotOffText } from './errors.js'
import { notice } from '../notice/notice.js'

/**
 * A Copilot session's transcript: `session-state/<id>/events.jsonl` of the account folder (Copilot CLI 1.0.98), a line
 * per event `{ type, data, id, timestamp, parentId }`, a resume appending to the same file. A user request
 * (`user.message`) takes several model turns (`assistant.turn_start`/`turn_end`), each with its `session.usage_record`
 * and `assistant.message`, whose `toolRequests` run as `tool.execution_start`/`complete`. An event of a subagent
 * carries `agentId`: only its tokens count (`docs/sessions/copilot.md`).
 */
const FEED_SIZE = 30
const TEXT_LIMIT = 500
const SHELL = 'Shell'
const LIMIT_TEXT = /rate limit|quota|premium request|too many requests/i
const CREDIT_TEXT = /billing|ai credits|budget/i
const STAGE_RANK: Record<Stage, number> = { task: 0, recon: 1, edit: 2, test: 3, commit: 4, merge: 5 }
/** `session.error`'s `errorType`: a rate limit and a spent quota wait for their reset, `billing_not_configured` does not. */
const ERROR_KINDS: Record<string, ApiErrorKind> = { rate_limit: 'limit', quota: 'limit' }

/** Copilot's own tools as Claude Code names them, with the input keys the feed reads. */
const TOOLS: Record<string, { name: string; keys: Record<string, string> }> = {
  powershell: { name: SHELL, keys: {} },
  bash: { name: SHELL, keys: {} },
  view: { name: 'Read', keys: { path: 'file_path' } },
  edit: { name: 'Edit', keys: { path: 'file_path', old_str: 'old_string', new_str: 'new_string' } },
  create: { name: 'Write', keys: { path: 'file_path', file_text: 'content' } },
  glob: { name: 'Glob', keys: {} },
  grep: { name: 'Grep', keys: {} },
  rg: { name: 'Grep', keys: {} },
  web_fetch: { name: 'WebFetch', keys: {} },
  skill: { name: 'Skill', keys: {} },
  task: { name: 'Task', keys: {} },
}
/** Copilot's own tools whose names hold a dash; any other name with one is `<server>-<tool>` of an MCP server. */
const OWN_TOOLS = new Set([...Object.keys(TOOLS), 'apply_patch', 'read_powershell', 'write_powershell', 'stop_powershell', 'list_powershell', 'read_bash', 'write_bash', 'stop_bash', 'list_bash'])
const EDITS = new Set(['edit', 'create', 'apply_patch'])

type Json = Record<string, unknown>

/**
 * `whole` keeps texts and prompts as written and adds the call facts and the failed lines to the feed. `mail` — the
 * chat's messages hooks delivered, fed at their time unless the transcript holds them.
 */
export function foldEvents(text: string, feedSize = FEED_SIZE, whole = false, mail: DeliveredMail[] = [], extras: CopilotExtras = {}): TranscriptSummary {
  const fold = new CopilotFold(feedSize, whole, mail, extras)
  for (const line of text.split('\n')) fold.push(line)
  fold.deliver(Infinity)
  return fold.summary()
}

/**
 * `feed` of a fold given no mail with `mail`'s messages put in where `CopilotFold.deliver` puts them: each before the
 * first line of a later time, the ones after every line at the end. `seen` — the ids the transcript itself holds, which
 * stay where the transcript has them, so a message it shows after its delivery is fed at the transcript's time.
 */
export function withMail(feed: FeedLine[], seen: ReadonlySet<number>, mail: DeliveredMail[], whole = true): FeedLine[] {
  if (mail.length === 0) return feed
  const fed = new Set(seen)
  const pending = [...mail].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const merged: FeedLine[] = []
  const feedUntil = (until: number) => {
    while (pending.length > 0 && Date.parse(pending[0]!.at) < until) {
      const { id, at, prompt } = pending.shift()!
      if (fed.has(id)) continue
      fed.add(id)
      const line = userLine(at, prompt, null, whole)
      if (line !== null) merged.push(line)
    }
  }
  for (const line of feed) {
    feedUntil(Date.parse(line.at))
    merged.push(line)
  }
  feedUntil(Infinity)
  return merged
}

/** The logbook's read (BTN-1879): `results` puts each call's output on its tool line; `agent` folds that subagent's events alone. */
export interface CopilotExtras {
  results?: boolean
  agent?: string
}

/**
 * The subagents of a session, each folded alone (BTN-1879): `subagent.started` names its `agentId`, its kind, what it was
 * asked and the call that started it; every event of its own carries the `agentId`.
 */
export function foldSubagents(text: string, results = false): SubagentFeed[] {
  const found: SubagentFeed[] = []
  for (const line of text.split('\n')) {
    const agent = startedAgent(line)
    if (agent !== undefined && !found.some((each) => each.id === agent.id)) found.push(agent)
  }
  return found.map((agent) => ({ ...agent, lines: foldEvents(text, Infinity, true, [], { results, agent: agent.id }).feed }))
}

/** The subagent a `subagent.started` line names, without lines yet; `undefined` — another line. */
export function startedAgent(text: string): SubagentFeed | undefined {
  const event = parse(text)
  if (event?.type !== 'subagent.started' || typeof event.agentId !== 'string') return undefined
  const data = record(event.data) ?? {}
  const type = typeof data.agentType === 'string' ? data.agentType : typeof data.agentName === 'string' ? data.agentName : undefined
  return {
    id: event.agentId,
    ...(type === undefined ? {} : { type }),
    ...(typeof data.agentDescription === 'string' && data.agentDescription !== '' ? { description: data.agentDescription } : {}),
    ...(typeof data.toolCallId === 'string' ? { call: data.toolCallId } : {}),
    lines: [],
  }
}

export class CopilotFold {
  private feed: FeedLine[] = []
  private action: FeedLine | null = null
  private stage: Stage | null = null
  private contextTokens = 0
  private contextWindow: number | null = null
  private cache: CacheWindow | null = null
  private toolsBreakCache = false
  private tokens: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  private apiError: TranscriptSummary['apiError'] = null
  private lastMessage: string | null = null
  private checkpoint: string | null = null
  private note: string | null = null
  private pullRequest: string | null = null
  private noChanges: string | null = null
  private changeMachine: MachineMark | null = null
  private firstActivityAt: string | null = null
  private lastActivityAt: string | null = null
  private lastReplyAt: string | null = null
  private workdir: string | null = null
  private branch: string | null = null
  private model: string | null = null
  private turnStartedAt: string | null = null
  /** The calls started and not completed, by id, with their feed text. */
  private readonly running = new Map<string, string>()
  private readonly mailSeen = new Set<number>()
  private readonly asks = new AskCalls()
  /** The calls of the tasks server's `ask_user` not completed yet, by call id: the question opens once one went through. */
  private readonly askCalls = new Map<string, { name: string; input: Json; line: FeedLine }>()
  private readonly changes = new ProjectChanges()
  /** The delivered messages not fed yet, oldest first. */
  private readonly mail: DeliveredMail[]
  /** The tool lines of a whole feed waiting for their call's completion, by call id: its time, and its output with `extras.results`. */
  private readonly callLines = new Map<string, FeedLine>()
  /** When the runs of a whole feed's calls began, by call id: a line's own time is the model's request. */
  private readonly runStarts = new Map<string, string>()
  /** The shell commands of a whole feed that run. */
  private readonly shells = new RunningShells()

  constructor(
    private readonly feedSize = FEED_SIZE,
    private readonly whole = false,
    mail: DeliveredMail[] = [],
    private readonly extras: CopilotExtras = {},
  ) {
    this.mail = [...mail].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  }

  push(text: string): void {
    const event = parse(text)
    if (event === undefined || typeof event.type !== 'string' || typeof event.timestamp !== 'string') return
    const data = record(event.data) ?? {}
    const at = event.timestamp
    this.deliver(Date.parse(at))
    if (event.type === 'session.usage_record') this.pushUsage(data, event.agentId === undefined, at)
    if (event.agentId !== this.extras.agent) return
    switch (event.type) {
      case 'session.start':
      case 'session.resume':
        this.shells.lost()
        this.pushContext(record(data.context))
        return
      case 'session.shutdown':
        this.shells.lost()
        return
      case 'system.notification':
        this.shells.noticed(record(data.kind), at)
        return
      case 'session.auto_mode_resolved':
        if (typeof data.chosenModel === 'string') this.model = data.chosenModel
        return
      case 'session.tool_baseline':
        this.toolsBreakCache = breaksCache(data.tools)
        return
      case 'user.message':
        this.touch(at)
        this.pushPrompt(at, typeof data.content === 'string' ? data.content : '')
        return
      case 'assistant.message':
        this.touch(at)
        this.pushMessage(at, data)
        return
      case 'tool.execution_start':
        if (this.whole && typeof data.toolCallId === 'string') this.runStarts.set(data.toolCallId, at)
        return
      case 'tool.execution_complete':
        this.touch(at)
        this.pushResult(at, data)
        return
      case 'session.error':
        this.touch(at)
        this.pushError(at, data)
        return
      case 'abort':
        this.endCalls()
        return
      case 'hook.end': {
        // Written on `postToolUse`; on `preToolUse` (1.0.105) the end holds no output and `mail` stands in.
        const context = record(data.output)?.additionalContext
        if (typeof context === 'string') this.pushMail(at, context)
        return
      }
    }
  }

  /** Feeds the delivered messages taken before `until`, in milliseconds, that the transcript has not shown. */
  deliver(until: number): void {
    while (this.mail.length > 0 && Date.parse(this.mail[0]!.at) < until) {
      const { id, at, prompt } = this.mail.shift()!
      this.feedMail(at, id, prompt)
    }
  }

  /** The ids of the chat's messages fed so far, the transcript's and the delivered ones. */
  mailIds(): Set<number> {
    return new Set(this.mailSeen)
  }

  summary(): TranscriptSummary {
    return {
      contextTokens: this.contextTokens,
      contextWindow: this.contextWindow,
      compactions: 0,
      cache: this.cache,
      ...(this.toolsBreakCache && { toolsBreakCache: true as const }),
      tokens: { ...this.tokens },
      turn: this.turnStartedAt === null ? null : { startedAt: this.turnStartedAt, tool: [...this.running.values()].at(-1) ?? null },
      action: this.action,
      stage: this.stage,
      feed: [...this.feed],
      remoteUrl: null,
      remoteLost: false,
      // The question is out: a turn cut off after it has nothing left to do but wait for the answer.
      apiError: this.asks.open === null ? this.apiError : null,
      lastMessage: this.lastMessage,
      checkpoint: this.checkpoint,
      ...(this.note !== null && { note: this.note }),
      pullRequest: this.pullRequest,
      noChanges: this.noChanges,
      ...(this.changeMachine !== null && { changeMachine: this.changeMachine }),
      asking: this.asks.open !== null,
      ask: this.asks.open,
      firstActivityAt: this.firstActivityAt,
      lastActivityAt: this.lastActivityAt,
      lastReplyAt: this.lastReplyAt,
      gitBranch: this.branch,
      workdir: this.workdir,
      ...(this.changes.edited && { edited: true as const }),
      model: this.model,
      ...(this.whole && { commands: this.shells.list() }),
    }
  }

  private pushContext(context: Json | undefined): void {
    if (typeof context?.cwd === 'string') this.workdir = context.cwd
    this.changes.at(context?.cwd)
    if (typeof context?.branch === 'string' && context.branch !== '') this.branch = context.branch
  }

  /**
   * A model call's tokens: `inputTokens` is the whole prompt, the cache read and write included, so it is the context;
   * `outputTokens` holds the reasoning. A subagent's calls count in the totals only. `cacheExpiresAt` is the cache's
   * end counted from the call's start, `duration` before the record; a call without it leaves the cache unknown.
   */
  private pushUsage(data: Json, own: boolean, at: string): void {
    const usage = record(data.usage)
    if (usage === undefined) return
    const prompt = count(usage.inputTokens)
    const read = count(usage.cacheReadTokens)
    const write = count(usage.cacheWriteTokens)
    this.tokens = {
      input: this.tokens.input + Math.max(0, prompt - read - write),
      output: this.tokens.output + count(usage.outputTokens),
      cacheRead: this.tokens.cacheRead + read,
      cacheWrite: this.tokens.cacheWrite + write,
    }
    if (!own) return
    const until = typeof usage.cacheExpiresAt === 'string' ? Date.parse(usage.cacheExpiresAt) : NaN
    this.cache = Number.isNaN(until) ? null : { ttl: ttlWithin(until - Date.parse(at) + count(usage.duration)), until: new Date(until).toISOString() }
    if (prompt > 0) this.contextTokens = prompt
    if (count(usage.maxPromptTokens) > 0) this.contextWindow = count(usage.maxPromptTokens)
    if (typeof usage.model === 'string' && usage.model !== '') this.model = usage.model
  }

  private pushPrompt(at: string, text: string): void {
    if (this.pushMail(at, text)) return
    this.turnStartedAt = at
    this.endCalls()
    this.checkpoint = null
    this.pullRequest = null
    this.noChanges = null
    this.changeMachine = null
    this.apiError = null
    this.askCalls.clear()
    const line = userLine(at, text, this.asks.take(), this.whole)
    if (line !== null) this.addFeed(line)
  }

  /** The turn is over for the calls not completed: none is open, no secret request of theirs awaits an answer. */
  private endCalls(): void {
    this.running.clear()
    this.shells.cutOff()
    for (const line of this.callLines.values()) delete line.secret
  }

  private pushMessage(at: string, data: Json): void {
    if (typeof data.model === 'string' && data.model !== '') this.model = data.model
    const content = typeof data.content === 'string' ? data.content : ''
    const calls = Array.isArray(data.toolRequests) ? data.toolRequests.map(record).filter((call): call is Json => call !== undefined) : []
    if (content.trim() !== '') this.pushText(at, content)
    for (const call of calls) this.pushCall(at, call)
  }

  private pushText(at: string, content: string): void {
    this.lastReplyAt = at
    if (this.pushMail(at, content)) return
    const text = feedText(content, this.whole)
    if (text === '') return
    this.apiError = null
    this.addAction({ at, kind: 'text', text })
    this.lastMessage = content.trim().slice(0, MESSAGE_LIMIT)
    this.checkpoint = checkpointOf(content)
    this.note = messageNoteOf(content) ?? this.note
    this.pullRequest = pullRequestOf(content)
    this.noChanges = noChangesOf(content)
    this.changeMachine = changeMachineOf(content)
  }

  private pushCall(at: string, call: Json): void {
    const tool = typeof call.name === 'string' ? call.name : ''
    if (tool === '') return
    this.lastReplyAt = at
    this.apiError = null
    this.checkpoint = null
    this.note = null
    this.pullRequest = null
    this.noChanges = null
    this.changeMachine = null
    const id = typeof call.toolCallId === 'string' ? call.toolCallId : undefined
    if (id !== undefined) this.changes.called(id, tool, call.arguments, this.workdir ?? undefined)
    const lines = tool === 'apply_patch' ? patchCalls(call.arguments) : [claudeCall(tool, record(call.arguments) ?? {})]
    for (const { name, input, size } of lines) {
      const line: FeedLine = { at, kind: 'tool', text: describeTool(name, input, this.workdir ?? undefined) }
      if (name === SHELL && typeof input.command === 'string') {
        if (this.whole) line.detail = input.command
        this.advanceStage(stageOfCommand(input.command))
      } else if (EDITS.has(tool)) this.advanceStage('edit')
      else if (name.startsWith('mcp__') && name.endsWith('get_issue')) this.advanceStage('task')
      if (this.whole) Object.assign(line, callFacts(name, input, size ?? sizeOf(tool, record(call.arguments) ?? {})), id === undefined ? {} : { tool: id })
      if (this.whole && this.extras.results === true) line.input = input
      const secret = this.whole ? secretLineOf(name, input) : undefined
      if (secret !== undefined) line.secret = secret
      this.addAction(line)
      if (id !== undefined) this.running.set(id, line.text)
      if (id !== undefined && isAskCall(name)) this.askCalls.set(id, { name, input, line })
      // An `apply_patch` call is a line a file: its time and output go on the first.
      if (this.whole && id !== undefined && !this.callLines.has(id)) this.callLines.set(id, line)
      if (line.detail !== undefined && id !== undefined) this.shells.start(id, line)
      else if (this.whole && id !== undefined) this.shells.ask(id, tool, input.shellId)
    }
  }

  private pushResult(at: string, data: Json): void {
    const id = typeof data.toolCallId === 'string' ? data.toolCallId : undefined
    if (id !== undefined) this.running.delete(id)
    const code = record(data.shellExecution)?.exitCode
    if (id !== undefined) this.changes.answered(id, data.success === false || (typeof code === 'number' && code !== 0))
    const asked = id === undefined ? undefined : this.askCalls.get(id)
    if (asked !== undefined) {
      this.askCalls.delete(id!)
      if (data.success !== false) this.asks.called(id!, asked.name, asked.input, this.whole ? asked.line : undefined)
    }
    const call = id === undefined ? undefined : this.callLines.get(id)
    if (call !== undefined) {
      this.callLines.delete(id!)
      const from = this.runStarts.get(id!) ?? call.at
      const goesOn = this.shells.answered(id!, from, at, resultOf(data))
      const took = goesOn ? undefined : tookOf(from, at)
      if (took !== undefined) call.took = took
      if (call.detail !== undefined && !goesOn) {
        const exit = record(data.shellExecution)?.exitCode
        call.ended = callEnd(call.detail, data.success === false || (typeof exit === 'number' && exit !== 0), resultOf(data))
      }
      if (this.extras.results === true) call.result = resultOf(data).trim()
      if (call.secret !== undefined) {
        const secret = secretLineOf(call.name ?? '', { name: call.secret.name }, resultOf(data))
        if (secret === undefined) delete call.secret
        else call.secret = secret
      }
    }
    if (id !== undefined) this.runStarts.delete(id)
    if (!this.whole || data.success !== false) return
    this.addFeed({ at, kind: 'failed', text: failureText(resultOf(data)), ...(id === undefined ? {} : { tool: id }) })
  }

  private pushError(at: string, data: Json): void {
    const message = typeof data.message === 'string' && data.message !== '' ? data.message : typeof data.errorType === 'string' ? data.errorType : 'error'
    const brief = flatten(message, TEXT_LIMIT)
    const known = typeof data.errorType === 'string' ? ERROR_KINDS[data.errorType] : undefined
    const transient = isTransientError(`${message} ${data.errorType ?? ''} ${data.errorCode ?? ''}`)
    const off = copilotOffText(message) ? { notice: notice('account.copilotOff', {}) } : undefined
    // A 401, or `authentication` without a status; with a 403 the words decide (CLI 1.0.129 writes `authentication` for it too).
    const refused = typeof data.statusCode === 'number' ? refusedStatus(data.statusCode, message) : data.errorType === 'authentication'
    const kind = off !== undefined ? 'plan' : data.errorCode === 'billing_not_configured' || CREDIT_TEXT.test(brief) ? 'credit' : transient ? 'transient' : (known ?? (LIMIT_TEXT.test(brief) ? 'limit' : refused ? 'auth' : 'error'))
    this.apiError = { kind, text: brief, at, ...off }
    this.endCalls()
    this.addAction({ at, kind: 'error', text: brief, ...off })
  }

  /** The chat's messages handed to the session, as the user's prompts, each id once; whether `text` held any. */
  private pushMail(at: string, text: string): boolean {
    const found = mailIn(text)
    for (const { id, prompt } of found) this.feedMail(at, id, prompt)
    return found.length > 0
  }

  private feedMail(at: string, id: number, prompt: string): void {
    if (this.mailSeen.has(id)) return
    this.mailSeen.add(id)
    const line = userLine(at, prompt, null, this.whole)
    if (line !== null) this.addFeed(line)
  }

  private touch(at: string): void {
    this.firstActivityAt ??= at
    this.lastActivityAt = at
  }

  private addAction(line: FeedLine): void {
    this.action = line
    this.addFeed(line)
  }

  private addFeed(line: FeedLine): void {
    this.feed.push(line)
    if (this.feed.length > this.feedSize) this.feed = this.feed.slice(-this.feedSize)
  }

  private advanceStage(next: Stage | undefined): void {
    if (next === undefined) return
    if (this.stage === null || STAGE_RANK[next] >= STAGE_RANK.edit || STAGE_RANK[next] > STAGE_RANK[this.stage]) this.stage = next
  }
}

interface Call {
  name: string
  input: Json
  size?: EditSize
}

/**
 * Whether other MCP tools would lose the prompt cache, by a `session.tool_baseline` (CLI 1.0.119 and later): each tool of
 * the request with `deferred`. A deferred one is found by the tool search, so the request's head stays as it was. With no
 * MCP tool in it, the search tool itself tells that one would be deferred.
 */
function breaksCache(tools: unknown): boolean {
  const known = (Array.isArray(tools) ? tools : []).map(record).filter((tool): tool is Json => tool !== undefined)
  const mcp = known.filter((tool) => typeof tool.name === 'string' && claudeCall(tool.name, {}).name.startsWith('mcp__'))
  return mcp.length > 0 ? mcp.some((tool) => tool.deferred !== true) : known.length > 0 && !known.some((tool) => tool.name === 'tool_search_tool')
}

/**
 * A call as the feed knows it: Copilot's tool under Claude Code's name, its input under Claude Code's keys. An MCP
 * tool is `<server>-<tool>`, the server's name the one it was given (the gateway's `plugin_<plugin>_<server>`).
 */
export function claudeCall(tool: string, input: Json): Call {
  const known = TOOLS[tool]
  if (known !== undefined) return { name: known.name, input: Object.fromEntries(Object.entries(input).map(([key, value]) => [known.keys[key] ?? key, value])) }
  const dash = tool.lastIndexOf('-')
  if (OWN_TOOLS.has(tool) || dash <= 0) return { name: tool, input }
  return { name: `mcp__${tool.slice(0, dash)}__${tool.slice(dash + 1)}`, input }
}

/**
 * `apply_patch` takes the patch as text: a line per file it adds, updates or deletes, each with its size; a new file's
 * input holds its text as Write's `content`, a changed one's its part of the patch as `diff` (BTN-2079).
 */
export function patchCalls(patch: unknown): Call[] {
  if (typeof patch !== 'string') return [{ name: 'Edit', input: {} }]
  const calls: Array<Call & { body: string[] }> = []
  let size: EditSize | undefined
  for (const line of patch.split(/\r?\n/)) {
    const file = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    if (file !== null) {
      size = { added: 0, removed: 0 }
      calls.push({ name: file[1] === 'Add' ? 'Write' : 'Edit', input: { file_path: file[2]!.trim() }, size, body: [] })
      continue
    }
    if (size === undefined || line.startsWith('***')) continue
    calls.at(-1)!.body.push(line)
    if (line.startsWith('+')) size.added++
    else if (line.startsWith('-')) size.removed++
  }
  if (calls.length === 0) return [{ name: 'Edit', input: {} }]
  return calls.map(({ body, ...call }) => {
    if (body.length === 0) return call
    const text = call.name === 'Write' ? { content: body.map((line) => line.replace(/^\+/, '')).join('\n') } : { diff: body.join('\n') }
    return { ...call, input: { ...call.input, ...text } }
  })
}

function sizeOf(tool: string, input: Json): EditSize | undefined {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (tool === 'edit') return diffSize(text(input.old_str), text(input.new_str))
  if (tool === 'create') return { added: lineCount(text(input.file_text)), removed: 0 }
  return undefined
}

/** A finished call's output: its error's message or its result's text, after a failed shell's exit code. */
export function resultOf(data: Json): string {
  const error = record(data.error)
  const result = record(data.result)
  const exit = record(data.shellExecution)?.exitCode
  const output = typeof error?.message === 'string' ? error.message : typeof result?.content === 'string' ? result.content : ''
  return typeof exit === 'number' && (data.success === false || exit !== 0) ? `Exit code ${exit}\n${output}` : output
}

function parse(text: string): Json | undefined {
  if (text.trim() === '') return undefined
  try {
    return record(JSON.parse(text))
  } catch {
    return undefined
  }
}

function record(value: unknown): Json | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
}

function count(value: unknown): number {
  return typeof value === 'number' ? value : 0
}
