import { cloudErrorNotice } from '../account/cloud-errors.js'
import { badgeActionOf } from '../badge/action.js'
import { statusAsked, statusLineIn, statusTextOf, withoutStatusLine, type BadgeStatus } from '../badge/status.js'
import { splitUserMessage } from '../chain/user-message.js'
import { isSpendingLimit } from '../limits/spending.js'
import { notice } from '../notice/notice.js'
import { isTransientError } from './transient.js'
import { questionsOf, replyParts, toolAnswers, type Ask } from './ask.js'
import type { ApiErrorKind, CacheTtl, CacheWindow, Feed, FeedExtras, FeedLine, RunningCommand, Stage, SubagentFeed, TokenTotals, TranscriptSummary, Turn } from './feed.js'
import { cliPrompt, isLocalOutput, typedCommand } from './cliCommand.js'
import { typedText } from './commandPrompt.js'
import { mailIn } from './mail.js'
import {
  blocksOf,
  describeTool,
  editSize,
  flatten,
  hitsOf,
  imagesOf,
  parseEntry,
  placeOf,
  subjectOf,
  type ContentBlock,
  type EditSize,
  type Entry,
  type EntryOrigin,
  type Usage,
} from './entry.js'
import { pageCallOf } from './page-call.js'
import { idleNotice, peerLine, peerMessage, PeerNames, sendAnswer, sentMessage } from './peer.js'
import { pushOf, type SessionPush } from './push.js'
import { remoteUrlOf } from './remote.js'
import { SHARE_TOOL, shareOf, type Share } from './share.js'
import { SIGN_IN_CONTINUE } from './signins.js'
import { stoppedCall } from './stopped-note.js'
import { withoutToolHint } from './tool-hint.js'
import { tookOf } from './took.js'
import { callEnd } from './checks.js'
import { lateAnswerLine, SECRET_TOOL, secretLineOf } from '../secret-requests/outcome.js'

/** The CLI's refusal of a sign-in that ran out, "Login expired · Please run /login" (BTN-2024), whatever `error` it names. */
const SIGN_IN_ASKED = /\bplease run \/login\b/i

export type { ApiErrorKind, CacheTtl, CacheWindow, Feed, FeedExtras, FeedLine, Stage, SubagentFeed, TokenTotals, TranscriptSummary, Turn } from './feed.js'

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
/** The first line of a handoff note given as the turn's last message (BTN-2124), as the checkpoint request names it. */
export const NOTE_HEAD = '# Handoff note'
const NOTE_HEAD_LINE = /^(?:#{1,6}[ \t]*|[*_]{1,3})Handoff note(?![A-Za-z])/i
/** The head after an intro (BTN-2180): the whole line, so that a sentence or a section that begins with the words is none. */
const NOTE_HEAD_ALONE = /^ {0,3}(?:#{1,6}[ \t]*Handoff note(?:[ \t]*[:(—–].*|[ \t]+-.*)?|([*_]{1,3})Handoff note:?\1:?)\s*$/i
/** The most text before the head that is still a note's intro; past it the message is a report. */
const NOTE_INTRO_LIMIT = 1000
const FENCE_OPEN = /^ {0,3}(`{3,}(?!.*`)|~{3,})/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/
/** As much of a note as the hub keeps (`HANDOFF_NOTE_LIMIT`). */
const NOTE_LIMIT = 512 * 1024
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
/** The tools that stop a background command at the model's own word. */
const STOP_TOOLS = new Set(['TaskStop', 'KillShell'])
/** A notice on a background command that ended; one on a command that waits for input has no status. */
const ENDED_NOTICE = /<task-notification>(?:(?!<\/task-notification>)[\s\S])*?<tool-use-id>([^<]+)<\/tool-use-id>(?:(?!<\/task-notification>)[\s\S])*?<status>(?!running)/g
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
  private note: string | null = null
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
  private turnAnswered = false
  /** The turn was started by a slash command and the model has not answered in it: a built-in command's output ends it. */
  private commandTurn = false
  private readonly mailSeen = new Set<number>()
  private readonly peers = new PeerNames()
  /** A hook asked for a `status: …` line in this turn and none came yet. */
  private statusAsked = false
  private badgeStatus: BadgeStatus | null = null
  private lastPush: SessionPush | null = null
  private backgroundCommand: string | null = null
  /** The tool lines of the turn's calls that have no result yet, by call id. */
  private readonly runningTools = new Map<string, string>()
  /** The tool of each call that has no result yet, by call id: an expired approval names it. */
  private readonly callTools = new Map<string, string>()
  /** The messages sent by a plain name that have no answer yet, by call id: it tells a session from a subagent (BTN-2400). */
  private readonly unsureSends = new Map<string, { line: FeedLine; sent: { to: string; message: string } }>()
  /** The calls whose approval the CLI stopped waiting for, the latest last (EKR-140). */
  private expiredApprovals: string[] = []
  /** The CLI's queue of messages for the session, in order; `line` — `null` for one that is not the user's. */
  private readonly queue: { content: string | undefined; line: FeedLine | null }[] = []
  private summed: TranscriptSummary | undefined
  /** The entries with a `uuid` pushed so far: the number of a whole transcript's lines (`FeedLine.entry`). */
  private entries = 0
  /** The tool lines of a whole transcript waiting for their call's result, by call id: its time, and its output with `results`. */
  private readonly callLines = new Map<string, FeedLine>()
  /** The shell commands of a whole transcript that run, by call id (`Feed.commands`). */
  private readonly commands = new Map<string, RunningCommand>()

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
              ...(this.turnAnswered && { answered: true as const }),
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
      ...(this.note !== null && { note: this.note }),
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
      push: this.lastPush,
      backgroundCommand: this.backgroundCommand,
      expiredApprovals: [...this.expiredApprovals],
      ...(this.whole && { commands: [...this.commands.values()] }),
    }
  }

  private pushAssistant(entry: Entry): void {
    this.commandTurn = false
    const at = entry.timestamp ?? ''
    const blocks = blocksOf(entry.message?.content)
    // Each block is a line of its own with its message's stop reason: the thinking before the answer has it too.
    this.turnAnswered = this.turnStartedAt !== null && entry.message?.stop_reason === 'end_turn' && blocks.some((block) => block.type === 'text')

    if (entry.isApiErrorMessage === true) {
      const text = flatten(blocks.map((block) => block.text ?? '').join(' '), TEXT_LIMIT) || String(entry.error)
      // A cloud's refusal, its throttling too, is an error with its own message: a cloud has no reset to wait out (BTN-822).
      const cloud = cloudErrorNotice(text)
      const kind = cloud !== undefined ? 'error' : isSpendingLimit(text) ? 'spend' : isStreamCut(entry) ? 'transient' : API_ERROR_KINDS.get(entry.error) ?? (isTransientError(text) ? 'transient' : SIGN_IN_ASKED.test(text) ? 'auth' : 'error')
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
        const text = feedText(this.withoutStatus(at, block.text ?? ''), this.whole)
        if (text === '') continue
        this.addAction({ at, kind: 'text', text })
        this.lastMessage = (block.text ?? '').trim().slice(0, MESSAGE_LIMIT)
        this.checkpoint = checkpointOf(block.text ?? '')
        this.note = messageNoteOf(block.text ?? '') ?? this.note
        this.pullRequest = pullRequestOf(block.text ?? '')
        this.noChanges = noChangesOf(block.text ?? '')
      } else if (block.type === 'tool_use' && typeof block.name === 'string') {
        this.checkpoint = null
        this.note = null
        this.pullRequest = null
        this.noChanges = null
        const input = block.input ?? {}
        const line: FeedLine = { at, kind: 'tool', text: describeTool(block.name, input, entry.cwd), badge: badgeActionOf(block.name, input, entry.cwd) }
        if (this.whole && SHELLS.has(block.name) && typeof input.command === 'string') line.detail = input.command
        if (this.whole) Object.assign(line, callFacts(block.name, input, editSize(block.name, input)))
        if (this.whole && this.extras.results === true) line.input = input
        if (this.whole && typeof block.id === 'string') {
          line.tool = block.id
          this.callLines.set(block.id, line)
          if (SHELLS.has(block.name)) this.commands.set(block.id, { tool: block.id })
          if (block.name === 'Read' && typeof input.file_path === 'string') this.readFiles.set(block.id, input.file_path.split(/[\\/]/).pop()!)
        }
        if (this.whole && block.name === SHARE_TOOL) line.share = shareOf(input, entry.cwd ?? '')
        const sent = sentMessage(block.name, input)
        if (sent?.toSession === true) this.markSent(line, block.name, sent)
        else if (sent !== null && typeof block.id === 'string') this.unsureSends.set(block.id, { line, sent })
        const secret = this.whole ? secretLineOf(block.name, input) : undefined
        if (secret !== undefined) line.secret = secret
        // A call without a single question (input the CLI could not parse, BTN-304) is no question: an ordinary tool and its error.
        const questions = block.name === ASK_TOOL ? questionsOf(input) : []
        if (questions.length > 0) {
          this.openAsk = { id: block.id ?? ASK_TOOL, questions }
          this.strayAsk = null
          if (this.whole) line.ask = this.openAsk
        }
        if (STOP_TOOLS.has(block.name)) this.endBackground(String(input.task_id ?? input.shell_id ?? ''))
        const background = backgroundCommandOf(block.name, input)
        if (background !== null) this.backgroundCommand = background
        this.lastPush = pushOf(block.name, input, block.id, at) ?? this.lastPush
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
    this.turnAnswered = false
    if (this.whole) this.pushImages(entry)
    for (const block of blocksOf(entry.message?.content)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const call = this.callLines.get(block.tool_use_id)
      if (call !== undefined) {
        this.callLines.delete(block.tool_use_id)
        const took = tookOf(call.at, entry.timestamp ?? '')
        if (took !== undefined) call.took = took
        if (call.detail !== undefined) call.ended = callEnd(call.detail, block.is_error === true, resultText(block.content))
        if (this.extras.results === true) call.result = resultText(block.content)
        if (call.secret !== undefined) {
          const secret = secretLineOf(call.name ?? '', { name: call.secret.name }, resultText(block.content))
          if (secret === undefined) delete call.secret
          else call.secret = secret
        }
        const hits = call.name === 'Grep' && block.is_error !== true ? hitsOf(resultText(block.content)) : undefined
        if (hits !== undefined) call.hits = hits
      }
      if (this.commands.has(block.tool_use_id)) this.moveCommand(block.tool_use_id, entry.toolUseResult)
      this.runningTools.delete(block.tool_use_id)
      const name = this.callTools.get(block.tool_use_id)
      this.callTools.delete(block.tool_use_id)
      const answer = sendAnswer(name, resultText(block.content), entry.toolUseResult)
      const unsure = this.unsureSends.get(block.tool_use_id)
      this.unsureSends.delete(block.tool_use_id)
      if (unsure !== undefined && answer?.toSession === true) this.markSent(unsure.line, name!, unsure.sent)
      const failed = block.is_error === true || answer?.failure !== undefined
      const expired = block.is_error === true && isExpiredApproval(block.content)
      if (expired) this.expiredApprovals = [...this.expiredApprovals, block.tool_use_id].slice(-EXPIRED_KEPT)
      // A question's error result is how a stop or a resume delivers its answer (BTN-220): the answer line tells the rest.
      if (this.whole && failed && block.tool_use_id !== this.openAsk?.id) {
        const at = entry.timestamp ?? ''
        this.addFeed({ at, kind: 'failed', text: failureText(answer?.failure ?? block.content), tool: block.tool_use_id, ...(expired && { expired: true as const }) })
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
    if (isPrompt(content)) this.endCommands(promptOf(content))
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
      if (this.pushStopped(entry.timestamp ?? '', prompt)) return
      const line = userLine(entry.timestamp ?? '', prompt, answered, this.whole)
      if (line !== null) this.addFeed(line)
    } else {
      this.pushPeer(entry.timestamp ?? '', entry.origin, resultText(content), false)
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
    this.unsureSends.clear()
    // A turn that was cut off leaves its calls without a result.
    for (const [tool, command] of this.commands) if (command.background === undefined) this.commands.delete(tool)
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
      if (!this.pushStopped(at, prompt)) this.addUserLine(userLine(at, prompt, null, this.whole), midTurn)
    }
    return found.length > 0
  }

  /** Another session's message, or the CLI's notice about its turn, which has no origin; whether `content` was one. */
  private pushPeer(at: string, origin: EntryOrigin | undefined, content: string, midTurn: boolean): boolean {
    const idle = origin === undefined ? idleNotice(content) : null
    if (idle?.who !== undefined) this.addUserLine({ at, kind: 'peer', text: '', peer: this.peers.note('idle', idle.who) }, midTurn)
    if (idle !== null) return true
    const message = peerMessage(origin, content)
    if (message === null) return false
    this.peers.learn(message)
    this.addUserLine(peerLine(at, feedText(message.text, this.whole), message.name), midTurn)
    return true
  }

  /** The note on the user's stop of a command (BTN-2129) is no message: it only marks the call it names. */
  private pushStopped(at: string, text: string): boolean {
    const tool = stoppedCall(text)
    if (tool === null) return false
    if (this.whole) this.addFeed({ at, kind: 'stopped', text: '', tool })
    return true
  }

  /** The result of a running command's call: it has ended, or goes on in the background under the CLI's id. */
  private moveCommand(tool: string, result: unknown): void {
    const id = (result as { backgroundTaskId?: unknown } | null | undefined)?.backgroundTaskId
    if (typeof id === 'string') this.commands.set(tool, { tool, background: id })
    else this.commands.delete(tool)
  }

  /** The commands the CLI's notices in `text` say have ended. */
  private endCommands(text: string): void {
    for (const [, tool] of text.matchAll(ENDED_NOTICE)) this.commands.delete(tool!.trim())
  }

  private endBackground(id: string): void {
    for (const [tool, command] of this.commands) if (command.background === id) this.commands.delete(tool)
  }

  /**
   * A message from Remote Control or the terminal that came mid-turn: no `user` line, only this attachment. One Even
   * Keel wrote into the inbox socket comes from a peer, and only its mark tells it (BTN-1322).
   */
  private pushQueued(at: string, attachment: NonNullable<Entry['attachment']>): void {
    const prompt = cliPrompt(promptOf(attachment.prompt))
    this.endCommands(prompt)
    if (this.pushMail(at, prompt, this.running()) || this.pushStopped(at, prompt)) return
    if (this.pushPeer(at, attachment.origin, resultText(attachment.prompt), this.running())) return
    const kind = attachment.origin?.kind
    if (kind !== undefined && kind !== 'human') return
    // The notice the CLI queues after a resume about the last process's background command has no origin (BTN-1504).
    if (attachment.commandMode === 'task-notification') return
    this.addUserLine(userLine(at, prompt, null, this.whole), this.running())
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
      if (content !== undefined) this.endCommands(content)
      // A message through the inbox is the chat's, already shown there as delivered.
      const user = content !== undefined && !isContextBlock(content) && !isIdleNotice(content) && mailIn(content).length === 0 && stoppedCall(content) === null
      this.queue.push({ content, line: user ? userLine(entry.timestamp ?? '', cliPrompt(content), null, this.whole) : null })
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

  /** Makes a call's line the message it sent another session. */
  private markSent(line: FeedLine, tool: string, { to, message }: { to: string; message: string }): void {
    line.text = describeTool(tool, { message }, undefined)
    line.peer = this.peers.note('to', to, feedText(message, this.whole))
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

/** A text of the feed: uncut in a `whole` transcript, else one line of at most `TEXT_LIMIT`. */
export function feedText(text: string, whole: boolean): string {
  return whole ? text.trim() : flatten(text, TEXT_LIMIT)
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
 * prompt; `null` for a prompt with nothing of the user's in it. In a `whole` transcript the text is uncut, and the page
 * takes the user's message of a handover apart itself; a summary's one short line keeps only that message, taken out
 * before the line breaks its head is known by are gone (BTN-2196).
 */
export function userLine(at: string, prompt: string, answered: Ask | null, whole: boolean): FeedLine | null {
  if (prompt.trim() === '' || withoutToolHint(prompt).trim() === SIGN_IN_CONTINUE) return null
  const secret = lateAnswerLine(prompt)
  if (secret !== undefined) return whole ? { at, kind: 'tool', text: SECRET_TOOL, secret } : null
  const reply = replyParts(whole ? prompt : (splitUserMessage(prompt)?.message ?? prompt), answered)
  const text = feedText(typedText(reply.text), whole)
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

/** The name, the subject, the size of an edit and the browser's step of a call, for a tool line of a whole transcript. */
export function callFacts(name: string, input: Record<string, unknown>, size: EditSize | undefined): Partial<FeedLine> {
  const subject = subjectOf(name, input)
  const page = pageCallOf(name, input)
  return { name, ...(subject === undefined ? {} : { subject }), ...placeOf(name, input), ...size, ...(page === undefined ? {} : { page }) }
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

/**
 * The handoff note a response gives as its text (BTN-2124): from the head `NOTE_HEAD` in any markdown to the end, without
 * a short intro before the head (BTN-2180) and the closing `CHECKPOINT` line. Null — not a note, or only the head.
 * Not cut to `MESSAGE_LIMIT`: the whole note goes into the next session's prompt. The `Stop` hook has the same rule
 * (`isMessageNote` in plugins/agent-bridge/hooks/handoff.mjs).
 */
export function messageNoteOf(text: string): string | null {
  const lines = text.trim().split('\n')
  const head = noteHeadAt(lines)
  if (head < 0) return null
  const body = lines.slice(head, checkpointOf(text) === null ? lines.length : -1)
  return body.slice(1).join('').trim() === '' ? null : body.join('\n').trim().slice(0, NOTE_LIMIT)
}

/** The line of a note's head: the first one, a `status: …` line aside, or one after a short intro, outside code blocks. */
function noteHeadAt(lines: string[]): number {
  const first = lines.findIndex((line) => line.trim() !== '' && statusLineIn(line) === null)
  if (first >= 0 && NOTE_HEAD_LINE.test(lines[first]!.trim())) return first
  let fence: string | null = null
  let intro = 0
  for (const [i, line] of lines.entries()) {
    if (fence !== null) {
      if (FENCE_CLOSE.exec(line)?.[1]?.startsWith(fence)) fence = null
    } else if (NOTE_HEAD_ALONE.test(line)) return i
    else fence = FENCE_OPEN.exec(line)?.[1] ?? null
    intro += line.length + 1
    if (intro > NOTE_INTRO_LIMIT) return -1
  }
  return -1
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
  return tag !== undefined && tag !== 'pasted_content' && tag !== 'page-note'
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
