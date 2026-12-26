/**
 * The page's read of a long chat by its compactions (BTN-1920): it opens at the last one and takes the segments above it
 * as the reader goes up. Cut where the file is, so the old part neither travels the link nor reaches the DOM. A segment
 * begins with its compaction line. A service or a machine of an older build ignores the cut and answers the whole feed,
 * with no `from`.
 */
import type { FeedLine } from './feed.js'

/** `tail` — from the last compaction on; else the lines before line `before`: one segment, or all those down to a place. */
export interface FeedCut {
  tail?: true
  before?: number
  /** Down to the segment that has this call. */
  call?: string
  /** Down to the segment that has this moment. */
  at?: string
  all?: true
}

export interface FeedPart {
  lines: FeedLine[]
  /** The index of `lines[0]` in the whole feed. */
  from: number
  /** Of the lines before `from`, those the whole chat is read from: checks, pictures, files, answers, sent messages. */
  older: FeedLine[]
}

export function cutFeed(lines: FeedLine[], cut: FeedCut): FeedPart {
  const end = cut.tail === true ? lines.length : Math.max(0, Math.min(cut.before ?? 0, lines.length))
  const from = cut.all === true ? 0 : segmentStart(lines, reached(lines, end, cut))
  return { lines: lines.slice(from, end), from, older: digestOf(lines.slice(0, from)) }
}

/** The line a cut goes down to; `end` — nothing is asked for that is before it. */
function reached(lines: FeedLine[], end: number, { call, at }: FeedCut): number {
  if (call === undefined && at === undefined) return end - 1
  const found = lines.findIndex((line, index) => index < end && (call === undefined ? line.at >= at! : line.tool === call))
  return found < 0 ? end : found
}

/** The first line of the segment of line `index`; past the lines asked from, that place itself. */
function segmentStart(lines: FeedLine[], index: number): number {
  if (index < 0) return 0
  if (index >= lines.length) return index
  for (let at = index; at > 0; at--) if (lines[at]!.kind === 'compact') return at
  return 0
}

function digestOf(lines: FeedLine[]): FeedLine[] {
  const pictured = new Set(lines.flatMap((line) => (line.kind === 'image' ? [line.tool] : [])))
  const calls = new Set<string>()
  return lines.filter((line) => {
    if (line.kind === 'prompt' || line.kind === 'answer') return true
    if (line.kind === 'image') return true
    if (line.kind === 'failed' || line.kind === 'stopped') return line.tool !== undefined && calls.has(line.tool)
    if (line.kind !== 'tool') return false
    const kept = line.ask !== undefined || line.share !== undefined || line.detail !== undefined || pictured.has(line.tool)
    if (kept && line.tool !== undefined) calls.add(line.tool)
    return kept
  })
}

export function cutQuery(cut: FeedCut): string {
  const params = new URLSearchParams()
  if (cut.tail) params.set('tail', '1')
  if (cut.before !== undefined) params.set('before', String(cut.before))
  if (cut.call !== undefined) params.set('call', cut.call)
  if (cut.at !== undefined) params.set('at', cut.at)
  if (cut.all) params.set('all', '1')
  return params.toString()
}

export function readCut(params: URLSearchParams): FeedCut | undefined {
  if (params.get('tail') === '1') return { tail: true }
  const before = Number.parseInt(params.get('before') ?? '', 10)
  if (!(before >= 0)) return undefined
  const call = params.get('call')
  const at = params.get('at')
  return { before, ...(call !== null && { call }), ...(at !== null && { at }), ...(params.get('all') === '1' && { all: true as const }) }
}
