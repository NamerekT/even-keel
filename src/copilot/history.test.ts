import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { copilot } from './adapter.js'
import { eventsFile } from './home.js'
import { CopilotFold, foldEvents, foldSubagents } from './transcript.js'

vi.mock('./machine.js', () => ({ machineToken: vi.fn(async () => null) }))

const SESSION = 'b7c1d2e3-0000-4000-8000-000000001927'
const T0 = Date.parse('2026-11-30T10:00:00.000Z')
const time = (offset: number) => new Date(T0 + offset * 1000).toISOString()
const event = (offset: number, type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type, data, id: `e${offset}`, timestamp: time(offset), parentId: null, ...extra })
const prompts = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => event(from + index, 'user.message', { content: `prompt ${from + index}` })).join('\n') + '\n'
const call = (offset: number, id: string, name: string, args: unknown, extra: Record<string, unknown> = {}) =>
  event(offset, 'assistant.message', { messageId: `m${offset}`, content: '', toolRequests: [{ toolCallId: id, name, arguments: args }] }, extra)
const reply = (offset: number, content: string) => event(offset, 'assistant.message', { messageId: `m${offset}`, content, toolRequests: [] })
const marked = (id: number, text: string) => `The user wrote to you.\n\n<even-keel-message id="${id}">\n${text}\n</even-keel-message>`
const hookEnd = (offset: number, context?: string) =>
  event(offset, 'hook.end', { hookInvocationId: `h${offset}`, hookType: context === undefined ? 'preToolUse' : 'postToolUse', success: true, ...(context === undefined ? {} : { output: { additionalContext: context } }) })
const start = event(0, 'session.start', { sessionId: SESSION, context: { cwd: '/work/demo', branch: 'demo-1/task' } })
const kinds = (lines: { kind: string; text: string }[] | undefined) => lines?.map((line) => [line.kind, line.text])

describe('Copilot transcript reads (BTN-1927)', () => {
  let dir: string
  let file: string
  let home: AccountHome

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'even-keel-copilot-folds-'))
    file = eventsFile(dir, SESSION)
    await mkdir(dirname(file), { recursive: true })
    home = { key: 'example', dir, global: false, agent: 'copilot' }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  const setup = () => copilot.setup({ env: () => ({}), timeoutMs: 1000, workDir: dir, checkedCli: () => false, log: () => {}, onCliChange: () => {} })

  it('folds the events once for the readers of the same time, then only the lines written since', async () => {
    await writeFile(file, prompts(0, 30))
    const push = vi.spyOn(CopilotFold.prototype, 'push')
    const agent = setup()

    const [feeds, records] = await Promise.all([
      Promise.all(Array.from({ length: 20 }, () => agent.feed(home, SESSION, 0))),
      Promise.all(Array.from({ length: 20 }, () => agent.record(home, SESSION))),
    ])
    for (const feed of feeds) expect(feed?.lines).toHaveLength(30)
    for (const record of records) expect(record?.feed).toHaveLength(30)
    // One fold for the feed, one for the record: each line read twice, never once a reader.
    expect(push).toHaveBeenCalledTimes(60)

    await appendFile(file, prompts(30, 31))
    expect(kinds((await agent.feed(home, SESSION, 30))?.lines)).toEqual([['prompt', 'prompt 30']])
    expect((await agent.record(home, SESSION))?.lastActivityAt).toBe(time(30))
    expect(push).toHaveBeenCalledTimes(62)
  })

  it('puts the delivered messages into the kept feed where a fold given them puts them', async () => {
    const text = [
      start,
      event(1, 'user.message', { content: 'DEMO-1' }),
      call(2, 'call_1', 'view', { path: 'a.ts' }),
      hookEnd(3),
      hookEnd(4, marked(9, 'Seen by the transcript.')),
      reply(5, 'Done.'),
    ].join('\n') + '\n'
    await writeFile(file, text)
    const mail = [
      { id: 8, at: time(60), prompt: 'After the last event.\n' },
      { id: 7, at: new Date(T0 + 3500).toISOString(), prompt: 'Between the hooks.\n' },
      { id: 9, at: time(4), prompt: 'Seen by the transcript.\n' },
      { id: 6, at: time(0), prompt: 'Before the first prompt.\n' },
      { id: 7, at: new Date(T0 + 3500).toISOString(), prompt: 'Between the hooks.\n' },
    ]
    const agent = setup()
    const expected = kinds(foldEvents(text, Infinity, true, mail).feed)
    expect(expected).toHaveLength(7)
    expect(kinds((await agent.feed(home, SESSION, 0, mail))?.lines)).toEqual(expected)
    expect(kinds((await agent.feed(home, SESSION, 0))?.lines)).toEqual(kinds(foldEvents(text, Infinity, true).feed))
    expect(kinds((await agent.feed(home, SESSION, 3, mail))?.lines)).toEqual(expected!.slice(3))
  })

  it('keeps the subagents in folds of their own, read again only for the lines written since', async () => {
    const sub = { agentId: 'ag-1' }
    const text = [
      start,
      event(1, 'user.message', { content: 'DEMO-1' }),
      call(4, 'call_2', 'task', { description: 'find the port', prompt: 'find it' }),
      event(5, 'subagent.started', { toolCallId: 'call_2', agentName: 'explore', agentType: 'explore', agentDescription: 'find the port' }, sub),
      event(6, 'user.message', { content: 'find it' }, sub),
      call(7, 'call_s', 'grep', { pattern: 'port' }, sub),
      event(8, 'tool.execution_complete', { toolCallId: 'call_s', success: true, result: { content: 'src/port.ts:4748' } }, sub),
      event(9, 'tool.execution_complete', { toolCallId: 'call_2', success: true, result: { content: 'The port is 4748.' } }),
    ].join('\n') + '\n'
    await writeFile(file, text)
    const [withResults, plain] = [foldSubagents(text, true), foldSubagents(text)]
    const agent = setup()
    const first = await agent.feed(home, SESSION, 0, [], { subagents: true, results: true })
    expect(first?.subagents).toEqual(withResults)
    expect(first?.subagents?.[0]?.lines).toHaveLength(2)

    const push = vi.spyOn(CopilotFold.prototype, 'push')
    expect((await agent.feed(home, SESSION, 0, [], { subagents: true, results: true }))?.subagents).toEqual(withResults)
    expect(push).not.toHaveBeenCalled()
    expect((await agent.feed(home, SESSION, 0, [], { subagents: true }))?.subagents).toEqual(plain)
  })

  it('answers nothing without the events and without a failed turn', async () => {
    const agent = setup()
    expect(await agent.record(home, SESSION)).toBeUndefined()
    expect(await agent.feed(home, SESSION, 0)).toBeUndefined()
  })
})
