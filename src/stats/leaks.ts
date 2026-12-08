import { parseStatsFilter, type StatsFilter } from './model.js'

/**
 * The norms of the Leaks page (BTN-2029): a finding shows only above its norm. Each is a setting `stats.leaks.<name>`
 * of Even Keel and of a project; the subtasks of BTN-2026 add their own names here.
 */
export const LEAK_NORM_KEYS = ['startTokens', 'rampTokens', 'rereadShare', 'loopRepeats', 'overEstimate', 'smallTaskMinutes', 'hookTokens', 'heavyTokens'] as const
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
  /** The call as the transcript names it: `Bash <description>`, `Read <path>`. */
  brief: string
  error: string
  times: number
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

export interface OverEstimateRow {
  task: string
  title: string | null
  estimateMin: number
  activeMin: number
  ratio: number
  /** A session of the task loaded `tasks:split`: the agent offered to split it. */
  splitOffered: boolean
}

/** Closed tasks whose active time came to the norm's times of their own estimate or more. */
export interface OverEstimateLeak {
  over: boolean
  /** Closed tasks with an estimate. */
  closed: number
  /** Of them, at the norm or over it; `rows` names the worst few. */
  count: number
  rows: OverEstimateRow[]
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
  /** The text of one firing, cut short. */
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

export interface StatsLeaks {
  at: string
  /** The project's key, as Tally knows it. */
  key: string
  norms: LeakNorms
  start: StartLeak
  reread: RereadLeak
  loops: LoopsLeak
  ramp: RampLeak
  overEstimate: OverEstimateLeak
  bigModel: BigModelLeak
  hooks: HookLeak
  heavy: HeavyLeak
}

export type LeakId = Exclude<keyof StatsLeaks, 'at' | 'key' | 'norms'>
export type LeakSection = 'start' | 'work' | 'tasks'

/** The page's order: sections, and the findings within each. */
export const LEAK_SECTIONS: ReadonlyArray<{ id: LeakSection; leaks: LeakId[] }> = [
  { id: 'start', leaks: ['start', 'hooks'] },
  { id: 'work', leaks: ['reread', 'ramp', 'loops', 'heavy'] },
  { id: 'tasks', leaks: ['overEstimate', 'bigModel'] },
]

/** The findings above their norms: the Leaks page's count in the header. */
export function overCount(leaks: StatsLeaks): number {
  return LEAK_SECTIONS.flatMap((section) => section.leaks).filter((id) => leaks[id].over).length
}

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
