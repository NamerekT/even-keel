import type { HeavyInside, LeakInside, LeakInsideOf, RampInside, RampPart, ReadLines, RereadInside } from '../../../src/stats/leaks.js'
import { formatMoment, formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { LIST_PAGE } from '../ui/listPage.js'
import { approx } from './findings.js'
import { piecesOf, type Block, type Item, type ItemFact, type Piece } from './items.js'
import type { ChatOf } from './TaskLink.js'

// What a row's window shows from the read made as the row is opened (BTN-2524), beside what `itemsOf` already knew.

/** The read of what is inside a row: `failed` — its facts are dashes and its blocks give way to the error. */
export type InsideRead = { state: 'waiting' } | { state: 'failed' } | { state: 'ok'; data: LeakInside }

/** How many of a list open: digests of the biggest, the rest comes by `LIST_PAGE`. */
const FIRST_PARTS = 6
const FIRST_CALLS = 5

const linesText = (lines: ReadLines): string | undefined => {
  const { whole, range } = t.leaks.window.inside
  return lines === null ? undefined : lines === 'whole' ? whole : range(lines.from, lines.to)
}

/** A list that came empty is words, not a title over nothing. */
const listOf = (title: string, first: number, pieces: Piece[], hold = false): Block =>
  pieces.length === 0 ? { kind: 'note', title, text: t.leaks.window.inside.nothing } : { kind: 'pieces', title, first, pieces, ...(hold && { hold }) }

function partPiece(part: RampPart, of: ChatOf | undefined, compacted: boolean): Omit<Piece, 'share'> {
  const { inside, openCall, openStart } = t.leaks.window
  if (part.kind === 'start') {
    // After a compaction the start is no place of the feed's own.
    const chat = of === undefined || compacted ? {} : { chat: { ...of, at: 'top' as const }, tip: openStart }
    return { name: compacted ? inside.compacted : inside.start, value: formatTokens(part.tokens), ...chat }
  }
  if (part.kind === 'rest' || part.callId === null) return { name: inside.rest, value: approx(part.tokens) }
  const note = linesText(part.lines)
  return {
    name: part.name,
    code: true,
    value: approx(part.tokens),
    ...(note !== undefined && { note }),
    ...(of !== undefined && { chat: { ...of, at: { call: part.callId } }, tip: openCall }),
  }
}

const rampBlocks = ({ parts, compacted }: RampInside, of: ChatOf | undefined): Block[] => [
  listOf(t.leaks.window.parts.filled, FIRST_PARTS, piecesOf(parts, (part) => part.tokens, (part) => partPiece(part, of, compacted))),
]

/** A row of a session: its task or the words for none, and its chat at the call. */
const callPiece = ({ sessionId, task, title, callId }: { sessionId: string; task: string | null; title: string | null; callId: string }) => ({
  name: task ?? t.leaks.advice.noTask,
  chat: { task, title, sessionId, at: { call: callId } },
  tip: t.leaks.window.openCall,
})

const rereadBlocks = ({ rows }: RereadInside): Block[] => [
  listOf(
    t.leaks.window.parts.rereads,
    LIST_PAGE,
    piecesOf(rows, (row) => row.times, (row) => {
      const note = linesText(row.lines)
      return { ...callPiece(row), value: t.leaks.window.times(row.times), ...(note !== undefined && { note }) }
    }),
  ),
]

function heavyBlocks({ calls }: HeavyInside): Block[] {
  const { heaviest, begins } = t.leaks.window.parts
  const now = new Date()
  const list = listOf(heaviest, FIRST_CALLS, piecesOf(calls, (call) => call.tokens, (call) => ({ ...callPiece(call), note: formatMoment(call.at, now), value: approx(call.tokens) })), true)
  return calls[0] === undefined ? [list] : [list, { kind: 'answer', title: begins, call: { sessionId: calls[0].sessionId, callId: calls[0].callId } }]
}

function blocksOf(data: LeakInside, of: ChatOf | undefined): Block[] {
  if (data.finding === 'ramp') return rampBlocks(data, of)
  return data.finding === 'reread' ? rereadBlocks(data) : heavyBlocks(data)
}

/** The same blocks with nothing in them yet: they take the room of what comes. */
function waitingBlocks(finding: LeakInsideOf['finding']): Block[] {
  const { filled, rereads, heaviest, begins } = t.leaks.window.parts
  if (finding === 'ramp') return [{ kind: 'pieces', title: filled, pieces: null, first: FIRST_PARTS }]
  if (finding === 'reread') return [{ kind: 'pieces', title: rereads, pieces: null, first: FIRST_CALLS }]
  return [{ kind: 'pieces', title: heaviest, pieces: null, first: FIRST_CALLS, hold: true }, { kind: 'answer', title: begins, call: null }]
}

function factsOf(finding: LeakInsideOf['finding'], read: InsideRead): ItemFact[] {
  const { facts } = t.leaks.window
  const data = read.state === 'ok' ? read.data : null
  const cell = (label: string, value: number | undefined): ItemFact => ({ label, value: value === undefined ? (read.state === 'waiting' ? '…' : '—') : String(value) })
  if (finding === 'ramp') {
    const ramp = data?.finding === 'ramp' ? data : undefined
    return [cell(facts.files, ramp?.files), cell(facts.commands, ramp?.commands)]
  }
  return [cell(facts.sessions, data === null || data.finding === 'ramp' ? undefined : data.sessions)]
}

/** A row with what is inside it: its own facts and the read ones, the read blocks over its own. */
export function withInside(item: Item, read: InsideRead): Item {
  if (item.inside === undefined) return item
  const { finding } = item.inside
  const blocks = read.state === 'ok' ? blocksOf(read.data, item.of) : read.state === 'waiting' ? waitingBlocks(finding) : []
  return { ...item, facts: [...item.facts, ...factsOf(finding, read)], blocks: [...blocks, ...item.blocks] }
}
