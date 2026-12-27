import type { BadgeAction } from '../badge/model.js'
import type { BadgeStatus } from '../badge/status.js'
import type { Notice } from '../notice/notice.js'
import type { SecretHeard, SecretLine } from '../secret-requests/outcome.js'
import type { UnansweredMail } from '../state.js'
import type { Alarm } from './alarms.js'
import type { Ask, AskAnswers } from './ask.js'
import type { CallEnd } from './checks.js'
import type { ShellEdit } from './entry.js'
import type { MachineMark } from './marks.js'
import type { PageCall } from './page-call.js'
import type { SessionPush } from './push.js'
import type { Share } from './share.js'

export type Stage = 'task' | 'recon' | 'edit' | 'test' | 'commit' | 'merge'
/**
 * `credit` — spent API credit; `spend` — a specified API spending cap, even when the CLI reports `unknown`; `plan` — a
 * subscription the CLI may not use, its plan run out or unpaid (BTN-2013).
 */
export type ApiErrorKind = 'limit' | 'credit' | 'spend' | 'transient' | 'model' | 'auth' | 'plan' | 'error'

/**
 * Another session in a line of the feed (BTN-2216): `from` — it sent this session a message, the line's text; `to` — this
 * session sends it `message` by the line's call; `idle` — the CLI's notice that its turn ended. `name` absent — unknown.
 */
export interface PeerNote {
  way: 'from' | 'to' | 'idle'
  name?: string
  message?: string
}

export interface FeedLine {
  at: string
  /** A service diagnostic translated by the page. */
  notice?: Notice
  /**
   * `image` and `failed` only in a whole transcript: the result of call `tool` holds pictures, or is an error.
   * `stopped`, only in a whole transcript: the user stopped the command of call `tool` from the chat (BTN-2129).
   * `peer` — a message of another session or a notice about it (`peer`), never the user's words (BTN-2216).
   * `compact` — the context was compacted here, drawn as a divider; its summary stays out of the feed (BTN-1703).
   */
  kind: 'text' | 'tool' | 'error' | 'prompt' | 'answer' | 'image' | 'failed' | 'stopped' | 'compact' | 'peer'
  /** Of a `peer` line, and of a tool line that sends another session a message. */
  peer?: PeerNote
  /** A compact line: the tokens the compaction took off the context, when the transcript tells them. */
  saved?: number
  /**
   * For a prompt or an answer, only the user's own words: Even Keel's lines around a reply, its answers and files are
   * left out, and so is a handover before the user's message, except in a whole transcript. For an image line, the name of the file the call read, empty for other tools. For a failed line, the error.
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
  /** The lines a read of a tool line asked for, only in a whole transcript; `to` absent — to the file's end (BTN-2079). */
  range?: { from: number; to?: number }
  /** The folder or file a search of a tool line looked in, as given, only in a whole transcript (BTN-2079). */
  scope?: string
  /** What a search of a tool line found, as its output counts it, only in a whole transcript; absent — unknown (BTN-2079). */
  hits?: { files: number; matches?: number }
  /** The lines an edit of a tool line adds and removes, only in a whole transcript. */
  added?: number
  removed?: number
  /** The files a shell call changed, only in a whole transcript; absent — none, or the agent does not tell. */
  edit?: ShellEdit
  /** How many pictures an image line has; the page fetches them by the call's id, the data stays in the transcript. */
  images?: number
  /** The questions of an `AskUserQuestion` or `ask_user` tool line, only in a whole transcript. */
  ask?: Ask
  /** An answer line: the question it answers (unknown for a question the transcript lost) and its answers, by question text. */
  answers?: { ask?: string; answers: AskAnswers }
  /** The paths of the files the user sent along with a prompt or an answer. */
  files?: string[]
  /**
   * A prompt or an answer that quotes: what a chat's card says of it (`plainWords`, BTN-2595). Only in a summary's
   * feed, whose one line no longer tells the quote from the words.
   */
  words?: string
  /** A prompt, an answer or a `peer` line the chat's mail or the CLI's queue gave a running turn: it begins no turn of its own (BTN-1718). */
  midTurn?: true
  /** The files a `SendUserFile` tool line sent the user, only in a whole transcript; the page fetches them by the call's id. */
  share?: Share
  /** What a tool line's call did in the session's browser (BTN-2221), only in a whole transcript. */
  page?: PageCall
  /** A `secret_request` tool line (BTN-2075): the secret's name and how the call ended, never its value; only in a whole transcript. */
  secret?: SecretLine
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
  /**
   * The arguments of a tool line's call, in Claude's names where the agent's map to them, only in a read that asks for
   * results (`FeedExtras.results`): the page's opened call (BTN-2079).
   */
  input?: Record<string, unknown>
  /** How long a tool line's call ran, in ms, only in a whole transcript; absent — it runs yet, or the agent does not tell (BTN-1303). */
  took?: number
  /**
   * How a shell call of a tool line ended, only in a whole transcript: failed by the agent's word, and the end of its
   * output where the command may be a check (BTN-1304, `src/sessions/checks.ts`); absent — it runs yet, or not a shell call.
   */
  ended?: CallEnd
}

/**
 * What a read of a whole transcript adds to its lines: the first two for the logbook (BTN-1879), the first for one opened
 * call too (BTN-2079), the last for the page.
 */
export interface FeedExtras {
  /** Tool lines carry their call's output and arguments (`FeedLine.result`, `FeedLine.input`). */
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
  /** The model stopped with its answer (Claude's `end_turn`): only the stop hooks may still run, or send it back to work. */
  answered?: true
  /** The user's messages the CLI queued mid-turn and the session has not taken yet (Claude's `queue-operation`); absent — none. */
  queued?: FeedLine[]
}

/** A shell command of the main thread that runs now (BTN-2129). */
export interface RunningCommand {
  /** The id of its call. */
  tool: string
  /** The CLI's id of a command in the background; absent — the turn waits for it. */
  background?: string
  /** The local sites a command had printed before the CLI moved it to the background (`CallEnd.sites`); absent — none. */
  sites?: string[]
  /** The folder the session's shell stood in at the call; absent — the transcript does not tell. */
  cwd?: string
  /** Even Keel cannot stop a command of this agent (Copilot, BTN-2417): the page shows it running and offers no stop. */
  noStop?: true
}

/** The lines of a whole transcript from some line on, and its last turn for the chat's turn line. */
export interface Feed {
  lines: FeedLine[]
  /**
   * Only in a read cut by the compactions (`cutFeed`, BTN-1920): the index of `lines[0]` in the whole feed and, of the
   * lines before it, those the whole chat is read from. Absent — the read was not cut, or its service or machine is older.
   */
  from?: number
  older?: FeedLine[]
  turn: Turn | null
  /** The session's working folder as its transcript tells it: the chat names files inside it by their path from it (BTN-2079). */
  workdir?: string
  /**
   * Only in a read that asks for them (`FeedExtras.subagents`): empty — the session started none; absent in such a read —
   * the agent keeps no subagents' transcripts (Codex).
   */
  subagents?: SubagentFeed[]
  /**
   * `took` of calls whose lines come before the read's first one and may have ended after the reader got them
   * (`lateTook`), by call id: a reader that reads from a line on adds them to the lines it has. Absent — none.
   */
  took?: Record<string, number>
  /** `ended` of the same calls (`lateTook`), by call id. Absent — none. */
  ended?: Record<string, CallEnd>
  /** `peer` of the same calls (`lateTook`), by call id: a message sent by a plain name is a session's only by its answer (BTN-2400). Absent — none. */
  peers?: Record<string, PeerNote>
  /** `edit` of the same calls (`lateTook`), by call id. Absent — none. */
  edits?: Record<string, ShellEdit>
  /**
   * The shell commands that run, in the order of their calls, whatever line the read starts from: the page offers to stop
   * them (but for `noStop`) and shows their checks as running. Absent — the agent's transcript is not read for them.
   */
  commands?: RunningCommand[]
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
  /**
   * A change of the session's MCP tools loses its prompt cache (BTN-2320): the next request rereads the whole context.
   * Absent — the cache outlives the change, or the transcript does not tell.
   */
  toolsBreakCache?: true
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
  /**
   * The handoff note the session gave as a message (`messageNoteOf`, BTN-2124): the latest one with no tool call after
   * it, so a note followed only by a bare `CHECKPOINT:` reply is still found; absent — none.
   */
  note?: string
  /** The path of the last response's `PULL REQUEST: <path>` line: PR mode's mark of a task done (BTN-205). */
  pullRequest: string | null
  /** The reason of the last response's `NO CHANGES: <why>` line: a task done with nothing to merge (EKR-10); `''` — none given. */
  noChanges: string | null
  /** The last response's `CHANGE MACHINE: <where> — <why>` line: the task is for another machine (BTN-2513); absent — none. */
  changeMachine?: MachineMark
  /** A question with options (`AskUserQuestion`, `ask_user`) is waiting for the user's choice. */
  asking: boolean
  /** That question. */
  ask: Ask | null
  firstActivityAt: string | null
  lastActivityAt: string | null
  lastReplyAt: string | null
  gitBranch: string | null
  workdir: string | null
  /** The session has changed a file of its project (`ProjectChanges`, BTN-2551); absent — it has not. */
  edited?: true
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
  /** The last `PushNotification` call (BTN-2053); `null` — none; absent — the agent has no such tool. */
  push?: SessionPush | null
  /**
   * The command of the last call started in the background (a shell's `run_in_background`, a `Monitor`), flattened;
   * `null` — none; absent — the agent's transcript is not read for it (only Claude's `shell` status waits on one).
   */
  backgroundCommand?: string | null
  /** The turns the session has set for itself, the nearest first (BTN-2462); absent — none, or its agent has no such tool. */
  alarms?: Alarm[]
  /** The last reply of a turn no alarm began; absent without `alarms`. */
  ownReplyAt?: string | null
  /** `Feed.commands`, only of a whole transcript. */
  commands?: RunningCommand[]
  /** The ids of the last calls whose approval the CLI stopped waiting for (EKR-140); absent — the agent's transcript is not read for them. */
  expiredApprovals?: string[]
  /**
   * The chat's message OpenCode's plugin posted as the user's line mid-turn (BTN-1323), when that line is the session's
   * last row with no answer after it: the turn ended before the model took it. `null` — none; absent — the agent posts none.
   */
  unansweredMail?: UnansweredMail | null
  /**
   * The answers about secrets the model got, the last of each name, once the session named the tool (BTN-2401); absent —
   * it never did, or the agent holds the call inside its turn, so its transcript is not read for them (all but Codex).
   */
  secretsHeard?: SecretHeard[]
}
