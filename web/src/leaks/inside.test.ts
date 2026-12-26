import { describe, expect, it } from 'vitest'
import type { HeavyCall, LeakInside, LeakInsideOf, RampPart, RereadSession } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { withInside } from './inside.js'
import type { Block, Item, Piece } from './items.js'

const { parts, inside, facts, openCall, openStart } = t.leaks.window

const OF: Record<LeakInsideOf['finding'], LeakInsideOf> = {
  ramp: { finding: 'ramp', session: 's-1' },
  reread: { finding: 'reread', path: 'src/a.ts' },
  heavy: { finding: 'heavy', name: 'Bash', what: 'npm test' },
}
const chat = { task: 'ABC-1', title: 'Cart totals', sessionId: 's-1' }
const own: Block = { kind: 'note', text: 'its own' }
const item = (finding: LeakInsideOf['finding']): Item => ({
  key: 'k', name: 'n', place: '', value: 'v', facts: [{ label: 'own', value: '1' }], inside: OF[finding], blocks: [own], prompt: null, ...(finding === 'ramp' && { of: chat }),
})
const read = (data: LeakInside) => withInside(item(data.finding), { state: 'ok', data })
const listOf = (of: Item): Piece[] => (of.blocks[0] as Extract<Block, { kind: 'pieces' }>).pieces!

const part = (kind: RampPart['kind'], name: string, tokens: number, callId: string | null, lines: RampPart['lines'] = null): RampPart => ({ kind, name, lines, tokens, callId })
const RAMP: RampPart[] = [
  part('start', '', 40_000, null),
  part('file', 'src/a.ts', 20_000, 'c1', 'whole'),
  part('file', 'src/b.ts', 10_000, 'c2', { from: 1, to: 400 }),
  part('file', 'src/c.ts', 8_000, 'c3', { from: 880, to: null }),
  part('file', 'src/d.ts', 7_000, 'c4', { from: 5, to: 5 }),
  part('command', 'npm test', 5_000, 'c5'),
  part('rest', '', 3_000, null),
]
const ramp = (compacted = false, given = RAMP) => read({ finding: 'ramp', files: 4, commands: 1, compacted, parts: given })

describe('while the details are read', () => {
  it.each<[LeakInsideOf['finding'], (string | undefined)[], string[]]>([
    ['ramp', [parts.filled], [facts.files, facts.commands]],
    ['reread', [parts.rereads], [facts.sessions]],
    ['heavy', [parts.heaviest, parts.begins], [facts.sessions]],
  ])('%s keeps the room of its lists over its own blocks, and marks the facts to come', (finding, titles, labels) => {
    const { blocks, facts: cells } = withInside(item(finding), { state: 'waiting' })
    expect(blocks.slice(0, -1).map((block) => ('title' in block ? block.title : ''))).toEqual(titles)
    expect(blocks[0]).toMatchObject({ kind: 'pieces', pieces: null })
    expect(blocks.at(-1)).toBe(own)
    expect(cells).toEqual([{ label: 'own', value: '1' }, ...labels.map((label) => ({ label, value: '…' }))])
  })

  it('a failed read leaves the row what it had, its other facts dashes', () => {
    const { blocks, facts: cells } = withInside(item('ramp'), { state: 'failed' })
    expect([blocks, cells.map((cell) => cell.value)]).toEqual([[own], ['1', '—', '—']])
  })

  it('a row with nothing to read stays as it is', () => {
    const { inside: _of, ...plain } = item('ramp')
    expect(withInside(plain, { state: 'waiting' })).toBe(plain)
  })
})

describe('what filled a session', () => {
  it('names every part with the lines it read, only the start being an exact count', () => {
    expect(listOf(ramp()).map((piece) => [piece.name, piece.note, piece.value, piece.share])).toEqual([
      [inside.start, undefined, '40k', 1],
      ['src/a.ts', inside.whole, '≈20k', 0.5],
      ['src/b.ts', 'lines 1–400', '≈10k', 0.25],
      ['src/c.ts', 'from line 880', '≈8k', 0.2],
      ['src/d.ts', 'line 5', '≈7k', 0.175],
      ['npm test', undefined, '≈5k', 0.125],
      [inside.rest, undefined, '≈3k', 0.075],
    ])
    expect(ramp().facts.slice(1).map((fact) => fact.value)).toEqual(['4', '1'])
  })

  it('opens the chat at the call, at its top from the start, and nowhere from the rest', () => {
    const pieces = listOf(ramp())
    expect([pieces[0], pieces[1], pieces.at(-1)].map((piece) => [piece!.chat, piece!.tip])).toEqual([
      [{ ...chat, at: 'top' }, openStart],
      [{ ...chat, at: { call: 'c1' } }, openCall],
      [undefined, undefined],
    ])
  })

  it('after a compaction the start is what it left, and no place of the chat', () => {
    expect(listOf(ramp(true))[0]).toMatchObject({ name: inside.compacted })
    expect(listOf(ramp(true))[0]!.chat).toBeUndefined()
  })
})

describe('who read a file again and which calls were heavy', () => {
  const reread = (change: Partial<RereadSession>): RereadSession => ({ sessionId: 's-1', task: 'ABC-1', title: 'Cart totals', lines: 'whole', times: 4, callId: 'c1', ...change })
  const heavy = (change: Partial<HeavyCall>): HeavyCall => ({ sessionId: 's-1', task: 'ABC-1', title: null, callId: 'c1', at: '2026-12-20T10:00:00Z', tokens: 60_000, ...change })

  it('a reread names the session, its lines and times, and opens its own chat at the last of them', () => {
    const shown = read({ finding: 'reread', sessions: 2, rows: [reread({}), reread({ sessionId: 's-2', task: null, title: null, lines: null, times: 1, callId: 'c2' })] })
    expect(listOf(shown).map((piece) => [piece.name, piece.note, piece.value, piece.chat])).toEqual([
      ['ABC-1', inside.whole, t.leaks.window.times(4), { task: 'ABC-1', title: 'Cart totals', sessionId: 's-1', at: { call: 'c1' } }],
      [t.leaks.advice.noTask, undefined, t.leaks.window.times(1), { task: null, title: null, sessionId: 's-2', at: { call: 'c2' } }],
    ])
    expect(shown.facts.at(-1)).toEqual({ label: facts.sessions, value: '2' })
  })

  it('the heaviest call leads the list, and it is its answer that shows under it', () => {
    const shown = read({ finding: 'heavy', sessions: 2, calls: [heavy({}), heavy({ sessionId: 's-2', callId: 'c2', tokens: 30_000 })] })
    expect(listOf(shown).map((piece) => [piece.value, piece.share, piece.chat!.at])).toEqual([['≈60k', 1, { call: 'c1' }], ['≈30k', 0.5, { call: 'c2' }]])
    expect(shown.blocks[1]).toEqual({ kind: 'answer', title: parts.begins, call: { sessionId: 's-1', callId: 'c1' } })
  })

  it.each<LeakInside>([
    { finding: 'ramp', files: 0, commands: 0, compacted: false, parts: [] },
    { finding: 'reread', sessions: 0, rows: [] },
    { finding: 'heavy', sessions: 0, calls: [] },
  ])('an empty $finding says so in words, with no answer to read', (data) => {
    const { blocks } = read(data)
    expect(blocks).toEqual([expect.objectContaining({ kind: 'note', text: inside.nothing }), own])
  })
})
