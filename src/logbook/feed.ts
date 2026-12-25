import { ownWords } from '../sessions/own-words.js'
import type { FeedExtras, FeedLine, SubagentFeed } from '../sessions/transcript.js'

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

/**
 * The session's own lines of the feed the page reads: those of the sessions it is a copy of (`FeedLine.earlier`) are
 * numbered in their own files, and the logbook reads each by its own id.
 */
export const ownLines = (lines: readonly FeedLine[]): FeedLine[] => lines.filter((line) => line.earlier === undefined)

/** The line as the logbook writes it: who speaks, then what. */
export function lineText(line: FeedLine): string {
  switch (line.kind) {
    case 'prompt':
      return `you: ${ownWords(line.text)}`
    case 'answer': {
      if (line.text.trim() !== '' || line.answers === undefined) return `you: ${ownWords(line.text)}`
      const picked = Object.entries(line.answers.answers).map(([question, answer]) => `${question} → ${answer}`)
      return `you: ${picked.join('; ')}`
    }
    case 'text':
      return `agent: ${line.text}`
    case 'peer': {
      const name = line.peer?.name === undefined ? 'another session' : `session "${line.peer.name}"`
      return line.peer?.way === 'idle' ? `— ${name} ended its turn —` : `${name}: ${line.text}`
    }
    case 'tool':
      if (line.peer !== undefined) return `tool: SendMessage to ${line.peer.name === undefined ? 'another session' : `session "${line.peer.name}"`}: ${line.peer.message ?? ''}`
      return `tool: ${line.text}${line.detail !== undefined && line.detail !== '' && line.detail !== line.text ? ` — ${line.detail}` : ''}`
    case 'image':
      return `tool: picture${line.text === '' ? '' : ` ${line.text}`}`
    case 'error':
    case 'failed':
      return `error: ${line.text}`
    case 'stopped':
      return 'you: stopped the command'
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

/**
 * The lines as the logbook numbers them. With `results` a tool line whose call has an output is followed by a `result:`
 * line of the same number (BTN-1879), and the `error:` line of that call is left out: the result holds it.
 */
function numbered(lines: readonly FeedLine[], results = false): Numbered[] {
  const answered = new Set(results ? lines.flatMap((line) => (line.kind === 'tool' && line.result !== undefined && line.tool !== undefined ? [line.tool] : [])) : [])
  return lines.flatMap((line, index) => {
    if (line.kind === 'failed' && line.tool !== undefined && answered.has(line.tool)) return []
    const text = lineText(line)
    const colon = line.kind === 'compact' || line.peer?.way === 'idle' ? -1 : text.indexOf(': ')
    const number = numberOf(line, index)
    const own: Numbered = { number, at: line.at, who: colon < 0 ? '' : text.slice(0, colon + 2), body: colon < 0 ? text : text.slice(colon + 2) }
    return results && line.kind === 'tool' && line.result !== undefined ? [own, { number, at: line.at, who: 'result: ', body: line.result }] : [own]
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

export interface FindOptions {
  /** Search the calls' outputs too (`FeedLine.result`). */
  results?: boolean
  /** Search these subagents' feeds too, a hit marked `<id>#N`; `null` — asked for, but the agent keeps none. */
  subagents?: readonly SubagentFeed[] | null
}

/** The lines that hold every word, case aside: one line each, with a short excerpt around the first word found. */
export function findLines(lines: readonly FeedLine[], words: string, limit = FIND_LIMIT, options: FindOptions = {}): string {
  const list = wordsOf(words)
  const matches = (line: Numbered) => {
    const text = `${line.who}${line.body}`.toLowerCase()
    return list.every((word) => text.includes(word))
  }
  const results = options.results === true
  const hits: Array<{ line: Numbered; of: string }> = [
    ...numbered(lines, results).filter(matches).map((line) => ({ line, of: '' })),
    ...(options.subagents ?? []).flatMap((agent) => numbered(agent.lines, results).filter(matches).map((line) => ({ line, of: agent.id }))),
  ]
  const footer = options.subagents === undefined ? [] : [subagentsLine(lines, options.subagents)]
  if (hits.length === 0) return [`No line has every word of "${words.trim()}". Try fewer or other words.`, ...footer].join('\n')
  const shown = hits.slice(0, Math.max(1, Math.min(limit, FIND_MAX)))
  const out = shown.map(({ line, of }) => `${of}${head(line)}${excerpt(flat(line.body), list)}`)
  const more = hits.length - shown.length
  const last = shown.at(-1)!
  if (more > 0) out.push(`… ${more} more hits after ${last.of}#${last.line.number}: narrow the words, raise limit or read around a number.`)
  return [...out, ...footer].join('\n')
}

/** The most subagents a find's last line names. */
const SUBAGENTS_NAMED = 20
const SUBAGENT_ABOUT = 80

/** What a subagent is: its kind, what it was asked and the main line of the call that started it. */
function subagentAbout(lines: readonly FeedLine[], agent: SubagentFeed): string {
  const index = agent.call === undefined ? -1 : lines.findIndex((line) => line.kind === 'tool' && line.tool === agent.call)
  const about = [agent.type, agent.description === undefined ? undefined : cut(flat(agent.description), SUBAGENT_ABOUT)].filter((each) => each !== undefined).join(' — ')
  const parts = [about === '' ? undefined : about, index < 0 ? undefined : `started by #${numberOf(lines[index]!, index)}`].filter((each) => each !== undefined)
  return parts.length === 0 ? agent.id : `${agent.id} (${parts.join(', ')})`
}

function subagentsLine(lines: readonly FeedLine[], agents: readonly SubagentFeed[] | null): string {
  if (agents === null) return "Subagents: this session's agent keeps no subagents' transcripts."
  if (agents.length === 0) return 'Subagents: the session started none.'
  const named = agents.slice(0, SUBAGENTS_NAMED).map((agent) => subagentAbout(lines, agent))
  const more = agents.length - named.length
  return `Subagents searched (read one with subagent: its id): ${named.join('; ')}${more > 0 ? `; … ${more} more` : ''}.`
}

const cut = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text)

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
 * `results` shows each call's output after it, cut alike.
 */
export function readLines(lines: readonly FeedLine[], range: ReadRange, results = false): string {
  const all = numbered(lines, results)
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

/** One call of `session_find` or `session_read`, checked: what is read where the transcript is. */
export type LogbookQuery =
  | { tool: 'find'; words: string; limit: number; results: boolean; subagents: boolean }
  | { tool: 'read'; range: ReadRange; results: boolean; subagent?: string }

/** What the query reads besides the feed: a query with none goes the feed's way (`transcript.feed`). */
export function extrasOf(query: LogbookQuery): FeedExtras {
  const subagents = query.tool === 'find' ? query.subagents : query.subagent !== undefined
  return { ...(query.results ? { results: true } : {}), ...(subagents ? { subagents: true } : {}) }
}

export const hasExtras = (query: LogbookQuery): boolean => Object.keys(extrasOf(query)).length > 0

/**
 * The answer to the query after its data header (`dataHeader`): a read's opens with the size on the header's line.
 * `feed.subagents` absent in a read that asked for them — the agent keeps none.
 */
export function answerOf(feed: { lines: readonly FeedLine[]; subagents?: readonly SubagentFeed[] }, query: LogbookQuery): string {
  if (query.tool === 'find') {
    const subagents = query.subagents ? (feed.subagents ?? null) : undefined
    return `\n\n${findLines(feed.lines, query.words, query.limit, { results: query.results, ...(subagents === undefined ? {} : { subagents }) })}`
  }
  if (query.subagent === undefined) {
    const span = feed.lines.length === 0 ? '' : ` It has ${feed.lines.length} lines.`
    return `${span}\n\n${readLines(feed.lines, query.range, query.results)}`
  }
  if (feed.subagents === undefined) return `\n\nThis session's agent keeps no subagents' transcripts: there is no subagent ${query.subagent} to read.`
  const agent = feed.subagents.find((each) => each.id === query.subagent)
  if (agent === undefined) {
    const known = feed.subagents.length === 0 ? 'the session started none' : `its subagents: ${feed.subagents.slice(0, SUBAGENTS_NAMED).map((each) => each.id).join(', ')}`
    return `\n\nThe session has no subagent ${query.subagent}; ${known}.`
  }
  return ` Subagent ${subagentAbout(feed.lines, agent)}, numbered on its own: it has ${agent.lines.length} lines.\n\n${readLines(agent.lines, query.range, query.results)}`
}
