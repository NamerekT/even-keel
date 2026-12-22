import { cloudErrorNotice } from '../account/cloud-errors.js'
import { badgeActionOf } from '../badge/action.js'
import type { BadgeAction } from '../badge/model.js'
import { statusAsked, statusLineIn, statusTextOf, withoutStatusLine, type BadgeStatus } from '../badge/status.js'
import { isSpendingLimit } from '../limits/spending.js'
import { notice, type Notice } from '../notice/notice.js'
import type { UnansweredMail } from '../state.js'
import { isTransientError } from './transient.js'
import { questionsOf, replyParts, toolAnswers, type Ask, type AskAnswers } from './ask.js'
import { cliPrompt, isLocalOutput, typedCommand } from './cliCommand.js'
import { typedText } from './commandPrompt.js'
import { mailIn } from './mail.js'
import {
  blocksOf,
  describeTool,
  editSize,
  flatten,
  imagesOf,
  parseEntry,
  subjectOf,
  type ContentBlock,
  type EditSize,
  type Entry,
  type Usage,
} from './entry.js'
import { remoteUrlOf } from './remote.js'
import { SHARE_TOOL, shareOf, type Share } from './share.js'
import { withoutToolHint } from './tool-hint.js'

export type Stage = 'task' | 'recon' | 'edit' | 'test' | 'commit' | 'merge'
/**
 * `credit` — spent API credit; `spend` — a specified API spending cap, even when the CLI reports `unknown`; `plan` — a
 * subscription the CLI may not use, its plan run out or unpaid (BTN-2013).
 */
export type ApiErrorKind = 'limit' | 'credit' | 'spend' | 'transient' | 'model' | 'auth' | 'plan' | 'error'

const API_ERROR_KINDS = new Map<unknown, ApiErrorKind>([
  ['rate_limit', 'limit'],
  // An error like any other for the session; the account on a long token learns from it that the token is refused (BTN-1005).
  ['authentication_failed', 'auth'],
  ['billing_error', 'credit'],
  ['oauth_org_not_allowed', 'plan'],
  ['overloaded_error', 'transient'],
  // The CLI's class of a 5xx or a dropped connection; a refused request is `invalid_request` (BTN-1998).
  ['server_error', 'transient'],
])

/** A stream the CLI lost mid-response: its own fields, whatever `error` says (BTN-1998). */
const isStreamCut = (entry: Entry): boolean => entry.apiError === 'connection_failed' || typeof entry.streamCutCause === 'string'

export interface FeedLine {
  at: string
  /** A service diagnostic translated by the page. */
  notice?: Notice
  /**
   * `image` and `failed` only in a whole transcript: the result of call `tool` holds pictures, or is an error.
   * `compact` — the context was compacted here, drawn as a divider; its summary stays out of the feed (BTN-1703).
   */
  kind: 'text' | 'tool' | 'error' | 'prompt' | 'answer' | 'image' | 'failed' | 'compact'
  /** A compact line: the tokens the compaction took off the context, when the transcript tells them. */
  saved?: number
  /**
   * For a prompt or an answer, only the user's own words: Even Keel's lines around a reply, its answers and files are
   * left out. For an image line, the name of the file the call read, empty for other tools. For a failed line, the error.
   */
  text: string
  /** The whole shell command of a tool line, only in a whole transcript. */
  detail?: string
  /** A failed line of a command that the end of its turn killed, not one that failed on its own. */
  interrupted?: true
  /** A failed line of a call the CLI held for approval and refused itself once it stopped waiting (EKR-140). */
  expired?: true
  /** The id of the call of a tool line, an image line or a failed line, only in a whole transcript. */
  tool?: string
  /** The tool a tool line calls, only in a whole transcript. */
  name?: string
  /** What the call is about (`subjectOf`), only in a whole transcript. */
  subject?: string
  /** The lines an edit of a tool line adds and removes, only in a whole transcript. */
  added?: number
  removed?: number
  /** How many pictures an image line has; the page fetches them by the call's id, the data stays in the transcript. */
  images?: number
  /** The questions of an `AskUserQuestion` tool line, only in a whole transcript. */
  ask?: Ask
  /** An answer line: the question it answers (unknown for a question the transcript lost) and its answers, by question text. */
  answers?: { ask?: string; answers: AskAnswers }
  /** The paths of the files the user sent along with a prompt or an answer. */
  files?: string[]
  /** A prompt or an answer the chat's mail or the CLI's queue gave a running turn: it begins no turn of its own (BTN-1718). */
  midTurn?: true
  /** The files a `SendUserFile` tool line sent the user, only in a whole transcript; the page fetches them by the call's id. */
  share?: Share
  /** A tool line as the README badge may publish it (`badgeActionOf`, BTN-915); absent on lines of agents that do not set it. */
  badge?: BadgeAction
  /**
   * Of a whole transcript whose entries carry a `uuid` (Claude's): the line's entry is the N-th such one of the file, so
   * a reader of the same entries elsewhere (Tally keeps only those) numbers it alike (BTN-1781). Absent — the agent's
   * entries have no ids.
   */
  entry?: number
  /** The output of a tool line's call, uncut, only in a read for the logbook that asks for results (`FeedExtras.results`). */
  result?: string
  /**
   * The session this line was read of, only in a read with `FeedExtras.earlier`: one the read session was copied from,
   * whose file `entry` counts in. Absent — the session's own line.
   */
  earlier?: string
}

/** What a read of a whole transcript adds to its lines: the first two for the logbook (BTN-1879), the last for the page. */
export interface FeedExtras {
  /** Tool lines carry their call's output (`FeedLine.result`). */
  results?: boolean
  /** The feed carries its subagents' own feeds (`Feed.subagents`). */
  subagents?: boolean
  /** The feed opens with the lines of the sessions this one is a copy of (EKR-243), where the agent makes copies (Claude). */
  earlier?: boolean
}

/** A subagent's own feed, numbered on its own: the main feed's numbers stay the same with it and without. */
export interface SubagentFeed {
  /** The agent's id of the subagent, as its transcript names it. */
  id: string
  /** Its kind and what it was asked to do, as the call that started it says; absent — unknown. */
  type?: string
  description?: string
  /** The id of the main feed's call that started it (`FeedLine.tool`); absent — unknown. */
  call?: string
  lines: FeedLine[]
}

export interface TokenTotals {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** A prompt cache's lifetime: Claude's five minutes or hour, Copilot's half hour (`docs/sessions/cache.md`, "Every agent's cache"). */
export type CacheTtl = '5m' | '30m' | '1h'

export interface CacheWindow {
  ttl: CacheTtl
  until: string
}

/** The last turn of a session, begun by the last prompt; whether it still runs is the lamp's call. */
export interface Turn {
  startedAt: string
  /** The tool line of a call that has no result yet; `null` while the model writes or thinks. */
  tool: string | null
  /** Claude wrote the turn's `turn_duration` line: it has ended, though a background job may still run (BTN-1507). */
  ended?: true
  /** The user's messages the CLI queued mid-turn and the session has not taken yet (Claude's `queue-operation`); absent — none. */
  queued?: FeedLine[]
}

/** The lines of a whole transcript from some line on, and its last turn for the chat's turn line. */
export interface Feed {
  lines: FeedLine[]
  turn: Turn | null
  /**
   * Only in a read that asks for them (`FeedExtras.subagents`): empty — the session started none; absent in such a read —
   * the agent keeps no subagents' transcripts (Codex).
   */
  subagents?: SubagentFeed[]
}

export interface TranscriptSummary {
  contextTokens: number
  /**
   * `contextTokens` is an estimate: Claude compacted the context and no answer after it is read yet (EKR-206). The page
   * shows it, a checkpoint is never asked by it; absent — the size the last answer reported.
   */
  contextEstimated?: true
  /** The model's context window as the transcript gives it (Codex); `null` — it does not, the agent is asked (`docs/sessions/models.md`). */
  contextWindow: number | null
  /** How many times the session's context was compacted: Claude's `compact_boundary`, Codex's `compacted` line. */
  compactions: number
  cache: CacheWindow | null
  tokens: TokenTotals
  turn: Turn | null
  action: FeedLine | null
  stage: Stage | null
  feed: FeedLine[]
  remoteUrl: string | null
  remoteLost: boolean
  apiError: { kind: ApiErrorKind; text: string; at: string; notice?: Notice } | null
  lastMessage: string | null
  checkpoint: string | null
  /** The path of the last response's `PULL REQUEST: <path>` line: PR mode's mark of a task done (BTN-205). */
  pullRequest: string | null
  /** The reason of the last response's `NO CHANGES: <why>` line: a task done with nothing to merge (EKR-10); `''` — none given. */
  noChanges: string | null
  /** An `AskUserQuestion` is waiting for the user's choice. */
  asking: boolean
  /** The `AskUserQuestion` waiting for the user's choice. */
  ask: Ask | null
  firstActivityAt: string | null
  lastActivityAt: string | null
  lastReplyAt: string | null
  gitBranch: string | null
  workdir: string | null
  /** The model of the last answer (Claude) or turn (Codex), as the agent names it; `null` — none yet. */
  model: string | null
  /** The model's name in the agent's own catalogue (OpenCode's models.dev copy); absent — the agent keeps none, or it names no such model. */
  modelTitle?: string
  /** The reasoning effort of the last answer (Claude) or turn (Codex); `null` — none written yet; absent — the agent writes none. */
  effort?: string | null
  /**
   * The last `status: …` line the session wrote on a hook's request, for the README badge (BTN-932); `null` — none, or
   * the last one cannot be drawn; absent — the agent's transcript is not read for it, so it is never asked.
   */
  badgeStatus?: BadgeStatus | null
  /**
   * The command of the last call started in the background (a shell's `run_in_background`, a `Monitor`), flattened;
   * `null` — none; absent — the agent's transcript is not read for it (only Claude's `shell` status waits on one).
   */
  backgroundCommand?: string | null
  /** The ids of the last calls whose approval the CLI stopped waiting for (EKR-140); absent — the agent's transcript is not read for them. */
  expiredApprovals?: string[]
  /**
   * The chat's message OpenCode's plugin posted as the user's line mid-turn (BTN-1323), when that line is the session's
   * last row with no answer after it: the turn ended before the model took it. `null` — none; absent — the agent posts none.
   */
  unansweredMail?: UnansweredMail | null
}

/** How many recent lines a live session's summary keeps (`TranscriptSummary.feed`). */
export const FEED_SIZE = 30
const BACKGROUND_LIMIT = 200
const TEXT_LIMIT = 500
/** The most of a session's last message that is kept: an answer goes to the tracker as one comment (BTN-883). */
export const MESSAGE_LIMIT = 30_000
const ERROR_LIMIT = 2000
const WRAP_UP_TEXT = 'Usage limit reached: Claude Code told the session to wrap up the turn'
const REMOTE_DROPPED = 'Remote Control disconnected'
const IDLE_NOTICE = '[Cross-session idle notice]'
// The path is optional (BTN-1046): a note kept through `handoff_write` has none.
const CHECKPOINT_LINE = /^[`*_]*CHECKPOINT:[`*_]*(?:\s*[`*_]*([^`*\s][^`*]*?))?[`*_]*$/
const PULL_REQUEST_LINE = /^[`*_]*PULL REQUEST:[`*_]*\s*[`*_]*([^`*\s][^`*]*?)[`*_]*$/
const NO_CHANGES_LINE = /^([`*_]*)NO CHANGES:([`*_]*)(.*)$/
// The mark of a project without git (BTN-883); what follows it is optional.
const TASK_DONE_LINE = /^([`*_]*)TASK DONE(?::|(?=[`*_]*$))([`*_]*)(.*)$/
const CONTEXT_BLOCK = /^<([a-z][\w-]*)\b[^>]*>[\s\S]*<\/\1>$/
const ASK_TOOL = 'AskUserQuestion'
/** CLI 2.1.3xx: "…and no person did (the permission prompt timed out, or none was shown)" — or "…this session cannot prompt". */
const EXPIRED_APPROVAL = /\bthe permission prompt timed out\b/
const EXPIRED_KEPT = 10
const SHELLS =new Set(['Bash', 'PowerShell'])
export const TTL_MS:Record<CacheTtl, number> ={ '5m': 5 * 60_000, '30m': 30 * 60_000, '1h': 60 * 60_000 }
const STAGE_RANK: Record<Stage, number> = { task: 0, recon: 1, edit: 2, test: 3, commit: 4, merge: 5 }

export class TranscriptFold {
  private readonly usageById = new Map<string, Usage>()
  private lastUsage: Usage | undefined
  private lastAnswerId: string | null = null
  private lastRequestAt: string | null = null
  private cacheTtl: CacheTtl | null = null
  private compactions = 0
  /** The context of the session's first answer: the system prompt, the tools and the task, which a compaction keeps. */
  private baseContext: number | undefined
  /** The messages' tokens a compaction left, until the next answer tells the whole context; `undefined` — none is waited for. */
  private compactedTo: number | undefined
  private feed: FeedLine[] = []
  private action: FeedLine | null = null
  private stage: Stage | null = null
  private remoteUrl: string | null = null
  private remoteLost = false
  private apiError: TranscriptSummary['apiError'] = null
  private wrapUp: TranscriptSummary['apiError'] = null
  private lastMessage: string | null = null
  private checkpoint: string | null = null
  private pullRequest: string | null = null
  private noChanges: string | null = null
  /** The `AskUserQuestion` call that has no result yet. */
  private openAsk: Ask | null = null
  /** An `AskUserQuestion` whose call ended without the user's answer: the next prompt answers it. */
  private strayAsk: Ask | null = null
  private firstActivityAt: string | null = null
  private lastActivityAt: string | null = null
  private lastReplyAt: string | null = null
  private gitBranch: string | null = null
  private workdir: string | null = null
  private model: string | null = null
  private effort: string | null = null
  /** The file name of each `Read` call of a whole transcript, until its result comes. */
  private readonly readFiles = new Map<string, string>()
  private turnStartedAt: string | null = null
  private turnEnded = false
  /** The turn was started by a slash command and the model has not answered in it: a built-in command's output ends it. */
  private commandTurn = false
  private readonly mailSeen = new Set<number>()
  /** A hook asked for a `status: …` line in this turn and none came yet. */
  private statusAsked = false
  private badgeStatus: BadgeStatus | null = null
  private backgroundCommand: string | null = null
  /** The tool lines of the turn's calls that have no result yet, by call id. */
  private readonly runningTools = new Map<string, string>()
  /** The tool of each call that has no result yet, by call id: an expired approval names it. */
  private readonly callTools = new Map<string, string>()
  /** The calls whose approval the CLI stopped waiting for, the latest last (EKR-140). */
  private expiredApprovals: string[] = []
  /** The CLI's queue of messages for the session, in order; `line` — `null` for one that is not the user's. */
  private readonly queue: { content: string | undefined; line: FeedLine | null }[] = []
  private summed: TranscriptSummary | undefined
  /** The entries with a `uuid` pushed so far: the number of a whole transcript's lines (`FeedLine.entry`). */
  private entries = 0
  /** The tool lines waiting for their call's output, by call id: only with `results`. */
  private readonly callLines = new Map<string, FeedLine>()

  /**
   * `whole` keeps texts and prompts as written and adds shell commands to tool lines. `expand` gives the prompt a
   * `promptPointer` stands for: the server passes `expandPromptFile`, kept out of this module because the page imports it.
   * `extras.results` (with `whole`) puts each call's output on its tool line; `sidechain` reads a subagent's own file,
   * whose every entry is marked a sidechain.
   */
  constructor(
    private readonly feedSize = FEED_SIZE,
    private readonly whole = false,
    private readonly expand: (text: string, cwd: string | undefined) => string = (text) => text,
    private readonly extras: { results?: boolean; sidechain?: boolean } = {},
  ) {}

  push(line: string): void {
    const entry = parseEntry(line)
    if (entry !== undefined) this.pushEntry(entry)
  }

  pushEntry(entry: Entry): void {
    this.summed = undefined
    if (entry.isSidechain === true && this.extras.sidechain !== true) return
    if (typeof entry.uuid === 'string') this.entries++
    if (typeof entry.gitBranch === 'string' && entry.gitBranch !== '') this.gitBranch = entry.gitBranch
    if (typeof entry.cwd === 'string' && entry.cwd !== '') this.workdir = entry.cwd

    if (entry.type === 'bridge-session' && typeof entry.bridgeSessionId === 'string') {
      this.remoteUrl = remoteUrlOf(entry.bridgeSessionId)
      return
    }
    if (entry.type === 'attachment' && entry.attachment?.type === 'remote_session_change' && typeof entry.attachment.url === 'string') {
      this.remoteUrl = entry.attachment.url
      this.remoteLost = false
      return
    }
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') {
      this.compactions++
      const left = entry.compactMetadata?.postTokens
      this.compactedTo = typeof left === 'number' ? left : 0
      const saved = savedOf(entry.compactMetadata)
      this.addFeed({ at: entry.timestamp ?? '', kind: 'compact', text: '', ...(saved !== undefined && { saved }) })
      return
    }
    if (entry.type === 'system' && entry.subtype === 'turn_duration') {
      this.turnEnded = this.turnStartedAt !== null
      return
    }
    if (entry.type === 'system' && entry.subtype === 'local_command') {
      this.endCommandTurn()
      return
    }
    if (entry.type === 'system' && typeof entry.content === 'string' && entry.content.startsWith(REMOTE_DROPPED)) {
      this.remoteLost = true
      return
    }
    if (entry.type === 'attachment' && entry.attachment?.type?.startsWith('hook_') === true) {
      const text = stringsOf(entry.attachment).join('\n')
      if (statusAsked(text)) this.statusAsked = true
      this.pushMail(entry.timestamp ?? '', text, this.running())
      return
    }
    if (entry.type === 'attachment' && entry.attachment?.type === 'queued_command') {
      this.pushQueued(entry.timestamp ?? '', entry.attachment)
      return
    }
    if (entry.type === 'queue-operation') {
      this.pushQueueOperation(entry)
      return
    }
    if (entry.type !== 'assistant' && entry.type !== 'user') return
    if (typeof entry.timestamp === 'string') {
      this.firstActivityAt ??= entry.timestamp
      this.lastActivityAt = entry.timestamp
    }
    if (entry.type === 'assistant') this.pushAssistant(entry)
    else this.pushUser(entry)
  }

  /**
   * Kept until the next line: the machine's facts ask every session's summary on each pass (BTN-1254). Callers share
   * the object and must not change it.
   */
  summary(): TranscriptSummary {
    return (this.summed ??= this.sum())
  }

  private sum(): TranscriptSummary {
    const tokens: TokenTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    for (const usage of this.usageById.values()) {
      tokens.input += usage.input_tokens ?? 0
      tokens.output += usage.output_tokens ?? 0
      tokens.cacheRead += usage.cache_read_input_tokens ?? 0
      tokens.cacheWrite += usage.cache_creation_input_tokens ?? 0
    }
    const answered = contextOf(this.lastUsage)
    const cache =
      this.cacheTtl === null || this.lastRequestAt === null
        ? null
        : { ttl: this.cacheTtl, until: new Date(Date.parse(this.lastRequestAt) + TTL_MS[this.cacheTtl]).toISOString() }
    return {
      contextTokens: this.compactedTo === undefined ? answered : Math.min(answered, (this.baseContext ?? 0) + this.compactedTo),
      ...(this.compactedTo !== undefined && { contextEstimated: true as const }),
      contextWindow: null,
      compactions: this.compactions,
      cache,
      tokens,
      turn:
        this.turnStartedAt === null
          ? null
          : {
              startedAt: this.turnStartedAt,
              tool: [...this.runningTools.values()].pop() ?? null,
              ...(this.turnEnded && { ended: true as const }),
              ...queuedOf(this.queue),
            },
      action: this.action,
      stage: this.stage,
      feed: [...this.feed],
      remoteUrl: this.remoteUrl,
      remoteLost: this.remoteLost,
      apiError: this.apiError ?? this.wrapUp,
      lastMessage: this.lastMessage,
      checkpoint: this.checkpoint,
      pullRequest: this.pullRequest,
      noChanges: this.noChanges,
      asking: this.openAsk !== null,
      ask: this.openAsk,
      firstActivityAt: this.firstActivityAt,
      lastActivityAt: this.lastActivityAt,
      lastReplyAt: this.lastReplyAt,
      gitBranch: this.gitBranch,
      workdir: this.workdir,
      model: this.model,
      effort: this.effort,
      badgeStatus: this.badgeStatus,
      backgroundCommand: this.backgroundCommand,
      expiredApprovals: [...this.expiredApprovals],
    }
  }

  private pushAssistant(entry: Entry): void {
    this.commandTurn = false
    const at = entry.timestamp ?? ''
    const blocks = blocksOf(entry.message?.content)

    if (entry.isApiErrorMessage === true) {
      const text = flatten(blocks.map((block) => block.text ?? '').join(' '), TEXT_LIMIT) || String(entry.error)
      // A cloud's refusal, its throttling too, is an error with its own message: a cloud has no reset to wait out (BTN-822).
      const cloud = cloudErrorNotice(text)
      const kind = cloud !== undefined ? 'error' : isSpendingLimit(text) ? 'spend' : isStreamCut(entry) ? 'transient' : API_ERROR_KINDS.get(entry.error) ?? (isTransientError(text) ? 'transient' : 'error')
      this.apiError = { kind, text, at, ...(cloud !== undefined && { notice: cloud }) }
      this.addAction({ at, kind: 'error', text, ...(cloud !== undefined && { notice: cloud }) })
      return
    }
    if (entry.message?.model === '<synthetic>') return

    if (typeof entry.message?.model === 'string' && entry.message.model !== '') this.model = entry.message.model
    if (typeof entry.effort === 'string' && entry.effort !== '') this.effort = entry.effort
    this.apiError = null
    if (entry.timestamp !== undefined) this.lastReplyAt = entry.timestamp
    const usage = entry.message?.usage
    if (usage !== undefined) {
      this.lastUsage = usage
      this.baseContext ??= contextOf(usage)
      this.compactedTo = undefined
      this.cacheTtl = writtenTtl(usage) ?? this.cacheTtl
      const id = entry.message?.id
      if (typeof id === 'string') {
        this.usageById.set(id, usage)
        if (id !== this.lastAnswerId) {
          this.lastAnswerId = id
          this.lastRequestAt = entry.timestamp ?? null
        }
      }
    }

    for (const block of blocks) {
      if (block.type === 'text') {
        const text = this.textOf(this.withoutStatus(at, block.text ?? ''))
        if (text === '') continue
        this.addAction({ at, kind: 'text', text })
        this.lastMessage = (block.text ?? '').trim().slice(0, MESSAGE_LIMIT)
        this.checkpoint = checkpointOf(block.text ?? '')
        this.pullRequest = pullRequestOf(block.text ?? '')
        this.noChanges = noChangesOf(block.text ?? '')
      } else if (block.type === 'tool_use' && typeof block.name === 'string') {
        this.checkpoint = null
        this.pullRequest = null
        this.noChanges = null
        const input = block.input ?? {}
        const line: FeedLine = { at, kind: 'tool', text: describeTool(block.name, input, entry.cwd), badge: badgeActionOf(block.name, input, entry.cwd) }
        if (this.whole && SHELLS.has(block.name) && typeof input.command === 'string') line.detail = input.command
        if (this.whole) Object.assign(line, callFacts(block.name, input, editSize(block.name, input)))
        if (this.whole && typeof block.id === 'string') {
          line.tool = block.id
          if (this.extras.results === true) this.callLines.set(block.id, line)
          if (block.name === 'Read' && typeof input.file_path === 'string') this.readFiles.set(block.id, input.file_path.split(/[\\/]/).pop()!)
        }
        if (this.whole && block.name === SHARE_TOOL) line.share = shareOf(input, entry.cwd ?? '')
        // A call without a single question (input the CLI could not parse, BTN-304) is no question: an ordinary tool and its error.
        const questions = block.name === ASK_TOOL ? questionsOf(input) : []
        if (questions.length > 0) {
          this.openAsk = { id: block.id ?? ASK_TOOL, questions }
          this.strayAsk = null
          if (this.whole) line.ask = this.openAsk
        }
        const background = backgroundCommandOf(block.name, input)
        if (background !== null) this.backgroundCommand = background
        if (typeof block.id === 'string') {
          this.runningTools.set(block.id, line.text)
          this.callTools.set(block.id, block.name)
        }
        this.addAction(line)
        this.advanceStage(stageOf(block.name, input))
      }
    }
  }

  private pushUser(entry: Entry): void {
    if (this.whole) this.pushImages(entry)
    for (const block of blocksOf(entry.message?.content)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const call = this.callLines.get(block.tool_use_id)
      if (call !== undefined) {
        this.callLines.delete(block.tool_use_id)
        call.result = resultText(block.content)
      }
      this.runningTools.delete(block.tool_use_id)
      const name = this.callTools.get(block.tool_use_id)
      this.callTools.delete(block.tool_use_id)
      const expired = block.is_error === true && isExpiredApproval(block.content)
      if (expired) this.expiredApprovals = [...this.expiredApprovals, block.tool_use_id].slice(-EXPIRED_KEPT)
      // A question's error result is how a stop or a resume delivers its answer (BTN-220): the answer line tells the rest.
      if (this.whole && block.is_error === true && block.tool_use_id !== this.openAsk?.id) {
        const at = entry.timestamp ?? ''
        this.addFeed({ at, kind: 'failed', text: failureText(block.content), tool: block.tool_use_id, ...(expired && { expired: true as const }) })
        if (expired) this.addFeed({ at, kind: 'error', text: '', notice: notice('session.approvalExpired', { tool: name ?? '?' }) })
      }
    }
    const ask = this.openAsk
    const askResult = ask === null ? undefined : blocksOf(entry.message?.content).find((block) => block.type === 'tool_result' && block.tool_use_id === ask.id)
    if (ask !== null && askResult !== undefined) {
      this.openAsk = null
      const answers = toolAnswers(entry.toolUseResult)
      // The mailbox hook turned the question down with the user's message: nothing is left to answer (BTN-181).
      const declined = askResult.is_error === true && this.pushMail(entry.timestamp ?? '', failureText(askResult.content, Infinity), true)
      if (answers !== null) this.addFeed({ at: entry.timestamp ?? '', kind: 'answer', text: '', answers: { ask: ask.id, answers } })
      else if (!declined) this.strayAsk = ask
    }
    const content = entry.message?.content
    if (typeof content === 'string' && isLocalOutput(content)) {
      this.endCommandTurn()
      return
    }
    const mailed = isPrompt(content) && this.pushMail(entry.timestamp ?? '', promptOf(content), false)
    if (startsPeerTurn(entry)) this.startTurn(entry.timestamp ?? '')
    if (mailed) return
    if (entry.usageLimitNote === 'wrap_up') {
      const at = entry.timestamp ?? ''
      this.wrapUp = { kind: 'limit', text: WRAP_UP_TEXT, at }
      this.addAction({ at, kind: 'error', text: WRAP_UP_TEXT })
    } else if (entry.isMeta !== true && isPrompt(entry.message?.content)) {
      this.startTurn(entry.timestamp ?? '')
      this.commandTurn = typeof content === 'string' && typedCommand(content) !== null
      if (entry.origin?.kind !== undefined && entry.origin.kind !== 'human') return
      // The summary a compaction resumes from is written as the user's line; the divider of its boundary stands for it.
      if (entry.isCompactSummary === true) return
      const answered = this.openAsk ?? this.strayAsk
      this.openAsk = null
      this.strayAsk = null
      const prompt = withoutToolHint(this.expand(cliPrompt(promptOf(content)), entry.cwd))
      const line = userLine(entry.timestamp ?? '', prompt, answered, (text) => this.textOf(text))
      if (line !== null) this.addFeed(line)
    }
  }

  private startTurn(at: string): void {
    this.wrapUp = null
    this.checkpoint = null
    this.pullRequest = null
    this.noChanges = null
    this.turnStartedAt = at
    this.turnEnded = false
    this.commandTurn = false
    this.statusAsked = false
    this.runningTools.clear()
    this.callTools.clear()
  }

  // A line of its own after the tool line, not a mark on it: the page reads lines only once, and the result comes later.
  private pushImages(entry: Entry): void {
    for (const block of blocksOf(entry.message?.content)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const images = imagesOf(block.content).length
      if (images === 0) continue
      const text = this.readFiles.get(block.tool_use_id) ?? ''
      this.readFiles.delete(block.tool_use_id)
      this.addFeed({ at: entry.timestamp ?? '', kind: 'image', text, tool: block.tool_use_id, images })
    }
  }

  /**
   * The chat's messages a hook of the mailbox gave the session, as the user's prompts, each id once; whether `text`
   * held any. Read only where a hook's text lands, never from a tool's output: a Read of the source holds the mark too.
   */
  private pushMail(at: string, text: string, midTurn: boolean): boolean {
    const found = mailIn(text)
    for (const { id, prompt } of found) {
      if (this.mailSeen.has(id)) continue
      this.mailSeen.add(id)
      this.addUserLine(userLine(at, prompt, null, (each) => this.textOf(each)), midTurn)
    }
    return found.length > 0
  }

  /**
   * A message from Remote Control or the terminal that came mid-turn: no `user` line, only this attachment. One Even
   * Keel wrote into the inbox socket comes from a peer, and only its mark tells it (BTN-1322).
   */
  private pushQueued(at: string, attachment: NonNullable<Entry['attachment']>): void {
    const prompt = cliPrompt(promptOf(attachment.prompt))
    if (this.pushMail(at, prompt, this.running())) return
    const kind = attachment.origin?.kind
    if (kind !== undefined && kind !== 'human') return
    // The notice the CLI queues after a resume about the last process's background command has no origin (BTN-1504).
    if (attachment.commandMode === 'task-notification') return
    this.addUserLine(userLine(at, prompt, null, (text) => this.textOf(text)), this.running())
  }

  private addUserLine(line: FeedLine | null, midTurn: boolean): void {
    if (line !== null) this.addFeed(midTurn ? { ...line, midTurn } : line)
  }

  /** A built-in command runs without the model: its output is the end of the turn its line started. */
  private endCommandTurn(): void {
    if (this.commandTurn) this.turnEnded = true
  }

  private running(): boolean {
    return this.turnStartedAt !== null && !this.turnEnded
  }

  /**
   * A message sent mid-turn is queued first and taken after the running tool call (`remove`, absorbed into the turn)
   * or at the end of the turn (`dequeue`, a new turn): until then the chat shows it as waiting, not in the feed.
   */
  private pushQueueOperation(entry: Entry): void {
    const content = typeof entry.content === 'string' ? entry.content : undefined
    if (entry.operation === 'enqueue') {
      // A message through the inbox is the chat's, already shown there as delivered.
      const user = content !== undefined && !isContextBlock(content) && !isIdleNotice(content) && mailIn(content).length === 0
      this.queue.push({ content, line: user ? userLine(entry.timestamp ?? '', cliPrompt(content), null, (text) => this.textOf(text)) : null })
      return
    }
    if (entry.operation !== 'dequeue' && entry.operation !== 'remove') return
    const index = content === undefined ? 0 : Math.max(0, this.queue.findIndex((each) => each.content === content))
    this.queue.splice(index, 1)
  }

  /**
   * Takes the `status: …` line a hook asked for in this turn and returns the text without it; a line nobody asked for
   * is ordinary text (BTN-932).
   */
  private withoutStatus(at: string, text: string): string {
    if (!this.statusAsked) return text
    const line = statusLineIn(text)
    if (line === null) return text
    this.statusAsked = false
    const status = statusTextOf(line)
    this.badgeStatus = status === null ? null : { text: status, at }
    return withoutStatusLine(text)
  }

  private textOf(text: string): string {
    return this.whole ? text.trim() : flatten(text, TEXT_LIMIT)
  }

  private addAction(line: FeedLine): void {
    this.action = line
    this.addFeed(line)
  }

  private addFeed(line: FeedLine): void {
    if (this.whole && this.entries > 0) line.entry = this.entries
    this.feed.push(line)
    if (this.feed.length > this.feedSize) this.feed = this.feed.slice(-this.feedSize)
  }

  private advanceStage(next: Stage | undefined): void {
    if (next === undefined) return
    if (this.stage === null || STAGE_RANK[next] >= STAGE_RANK.edit || STAGE_RANK[next] > STAGE_RANK[this.stage]) {
      this.stage = next
    }
  }
}

const contextOf = (usage: Usage | undefined): number =>
  (usage?.input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0)

/** The tokens a `compact_boundary` took off the context: `preTokens − postTokens`; unknown without both. */
function savedOf(metadata: Entry['compactMetadata']): number | undefined {
  const pre = metadata?.preTokens
  const post = metadata?.postTokens
  if (typeof pre !== 'number' || typeof post !== 'number' || pre <= post) return undefined
  return pre - post
}

/**
 * The feed line of a prompt: an answer when it answers `answered` or carries the answers of a lost question, else a
 * prompt; `null` for a prompt with nothing of the user's in it.
 */
export function userLine(at: string, prompt: string, answered: Ask | null, textOf: (text: string) => string): FeedLine | null {
  if (prompt.trim() === '') return null
  const reply = replyParts(prompt, answered)
  const text = textOf(typedText(reply.text))
  const files = reply.files.length > 0 ? { files: reply.files } : {}
  if (answered !== null) return { at, kind: 'answer', text, answers: { ask: answered.id, answers: reply.answers }, ...files }
  if (Object.keys(reply.answers).length > 0) return { at, kind: 'answer', text, answers: { answers: reply.answers }, ...files }
  if (text === '' && reply.files.length === 0) return null
  return { at, kind: 'prompt', text, ...files }
}

function backgroundCommandOf(name: string, input: Record<string, unknown>): string | null {
  if (typeof input.command !== 'string') return null
  const background = name === 'Monitor' || (SHELLS.has(name) && input.run_in_background === true)
  return background ? flatten(input.command, BACKGROUND_LIMIT) : null
}

/** The name, the subject and the size of an edit of a call, for a tool line of a whole transcript. */
export function callFacts(name: string, input: Record<string, unknown>, size: EditSize | undefined): Partial<FeedLine> {
  const subject = subjectOf(name, input)
  return { name, ...(subject === undefined ? {} : { subject }), ...size }
}

/**
 * The CLI's own refusal of a call it held for a person's approval and gave up on (its removal check waits two minutes):
 * the page's question closes with it, no answer from anywhere (EKR-140).
 */
export function isExpiredApproval(content: unknown): boolean {
  return EXPIRED_APPROVAL.test(failureText(content, Infinity))
}

/** The start of a failed call's output; the rest stays in the transcript. */
export function failureText(content: unknown, limit = ERROR_LIMIT): string {
  const text = typeof content === 'string' ? content : blocksOf(content).map((block) => block.text ?? '').join('\n')
  const trimmed = text.trim()
  return trimmed.length > limit ? `${trimmed.slice(0, limit - 1)}…` : trimmed
}

/** A call's output as text, whole: its text blocks, pictures and the rest left out. */
export function resultText(content: unknown): string {
  return (typeof content === 'string' ? content : blocksOf(content).flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n')).trim()
}

/** Every string inside a value, depth first: where a hook's text sits in an attachment differs between versions. */
function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf)
  return []
}

function writtenTtl(usage: Usage): CacheTtl | null {
  const written = usage.cache_creation
  if ((written?.ephemeral_5m_input_tokens ?? 0) > 0) return '5m'
  if ((written?.ephemeral_1h_input_tokens ?? 0) > 0) return '1h'
  return null
}

/** The note path a response's last line `CHECKPOINT: <path>` names; `''` — the bare line of a note kept with Even Keel. */
export function checkpointOf(text: string): string | null {
  const found = CHECKPOINT_LINE.exec(lastLine(text))
  return found === null ? null : (found[1] ?? '')
}

/** The path a response's last line `PULL REQUEST: <path>` names. */
export function pullRequestOf(text: string): string | null {
  return lastLineMark(text, PULL_REQUEST_LINE)
}

/**
 * The reason a response's last line `NO CHANGES: <why>` gives, without the markdown wrapped around the line. The last
 * line `TASK DONE` of a project without git (BTN-883) is the same mark, with or without `: <summary>`.
 */
export function noChangesOf(text: string): string | null {
  const line = lastLine(text)
  const found = NO_CHANGES_LINE.exec(line) ?? TASK_DONE_LINE.exec(line)
  if (found === null) return null
  const [, open = '', close = '', rest = ''] = found
  const reason = rest.trim()
  return open !== '' && close === '' && reason.endsWith(open) ? reason.slice(0, -open.length).trim() : reason
}

function lastLineMark(text: string, mark: RegExp): string | null {
  return mark.exec(lastLine(text))?.[1] ?? null
}

/** A marked message without its mark line: the answer a project without git puts on the task (BTN-883). */
export function withoutMark(text: string): string {
  return noChangesOf(text) === null ? text.trim() : text.trimEnd().split('\n').slice(0, -1).join('\n').trim()
}

function lastLine(text: string): string {
  return (text.trimEnd().split('\n').pop() ?? '').trim()
}

export function isPrompt(content: unknown): boolean {
  if (typeof content === 'string') return content.trim() !== ''
  if (!Array.isArray(content)) return false
  const blocks = content as ContentBlock[]
  return blocks.some((block) => block.type === 'text') && !blocks.some((block) => block.type === 'tool_result')
}

/** The prompt without the context blocks clients wrap around it (IDE selection, browser instructions); pasted text stays. */
export function promptOf(content: unknown): string {
  if (typeof content === 'string') return content
  return blocksOf(content)
    .filter((block) => block.type === 'text' && !isContextBlock(block.text ?? ''))
    .map((block) => (block.text ?? '').trim())
    .join('\n\n')
}

function queuedOf(queue: { line: FeedLine | null }[]): Pick<Turn, 'queued'> {
  const queued = queue.flatMap((each) => (each.line === null ? [] : [each.line]))
  return queued.length === 0 ? {} : { queued }
}

export function isContextBlock(text: string): boolean {
  const tag = CONTEXT_BLOCK.exec(text.trim())?.[1]
  return tag !== undefined && tag !== 'pasted_content'
}

const isIdleNotice = (text: string): boolean => text.startsWith(IDLE_NOTICE)

/**
 * A `user` line that starts a turn though no person wrote it: a message of another session, Even Keel's through the
 * inbox socket among them (BTN-1322), or the CLI's notice that one went idle, which has no origin (EKR-233). Both are
 * written only between turns; mid-turn a message is a `queued_command` attachment.
 */
function startsPeerTurn(entry: Entry): boolean {
  const content = entry.message?.content
  return isPrompt(content) && (entry.origin?.kind === 'peer' || (entry.isMeta === true && isIdleNotice(promptOf(content))))
}

function stageOf(name: string, input: Record<string, unknown>): Stage | undefined {
  if (/^mcp__.+__get_issue$/.test(name) || (name === 'Skill' && input.skill === 'huly-tracker')) return 'task'
  if (name === 'Read' || name === 'Grep' || name === 'Glob') return 'recon'
  if (name === 'Edit' || name === 'Write' || name === 'NotebookEdit' || name === 'MultiEdit') return 'edit'
  if (name === 'Agent') return input.subagent_type === 'runner' ? 'test' : 'recon'
  if ((name === 'Bash' || name === 'PowerShell') && typeof input.command === 'string') return stageOfCommand(input.command)
  return undefined
}

export function stageOfCommand(command: string): Stage | undefined {
  if (/\bgit\b[^|;&\n]*\bmerge\b/.test(command)) return 'merge'
  if (/\bgit\b[^|;&\n]*\bcommit\b/.test(command)) return 'commit'
  if (/\b(vitest|jest|pytest|playwright\s+test|(npm|pnpm|yarn)\s+(run\s+)?test|dotnet\s+test|go\s+test|cargo\s+test)\b/.test(command)) {
    return 'test'
  }
  return undefined
}
