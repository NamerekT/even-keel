import type { Notice } from '../notice/notice.js'
import { parseStatsFilter, type StatsFilter } from './model.js'

/**
 * The norms of the Leaks page (BTN-2029): a finding shows only above its norm. Each is a setting `stats.leaks.<name>`
 * of Even Keel and of a project; the subtasks of BTN-2026 add their own names here.
 */
export const LEAK_NORM_KEYS = [
  'startTokens', 'rampTokens', 'rereadShare', 'loopRepeats', 'overEstimate', 'smallTaskMinutes', 'hookTokens', 'heavyTokens', 'instructionBytes', 'fileLines', 'unusedShare',
] as const
export type LeakNormKey = (typeof LEAK_NORM_KEYS)[number]
export type LeakNorms = Record<LeakNormKey, number>

export const DEFAULT_LEAK_NORMS: LeakNorms = {
  startTokens: 40_000,
  rampTokens: 80_000,
  rereadShare: 10,
  loopRepeats: 3,
  overEstimate: 3,
  smallTaskMinutes: 10,
  hookTokens: 500,
  heavyTokens: 20_000,
  instructionBytes: 13_000,
  fileLines: 800,
  unusedShare: 5,
}

/** The range a norm is checked against, both ends included. */
export const LEAK_NORM_LIMITS: Record<LeakNormKey, { min: number; max: number }> = {
  startTokens: { min: 1_000, max: 1_000_000 },
  rampTokens: { min: 1_000, max: 1_000_000 },
  rereadShare: { min: 1, max: 100 },
  loopRepeats: { min: 2, max: 100 },
  overEstimate: { min: 1.5, max: 100 },
  smallTaskMinutes: { min: 1, max: 600 },
  hookTokens: { min: 10, max: 100_000 },
  heavyTokens: { min: 1_000, max: 1_000_000 },
  instructionBytes: { min: 1_000, max: 1_000_000 },
  fileLines: { min: 100, max: 100_000 },
  unusedShare: { min: 1, max: 100 },
}

export const isLeakNorm = (key: string, value: unknown): boolean =>
  (LEAK_NORM_KEYS as readonly string[]).includes(key) &&
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= LEAK_NORM_LIMITS[key as LeakNormKey].min &&
  value <= LEAK_NORM_LIMITS[key as LeakNormKey].max &&
  // Only the times of an estimate may be fractional (2.5×); tokens, percents, repeats and minutes are whole.
  (key === 'overEstimate' || Number.isInteger(value))

/** One project's leaks over local days `from`…`to`, inclusive; `project` is its id. */
export interface LeaksQuery extends StatsFilter {
  from: string
  to: string
  project: string
}

/** The median context of the first request of a session's main thread. */
export interface StartLeak {
  over: boolean
  sessions: number
  median: number | null
}

export interface RereadFile {
  path: string
  repeats: number
}

/** A `Read` with the same input as one before it in the same stretch of a session, between compactions and edits of the file. */
export interface RereadLeak {
  over: boolean
  reads: number
  repeats: number
  /** Percents of all reads; `null` — no reads. */
  share: number | null
  files: RereadFile[]
}

export interface LoopRow {
  sessionId: string
  task: string | null
  title: string | null
  /** The call as the transcript names it: `Bash <description>`, `Read <path>`. */
  brief: string
  error: string
  times: number
  /** The series' first call. */
  callId: string
}

/** One agent calling the same tool with the same input and getting the same error, again and again in a row. */
export interface LoopsLeak {
  over: boolean
  /** Series of the norm's length or longer. */
  count: number
  rows: LoopRow[]
}

export interface RampRow {
  sessionId: string
  task: string | null
  title: string | null
  tokens: number
}

/** The context of the main thread's request that made the session's first edit. */
export interface RampLeak {
  over: boolean
  /** Sessions with an edit. */
  sessions: number
  /** Of them, above the norm. */
  count: number
  median: number | null
  rows: RampRow[]
}

/** A command a task waited for, all its long runs together. */
export interface WaitCommand {
  command: string
  times: number
  minutes: number
  /** Its longest run: the session and the call. */
  sessionId: string
  callId: string
}

export interface OverEstimateRow {
  task: string
  title: string | null
  estimateMin: number
  /** The active time without the wait for commands longer than a minute. */
  workMin: number
  waitMin: number
  /** The work against the estimate. */
  ratio: number
  /** A session of the task loaded `tasks:split`: the agent offered to split it. */
  splitOffered: boolean
  /** The commands it waited for longest, the longest first. */
  commands: WaitCommand[]
}

/** Closed tasks whose work came to the norm's times of their own estimate or more. */
export interface OverEstimateLeak {
  /** `count` or `waited.count` is not zero. */
  over: boolean
  /** Closed tasks with an estimate. */
  closed: number
  /** Of them, at the norm or over it; `rows` names the worst few. */
  count: number
  rows: OverEstimateRow[]
  /** The tasks at the norm or over it only with their wait, the longest wait first; `minutes` — the wait of them all. */
  waited: { count: number; minutes: number; rows: OverEstimateRow[] }
}

export interface BigModelRow {
  task: string
  title: string | null
  estimateMin: number
  model: string
  effort: string
  cost: number
  /** Percents of the weekly limit; `null` — no limit snapshots cover it. */
  limit: number | null
}

/** Small tasks by their own estimate whose main thread ran on the provider's top model with effort high or above. */
export interface BigModelLeak {
  over: boolean
  /** Small tasks found; `rows` names the costliest few. */
  count: number
  cost: number
  limit: number | null
  rows: BigModelRow[]
}

/**
 * Tokens Tally estimates from characters (BTN-2030): the transcripts keep the text a tool or a hook gave, not its token
 * count, so these findings are approximate.
 */
export const CHARS_PER_TOKEN = 4

export interface HeavyRow {
  /** The tool. */
  name: string
  /** The command's first line without a leading `cd <dir> &&`, or the call as the transcript names it. */
  what: string
  /** Heavy calls of it. */
  calls: number
  avgTokens: number
  maxTokens: number
  tokens: number
}

/** Tool calls whose answer came to more than the norm's tokens, grouped by command. */
export interface HeavyLeak {
  over: boolean
  /** Calls of the period with a known answer size. */
  calls: number
  /** Of them, over the norm; `rows` names the heaviest commands. */
  count: number
  tokens: number
  rows: HeavyRow[]
}

export interface HookRow {
  /** `PreToolUse`, `PostToolUse`, `UserPromptSubmit`… */
  event: string
  /** The text of one firing, as Tally keeps it: its first 2000 characters. */
  text: string
  firings: number
  sessions: number
  /** Tokens one firing adds, on average. */
  tokens: number
  /** The machines it fired on, when they are fewer than the period's: `''` never, the hub is named by its id. */
  machines: string[] | null
}

/** The text a hook adds to a message, by its text with the numbers masked; over when one adds more than the norm. */
export interface HookLeak {
  over: boolean
  /** The worst group's tokens per firing; `null` — no hook added text. */
  tokens: number | null
  rows: HookRow[]
}

/** What a session loads at its start and may never use: an MCP server or a skill of the skill listing. */
export type LoadKind = 'mcp' | 'skill'
export const LOAD_KINDS: readonly LoadKind[] = ['mcp', 'skill']

/**
 * `postpone` — judged again a week later, by the sessions after its day; `keep` — never shown as a leak again; `off` —
 * turned off from the page, judged at once only by the sessions after its day, so it leaves the finding and comes back
 * only if sessions load it again.
 */
export type LeakChoiceKind = 'postpone' | 'keep' | 'off'

/** A project's choice of the "Connected but barely used" window (BTN-2032), kept in the state database. */
export interface LeakChoice {
  kind: LoadKind
  name: string
  choice: LeakChoiceKind
  /** When it was chosen, ISO. */
  at: string
}

export const POSTPONE_DAYS = 7

/** A row's choice in the window: `off` turns an MCP server's package off or hides a skill. */
export type LeakAction = LeakChoiceKind

/** Command `leaks/apply`'s item. */
export interface LeakApplyItem {
  kind: LoadKind
  name: string
  action: LeakAction
}

/** An MCP server the page may turn off: the package it comes from; `tracker` — it is the tracker's, never turned off. */
export interface LeakServer {
  pkg: string
  tracker: boolean
}

export interface UnusedRow {
  kind: LoadKind
  name: string
  /** The period's sessions that loaded it. */
  sessions: number
  /** Of them, the sessions that called it. */
  called: number
  /** A postponement ran out: only sessions from this day on count, ISO; `null` — every session of the period. */
  recountFrom: string | null
}

export interface PostponedRow {
  kind: LoadKind
  name: string
  at: string
  /** When it is judged again, ISO. */
  until: string
}

export interface KeptRow {
  kind: LoadKind
  name: string
  at: string
}

/** MCP servers and skills every session loads, called in fewer sessions than the norm's percent of them. */
export interface UnusedLeak {
  over: boolean
  /** The period's sessions. */
  sessions: number
  /** Under the norm; `rows` names them all, the least called first. */
  count: number
  rows: UnusedRow[]
  postponed: PostponedRow[]
  kept: KeptRow[]
}

export interface StatsLeaks {
  at: string
  /** The project's key, as Tally knows it. */
  key: string
  norms: LeakNorms
  /** The findings whose query failed, each read as empty (BTN-2037). */
  failed: Partial<Record<TallyLeakId, Notice>>
  /** The machines with sessions in the period, whatever the query's machine (BTN-2047), sorted; absent — an older service. */
  machines?: string[]
  start: StartLeak
  reread: RereadLeak
  loops: LoopsLeak
  ramp: RampLeak
  overEstimate: OverEstimateLeak
  bigModel: BigModelLeak
  hooks: HookLeak
  heavy: HeavyLeak
  unused: UnusedLeak
}

/** A finding Tally tells. */
export type TallyLeakId = Exclude<keyof StatsLeaks, 'at' | 'key' | 'norms' | 'failed' | 'machines'>
/** A finding Even Keel counts from the machines' files itself, Tally or not (BTN-2031, `LeaksInventory`). */
export type InventoryLeakId = 'instructions' | 'bigFiles'
export type LeakId = TallyLeakId | InventoryLeakId
export type LeakSection = 'start' | 'work' | 'tasks'

export const INVENTORY_LEAKS: readonly InventoryLeakId[] = ['instructions', 'bigFiles']

/** The page's order: sections, and the findings within each. */
export const LEAK_SECTIONS: ReadonlyArray<{ id: LeakSection; leaks: LeakId[] }> = [
  { id: 'start', leaks: ['start', 'unused', 'instructions', 'hooks'] },
  { id: 'work', leaks: ['reread', 'ramp', 'loops', 'heavy', 'bigFiles'] },
  { id: 'tasks', leaks: ['overEstimate', 'bigModel'] },
]

export const isInventoryLeak = (id: LeakId): id is InventoryLeakId => (INVENTORY_LEAKS as readonly string[]).includes(id)

/** Without Tally the start is the newest session's, judged against the same norm as the median. */
export const startOver = (inventory: LeaksInventory): boolean => inventory.start !== null && inventory.start.tokens > inventory.norms.startTokens

// ---- What Even Keel knows without Tally (BTN-2031): each machine tells its own files, the hub merges them. ----

/** `user` — the account's CLAUDE.md, `project` — one of the branch's, `memory` — the project's MEMORY.md. */
export const INSTRUCTION_KINDS = ['user', 'project', 'memory'] as const
export type InstructionKind = (typeof INSTRUCTION_KINDS)[number]

export interface InstructionSection {
  /** The heading, `#` or `##`, without its marks; `''` — the text before the first one. */
  title: string
  bytes: number
}

/** An instruction file a session reads at its start, as one machine has it. */
export interface InstructionHere {
  kind: InstructionKind
  /** `CLAUDE.md`, `AGENTS.md`, `MEMORY.md`: the same file on every machine, wherever its folder is. */
  name: string
  /** UTF-8 bytes. */
  bytes: number
  /** The biggest first. */
  sections: InstructionSection[]
}

/** `user` — the account's `settings.json`, `project` — the branch's `.claude/settings.json`. */
export const HOOK_LEVELS = ['user', 'project'] as const
export type HookLevel = (typeof HOOK_LEVELS)[number]

export interface HookHere {
  level: HookLevel
  event: string
  /** `null` — every tool or prompt of the event. */
  matcher: string | null
  command: string
}

export type StartPartKind = 'system' | 'tools' | 'mcp' | 'skills' | 'instructions' | 'other'

export interface StartItem {
  name: string
  tokens: number
  /** An instruction file the window opens (BTN-2523, `LeakFileAsk`). */
  opens?: true
}

/** Tokens estimated from characters (`CHARS_PER_TOKEN`); `other` is the rest of the first request's real tokens. */
export interface StartPart {
  kind: StartPartKind
  tokens: number
  /** The biggest first; none for `other`. */
  items: StartItem[]
}

/** What the first request of the project's newest session held, from the start of its transcript. */
export interface StartHere {
  sessionId: string | null
  at: string
  /** The first answer's input, cache included: real tokens. */
  tokens: number
  parts: StartPart[]
}

export interface BigFileHere {
  /** From the repository's root, `/`-separated. */
  path: string
  lines: number
}

/** What one machine tells of a project for the Leaks page: command `leaks.here`. */
export interface LeaksHere {
  instructions: InstructionHere[]
  hooks: HookHere[]
  start: StartHere | null
  /** Code files of the branch longer than the norm asked for. */
  bigFiles: BigFileHere[]
}

/**
 * The machines a row is true of, when it is not true of every machine that answered: `null` — all of them. The hub's
 * own machine is named by its id too.
 */
export type OnlyOn = string[] | null

export interface InstructionRow extends InstructionHere {
  machines: OnlyOn
}

/** CLAUDE.md and memory over the norm: the figure is the biggest file. */
export interface InstructionsLeak {
  over: boolean
  /** The biggest file's bytes; `null` — no file. */
  bytes: number | null
  /** One per file and size: a file of different sizes on two machines is two rows. The biggest first. */
  rows: InstructionRow[]
}

export interface HookConfigRow extends HookHere {
  machines: OnlyOn
}

export interface StartBreakdown extends StartHere {
  machine: string
}

export interface BigFileRow {
  path: string
  lines: number
  /** With Tally: the period's `Read` calls of it and their tokens; `null` — Tally off. */
  reads: number | null
  tokens: number | null
}

/** Code files longer than the norm; with Tally only those the period's sessions read. */
export interface BigFilesLeak {
  over: boolean
  count: number
  /** The most read first with Tally, else the longest; at most a few. */
  rows: BigFileRow[]
  tally: boolean
}

/** Hooks that fire at every prompt or tool call: the hooks finding's line without Tally. */
export const EVERY_MESSAGE_EVENTS: readonly string[] = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse']

/** What the machines of a project tell for the Leaks page, merged on the hub: `GET /api/leaks/inventory`. */
export interface LeaksInventory {
  at: string
  norms: LeakNorms
  /** The machines that answered, the hub's own first. */
  machines: string[]
  /** The project's machines that did not: off the link, too old or too slow. */
  missing: string[]
  instructions: InstructionsLeak
  hooks: HookConfigRow[]
  /** The newest session's start among the machines; `null` — none read. */
  start: StartBreakdown | null
  bigFiles: BigFilesLeak
  /** By the name a session's tools carry, the project's MCP servers a package brings (BTN-2032). */
  servers: Record<string, LeakServer>
}

// ---- What is inside a row, read only once a person opens it (BTN-2524): `GET /api/stats/leaks/inside`. ----

/** The row opened: a session's ramp, a reread file by its path, a heavy command by its tool and text (`HeavyRow`). */
export type LeakInsideOf = { finding: 'ramp'; session: string } | { finding: 'reread'; path: string } | { finding: 'heavy'; name: string; what: string }

export interface LeakInsideQuery extends LeaksQuery {
  of: LeakInsideOf
}

/** The lines a read asked for, `to` `null` — to the file's end; `whole` — it named none; `null` — not known. */
export type ReadLines = { from: number; to: number | null } | 'whole' | null

/** `start` — the first request, `rest` — what the answers of calls do not explain: the agent's own texts, hooks, messages. */
export type RampPartKind = 'start' | 'file' | 'command' | 'search' | 'other' | 'rest'

export interface RampPart {
  kind: RampPartKind
  /** The path, the command or the call as the transcript names it; `''` for the start and the rest. */
  name: string
  lines: ReadLines
  tokens: number
  /** `null` for the start and the rest. */
  callId: string | null
}

/** What filled a session's context up to the request that made its first edit. */
export interface RampInside {
  finding: 'ramp'
  /** Different files read. */
  files: number
  commands: number
  /** The context was compacted before the first edit: the start is the first request after the last compaction. */
  compacted: boolean
  /** The biggest first. The start's tokens are real, the others' estimated (`CHARS_PER_TOKEN`). */
  parts: RampPart[]
}

export interface RereadSession {
  sessionId: string
  task: string | null
  title: string | null
  lines: ReadLines
  /** How many times it read them again. */
  times: number
  /** The last of those reads. */
  callId: string
}

/** The sessions that read a file again unchanged, one row a session and the lines it asked for. */
export interface RereadInside {
  finding: 'reread'
  sessions: number
  /** The most repeated first. */
  rows: RereadSession[]
}

export interface HeavyCall {
  sessionId: string
  task: string | null
  title: string | null
  callId: string
  /** ISO. */
  at: string
  tokens: number
}

/** A command's calls over the norm. */
export interface HeavyInside {
  finding: 'heavy'
  sessions: number
  /** The heaviest first. */
  calls: HeavyCall[]
}

export type LeakInside = RampInside | RereadInside | HeavyInside

function leakInsideOf(params: URLSearchParams): LeakInsideOf {
  const text = (name: string): string => {
    const value = params.get(name) ?? ''
    if (value === '') throw new Error(`${name} is required`)
    return value
  }
  const finding = params.get('finding')
  if (finding === 'ramp') return { finding, session: text('session') }
  if (finding === 'reread') return { finding, path: text('path') }
  if (finding === 'heavy') return { finding, name: text('name'), what: params.get('what') ?? '' }
  throw new Error('finding must be ramp, reread or heavy')
}

export const parseLeakInsideQuery = (params: URLSearchParams): LeakInsideQuery => ({ ...parseLeaksQuery(params), of: leakInsideOf(params) })

export function parseLeaksQuery(params: URLSearchParams): LeaksQuery {
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('from and to must be dates YYYY-MM-DD')
  if (from > to) throw new Error('from must not be after to')
  const project = params.get('project') ?? ''
  if (project === '') throw new Error('project is required')
  // Every session counts, not only the chain's: the rules and habits that leak are the same.
  return { ...parseStatsFilter(params), scope: 'all', from, to, project }
}
