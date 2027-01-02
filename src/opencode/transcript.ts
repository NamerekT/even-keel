import { describeTool, diffSize, flatten, lineCount, type EditSize } from '../sessions/entry.js'
import { ProjectChanges } from '../sessions/project-changes.js'
import { AskCalls } from '../sessions/ask-call.js'
import { mailIn } from '../sessions/mail.js'
import { CUT_MARK } from '../sessions/check-runners.js'
import { callEnd } from '../sessions/checks.js'
import { isTransientError } from '../sessions/transient.js'
import { refusedStatus } from '../sessions/refused-status.js'
import { withResetIn } from '../limits/reset.js'
import { isSpendingLimit } from '../limits/spending.js'
import { englishOf, notice } from '../notice/notice.js'
import { copilotOffText } from '../copilot/errors.js'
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
  TTL_MS,
  userLine,
  type CacheWindow,
  type FeedLine,
  type MachineMark,
  type Stage,
  type TokenTotals,
  type TranscriptSummary,
} from '../sessions/transcript.js'
import type { UnansweredMail } from '../state.js'
import { opencodeTtl } from './cache.js'
import { refusalOf, type TurnError } from './errors-v2.js'

/**
 * An OpenCode session's transcript: the rows of tables `message` and `part` of `opencode.db` (OpenCode 1.18.25), each
 * with its JSON `data`. A message is the user's prompt or one step of the model's answer; its parts are the texts, the
 * tool calls (`state.status` `pending`, `running`, `completed`, `error`) and the step marks. A killed turn leaves its
 * tool part `running` and its message without `time.completed` for good (`docs/sessions/opencode.md`). The rows of
 * OpenCode 2 come in the same shape (`db-v2.ts`) but for its own names of tools and their inputs.
 */
export interface MessageRow {
  id: string
  /** The place in the session, which OpenCode 2 keeps; 1.x orders by time. */
  seq?: number
  at: number
  data: string
}

export interface PartRow {
  id: string
  message: string
  at: number
  data: string
  /** Pictures in the tool's stored attachments; the database leaves their data out of the fold. */
  images?: number
}

const FEED_SIZE = 30
const TEXT_LIMIT = 500
/** The most of a shell call's output the read of the database keeps (`PART_DATA` in `db.ts`, `db-v2.ts`). */
const OUTPUT_TAIL = 4000
const SHELL = 'Shell'
const LIMIT_TEXT = /usage limit|rate limit|quota|too many requests/i
const LIMIT_TYPE = /FreeUsageLimitError|GoUsageLimitError/
// OpenRouter's 402: "Insufficient credits" for no money, "requires more credits" for less than the turn may cost.
const CREDIT_TEXT = /insufficient_quota|exceeded your current quota|credit balance|no credits remaining|credit_balance_exhausted|insufficient credits|requires more credits/i
const MODEL_REFUSAL = /is not supported when using Codex with a ChatGPT account/i
const STAGE_RANK: Record<Stage, number> = { task: 0, recon: 1, edit: 2, test: 3, commit: 4, merge: 5 }

/** OpenCode's own tools as Claude Code names them, with the input keys the feed reads: those of 1.x and of version 2. */
const TOOLS: Record<string, { name: string; keys: Record<string, string> }> = {
  bash: { name: SHELL, keys: {} },
  shell: { name: SHELL, keys: {} },
  read: { name: 'Read', keys: { filePath: 'file_path', path: 'file_path' } },
  edit: { name: 'Edit', keys: { filePath: 'file_path', path: 'file_path', oldString: 'old_string', newString: 'new_string' } },
  write: { name: 'Write', keys: { filePath: 'file_path', path: 'file_path' } },
  glob: { name: 'Glob', keys: {} },
  grep: { name: 'Grep', keys: {} },
  webfetch: { name: 'WebFetch', keys: {} },
  websearch: { name: 'WebSearch', keys: {} },
  skill: { name: 'Skill', keys: { name: 'skill', id: 'skill' } },
  task: { name: 'Task', keys: {} },
  subagent: { name: 'Task', keys: { agent: 'subagent_type' } },
  todowrite: { name: 'TodoWrite', keys: {} },
}
const EDITS = new Set(['edit', 'write', 'patch', 'multiedit'])

type Json = Record<string, unknown>

/**
 * `whole` keeps texts and prompts as written and adds the call facts and the failed lines to the feed. `errors` — those
 * the turns ended on (`OpenCodeCli.turnErrors`), each in its place by time; one a step of the session holds is not repeated.
 * `results` (with `whole`, and parts read with their output) puts each call's output on its tool line.
 */
export function foldSession(messages: MessageRow[], parts: PartRow[], feedSize = FEED_SIZE, whole = false, errors: TurnError[] = [], results = false): TranscriptSummary {
  const fold = new SessionFold(feedSize, whole, results)
  const byMessage = new Map<string, PartRow[]>()
  for (const part of parts) byMessage.set(part.message, [...(byMessage.get(part.message) ?? []), part])
  const ordered = [...messages].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.at - b.at || a.id.localeCompare(b.id))
  const held = new Set(
    ordered.flatMap((message) => {
      const error = record(parse(message.data)?.error)
      return error === undefined ? [] : [errorText(error)]
    }),
  )
  const left = errors.filter(({ error }) => !held.has(errorText(error))).sort((a, b) => a.at - b.at)
  ordered.forEach((message, index) => {
    while (left.length > 0 && left[0]!.at < message.at) fold.pushTurnError(left.shift()!)
    const own = (byMessage.get(message.id) ?? []).sort((a, b) => a.id.localeCompare(b.id))
    fold.push(message, own, index === ordered.length - 1)
  })
  for (const error of left) fold.pushTurnError(error)
  return fold.summary()
}

class SessionFold {
  private feed: FeedLine[] = []
  private action: FeedLine | null = null
  private stage: Stage | null = null
  private contextTokens = 0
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
  private model: string | null = null
  /** The last step that made a request: when and on which model, for the cache's window. */
  private lastCall: { at: string; model: string | null } | null = null
  private turnStartedAt: string | null = null
  private turnTool: string | null = null
  private unansweredMail: UnansweredMail | null = null
  private readonly mailSeen = new Set<number>()
  private readonly asks = new AskCalls()
  private readonly changes = new ProjectChanges()

  constructor(
    private readonly feedSize: number,
    private readonly whole: boolean,
    private readonly results: boolean,
  ) {}

  push(row: MessageRow, parts: PartRow[], last: boolean): void {
    const message = parse(row.data)
    if (message === undefined) return
    const at = iso(row.at)
    this.touch(at)
    if (message.role === 'user') {
      this.pushPrompt(row.id, at, parts)
      return
    }
    if (message.role !== 'assistant') return
    this.unansweredMail = null
    this.pushStep(at, message)
    this.turnTool = null
    for (const part of parts) this.pushPart(part, last)
    const error = record(message.error)
    if (error !== undefined) this.pushError(at, error)
  }

  summary(): TranscriptSummary {
    return {
      contextTokens: this.contextTokens,
      contextWindow: null,
      compactions: 0,
      cache: this.cacheWindow(),
      // Its requests name every tool in full, ahead of the messages.
      toolsBreakCache: true,
      tokens: { ...this.tokens },
      turn: this.turnStartedAt === null ? null : { startedAt: this.turnStartedAt, tool: this.turnTool },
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
      gitBranch: null,
      workdir: this.workdir,
      ...(this.changes.edited && { edited: true as const }),
      model: this.model,
      unansweredMail: this.unansweredMail,
    }
  }

  /**
   * A user line the agent-bridge plugin posted mid-turn carries the chat's message in its text part's
   * `metadata.evenKeel.mail` (BTN-1323): it is the delivered message, not a new turn. Any other line starts a turn;
   * a resume repeating a message shows it no second time.
   */
  private pushPrompt(id: string, at: string, parts: PartRow[]): void {
    const texts = parts
      .map((part) => parse(part.data))
      .filter((part) => part?.type === 'text' && part.synthetic !== true && typeof part.text === 'string')
    const mail = texts.map((part) => record(record(part!.metadata)?.evenKeel)?.mail).find((each) => typeof each === 'string')
    if (typeof mail === 'string') {
      this.unansweredMail = { id, text: mail, at }
      this.pushMail(at, mail)
      return
    }
    this.unansweredMail = null
    const text = texts.map((part) => part!.text as string).join('\n\n')
    this.turnStartedAt = at
    this.turnTool = null
    this.checkpoint = null
    this.pullRequest = null
    this.noChanges = null
    this.changeMachine = null
    this.apiError = null
    if (this.pushMail(at, text)) return
    const line = userLine(at, text, this.asks.take(), this.whole)
    if (line !== null) this.addFeed(line)
  }

  /** A step's model and tokens: the context is what its request read, the totals add every step up. */
  private pushStep(at: string, message: Json): void {
    const path = record(message.path)
    if (typeof path?.cwd === 'string') this.workdir = path.cwd
    this.changes.at(path?.cwd)
    if (typeof message.modelID === 'string' && message.modelID !== '') {
      this.model = typeof message.providerID === 'string' && message.providerID !== '' ? `${message.providerID}/${message.modelID}` : message.modelID
    }
    const tokens = record(message.tokens)
    if (tokens === undefined) return
    const cache = record(tokens.cache)
    const read = count(cache?.read)
    const write = count(cache?.write)
    const context = count(tokens.input) + read + write
    if (context > 0) {
      this.contextTokens = context
      this.lastCall = { at, model: this.model }
    }
    this.tokens = {
      input: this.tokens.input + count(tokens.input),
      output: this.tokens.output + count(tokens.output) + count(tokens.reasoning),
      cacheRead: this.tokens.cacheRead + read,
      cacheWrite: this.tokens.cacheWrite + write,
    }
  }

  /** OpenCode writes no lifetime: it is the last call's model's (`opencodeTtl`); unknown — `null`, and the chain's 55 minutes. */
  private cacheWindow(): CacheWindow | null {
    const ttl = opencodeTtl(this.lastCall?.model ?? null)
    if (ttl === null || this.lastCall === null) return null
    return { ttl, until: new Date(Date.parse(this.lastCall.at) + TTL_MS[ttl]).toISOString() }
  }

  private pushPart(row: PartRow, last: boolean): void {
    const part = parse(row.data)
    if (part === undefined) return
    const at = iso(row.at)
    if (part.type === 'text' && typeof part.text === 'string' && part.synthetic !== true) {
      this.touch(at)
      this.lastReplyAt = at
      if (this.pushMail(at, part.text)) return
      const text = feedText(part.text, this.whole)
      if (text === '') return
      this.apiError = null
      this.addAction({ at, kind: 'text', text })
      this.lastMessage = part.text.trim().slice(0, MESSAGE_LIMIT)
      this.checkpoint = checkpointOf(part.text)
      this.note = messageNoteOf(part.text) ?? this.note
      this.pullRequest = pullRequestOf(part.text)
      this.noChanges = noChangesOf(part.text)
      this.changeMachine = changeMachineOf(part.text)
      return
    }
    if (part.type !== 'tool' || typeof part.tool !== 'string') return
    this.touch(at)
    this.lastReplyAt = at
    this.apiError = null
    this.checkpoint = null
    this.note = null
    this.pullRequest = null
    this.noChanges = null
    this.changeMachine = null
    const state = record(part.state) ?? {}
    const changed = typeof part.callID === 'string' ? part.callID : row.id
    const code = state.exitCode ?? record(state.metadata)?.exit
    this.changes.called(changed, part.tool, state.input, this.workdir ?? undefined)
    if (state.status === 'completed') this.changes.answered(changed, typeof code === 'number' && code !== 0)
    const { name, input } = claudeCall(part.tool, record(state.input) ?? {})
    const line: FeedLine = { at, kind: 'tool', text: describeTool(name, input, this.workdir ?? undefined) }
    if (name === SHELL && typeof input.command === 'string') {
      if (this.whole) line.detail = input.command
      this.advanceStage(stageOfCommand(input.command))
    } else if (EDITS.has(part.tool)) this.advanceStage('edit')
    else if (part.tool.endsWith('get_issue')) this.advanceStage('task')
    if (this.whole) Object.assign(line, callFacts(name, input, sizeOf(part.tool, record(state.input) ?? {})), typeof part.callID === 'string' ? { tool: part.callID } : {})
    const time = record(state.time)
    if (this.whole && typeof time?.start === 'number' && typeof time.end === 'number' && time.end >= time.start) line.took = time.end - time.start
    if (line.detail !== undefined && (state.status === 'completed' || state.status === 'error')) {
      const output = [state.outputTail, state.output, state.error].find((value): value is string => typeof value === 'string') ?? ''
      const exit = state.exitCode ?? record(state.metadata)?.exit
      const cut = output === state.outputTail && output.length >= OUTPUT_TAIL ? CUT_MARK : ''
      line.ended = callEnd(line.detail, state.status === 'error' || (typeof exit === 'number' && exit !== 0), cut + output)
    }
    const open = last && (state.status === 'running' || state.status === 'pending')
    if (this.whole) {
      const output = typeof state.output === 'string' ? state.output : typeof state.error === 'string' ? state.error : undefined
      if (this.results) {
        if (output !== undefined) line.result = output.trim()
        line.input = input
      }
      // A finished call may have no answer of its own (`nestedCalls`): it is not waiting, so it stays a plain call.
      const secret = open || output !== undefined ? secretLineOf(name, input, open ? undefined : output) : undefined
      if (secret !== undefined) line.secret = secret
    }
    if (state.status === 'completed') this.asks.called(typeof part.callID === 'string' ? part.callID : row.id, name, input, this.whole ? line : undefined)
    this.addAction(line)
    if (this.whole && typeof part.callID === 'string' && (row.images ?? 0) > 0) {
      const text = name === 'Read' && typeof input.file_path === 'string' ? input.file_path : ''
      this.addFeed({ at, kind: 'image', text, tool: part.callID, images: row.images })
    }
    // The agent-bridge package's plugin keeps what it put after the output in the call's metadata, which no tool writes;
    // the output itself is never read, so a tool that prints the mark from a file fakes no message.
    const mail = record(record(state.metadata)?.evenKeel)?.mail
    if (typeof mail === 'string') this.pushMail(at, mail)
    if (open) this.turnTool = line.text
    if (this.whole && state.status === 'error') {
      this.addFeed({ at, kind: 'failed', text: failureText(typeof state.error === 'string' ? state.error : ''), ...(typeof part.callID === 'string' ? { tool: part.callID } : {}) })
    }
  }

  pushTurnError({ at, error }: TurnError): void {
    const when = iso(at)
    this.touch(when)
    this.pushError(when, error)
  }

  private pushError(at: string, error: Json): void {
    const brief = flatten(errorText(error), TEXT_LIMIT)
    const full = JSON.stringify(error)
    const kind = copilotOffText(full) ? 'plan' : MODEL_REFUSAL.test(full) ? 'model' : !upstreamPool(full) && (CREDIT_TEXT.test(brief) || CREDIT_TEXT.test(full) || refusalOf(error) === 'credit') ? 'credit' : isSpendingLimit(brief) || isSpendingLimit(full) ? 'spend' : isTransientError(full) ? 'transient' : LIMIT_TEXT.test(brief) || limitError(error) ? 'limit' : refusedSignIn(error, full) ? 'auth' : 'error'
    const refused = /The '([^']+)' model is not supported/i.exec(full)?.[1]
    const diagnostic = kind === 'plan' ? notice('account.copilotOff', {}) : kind === 'model' ? notice('chain.modelUnavailable', { model: this.model ?? (refused === undefined ? 'OpenAI' : `openai/${refused}`), agent: 'OpenCode' }) : error.evenKeelStreamError === true && kind === 'error' ? notice('opencode.streamError', {}) : undefined
    const resetsAt = record(error.data)?.resetsAt
    const text = diagnostic !== undefined ? englishOf(diagnostic) : kind === 'limit' && typeof resetsAt === 'string' ? withResetIn(brief, at, resetsAt) : brief
    this.apiError = { kind, text, at, ...(diagnostic === undefined ? {} : { notice: diagnostic }) }
    this.addAction({ at, kind: 'error', text, ...(diagnostic === undefined ? {} : { notice: diagnostic }) })
  }

  /** The chat's messages handed to the session, as the user's prompts, each id once; whether `text` held any. */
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

/** A call as the feed knows it: OpenCode's tool under Claude Code's name, its input under Claude Code's keys. */
export function claudeCall(tool: string, input: Json): { name: string; input: Json } {
  const known = TOOLS[tool]
  if (known === undefined) return { name: tool, input }
  return { name: known.name, input: Object.fromEntries(Object.entries(input).map(([key, value]) => [known.keys[key] ?? key, value])) }
}

function sizeOf(tool: string, input: Json): EditSize | undefined {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (tool === 'edit') return diffSize(text(input.oldString), text(input.newString))
  if (tool === 'write') return { added: lineCount(text(input.content)), removed: 0 }
  return undefined
}

/** An API error of a step: `{ name, data: { message } }`; the message is often the provider's JSON answer as a string. */
/** A 429, or OpenCode Zen's spent free allowance (`FreeUsageLimitError`) named anywhere in the answer, worded as it may be. */
function limitError(error: Json): boolean {
  return record(error.data)?.statusCode === 429 || refusalOf(error) === 'limit' || LIMIT_TYPE.test(JSON.stringify(error))
}

/** OpenCode Zen answers 401 to these too: no money, a spent cap, a model it does not serve. No new key mends them. */
const ZEN_NOT_THE_KEY = /CreditsError|MonthlyLimitError|UserLimitError|ModelError/

/** The provider refused the key or the sign-in: by the answer's status, without one by OpenCode 2's own type. */
function refusedSignIn(error: Json, full: string): boolean {
  if (ZEN_NOT_THE_KEY.test(full)) return false
  const status = record(error.data)?.statusCode
  return typeof status === 'number' ? refusedStatus(status, full) : error.name === 'provider.auth'
}

/**
 * OpenRouter's temporary refusal of a shared upstream pool: its response body carries the upstream provider's own
 * answers (`metadata.previous_errors`), which may speak of a quota or billing that is not the key's.
 */
function upstreamPool(full: string): boolean {
  return /upstream_provider_shared_pool/.test(full)
}

function errorText(error: Json): string {
  const message = record(error.data)?.message
  const text = typeof message === 'string' && message !== '' ? message : typeof error.name === 'string' ? error.name : 'error'
  if (!text.trimStart().startsWith('{')) return text
  try {
    const inner = record(record(JSON.parse(text))?.error)?.message
    return typeof inner === 'string' && inner !== '' ? inner : text
  } catch {
    return text
  }
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

function parse(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return record(value)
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
