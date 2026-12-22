import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { callIoOf } from './callIo.js'
import { readSessionRecord, readTranscript, readTranscriptImage } from './history.js'

const FIRST = 'aaaaaaaa-1e04-43ce-b2ed-9b4a4eb36c23'
const SECOND = 'bbbbbbbb-1e04-43ce-b2ed-9b4a4eb36c23'
const THIRD = 'cccccccc-1e04-43ce-b2ed-9b4a4eb36c23'

type Raw = Record<string, unknown>

const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 1, minute)).toISOString()
const say = (minute: number, text: string): Raw => ({
  type: 'assistant',
  uuid: `u-${text}`,
  timestamp: at(minute),
  message: { id: `m-${text}`, model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } },
})
const ask = (minute: number, text: string): Raw => ({ type: 'user', uuid: `u-${text}`, timestamp: at(minute), message: { content: text } })
const compact = (minute: number, name: string): Raw => ({ type: 'system', subtype: 'compact_boundary', uuid: `u-${name}`, timestamp: at(minute) })
const summary = (minute: number, name: string): Raw => ({ ...ask(minute, `summary of ${name}`), isCompactSummary: true })
/** The CLI names an ancestor `via: compact` too once it compacted itself, and a compacted session names itself. */
const derivedFrom = (own: string, ...ancestors: string[]): Raw => ({
  type: 'derived-from',
  v: 1,
  sessionId: own,
  sessions: ancestors.flatMap((id) => [
    { type: 'claude_code_session', id, via: 'compact' },
    { type: 'claude_code_session', id, via: 'fork' },
  ]),
})

/** The first session: two compactions, `kept 1` and `kept 2` the messages the last one keeps. */
const first = [
  ask(1, 'start'), say(2, 'one'), compact(3, 'compact 1'), summary(3, 'compact 1'), say(4, 'two'),
  say(5, 'kept 1'), say(6, 'kept 2'), compact(7, 'compact 2'), summary(7, 'compact 2'), say(8, 'three'),
]
/** Its copy as the CLI writes one: from the last compaction on, the kept messages behind the summary. */
const second = [
  derivedFrom(SECOND, FIRST), compact(7, 'compact 2'), summary(7, 'compact 2'), say(5, 'kept 1'), say(6, 'kept 2'), say(8, 'three'),
  ask(20, 'go on'), say(21, 'four'), compact(22, 'compact 3'), summary(22, 'compact 3'), say(23, 'five'),
]
const third = [derivedFrom(THIRD, FIRST, SECOND), compact(22, 'compact 3'), summary(22, 'compact 3'), say(21, 'four'), say(23, 'five'), ask(30, 'again'), say(31, 'six')]

const FIRST_LINES = ['start', 'one', '|', 'two', 'kept 1', 'kept 2', '|', 'three']
const SECOND_LINES = ['go on', 'four', '|', 'five']

describe('the feed of a session that goes on as a copy (EKR-243)', () => {
  let projects: string

  const fileOf = (sessionId: string) => join(projects, 'C--repos-example', `${sessionId}.jsonl`)
  const textOf = (entries: Raw[]) => entries.map((each) => JSON.stringify(each)).join('\n') + '\n'
  const write = (sessionId: string, entries: Raw[]) => writeFileSync(fileOf(sessionId), textOf(entries))
  const read = async (sessionId: string, after = 0) =>
    (await readTranscript(projects, sessionId, after, { earlier: true }))?.lines.map((line) => (line.kind === 'compact' ? '|' : line.text))

  beforeEach(() => {
    projects = mkdtempSync(join(tmpdir(), 'even-keel-lineage-'))
    mkdirSync(join(projects, 'C--repos-example'))
  })

  afterEach(() => {
    rmSync(projects, { recursive: true, force: true })
  })

  it('opens with the lines of the session it was copied from, each once and every divider in its place', async () => {
    write(FIRST, first)
    write(SECOND, second)
    expect(await read(SECOND)).toEqual([...FIRST_LINES, ...SECOND_LINES])
  })

  it('goes through a copy of a copy, oldest first', async () => {
    write(FIRST, first)
    write(SECOND, second)
    write(THIRD, third)
    expect(await read(THIRD)).toEqual([...FIRST_LINES, ...SECOND_LINES, 'again', 'six'])
  })

  it('repeats nothing of a copy that has the whole history', async () => {
    const plain = [ask(1, 'start'), say(2, 'one')]
    write(FIRST, plain)
    write(SECOND, [derivedFrom(SECOND, FIRST), ...plain, ask(20, 'go on')])
    expect(await read(SECOND)).toEqual(['start', 'one', 'go on'])
  })

  it('leaves out what the first session wrote on its own after the copy was made', async () => {
    write(FIRST, [...first, say(40, 'elsewhere')])
    write(SECOND, second)
    expect(await read(SECOND)).toEqual([...FIRST_LINES, ...SECOND_LINES])
  })

  it('starts with what there is when an earlier session is gone', async () => {
    write(SECOND, second)
    write(THIRD, third)
    expect(await read(THIRD)).toEqual(['|', 'kept 1', 'kept 2', 'three', ...SECOND_LINES, 'again', 'six'])

    rmSync(fileOf(SECOND))
    write(FIRST, first)
    writeFileSync(fileOf(THIRD), textOf([...third, say(32, 'seven')]).replace('"v":1', '"v":2'))
    expect(await read(THIRD)).toEqual([...FIRST_LINES, '|', 'four', 'five', 'again', 'six', 'seven'])
  })

  it('takes no path from the list of earlier sessions', async () => {
    write(SECOND, [derivedFrom(SECOND, '../secrets'), say(1, 'one')])
    expect(await read(SECOND)).toEqual(['one'])
  })

  it('reads on by the count of lines, whatever happens to the earlier file meanwhile', async () => {
    write(FIRST, first)
    write(SECOND, second)
    const count = (await read(SECOND))!.length
    expect(await read(SECOND, count)).toEqual([])

    appendFileSync(fileOf(FIRST), textOf([say(41, 'elsewhere')]))
    appendFileSync(fileOf(SECOND), textOf([say(42, 'next')]))
    expect(await read(SECOND, count)).toEqual(['next'])

    rmSync(fileOf(FIRST))
    appendFileSync(fileOf(SECOND), textOf([say(43, 'last')]))
    expect(await read(SECOND, count)).toEqual(['next', 'last'])
  })

  it('marks the lines of earlier sessions, and a read without them stays the file alone with its own numbers', async () => {
    write(FIRST, first)
    write(SECOND, second)
    const whole = (await readTranscript(projects, SECOND, 0, { earlier: true }))!.lines
    expect(whole.map((line) => line.earlier)).toEqual([...FIRST_LINES.map(() => FIRST), ...SECOND_LINES.map(() => undefined)])

    const own = (await readTranscript(projects, SECOND))!.lines
    expect(own.map((line) => line.entry)).toEqual([1, 3, 4, 5, 6, 7, 8, 10])
    expect(whole.filter((line) => line.earlier === undefined)).toEqual(own.slice(-SECOND_LINES.length))
  })

  it('counts the record by the session’s own file', async () => {
    write(FIRST, first)
    write(SECOND, second)
    expect((await readSessionRecord(projects, SECOND))?.tokens.input).toBe(50)
  })

  it('gives a call of an earlier session its output and time, and the copy its own folder', async () => {
    const call = { ...say(9, 'call'), cwd: '/repos/old', message: { id: 'm-call', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm test' } }] } }
    const result = { type: 'user', uuid: 'u-result', timestamp: at(10), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'passed' }] } }
    write(FIRST, [ask(8, 'start'), call, result, ...first.slice(1)])
    write(SECOND, second.map((each) => ({ ...each, cwd: '/repos/new' })))

    const opened = (await readTranscript(projects, SECOND, 0, { earlier: true, results: true }))!
    expect(callIoOf(opened.lines, 'toolu_1')).toEqual({ input: { command: 'npm test' }, output: 'passed' })
    expect(opened.workdir).toBe('/repos/new')
    expect((await readTranscript(projects, SECOND, 2, { earlier: true }))!.took).toEqual({ toolu_1: 60_000 })
  })

  it('finds a picture of an earlier session', async () => {
    const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'cGljdHVyZQ==' } }
    const result = { type: 'user', uuid: 'u-picture', timestamp: at(0), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [picture] }] } }
    write(FIRST, [result, ...first])
    write(SECOND, second)
    expect(await readTranscriptImage(projects, SECOND, 'toolu_1', 0)).toEqual({ type: 'image/png', data: 'cGljdHVyZQ==' })
    expect(await readTranscriptImage(projects, SECOND, 'toolu_2', 0)).toBeUndefined()
  })
})
