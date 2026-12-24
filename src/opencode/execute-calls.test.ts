import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { noteWritten } from '../sessions/note.js'
import { sessionRows } from './db.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { foldSession } from './transcript.js'

const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const T0 = Date.parse('2026-12-24T07:53:50.663Z')
const time = { created: T0, ran: T0 + 7, completed: T0 + 2050 }
/** The rest is as OpenCode 2.6.7 wrote it in `session_part` for a program that calls MCP tools (BTN-2402). */
const execute = (code: string, text: string, metadata: Record<string, unknown>, id = 'call_1') => ({
  type: 'tool', id, name: 'execute', executed: false, state: { status: 'completed', input: { code }, content: [{ type: 'text', text }], metadata: { ...metadata, truncated: false } }, time,
})

const ANIMAL = { question: 'Cat or dog?', header: 'Animal', multiSelect: false, options: [{ label: 'Cat', description: 'A cat' }, { label: 'Dog', description: 'A dog' }] }
const SIZE = { question: 'Size?', header: 'S', multiSelect: false, options: [{ label: 'Big', description: '' }, { label: 'Small', description: '' }] }
const ask = (question: object, status = 'completed') => ({ tool: 'plugin_tasks_tasks.ask_user', status, input: { questions: [question] } })
const read = (key: string, status = 'completed') => ({ tool: 'plugin_tasks_tasks.task_read', status, input: { key } })
const SEEN = 'The user sees the question now.'
const REFUSED = 'Error: questions #1: "question" is required\n    at <program>:1:14'

async function fold(parts: Record<string, unknown>[], { whole = true, results = false } = {}) {
  const db = new SampleDatabase('v2')
  samples.push(db)
  db.session2('ses_a', T0)
  db.message2('msg_1', 'ses_a', 'user', T0, { text: 'ABC-1' })
  db.message2('msg_2', 'ses_a', 'assistant', T0 + 1, { model: { providerID: 'opencode', id: 'big-pickle' }, finish: 'tool-calls' }, parts)
  const rows = (await sessionRows(db.dir, 'ses_a', results))!
  return foldSession(rows.messages, rows.parts, undefined, whole, [], results)
}

const lines = (summary: Awaited<ReturnType<typeof fold>>) => summary.feed.slice(1).map(({ kind, name, text, tool }) => [kind, name ?? text, tool])

describe('ask_user inside the execute tool of OpenCode 2', () => {
  it.each([false, true])('opens the card of the nested call (whole feed: %s)', async (whole) => {
    const summary = await fold([execute('return await tools.plugin_tasks_tasks.ask_user({…})', SEEN, { toolCalls: [ask(ANIMAL)] })], { whole })
    expect(summary).toMatchObject({ asking: true, ask: { id: 'call_1', questions: [ANIMAL] } })
    expect(summary.feed.filter((line) => line.ask !== undefined)).toHaveLength(whole ? 1 : 0)
  })

  it.each(['error', 'interrupted', 'running'])('opens nothing for a nested call with the status %s', async (status) => {
    expect(await fold([execute('…', REFUSED, { toolCalls: [ask(ANIMAL, status)] })])).toMatchObject({ asking: false, ask: null })
  })

  it('makes one card of two questions of one program', async () => {
    const summary = await fold([execute('…', SEEN, { toolCalls: [ask(ANIMAL), ask(SIZE)] })])
    expect(summary.ask?.questions).toMatchObject([ANIMAL, SIZE])
    expect(summary.feed.filter((line) => line.ask !== undefined)).toHaveLength(1)
  })

  it('keeps the card when the program failed after the question was taken', async () => {
    const summary = await fold([execute('…', 'Error: boom\n    at <program>:1:164', { toolCalls: [ask(ANIMAL)], error: true })])
    expect(summary).toMatchObject({ asking: true, ask: { questions: [ANIMAL] } })
    expect(lines(summary)).toEqual([
      ['tool', 'plugin_tasks_tasks.ask_user', 'call_1:1'],
      ['tool', 'execute', 'call_1'],
      ['failed', expect.stringContaining('boom'), 'call_1'],
    ])
  })
})

describe('the feed of the execute tool', () => {
  it('has a line for each nested call, the first under the id of the program', async () => {
    const summary = await fold([execute('…', '[…]', { toolCalls: [read('ABC-1'), { tool: 'plugin_browser_browser.tab_open', status: 'completed', input: { url: 'https://example.com/' } }] })], { results: true })
    expect(lines(summary)).toEqual([
      ['tool', 'plugin_tasks_tasks.task_read', 'call_1'],
      ['tool', 'plugin_browser_browser.tab_open', 'call_1:2'],
    ])
    expect(summary.feed[1]).toMatchObject({ input: { key: 'ABC-1' }, result: '[…]' })
    expect(summary.feed[2]).toMatchObject({ page: { does: 'open', url: 'https://example.com/' } })
    expect(summary.feed[1]!.took).toBeUndefined()
  })

  it('times a program of one call', async () => {
    expect((await fold([execute('…', 'ok', { toolCalls: [read('ABC-1')] })])).feed[1]).toMatchObject({ took: 2043 })
  })

  it('says why the nested call failed', async () => {
    const summary = await fold([execute('…', REFUSED, { toolCalls: [read('ABC-1'), read('ABC-2', 'error')], error: true })])
    expect(lines(summary)).toEqual([
      ['tool', 'plugin_tasks_tasks.task_read', 'call_1'],
      ['tool', 'plugin_tasks_tasks.task_read', 'call_1:2'],
      ['failed', expect.stringContaining('"question" is required'), 'call_1:2'],
    ])
  })

  it('keeps the line of a program that called nothing but the search for tools, with its error', async () => {
    const summary = await fold([
      execute("return await tools.search({query:'task'})", '{"items":[]}', { toolCalls: [{ tool: 'search', status: 'completed', input: { query: 'task' } }] }),
      execute('return await tools.a.b({})', "Error: Unknown tool 'a.b'.", { toolCalls: [], error: true }, 'call_2'),
    ])
    expect(lines(summary)).toEqual([
      ['tool', 'execute', 'call_1'],
      ['tool', 'execute', 'call_2'],
      ['failed', "Error: Unknown tool 'a.b'.", 'call_2'],
    ])
  })

  it('shows a running program as the open call: OpenCode names its calls only at the end', async () => {
    const running = { type: 'tool', id: 'call_1', name: 'execute', state: { status: 'running', input: { code: 'return 1' }, metadata: {} }, time: { created: T0, ran: T0 + 7 } }
    expect((await fold([running])).turn?.tool).toContain('execute')
  })

  it('knows a handoff note kept from inside a program', async () => {
    const summary = await fold([execute('…', 'Kept.', { toolCalls: [{ tool: 'plugin_tasks_tasks.handoff_write', status: 'completed', input: { text: 'Done.' } }] })])
    expect(noteWritten(summary.feed)).toBe('handoff_write')
  })
})
