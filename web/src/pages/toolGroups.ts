import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { LimitStopMark } from './limitStops.js'

/** Events further apart than this get a time mark between them. */
const GAP_MS = 5 * 60_000

export type ToolKind = 'edit' | 'read' | 'search' | 'run' | 'page' | 'other'

const KINDS: Record<string, ToolKind> = {
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Write: 'edit',
  Read: 'read',
  Grep: 'search',
  Glob: 'search',
  WebSearch: 'search',
  Bash: 'run',
  PowerShell: 'run',
  Shell: 'run',
}

export function toolKind(name: string | undefined): ToolKind {
  return (name === undefined ? undefined : KINDS[name]) ?? 'other'
}

/** The pictures a read hands the model as an image, not as text (BTN-2081): its output is the picture alone. */
const PICTURE = /\.(png|jpe?g|gif|webp)$/i

export const isPictureRead = (line: FeedLine): boolean => toolKind(line.name) === 'read' && line.subject !== undefined && PICTURE.test(line.subject)

/** The file a read or an edit works on, whole as the agent named it; none for any other call. */
export const filePathOf = (line: FeedLine): string | null => {
  const kind = toolKind(line.name)
  return (kind === 'read' || kind === 'edit') && line.subject !== undefined && line.subject !== '' ? line.subject : null
}

/** A tool line with the error its result came back with. */
export interface Call {
  line: FeedLine
  failure: string | null
  /** The failure is a command the end of its turn killed. */
  interrupted?: true
  /** The CLI stopped waiting for its approval and refused it itself (EKR-140). */
  expired?: true
  /** The user stopped the command from the page (BTN-2129): its error exit is no failure. */
  stopped?: true
}

/** What the chat lays out: a line of its own (`failure` — the error of a message to another session), the calls between two texts, a mark of the time after a pause, or a stop on the limit (`withLimitStops`). */
export type FeedEntry = { kind: 'line'; line: FeedLine; failure?: string } | { kind: 'tools'; calls: Call[] } | { kind: 'gap'; at: string } | { kind: 'limitStop'; stop: LimitStopMark }

export interface EditTotal {
  added: number
  removed: number
}

export interface GroupSummary {
  /** Files for edits and reads, steps for the browser, calls for the rest. */
  counts: Record<ToolKind, number>
  failed: number
  /** `null` when no call of the group edits. */
  size: EditTotal | null
}

/**
 * The calls, by their ids, the user stopped from the chat (BTN-2129). A command that ended by itself a moment before the
 * stop may have taken the note already (BTN-2852): a successful end keeps no mark, no end yet keeps it.
 */
export function stoppedTools(lines: readonly FeedLine[]): Set<string> {
  const passed = new Set(lines.flatMap((line) => (line.kind === 'tool' && line.ended?.failed === false && !line.ended.stopped ? [line.tool] : [])))
  return new Set(lines.flatMap((line) => (line.kind === 'stopped' && line.tool !== undefined && !passed.has(line.tool) ? [line.tool] : [])))
}

/**
 * The lines of a transcript as the chat shows them: calls in a row are one group, and the image, failed and stopped lines
 * of a call go into it. A question stays a line of its own, as it shows as a card, and so does a message to another
 * session, which no folded group may hide (BTN-2216). A send of files that failed sent none: a call with its error, not a
 * card of files (BTN-2204).
 */
export function feedEntries(lines: FeedLine[]): FeedEntry[] {
  const calls = new Map<string, Call>()
  const failed = failedTools(lines)
  const isCall = (line: FeedLine) => isPlainCall(line) || (line.share !== undefined && line.tool !== undefined && failed.has(line.tool))
  for (const line of lines) if (isCall(line) && line.tool !== undefined) calls.set(line.tool, { line, failure: null })
  for (const id of stoppedTools(lines)) {
    const call = calls.get(id)
    if (call !== undefined) call.stopped = true
  }
  for (const line of lines) {
    const call = line.kind === 'failed' ? calls.get(line.tool ?? '') : undefined
    if (call === undefined) continue
    call.failure = line.text
    if (line.interrupted) call.interrupted = true
    if (line.expired) call.expired = true
  }

  const entries: FeedEntry[] = []
  const sends = new Map<string, FeedEntry & { kind: 'line' }>()
  let last: number | null = null
  const mark = (at: string) => {
    const time = at === '' ? NaN : Date.parse(at)
    if (Number.isNaN(time)) return
    if (last !== null && time - last > GAP_MS) entries.push({ kind: 'gap', at })
  }
  const seen = (at: string) => {
    const time = at === '' ? NaN : Date.parse(at)
    if (!Number.isNaN(time)) last = time
  }
  for (const line of lines) {
    if (line.kind === 'stopped' || ((line.kind === 'image' || line.kind === 'failed') && calls.has(line.tool ?? ''))) continue
    const send = line.kind === 'failed' ? sends.get(line.tool ?? '') : undefined
    if (send !== undefined) {
      send.failure = line.text
      continue
    }
    if (isCall(line)) {
      const call = (line.tool === undefined ? undefined : calls.get(line.tool)) ?? { line, failure: null }
      const open = entries.at(-1)
      if (open?.kind === 'tools') open.calls.push(call)
      else {
        mark(line.at)
        entries.push({ kind: 'tools', calls: [call] })
      }
    } else {
      mark(line.at)
      const entry = { kind: 'line' as const, line }
      entries.push(entry)
      if (line.kind === 'tool' && line.peer !== undefined && line.tool !== undefined) sends.set(line.tool, entry)
    }
    seen(line.at)
  }
  return entries
}

export function summarize(calls: Call[]): GroupSummary {
  const counts: Record<ToolKind, number> = { edit: 0, read: 0, search: 0, run: 0, page: 0, other: 0 }
  const files: Record<'edit' | 'read', Set<string>> = { edit: new Set(), read: new Set() }
  for (const { line } of calls) {
    if (line.page !== undefined) {
      // One call of the browser does several steps; the person counts what was done.
      counts.page += line.page.steps?.length ?? 1
      continue
    }
    const kind = toolKind(line.name)
    if ((kind === 'edit' || kind === 'read') && line.subject !== undefined) {
      if (files[kind].has(line.subject)) continue
      files[kind].add(line.subject)
    }
    counts[kind] += 1
  }
  return {
    counts,
    failed: calls.filter((call) => call.failure !== null && !call.interrupted && !call.stopped).length,
    size: editTotals(calls.map((call) => call.line)),
  }
}

/** The tabs these calls opened and did not close again, each with its last address or file. */
export function openedTabs(calls: readonly Call[]): { tab: string; url?: string; file?: string }[] {
  const tabs = new Map<string, { tab: string; url?: string; file?: string }>()
  for (const { line: { page }, failure } of calls) {
    if (page === undefined || failure !== null) continue
    if (page.does === 'close') tabs.delete(page.tab)
    if (page.does === 'open') tabs.set(page.tab, { tab: page.tab, ...(page.url !== undefined && { url: page.url }), ...(page.file !== undefined && { file: page.file }) })
  }
  return [...tabs.values()]
}

/** The lines the edits of `lines` add and remove; `null` when none edits. */
export function editTotals(lines: FeedLine[]): EditTotal | null {
  const sizes = lines.flatMap((line) => {
    if (line.kind !== 'tool') return []
    if (line.added !== undefined || line.removed !== undefined) return [{ added: line.added ?? 0, removed: line.removed ?? 0 }]
    return line.edit !== undefined && line.edit.added + line.edit.removed > 0 ? [line.edit] : []
  })
  if (sizes.length === 0) return null
  return sizes.reduce((sum, size) => ({ added: sum.added + size.added, removed: sum.removed + size.removed }), { added: 0, removed: 0 })
}

/** The calls, by their ids, whose result came back as an error. */
export const failedTools = (lines: FeedLine[]): Set<string> => new Set(lines.flatMap((line) => (line.kind === 'failed' && line.tool !== undefined ? [line.tool] : [])))

function isPlainCall(line: FeedLine): boolean {
  return line.kind === 'tool' && line.ask === undefined && line.share === undefined && line.secret === undefined && line.peer === undefined
}
