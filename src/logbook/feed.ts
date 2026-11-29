import type { FeedLine } from '../sessions/transcript.js'

/** The most a find answer lists unless asked otherwise. */
export const FIND_LIMIT = 20
export const FIND_MAX = 100
/** About how much of a line a find hit shows. */
const EXCERPT = 150
const EXCERPT_BEFORE = 50
/** A message longer than this is cut in a range read; read alone it comes whole. */
const CUT = 600
/** About how much one read answers: past it the answer says where to go on. */
const READ_CAP = 8000
/** A single line read alone is given whole up to this. */
const WHOLE_CAP = 30_000
/** The lines either side of `around`. */
const AROUND = 5

/**
 * The number the logbook gives a line (BTN-1781): its transcript entry where the agent numbers them (`FeedLine.entry`),
 * so another reader of the same entries numbers alike; otherwise its place in the whole feed.
 */
export function numberOf(line: FeedLine, index: number): number {
  return line.entry ?? index + 1
}

/** The line as the logbook writes it: who speaks, then what. */
export function lineText(line: FeedLine): string {
  switch (line.kind) {
    case 'prompt':
      return `you: ${line.text}`
    case 'answer': {
      if (line.text.trim() !== '' || line.answers === undefined) return `you: ${line.text}`
      const picked = Object.entries(line.answers.answers).map(([question, answer]) => `${question} → ${answer}`)
      return `you: ${picked.join('; ')}`
    }
    case 'text':
      return `agent: ${line.text}`
    case 'tool':
      return `tool: ${line.text}${line.detail !== undefined && line.detail !== '' && line.detail !== line.text ? ` — ${line.detail}` : ''}`
    case 'image':
      return `tool: picture${line.text === '' ? '' : ` ${line.text}`}`
    case 'error':
    case 'failed':
      return `error: ${line.text}`
    case 'compact':
      return '— context compacted —'
  }
}

interface Numbered {
  number: number
  at: string
  /** `you:`, `agent:` and the like with the space after it; empty for a divider. */
  who: string
  body: string
}

function numbered(lines: readonly FeedLine[]): Numbered[] {
  return lines.map((line, index) => {
    const text = lineText(line)
    const colon = line.kind === 'compact' ? -1 : text.indexOf(': ')
    return { number: numberOf(line, index), at: line.at, who: colon < 0 ? '' : text.slice(0, colon + 2), body: colon < 0 ? text : text.slice(colon + 2) }
  })
}

/** `HH:MM` of the line's time, UTC as the transcript keeps it. */
function clock(at: string): string {
  return /^\d{4}-\d\d-\d\dT(\d\d:\d\d)/.exec(at)?.[1] ?? '--:--'
}

const head = (line: Numbered) => `#${line.number} ${clock(line.at)} ${line.who}`
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Words of a find: split on spaces, every one must be in the line. */
export function wordsOf(words: string): string[] {
  const list = words.toLowerCase().split(/\s+/).filter((each) => each !== '')
  if (list.length === 0) throw new Error('words must hold at least one word')
  return list
}

/** The lines that hold every word, case aside: one line each, with a short excerpt around the first word found. */
export function findLines(lines: readonly FeedLine[], words: string, limit = FIND_LIMIT): string {
  const list = wordsOf(words)
  const hits = numbered(lines).filter((line) => {
    const text = `${line.who}${line.body}`.toLowerCase()
    return list.every((word) => text.includes(word))
  })
  if (hits.length === 0) return `No line has every word of "${words.trim()}". Try fewer or other words.`
  const shown = hits.slice(0, Math.max(1, Math.min(limit, FIND_MAX)))
  const out = shown.map((line) => `${head(line)}${excerpt(flat(line.body), list)}`)
  const more = hits.length - shown.length
  if (more > 0) out.push(`… ${more} more hits after #${shown.at(-1)!.number}: narrow the words, raise limit or read around a number.`)
  return out.join('\n')
}

function excerpt(body: string, words: string[]): string {
  if (body.length <= EXCERPT) return body
  const lower = body.toLowerCase()
  const found = words.map((word) => lower.indexOf(word)).filter((index) => index >= 0)
  const first = found.length === 0 ? 0 : Math.min(...found)
  const start = Math.max(0, Math.min(first - EXCERPT_BEFORE, body.length - EXCERPT))
  const end = Math.min(body.length, start + EXCERPT)
  return `${start > 0 ? '…' : ''}${body.slice(start, end)}${end < body.length ? '…' : ''}`
}

export interface ReadRange {
  from?: number
  to?: number
  around?: number
}

const size = (chars: number) => (chars >= 1000 ? `${(chars / 1000).toFixed(1)}k` : String(chars))

/**
 * A piece of the feed by line numbers: `from`–`to`, a few lines `around` a number, back from `to` alone, from the
 * start with nothing. A long message is cut with the number to read it whole by; one number read alone comes whole.
 */
export function readLines(lines: readonly FeedLine[], range: ReadRange): string {
  const all = numbered(lines)
  if (all.length === 0) return 'The session has no lines yet.'
  const around = range.around
  const from = around !== undefined ? around - AROUND : range.from
  const to = around !== undefined ? around + AROUND : range.to
  const alone = from !== undefined && from === to
  const picked = all.filter((line) => (from === undefined || line.number >= from) && (to === undefined || line.number <= to))
  if (picked.length === 0) {
    const asked = from === undefined ? `up to #${to}` : to === undefined ? `from #${from}` : `#${from}…#${to}`
    return `No line ${asked}: the session has #${all[0]!.number}…#${all.at(-1)!.number}.`
  }
  const write = (line: Numbered) => {
    const body = line.body
    if (alone) return `${head(line)}${body.length > WHOLE_CAP ? `${body.slice(0, WHOLE_CAP)} [+${size(body.length - WHOLE_CAP)} not shown]` : body}`
    return `${head(line)}${body.length > CUT ? `${body.slice(0, CUT)} [+${size(body.length - CUT)}, full: #${line.number}]` : body}`
  }
  const backwards = from === undefined && to !== undefined
  const order = backwards ? [...picked].reverse() : picked
  const out: string[] = []
  let used = 0
  for (const line of order) {
    const text = write(line)
    if (out.length > 0 && !alone && used + text.length > READ_CAP) break
    out.push(text)
    used += text.length + 1
  }
  const left = picked.length - out.length
  if (backwards) {
    out.reverse()
    if (left > 0) out.unshift(`… ${left} earlier lines: continue with to: #${picked[left - 1]!.number}`)
  } else if (left > 0) out.push(`… ${left} more lines: continue with from: #${picked[out.length]!.number}`)
  return out.join('\n')
}
