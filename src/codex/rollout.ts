import { chatGptPool } from '../limits/chatgpt.js'
import type { LimitWindow, RateLimits, SessionLimits } from '../limits/model.js'
import { chatGptCredits } from '../limits/overage.js'
import { describeTool, flatten, lineCount, type EditSize, type TranscriptImage } from '../sessions/entry.js'
import { englishOf, notice } from '../notice/notice.js'
import { AskCalls } from '../sessions/ask-call.js'
import { callEnd } from '../sessions/checks.js'
import { SECRET_TOOL, secretLineOf, secretsHeardIn } from '../secret-requests/outcome.js'
import { mailIn } from '../sessions/mail.js'
import { ProjectChanges } from '../sessions/project-changes.js'
import { isTransientError } from '../sessions/transient.js'
import { refusedStatus } from '../sessions/refused-status.js'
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
  TTL_MS,
  userLine,
  type CacheTtl,
  type CacheWindow,
  type FeedLine,
  type MachineMark,
  type Stage,
  type TokenTotals,
  type TranscriptSummary,
} from '../sessions/transcript.js'
import { packageServerName } from './aside.js'
import { rolloutImagePath, rolloutImages } from './rolloutImages.js'

/**
 * A Codex session's transcript: `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`, lines
 * `{timestamp, type, payload}` (codex-cli 0.162.1). The fold reads `session_meta`, `turn_context` and the `event_msg`
 * lines; `response_item` adds tool-result pictures and mailbox messages absent from those events.
 */
const FEED_SIZE = 30
const TEXT_LIMIT = 500
const SHELL = 'Shell'
const LIMIT_TEXT = /usage limit|rate limit|quota/i
// An OpenAI key out of money: the API's 429 `insufficient_quota`, which codex-cli 0.162.1 words as its `QuotaExceeded`.
const CREDIT_TEXT = /quota exceeded|exceeded your current quota|insufficient_quota/i
// A ChatGPT sign-in on a model its plan's catalogue lacks: `codex_error_info` of the turn's error (codex-cli 0.169.0).
const MODEL_REFUSAL = 'model_not_found'
const MODEL_REFUSAL_TEXT = /is not supported when using Codex with a ChatGPT account/i
const STAGE_RANK: Record<Stage, number> = { task: 0, recon: 1, edit: 2, test: 3, commit: 4, merge: 5 }
const FIVE_HOURS = 300
const WEEK = 10_080
const MONTH = 43_200
export const CODEX_TTL: CacheTtl = '30m'

interface Line {
  timestamp?: string
  type?: string
  payload?: Record<string, unknown>
}

export class RolloutFold {
  private feed: FeedLine[] = []
  private action: FeedLine | null = null
  private stage: Stage | null = null
  private contextTokens = 0
  private contextWindow: number | null = null
  private compactions = 0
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
  private gitBranch: string | null = null
  private workdir: string | null = null
  private model: string | null = null
  private effort: string | null = null
  private turnStartedAt: string | null = null
  private lastCallAt: string | null = null
  private endedTurn: string | null = null
  private rateLimits: RateLimits | undefined
  /** By name, when the model last got an answer about the secret; `null` — it never named the tool. */
  private secretsHeard: Map<string, string> | null = null
  private readonly asks = new AskCalls()
  private readonly mailSeen = new Set<number>()
  private readonly imagePaths = new Map<string, string>()
  private readonly changes = new ProjectChanges()

  /** `whole` keeps texts and prompts as written and adds shell commands to tool lines; `results` adds calls' outputs to them. */
  constructor(
    private readonly feedSize = FEED_SIZE,
    private readonly whole = false,
    private readonly results = false,
  ) {}

  push(text: string): void {
    const line = parseLine(text)
    const payload = line?.payload
    if (line === undefined || payload === undefined) return
    if (line.type === 'session_meta') {
      const branch = record(payload.git)?.branch
      if (typeof branch === 'string' && branch !== '') this.gitBranch = branch
      if (typeof payload.cwd === 'string') this.workdir = payload.cwd
      this.changes.at(payload.cwd)
      return
    }
    if (line.type === 'turn_context') {
      if (typeof payload.cwd === 'string') this.workdir = payload.cwd
      this.changes.at(payload.cwd)
      if (typeof payload.model === 'string' && payload.model !== '') this.model = payload.model
      this.effort = turnEffort(payload)
      return
    }
    // A compaction writes its summary as a line of its own, the history to resume from; the event that announces it may follow.
    const at = line.timestamp ?? ''
    if (line.type === 'compacted') {
      this.compactions++
      this.addFeed({ at, kind: 'compact', text: '' })
      return
    }
    // A hook's `additionalContext` reaches the rollout only as a developer message, with no event of its own.
    if (line.type === 'response_item' && payload.type === 'message' && payload.role === 'developer') {
      this.pushMail(at, textOf(payload.content))
      return
    }
    if (line.type === 'response_item') this.pushSecrets(at, payload)
    if (line.type === 'response_item' && this.whole) this.pushImages(at, payload)
    if (line.type !== 'event_msg') return
    if (payload.type === 'task_started') {
      this.turnStartedAt = at
      this.pushWindow(payload.model_context_window)
    } else if (payload.type === 'token_count') {
      this.pushTokens(at, record(payload.info))
      this.rateLimits = limitsOfLine(line) ?? this.rateLimits
    } else if (payload.type === 'error') this.pushError(at, errorText(payload.message), payload.codex_error_info)
    else if (payload.type === 'task_complete') {
      if (typeof payload.turn_id === 'string') this.endedTurn = payload.turn_id
      if (record(payload.error) !== undefined) this.pushError(at, errorText(record(payload.error)?.message), record(payload.error)?.codex_error_info)
    } else if (payload.type === 'item_completed') this.pushItem(at, record(payload.item), this.endedTurn !== null && payload.turn_id === this.endedTurn)
  }

  /** The account's limits as of the newest `token_count` with a window so far, as `limitsOfRollout` reads them. */
  limits(): RateLimits | undefined {
    return this.rateLimits
  }

  summary(): TranscriptSummary {
    return {
      contextTokens: this.contextTokens,
      contextWindow: this.contextWindow,
      compactions: this.compactions,
      cache: this.cacheWindow(),
      tokens: { ...this.tokens },
      turn: this.turnStartedAt === null ? null : { startedAt: this.turnStartedAt, tool: null },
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
      gitBranch: this.gitBranch,
      workdir: this.workdir,
      ...(this.changes.edited && { edited: true as const }),
      model: this.model,
      effort: this.effort,
      ...(this.secretsHeard !== null && { secretsHeard: [...this.secretsHeard].map(([name, heardAt]) => ({ name, at: heardAt })) }),
    }
  }

  /**
   * The rollout says nothing of the cache: it is taken as written at the last model call and living the 30 minutes
   * every model we run keeps it (`docs/sessions/cache.md`, "Every agent's cache").
   */
  private cacheWindow(): CacheWindow | null {
    const at = this.lastCallAt === null ? NaN : Date.parse(this.lastCallAt)
    return Number.isNaN(at) ? null : { ttl: CODEX_TTL, until: new Date(at + TTL_MS[CODEX_TTL]).toISOString() }
  }

  private pushTokens(at: string, info: Record<string, unknown> | undefined): void {
    const last = record(info?.last_token_usage)
    const total = record(info?.total_token_usage)
    if (last !== undefined) {
      this.contextTokens = count(last.input_tokens)
      this.lastCallAt = at
    }
    this.pushWindow(info?.model_context_window)
    if (total === undefined) return
    const cached = count(total.cached_input_tokens)
    this.tokens = {
      input: count(total.input_tokens) - cached,
      output: count(total.output_tokens),
      cacheRead: cached,
      cacheWrite: count(total.cache_write_input_tokens),
    }
  }

  private pushWindow(value: unknown): void {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) this.contextWindow = value
  }

  /**
   * The model reads a finished call only from the output of its next poll, so an `McpToolCall` item alone does not tell
   * that it heard the answer (BTN-2401).
   */
  private pushSecrets(at: string, payload: Record<string, unknown>): void {
    if (payload.type === 'custom_tool_call' || payload.type === 'function_call') {
      if ([payload.name, payload.input, payload.arguments].some((each) => typeof each === 'string' && each.includes(SECRET_TOOL))) this.secretsHeard ??= new Map()
    } else if (this.secretsHeard !== null && (payload.type === 'custom_tool_call_output' || payload.type === 'function_call_output')) {
      for (const name of secretsHeardIn(payload.output)) this.secretsHeard.set(name, at)
    }
  }

  private pushImages(at: string, payload: Record<string, unknown>): void {
    if (typeof payload.call_id !== 'string') return
    if (payload.type === 'custom_tool_call' || payload.type === 'function_call') {
      const path = rolloutImagePath(payload)
      if (path !== '') this.imagePaths.set(payload.call_id, path)
      return
    }
    if (payload.type !== 'custom_tool_call_output' && payload.type !== 'function_call_output') return
    const text = this.imagePaths.get(payload.call_id) ?? ''
    this.imagePaths.delete(payload.call_id)
    const images = rolloutImages(payload).length
    if (images > 0) this.addFeed({ at, kind: 'image', text, tool: payload.call_id, images })
  }

  private pushError(at: string, message: unknown, code?: unknown): void {
    const brief = flatten(typeof message === 'string' ? message : 'error', TEXT_LIMIT)
    this.touch(at)
    if (code === MODEL_REFUSAL || MODEL_REFUSAL_TEXT.test(brief)) {
      const model = this.model ?? /The '([^']+)' model is not supported/i.exec(brief)?.[1] ?? 'the model'
      const diagnostic = notice('chain.modelUnavailable', { model, agent: 'Codex' })
      const text = englishOf(diagnostic)
      this.apiError = { kind: 'model', text, at, notice: diagnostic }
      this.addAction({ at, kind: 'error', text, notice: diagnostic })
      return
    }
    const transient = isTransientError(brief) || (typeof code === 'string' && isTransientError(code))
    this.apiError = { kind: CREDIT_TEXT.test(brief) ? 'credit' : transient ? 'transient' : LIMIT_TEXT.test(brief) ? 'limit' : refusedSignIn(code, brief) ? 'auth' : 'error', text: brief, at }
    this.addAction({ at, kind: 'error', text: brief })
  }

  /** `tail` marks an item of a turn that has already ended, such as a command its end killed: it keeps the turn's error and marks. */
  private pushItem(at: string, item: Record<string, unknown> | undefined, tail: boolean): void {
    if (item === undefined || item.type === 'Reasoning') return
    this.touch(at)
    if (item.type === 'HookPrompt') {
      this.pushMail(at, textOf(item.fragments))
      return
    }
    if (item.type === 'UserMessage') {
      if (this.pushMail(at, textOf(item.content))) return
      this.checkpoint = null
      this.pullRequest = null
      this.noChanges = null
      this.changeMachine = null
      this.apiError = null
      const line = userLine(at, textOf(item.content), this.asks.take(), this.whole)
      if (line !== null) this.addFeed(line)
      return
    }
    if (!tail) this.apiError = null
    this.lastReplyAt = at
    if (item.type === 'AgentMessage') {
      const message = textOf(item.content)
      const text = feedText(message, this.whole)
      if (text === '') return
      this.addAction({ at, kind: 'text', text })
      this.lastMessage = message.trim().slice(0, MESSAGE_LIMIT)
      this.checkpoint = checkpointOf(message)
      this.note = messageNoteOf(message) ?? this.note
      this.pullRequest = pullRequestOf(message)
      this.noChanges = noChangesOf(message)
      this.changeMachine = changeMachineOf(message)
      return
    }
    if (!tail) {
      this.checkpoint = null
      this.note = null
      this.pullRequest = null
      this.noChanges = null
      this.changeMachine = null
    }
    if (item.type === 'CommandExecution') {
      const command = commandOf(item.command)
      const startedAt = typeof item.started_at_ms === 'number' && Number.isFinite(item.started_at_ms) ? new Date(item.started_at_ms).toISOString() : at
      const line: FeedLine = { at: startedAt, kind: 'tool', text: describeTool(SHELL, { command }, undefined) }
      if (this.whole) Object.assign(line, { detail: command, ...this.callOf(item, SHELL, { command }) }, this.endOf(item, command))
      this.action = line
      this.addFeedByTime(line)
      this.advanceStage(stageOfCommand(command))
      this.changes.ran(command, this.workdir ?? undefined, item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0))
    } else if (item.type === 'FileChange') {
      if (item.status !== 'failed' && item.status !== 'declined') this.changes.wrote(Object.keys(record(item.changes) ?? {}))
      for (const [path, change] of Object.entries(record(item.changes) ?? {})) {
        const line: FeedLine = { at, kind: 'tool', text: describeTool('Edit', { file_path: path }, this.workdir ?? undefined) }
        if (this.whole) Object.assign(line, this.callOf(item, 'Edit', changeInput(path, record(change)), changeSize(record(change))))
        this.addAction(line)
      }
      this.advanceStage('edit')
    } else if (typeof item.server === 'string' && typeof item.tool === 'string') {
      const name = `mcp__${packageServerName(item.server)}__${item.tool}`
      const input = record(item.arguments) ?? {}
      const line: FeedLine = { at, kind: 'tool', text: describeTool(name, input, undefined) }
      if (this.whole) Object.assign(line, this.callOf(item, name, input))
      const secret = this.whole ? secretLineOf(name, input, outputOf(item)) : undefined
      if (secret !== undefined) line.secret = secret
      if (item.status !== 'failed') this.asks.called(typeof item.id === 'string' ? item.id : `ask:${at}`, name, input, this.whole ? line : undefined)
      this.addAction(line)
      if (item.tool === 'get_issue') this.advanceStage('task')
    } else {
      return
    }
    if (this.whole && item.status === 'failed') {
      const interrupted = tail && item.type === 'CommandExecution' && item.exit_code === -1
      this.addFeed({ at, kind: 'failed', text: failureText(failureOf(item)), ...(interrupted ? { interrupted: true } : {}), ...(typeof item.id === 'string' ? { tool: item.id } : {}) })
    }
  }

  /** The chat's messages a hook of the mailbox gave the session, as the user's prompts, each id once; whether `text` held any. */
  private pushMail(at: string, text: string): boolean {
    const found = mailIn(text)
    for (const { id, prompt } of found) {
      if (this.mailSeen.has(id)) continue
      this.mailSeen.add(id)
      const line = userLine(at, prompt, null, this.whole)
      if (line !== null) this.addFeed(line)
    }
    return found.length > 0
  }

  /** The facts of a whole transcript's tool line; the rollout writes a call once it has finished, so it knows its outcome. */
  private callOf(item: Record<string, unknown>, name: string, input: Record<string, unknown>, size?: EditSize): Partial<FeedLine> {
    const result = this.results ? outputOf(item) : undefined
    const took = durationOf(item.duration)
    return {
      ...callFacts(name, input, size),
      ...(typeof item.id === 'string' ? { tool: item.id } : {}),
      ...(result === undefined ? {} : { result }),
      ...(this.results ? { input } : {}),
      ...(took === undefined ? {} : { took }),
    }
  }

  /** A finished command's end (BTN-1304): failed by its status or exit code, the tail of its output for a possible check. */
  private endOf(item: Record<string, unknown>, command: string): Pick<FeedLine, 'ended'> {
    if (typeof item.exit_code !== 'number' && item.status !== 'failed' && item.status !== 'completed') return {}
    const failed = item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0)
    const kept = [item.aggregated_output, item.stdout, item.stderr].some((value) => typeof value === 'string')
    return { ended: kept ? callEnd(command, failed, outputOf(item) ?? '') : { failed } }
  }

  private touch(at: string): void {
    if (at === '') return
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

  /** A line goes after the last one that is not later than it: a command killed by the end of the turn is written after the turn's error but started before it. */
  private addFeedByTime(line: FeedLine): void {
    let index = this.feed.length
    while (index > 0 && line.at !== '' && this.feed[index - 1]!.at > line.at) index--
    this.feed.splice(index, 0, line)
    if (this.feed.length > this.feedSize) this.feed = this.feed.slice(-this.feedSize)
  }

  private advanceStage(next: Stage | undefined): void {
    if (next === undefined) return
    if (this.stage === null || STAGE_RANK[next] >= STAGE_RANK.edit || STAGE_RANK[next] > STAGE_RANK[this.stage]) this.stage = next
  }
}

/** The session id a rollout's first line (`session_meta`) names. */
export function rolloutSessionId(text: string): string | undefined {
  const line = parseLine(text)
  return line?.type === 'session_meta' && typeof line.payload?.id === 'string' ? line.payload.id : undefined
}

/**
 * The account's limits as of its newest `token_count` with `rate_limits` that has a window: the 300-minute window is
 * the five-hour one, the 10080-minute window the weekly one, the 43200-minute window (the free plan's) the month; a
 * window of another length is not shown. The `premium` limits without windows that codex-cli 0.164.0 writes before a
 * turn refused by the limit are passed over: taken, they would wipe the spent window.
 */
export function limitsOfRollout(text: string): RateLimits | undefined {
  const lines = text.split('\n')
  for (let index = lines.length - 1; index >= 0; index--) {
    const limits = limitsOfLine(parseLine(lines[index]!))
    if (limits !== undefined) return limits
  }
  return undefined
}

/**
 * What a live Codex session reports of its rollout's limits (BTN-1320), as a Claude SDK session reports its
 * `rate_limit_event`: the rollout names every window the plan has, so one it left out is absent rather than unknown.
 * `undefined` — none of its windows is of a length shown.
 */
export function sessionLimitsOf(limits: RateLimits, account: string | null): SessionLimits | undefined {
  const given = [limits.fiveHour, limits.sevenDay, limits.month].some((window) => window != null)
  if (!given) return undefined
  const absent = (['fiveHour', 'sevenDay'] as const).filter((span) => limits[span] === null)
  const overage = limits.overage === undefined ? undefined : (({ updatedAt: _, ...rest }) => rest)(limits.overage)
  return {
    fiveHour: limits.fiveHour,
    sevenDay: limits.sevenDay,
    ...(limits.month !== undefined && { month: limits.month }),
    ...(absent.length > 0 && { absent }),
    ...(overage !== undefined && { overage }),
    ...(account !== null && { pool: chatGptPool(account) }),
  }
}

function limitsOfLine(line: Line | undefined): RateLimits | undefined {
  const limits = record(line?.payload?.rate_limits)
  if (line?.type !== 'event_msg' || line.payload?.type !== 'token_count' || limits === undefined) return undefined
  const windows = [record(limits.primary), record(limits.secondary)]
  if (windows.every((window) => window === undefined)) return undefined
  const monthly = windows.some((window) => window?.window_minutes === MONTH)
  const at = new Date(Date.parse(line.timestamp ?? '') || 0).toISOString()
  const overage = chatGptCredits(limits.credits, at)
  return {
    fiveHour: windowOf(windows, FIVE_HOURS),
    sevenDay: windowOf(windows, WEEK),
    ...(monthly ? { month: windowOf(windows, MONTH) } : {}),
    updatedAt: at,
    source: 'usage',
    ...(overage !== undefined && { overage }),
  }
}

/** The pictures of call `tool` if `text` is the rollout line of its output, else `undefined`. */
export function rolloutImagesOf(text: string, tool: string): TranscriptImage[] | undefined {
  const line = parseLine(text)
  if (line?.type !== 'response_item' || line.payload?.call_id !== tool) return undefined
  const images = rolloutImages(line.payload)
  return images.length > 0 ? images : undefined
}

function windowOf(windows: (Record<string, unknown> | undefined)[], minutes: number): LimitWindow | null {
  const window = windows.find((candidate) => candidate?.window_minutes === minutes)
  if (window === undefined || typeof window.used_percent !== 'number' || typeof window.resets_at !== 'number') return null
  return { usedPercentage: window.used_percent, resetsAt: new Date(window.resets_at * 1000).toISOString() }
}

/** `["pwsh.exe", "-Command", "git status"]`: the last element is the command the shell runs. */
function commandOf(command: unknown): string {
  if (typeof command === 'string') return command
  return Array.isArray(command) && typeof command.at(-1) === 'string' ? (command.at(-1) as string) : ''
}

/**
 * The lines of one file of a `FileChange`: an `add` or a `delete` carries the file's `content`, an `update` its
 * `unified_diff`; no size when neither is there.
 */
/**
 * A file change as the arguments of Claude's edit (BTN-2079): its unified diff as `diff`, a new file's text as Write's
 * `content`, a deleted one's as the old text of an `Edit`.
 */
export function changeInput(path: string, change: Record<string, unknown> | undefined): Record<string, unknown> {
  if (typeof change?.unified_diff === 'string') return { file_path: path, diff: change.unified_diff }
  if (typeof change?.content !== 'string') return { file_path: path }
  return change.type === 'delete' ? { file_path: path, old_string: change.content, new_string: '' } : { file_path: path, content: change.content }
}

function changeSize(change: Record<string, unknown> | undefined): EditSize | undefined {
  if (typeof change?.content === 'string') {
    const lines = lineCount(change.content)
    return change.type === 'delete' ? { added: 0, removed: lines } : { added: lines, removed: 0 }
  }
  if (typeof change?.unified_diff !== 'string') return undefined
  const lines = change.unified_diff.split(/\r?\n/)
  return {
    added: lines.filter((line) => line.startsWith('+') && !line.startsWith('+++')).length,
    removed: lines.filter((line) => line.startsWith('-') && !line.startsWith('---')).length,
  }
}

/**
 * What a failed call printed: a command's output, a patch's error. A command's exit code goes first, as Claude's
 * `Exit code N` does: its output alone may be an ordinary one (BTN-233). `-1` is a command that never started or one
 * the end of its turn killed mid-work.
 */
function failureOf(item: Record<string, unknown>): string {
  const output = [item.stderr, item.aggregated_output, item.stdout].find((value): value is string => typeof value === 'string' && value.trim() !== '') ?? ''
  return typeof item.exit_code === 'number' ? `Exit code ${item.exit_code}\n${output}` : output
}

/** The ms of a call's `duration` (`{secs, nanos}`, a command's and an MCP call's); `undefined` — none (a file change). */
function durationOf(value: unknown): number | undefined {
  const duration = record(value)
  if (duration === undefined || typeof duration.secs !== 'number' || !Number.isFinite(duration.secs)) return undefined
  const nanos = typeof duration.nanos === 'number' && Number.isFinite(duration.nanos) ? duration.nanos : 0
  return Math.round(duration.secs * 1000 + nanos / 1e6)
}

/** A finished call's output, whole: a command's, an MCP call's text, a failure's; `undefined` — none (a file change done). */
function outputOf(item: Record<string, unknown>): string | undefined {
  if (item.type === 'CommandExecution') {
    const output = [item.aggregated_output, item.stdout, item.stderr].find((value): value is string => typeof value === 'string') ?? ''
    return typeof item.exit_code === 'number' && item.exit_code !== 0 ? `Exit code ${item.exit_code}\n${output}`.trim() : output.trim()
  }
  const result = record(item.result)
  if (result === undefined) {
    const error = typeof item.error === 'string' ? item.error : record(item.error)?.message
    if (typeof error === 'string') return error
    return item.status === 'failed' ? failureOf(item).trim() : undefined
  }
  const content = Array.isArray(result.content) ? result.content.map((block) => record(block)).filter((block) => typeof block?.text === 'string').map((block) => block!.text as string) : []
  return content.join('\n').trim()
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => record(block))
    .filter((block) => typeof block?.text === 'string')
    .map((block) => block!.text as string)
    .join('\n\n')
}

function parseLine(text: string): Line | undefined {
  if (text.trim() === '') return undefined
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Line) : undefined
  } catch {
    return undefined
  }
}

/**
 * `codex_error_info` of a refused sign-in: `unauthorized`, or a variant of the HTTP request with its status
 * (`{ http_connection_failed: { http_status_code: 401 } }`, codex-cli 0.169.0).
 */
function refusedSignIn(info: unknown, said: string): boolean {
  if (info === 'unauthorized') return true
  return Object.values(record(info) ?? {}).some((variant) => refusedStatus(record(variant)?.http_status_code, said))
}

/** The message of a failed turn is often the API's JSON answer as a string: its inner `error.message` is what a human reads. */
function errorText(message: unknown): unknown {
  if (typeof message !== 'string' || !message.trimStart().startsWith('{')) return message
  try {
    const inner = record(record(JSON.parse(message))?.error)?.message
    return typeof inner === 'string' && inner !== '' ? inner : message
  } catch {
    return message
  }
}

/** A turn's reasoning effort: its own `effort`, else its collaboration mode's `reasoning_effort`; `null` — the turn names none. */
function turnEffort(payload: Record<string, unknown>): string | null {
  const effort = payload.effort ?? record(record(payload.collaboration_mode)?.settings)?.reasoning_effort
  return typeof effort === 'string' && effort !== '' ? effort : null
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function count(value: unknown): number {
  return typeof value === 'number' ? value : 0
}
