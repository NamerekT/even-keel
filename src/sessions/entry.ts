export interface Usage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number }
  speed?: string
}

export interface ContentBlock {
  type?: string
  text?: string
  /** The text of a `thinking` block; see `Entry.thinkingDisplay`. */
  thinking?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  is_error?: boolean
  content?: unknown
  /** The picture of an `image` block: the CLI keeps it whole in the transcript, base64. */
  source?: { type?: string; media_type?: string; data?: string }
}

export interface TranscriptImage {
  type: string
  data: string
}

/** The base64 pictures of a tool result's content. */
export function imagesOf(content: unknown): TranscriptImage[] {
  return blocksOf(content).flatMap(({ type, source }) =>
    type === 'image' && source?.type === 'base64' && typeof source.data === 'string' && typeof source.media_type === 'string'
      ? [{ type: source.media_type, data: source.data }]
      : [],
  )
}

/** Where the CLI says a user's line came from; the rest is of a `peer`, another session: its address, its name and its words. */
export interface EntryOrigin {
  kind?: string
  from?: unknown
  name?: unknown
  body?: unknown
}

export interface Entry {
  type?: string
  subtype?: string
  uuid?: string
  sessionId?: string
  agentId?: string
  entrypoint?: string
  isSidechain?: boolean
  isMeta?: boolean
  /** The summary a compaction writes as the user's line, the history the session resumes from. */
  isCompactSummary?: boolean
  /** Of a `compact_boundary`: the context's tokens before and after the compaction. */
  compactMetadata?: { trigger?: string; preTokens?: unknown; postTokens?: unknown }
  isApiErrorMessage?: boolean
  error?: string
  /** Of the CLI's synthetic API error: `connection_failed` for a dropped connection. */
  apiError?: string
  /** Of the CLI's synthetic API error: why the stream was cut mid-response, such as `stale_connection`. */
  streamCutCause?: string
  usageLimitNote?: string
  /**
   * Of an assistant line, how the API was asked to show the thinking. Under `updates` the thinking itself is written
   * empty, and a `thinking` block with text is what the model tells the user between tool calls.
   */
  thinkingDisplay?: string
  timestamp?: string
  cwd?: string
  gitBranch?: string
  effort?: string
  bridgeSessionId?: string
  customTitle?: string
  aiTitle?: string
  /** Of an `atis-latch`: the A/B experiment id the CLI put the session into, '' outside any. */
  atis?: unknown
  /** Of an `api-request-shape`: the CLI version, the hash of the shape and the system prompt and tools it sent. */
  version?: unknown
  shapeHash?: unknown
  shape?: unknown
  content?: unknown
  /** Of a `queue-operation` line: `enqueue`, `dequeue` or `remove`. */
  operation?: string
  /**
   * `prompt`, `origin` and `commandMode` — of a `queued_command`: a message the CLI took into a running turn. A notice
   * the CLI queued itself after a resume has no `origin`, only `commandMode: 'task-notification'`.
   */
  attachment?: { type?: string; url?: unknown; prompt?: unknown; origin?: EntryOrigin; commandMode?: string; hookEvent?: unknown }
  origin?: EntryOrigin
  toolUseResult?: unknown
  /** Of a `scheduled_task_fire`: the id `CronCreate` gave the alarm that went off. */
  taskId?: unknown
  message?: { id?: string; model?: string; content?: unknown; usage?: Usage; stop_reason?: string | null }
}

const BRIEF_LIMIT = 160
const BRIEF_KEYS = ['description', 'command', 'file_path', 'pattern', 'query', 'url', 'skill']
const MCP_BRIEF_KEYS = ['identifier', 'issueIdentifier', 'title', 'name', 'query']

export function parseEntry(line: string): Entry | undefined {
  if (line.trim() === '') return undefined
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Entry) : undefined
  } catch {
    return undefined
  }
}

export function blocksOf(content: unknown): ContentBlock[] {
  return Array.isArray(content) ? (content as ContentBlock[]) : []
}

export function flatten(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

export function describeTool(name: string, input: Record<string, unknown>, cwd: string | undefined): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  const label = mcp ? `${mcp[1]} ${mcp[2]}` : name
  const key = (mcp ? MCP_BRIEF_KEYS : BRIEF_KEYS).find((candidate) => typeof input[candidate] === 'string' && input[candidate] !== '')
  const value = key === undefined ? Object.values(input).find((candidate) => typeof candidate === 'string') : input[key]
  if (typeof value !== 'string') return label
  let brief = value
  if (key === 'file_path') brief = relativePath(brief, cwd)
  if (key === 'command') brief = brief.split('\n', 1)[0] ?? ''
  const short = flatten(brief, BRIEF_LIMIT)
  return short === '' ? label : `${label} ${short}`
}

const SUBJECT_KEYS: Record<string, string> = {
  Read: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
  Bash: 'description',
  PowerShell: 'description',
  Grep: 'pattern',
  Glob: 'pattern',
  WebFetch: 'url',
  WebSearch: 'query',
  Skill: 'skill',
}

/** What a call is about, for the page to show beside its verb: a file's path as given, a command's description, a pattern. */
export function subjectOf(name: string, input: Record<string, unknown>): string | undefined {
  const key = SUBJECT_KEYS[name]
  const value = key === undefined ? undefined : input[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

const SEARCHES = new Set(['Grep', 'Glob'])

export interface CallPlace {
  range?: { from: number; to?: number }
  scope?: string
}

/**
 * Where a call looked (BTN-2079): the lines a read asked for — Claude's `offset` and `limit`, Copilot's `view_range`
 * whose `-1` is the file's end — and the folder a search looked in.
 */
export function placeOf(name: string, input: Record<string, unknown>): CallPlace {
  if (SEARCHES.has(name)) return typeof input.path === 'string' && input.path.trim() !== '' ? { scope: input.path.trim() } : {}
  if (name !== 'Read') return {}
  const whole = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)
  if (Array.isArray(input.view_range)) {
    const [from, to] = input.view_range.map(whole)
    if (from === undefined) return {}
    return { range: to === undefined || to < from ? { from } : { from, to } }
  }
  const offset = whole(input.offset)
  const limit = whole(input.limit)
  if (offset === undefined && limit === undefined) return {}
  const from = offset ?? 1
  return { range: limit === undefined ? { from } : { from, to: from + limit - 1 } }
}

/**
 * What a search's output counts (BTN-2079): Claude's `Grep` says "Found N files" for the files it listed, prints
 * `path:line:text` for each match with line numbers on, or says it found nothing; another output is not counted.
 */
export function hitsOf(output: string): { files: number; matches?: number } | undefined {
  const text = output.trim()
  if (/^No (?:files|matches) found/i.test(text)) return { files: 0, matches: 0 }
  const found = /^Found (\d+) files?\b/i.exec(text)
  if (found !== null) return { files: Number(found[1]) }
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
  const files = lines.map((line) => /^(.+?):\d+:/.exec(line)?.[1])
  if (lines.length === 0 || files.some((file) => file === undefined)) return undefined
  return { files: new Set(files).size, matches: lines.length }
}

export interface EditSize {
  added: number
  removed: number
}

/** The lines an edit adds and removes; `undefined` for a call that edits nothing. */
export function editSize(name: string, input: Record<string, unknown>): EditSize | undefined {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (name === 'Edit') return diffSize(text(input.old_string), text(input.new_string))
  if (name === 'Write') return { added: lineCount(text(input.content)), removed: 0 }
  if (name === 'NotebookEdit') return { added: input.edit_mode === 'delete' ? 0 : lineCount(text(input.new_source)), removed: 0 }
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    return (input.edits as Record<string, unknown>[]).reduce<EditSize>(
      (sum, edit) => {
        const size = diffSize(text(edit.old_string), text(edit.new_string))
        return { added: sum.added + size.added, removed: sum.removed + size.removed }
      },
      { added: 0, removed: 0 },
    )
  }
  return undefined
}

/** The files a shell command changed, as the CLI saw them in git's working tree. */
export interface ShellEdit extends EditSize {
  /** Whole paths, at most `SHELL_EDIT_FILES`. */
  files: string[]
  /** How many more changed. */
  more: number
}

const SHELL_EDIT_FILES = 20

/** The changed files of a shell call by their whole paths, each with its lines; `null` — the CLI sent no diff of it. */
export interface ShellDiff {
  sizes: Map<string, EditSize | null>
  /** How many more changed without a name. */
  unnamed: number
}

/**
 * What a `Bash` result's `toolUseResult.bashEditDiff` tells (Claude Code); `undefined` without the field, which does not
 * prove that nothing changed.
 */
export function shellDiffOf(toolUseResult: unknown): ShellDiff | undefined {
  const diff = (toolUseResult as { bashEditDiff?: unknown } | null | undefined)?.bashEditDiff
  if (typeof diff !== 'object' || diff === null) return undefined
  const { files, changedFiles, moreFiles } = diff as { files?: unknown; changedFiles?: unknown; moreFiles?: unknown }
  const sizes = new Map<string, EditSize | null>()
  const isPath = (path: unknown): path is string => typeof path === 'string' && path !== ''
  for (const path of Array.isArray(changedFiles) ? changedFiles : []) if (isPath(path)) sizes.set(path, null)
  for (const file of Array.isArray(files) ? (files as { filePath?: unknown; hunks?: unknown }[]) : []) {
    if (isPath(file?.filePath)) sizes.set(file.filePath, hunkSize(file.hunks))
  }
  const unnamed = Array.isArray(changedFiles) || typeof moreFiles !== 'number' ? 0 : moreFiles
  return sizes.size + unnamed === 0 ? undefined : { sizes, unnamed }
}

function hunkSize(hunks: unknown): EditSize {
  const size = { added: 0, removed: 0 }
  for (const hunk of Array.isArray(hunks) ? (hunks as { lines?: unknown }[]) : []) {
    for (const line of Array.isArray(hunk?.lines) ? hunk.lines : []) {
      if (typeof line !== 'string') continue
      if (line.startsWith('+')) size.added += 1
      else if (line.startsWith('-')) size.removed += 1
    }
  }
  return size
}

/** A shell call's diff as one edit: the lines are counted over the files the CLI sent a diff of. */
export function shellEditOf(toolUseResult: unknown): ShellEdit | undefined {
  const diff = shellDiffOf(toolUseResult)
  if (diff === undefined) return undefined
  const paths = [...diff.sizes.keys()]
  let added = 0
  let removed = 0
  for (const size of diff.sizes.values()) {
    added += size?.added ?? 0
    removed += size?.removed ?? 0
  }
  return { files: paths.slice(0, SHELL_EDIT_FILES), more: diff.unnamed + Math.max(0, paths.length - SHELL_EDIT_FILES), added, removed }
}

const TEMPORARY = /(^|\/)\.temp\//

/** The changed files a call's statistics count: temporary ones left out, each as a file call's brief names it. */
export function trackedEdits(files: readonly string[], cwd: string | undefined): string[] {
  return files.map((file) => relativePath(file, cwd)).filter((file) => !TEMPORARY.test(file))
}

/** The lines of `after` and `before` left once their common first and last lines are put aside. */
export function diffSize(before: string, after: string): EditSize {
  const old = linesOf(before)
  const next = linesOf(after)
  let head = 0
  while (head < old.length && head < next.length && old[head] === next[head]) head += 1
  let tail = 0
  while (tail < old.length - head && tail < next.length - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1
  return { added: next.length - head - tail, removed: old.length - head - tail }
}

export function lineCount(text: string): number {
  return linesOf(text).length
}

function linesOf(text: string): string[] {
  return text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/)
}

function relativePath(file: string, cwd: string | undefined): string {
  const path = file.replace(/\\/g, '/')
  if (cwd === undefined) return path
  const root = `${cwd.replace(/\\/g, '/').replace(/\/$/, '')}/`
  return path.toLowerCase().startsWith(root.toLowerCase()) ? path.slice(root.length) : path
}
