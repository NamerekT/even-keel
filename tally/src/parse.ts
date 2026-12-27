import { createHash } from 'node:crypto'
import type { LaunchEntry } from '../../src/chain/dispatcher.js'
import { fixEpisodes, isLaunch } from '../../src/chain/launches.js'
import { blocksOf, describeTool, parseEntry, type ContentBlock, type Entry, type Usage } from '../../src/sessions/entry.js'
import { cleanText, compact } from './compact.js'
import { emptyCostStateRows, noteCostState, type CostStateRows } from './cost-state.js'
import { emptyRuleRows, RuleCollector, type RuleContext, type RuleRows } from './rule-parse.js'
import { emptyRequestRows, noteRequest, type RequestRows } from './requests.js'
import { emptyShapeRows, noteShape, type ShapeRows } from './shapes.js'
import { emptyShellEditRows, noteShellEdits, type ShellEditRows } from './shell-edits.js'
import { placeOf, taskOf } from './task.js'
import { emptyWebSearchRows, noteWebSearches, type WebSearchRows } from './web-searches.js'

const ERROR_TEXT_LIMIT = 500
const DENIED = [/^The user doesn't want to proceed with this tool use/, /^Permission for this action was denied/, /permission .*denied/i]
const HOOK = /^(PreToolUse|PostToolUse):\S+ hook error/

export type ErrorKind = 'denied' | 'hook' | 'error'

export interface LineRow {
  uuid: string
  sessionId: string | null
  agentId: string | null
  type: string | null
  at: string | null
  raw: unknown
}

export interface MessageRow {
  messageId: string
  sessionId: string | null
  agentId: string | null
  account: string
  project: string | null
  projectDir: string | null
  task: string | null
  branch: string | null
  entrypoint: string | null
  model: string | null
  speed: string | null
  effort: string | null
  at: string | null
  input: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  output: number
  /** The provider that served the response, as the models.dev catalogue names it (BTN-859); null when unknown. */
  provider: string | null
}

export const ANTHROPIC = 'anthropic'
export const OPENAI = 'openai'

export interface CallRow {
  toolUseId: string
  sessionId: string | null
  messageId: string | null
  task: string | null
  name: string
  inputHash: string
  brief: string
  /** The first line of a shell command, as `command_line` in step 26 keeps it; null for other tools. */
  command: string | null
  at: string | null
}

export interface ResultRow {
  toolUseId: string
  resultAt: string | null
  /** The characters of text the answer gave the model, as `tool_result_chars` in step 26 counts them. */
  resultChars: number
  isError: boolean
  errorKind: ErrorKind | null
  errorText: string | null
}

export interface SessionRow {
  sessionId: string
  account: string
  project: string | null
  customTitle: string | null
  aiTitle: string | null
  launchTask: string | null
  launchReason: string | null
  firstAt: string | null
  lastAt: string | null
}

/**
 * A value of the CLI's A/B experiment id of a session (`atis-latch`, BTN-2166): '' is outside any experiment.
 * `firstSeen` — the time of the row after the latch, or of the row before it when the batch ends first.
 */
export interface ExperimentRow {
  sessionId: string
  agentId: string
  atis: string
  firstSeen: string | null
}

export interface Batch extends RuleRows, ShapeRows, RequestRows, CostStateRows, WebSearchRows, ShellEditRows {
  lines: Map<string, LineRow>
  messages: Map<string, MessageRow>
  calls: Map<string, CallRow>
  results: Map<string, ResultRow>
  sessions: Map<string, SessionRow>
  experiments: Map<string, ExperimentRow>
}

export interface Launch {
  task: string
  reason: string
}

export interface ParseContext {
  account: string
  launches: ReadonlyMap<string, Launch>
  rules?: RuleContext
  rulesOnly?: boolean
  /** Only the service rows without a uuid (experiment ids, prompt shapes, request parameters, the CLI's session totals), the web searches of tool results and the files shell calls changed: the one-time backfill of transcripts read before they were parsed. */
  serviceOnly?: boolean
}

/** A fix or carry session is named by its episode (`ABC-FIX.3`), the row the chain shows it in (BTN-1955). */
export function launchMap(entries: LaunchEntry[]): Map<string, Launch> {
  const map = new Map<string, Launch>()
  const episodes = fixEpisodes(entries).of
  for (const entry of entries) {
    if (!isLaunch(entry) || map.has(entry.sessionId)) continue
    map.set(entry.sessionId, { task: episodes.get(entry) ?? entry.task, reason: entry.reason ?? 'launch' })
  }
  return map
}

export function emptyBatch(): Batch {
  return { lines: new Map(), messages: new Map(), calls: new Map(), results: new Map(), sessions: new Map(), experiments: new Map(), ...emptyShapeRows(), ...emptyRequestRows(), ...emptyCostStateRows(), ...emptyWebSearchRows(), ...emptyShellEditRows(), ...emptyRuleRows() }
}

export function batchSize(batch: Batch): number {
  return (
    batch.lines.size + batch.messages.size + batch.calls.size + batch.results.size + batch.sessions.size + batch.experiments.size +
    batch.promptBlocks.size + batch.promptShapes.size + batch.sessionShapes.size + batch.apiRequests.size + batch.requestBetas.size +
    batch.sessionCosts.size + batch.sessionCostModels.size + batch.webSearches.size + batch.shellEdits.size +
    batch.ruleTexts.size + batch.ruleSeen.size + batch.ruleEdits.size + batch.ruleVersions.size
  )
}

export class BatchBuilder {
  batch = emptyBatch()
  private readonly rules: RuleCollector | null
  private lastAt: string | null = null
  // Latches of the current batch still waiting for the time of the next row.
  private waiting: ExperimentRow[] = []
  private waitingIn: Batch | null = null

  constructor(private readonly context: ParseContext) {
    this.rules = context.rules === undefined ? null : new RuleCollector(context.rules)
  }

  push(text: string): void {
    const entry = parseEntry(text)
    if (entry === undefined) return
    this.noteExperiment(entry)
    noteShape(this.batch, entry)
    noteRequest(this.batch, entry)
    noteCostState(this.batch, entry)
    noteWebSearches(this.batch, entry)
    noteShellEdits(this.batch, entry)
    if (this.context.serviceOnly === true) return
    this.rules?.push(this.batch, entry)
    if (this.context.rulesOnly === true) return
    const sessionId = str(entry.sessionId)
    if (sessionId !== null) this.noteSession(sessionId, entry)
    const uuid = str(entry.uuid)
    if (uuid === null) return

    this.batch.lines.set(uuid, {
      uuid,
      sessionId,
      agentId: str(entry.agentId),
      type: str(entry.type),
      at: str(entry.timestamp),
      raw: compact(entry),
    })
    if (entry.type === 'assistant') this.pushAssistant(entry, sessionId)
    else if (entry.type === 'user') this.pushUser(entry)
  }

  private pushAssistant(entry: Entry, sessionId: string | null): void {
    const message = entry.message
    const id = str(message?.id)
    if (id === null || entry.isApiErrorMessage === true || message?.model === '<synthetic>') return
    const task = this.taskOf(entry, sessionId)

    const usage = message?.usage
    if (usage !== undefined) this.addMessage(entry, id, sessionId, task, usage)

    for (const block of blocksOf(message?.content)) {
      if (block.type !== 'tool_use' || typeof block.id !== 'string' || typeof block.name !== 'string') continue
      const input = block.input ?? {}
      this.batch.calls.set(block.id, {
        toolUseId: block.id,
        sessionId,
        messageId: id,
        task,
        name: block.name,
        inputHash: createHash('sha1').update(JSON.stringify(input)).digest('hex'),
        brief: cleanText(describeTool(block.name, input, entry.cwd)),
        command: commandLine(input.command),
        at: str(entry.timestamp),
      })
    }
  }

  private addMessage(entry: Entry, id: string, sessionId: string | null, task: string | null, usage: Usage): void {
    const written = usage.cache_creation
    const write5m = written === undefined ? (usage.cache_creation_input_tokens ?? 0) : (written.ephemeral_5m_input_tokens ?? 0)
    const place = placeOf(entry.cwd)
    const row: MessageRow = {
      messageId: id,
      sessionId,
      agentId: str(entry.agentId),
      account: this.context.account,
      project: place.project,
      projectDir: place.dir,
      task,
      branch: str(entry.gitBranch),
      entrypoint: str(entry.entrypoint),
      model: str(entry.message?.model),
      speed: str(usage.speed),
      effort: str(entry.effort),
      at: str(entry.timestamp),
      input: usage.input_tokens ?? 0,
      cacheWrite5m: write5m,
      cacheWrite1h: written?.ephemeral_1h_input_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
      output: usage.output_tokens ?? 0,
      provider: ANTHROPIC,
    }
    const known = this.batch.messages.get(id)
    this.batch.messages.set(id, known === undefined ? row : mergeMessages(known, row))
  }

  private pushUser(entry: Entry): void {
    for (const block of blocksOf(entry.message?.content)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const isError = block.is_error === true
      const text = isError ? resultText(block) : null
      this.batch.results.set(block.tool_use_id, {
        toolUseId: block.tool_use_id,
        resultAt: str(entry.timestamp),
        resultChars: resultChars(block),
        isError,
        errorKind: text === null ? null : errorKindOf(text),
        errorText: text === null ? null : cleanText(text.slice(0, ERROR_TEXT_LIMIT)),
      })
    }
  }

  private noteSession(sessionId: string, entry: Entry): void {
    let row = this.batch.sessions.get(sessionId)
    if (row === undefined) {
      const launch = this.context.launches.get(sessionId)
      row = {
        sessionId,
        account: this.context.account,
        project: null,
        customTitle: null,
        aiTitle: null,
        launchTask: launch?.task ?? null,
        launchReason: launch?.reason ?? null,
        firstAt: null,
        lastAt: null,
      }
      this.batch.sessions.set(sessionId, row)
    }
    row.project ??= placeOf(entry.cwd).project
    if (entry.type === 'custom-title' && typeof entry.customTitle === 'string') row.customTitle = cleanText(entry.customTitle)
    if (entry.type === 'ai-title' && typeof entry.aiTitle === 'string') row.aiTitle = cleanText(entry.aiTitle)
    const at = str(entry.timestamp)
    if (at !== null && entry.uuid !== undefined) {
      if (row.firstAt === null || at < row.firstAt) row.firstAt = at
      if (row.lastAt === null || at > row.lastAt) row.lastAt = at
    }
  }

  // The line has no time of its own: it comes right before a prompt, so the row after it gives the moment.
  private noteExperiment(entry: Entry): void {
    if (this.waitingIn !== this.batch) {
      this.waiting = []
      this.waitingIn = this.batch
    }
    const at = str(entry.timestamp)
    if (at !== null) {
      for (const row of this.waiting) row.firstSeen = at
      this.waiting = []
      this.lastAt = at
    }
    const sessionId = str(entry.sessionId)
    if (entry.type !== 'atis-latch' || sessionId === null || typeof entry.atis !== 'string') return
    const agentId = str(entry.agentId) ?? ''
    const key = `${sessionId}\u0000${agentId}\u0000${entry.atis}`
    if (this.batch.experiments.has(key)) return
    const row: ExperimentRow = { sessionId, agentId, atis: entry.atis, firstSeen: this.lastAt }
    this.batch.experiments.set(key, row)
    this.waiting.push(row)
  }

  private taskOf(entry: Entry, sessionId: string | null): string | null {
    const launch = sessionId === null ? undefined : this.context.launches.get(sessionId)
    return taskOf({ launch: launch?.task, branch: entry.gitBranch, cwd: entry.cwd })
  }
}

export function errorKindOf(text: string): ErrorKind {
  if (DENIED.some((pattern) => pattern.test(text))) return 'denied'
  if (HOOK.test(text)) return 'hook'
  return 'error'
}

export function resultText(block: ContentBlock): string {
  if (typeof block.content === 'string') return block.content
  return blocksOf(block.content)
    .map((item) => (typeof item.text === 'string' ? item.text : ''))
    .filter((item) => item !== '')
    .join('\n')
}

/** The text a `tool_result` gives the model: a string, or the text blocks of a list; images do not count. */
export function resultChars(block: ContentBlock): number {
  if (typeof block.content === 'string') return block.content.length
  return blocksOf(block.content).reduce((sum, item) => sum + (item.type === 'text' && typeof item.text === 'string' ? item.text.length : 0), 0)
}

const COMMAND_LIMIT = 300

export function commandLine(command: unknown): string | null {
  if (typeof command !== 'string') return null
  const line = cleanText(command.split('\n', 1)[0]!.replace(/^[ \t\r]+|[ \t\r]+$/g, '').slice(0, COMMAND_LIMIT))
  return line === '' ? null : line
}

function mergeMessages(known: MessageRow, next: MessageRow): MessageRow {
  return {
    ...known,
    at: known.at === null || (next.at !== null && next.at < known.at) ? next.at : known.at,
    input: Math.max(known.input, next.input),
    cacheWrite5m: Math.max(known.cacheWrite5m, next.cacheWrite5m),
    cacheWrite1h: Math.max(known.cacheWrite1h, next.cacheWrite1h),
    cacheRead: Math.max(known.cacheRead, next.cacheRead),
    output: Math.max(known.output, next.output),
    speed: next.speed ?? known.speed,
    effort: next.effort ?? known.effort,
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}
