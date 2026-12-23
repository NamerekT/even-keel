import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { responseRows, sessionImage, sessionList, sessionRows, sessionStamp, subagentRows, topSessions, turnRows } from './db.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { foldSession } from './transcript.js'

const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function sample(...schemas: ('v1' | 'v2')[]): SampleDatabase {
  const made = new SampleDatabase(...schemas)
  samples.push(made)
  return made
}

const T0 = Date.parse('2026-12-23T06:00:00.000Z')
const model = { providerID: 'opencode', id: 'big-pickle', variant: 'default' }
const tokens = { input: 100, output: 20, reasoning: 5, cache: { read: 9000, write: 300 } }
const text = (value: string) => ({ type: 'text', text: value })
const tool = (id: string, name: string, state: Record<string, unknown>, time: Record<string, number> = { created: T0 }) => ({ type: 'tool', id, name, state, time })

async function fold(db: SampleDatabase, results = false) {
  const rows = (await sessionRows(db.dir, 'ses_a', results))!
  return foldSession(rows.messages, rows.parts, undefined, true, [], results)
}

describe('a session of OpenCode 2', () => {
  it('folds a turn whose parts are rows of session_part, in a file without the tables of 1.x', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'user', T0, { text: 'DEMO-1', files: [{ data: 'QUFB', mime: 'image/png' }] })
    db.message2('msg_2', 'ses_a', 'system', T0 + 1, { text: 'The tools have changed.' })
    db.message2('msg_3', 'ses_a', 'assistant', T0 + 2, { model, tokens, finish: 'tool-calls' }, [
      { type: 'reasoning', text: 'thinking' },
      tool('c1', 'shell', { status: 'completed', input: { command: 'npm test' }, content: [text('FAIL gateway')], metadata: { status: 'completed', exit: 1 } }, { created: T0 + 2, ran: T0 + 1000, completed: T0 + 4000 }),
      tool('c2', 'edit', { status: 'completed', input: { path: '/work/demo/a.ts', oldString: 'a', newString: 'a\nb' }, content: [text('ok')] }),
      tool('c3', 'write', { status: 'error', input: { path: '/work/demo/b.ts', content: 'x' }, error: { type: 'tool.execution', message: 'read-only file' } }),
    ])
    db.message2('msg_4', 'ses_a', 'assistant', T0 + 5, { model, tokens, finish: 'stop' }, [text('Done.')])
    db.message2('msg_5', 'ses_a', 'idle', T0 + 6, { outcome: 'succeeded' })
    const summary = await fold(db)
    expect(summary).toMatchObject({ model: 'opencode/big-pickle', workdir: '/work/demo', contextTokens: 9400, tokens: { input: 200, output: 50, cacheRead: 18000, cacheWrite: 600 }, lastMessage: 'Done.', apiError: null })
    expect(summary.feed.map(({ kind, text, tool }) => [kind, text, tool])).toEqual([
      ['prompt', 'DEMO-1', undefined],
      ['tool', expect.stringContaining('npm test'), 'c1'],
      ['tool', expect.stringContaining('a.ts'), 'c2'],
      ['tool', expect.stringContaining('b.ts'), 'c3'],
      ['failed', 'read-only file', 'c3'],
      ['text', 'Done.', undefined],
    ])
    expect(summary.feed[1]).toMatchObject({ took: 3000, detail: 'npm test' })
    expect(summary.feed[1]!.ended).toBeDefined()
    expect(summary.feed[1]!.result).toBeUndefined()
    expect((await fold(db, true)).feed[1]!.result).toBe('FAIL gateway')
  })

  it('leaves outputs and pictures in the file, but the count of pictures and the end of a shell call', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model }, [
      tool('c1', 'shell', { status: 'completed', input: { command: 'ls' }, content: [text(`${'x'.repeat(5000)}end`), text('truncated')], metadata: { exit: 0 } }),
      tool('c2', 'read', { status: 'completed', input: { path: 'shot.png' }, content: [text('Read image'), { type: 'file', mime: 'image/png', uri: 'data:image/png;base64,Zmlyc3Q=' }] }),
    ])
    const [shell, read] = (await sessionRows(db.dir, 'ses_a'))!.parts
    const state = JSON.parse(shell!.data).state
    expect(state.outputTail).toHaveLength(4000)
    expect(state.outputTail).toMatch(/end\ntruncated$/)
    expect(state.exitCode).toBe(0)
    expect(read).toMatchObject({ images: 1 })
    expect(read!.data).not.toMatch(/base64|Read image/)
  })

  it('shows a running call and a call still written by the model as the open one', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'user', T0, { text: 'DEMO-1' })
    db.message2('msg_2', 'ses_a', 'assistant', T0 + 1, { model }, [tool('c1', 'shell', { status: 'running', input: { command: 'sleep 60' }, metadata: {} })])
    expect((await fold(db)).turn?.tool).toContain('sleep 60')
    db.message2('msg_3', 'ses_a', 'assistant', T0 + 2, { model }, [tool('c2', 'read', { status: 'streaming', input: '{"pa' })])
    expect((await fold(db)).turn?.tool).toContain('Read')
  })

  it("reads a step's error with its status and body as a limit", async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model, error: { type: 'provider.rate-limit', message: 'Slow down', status: 429, response: { body: '{}' } } })
    expect((await fold(db)).apiError).toMatchObject({ kind: 'limit', text: 'Slow down' })
  })

  it("takes the plugin's label of a posted line from the message, since a user message has no parts", async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'user', T0, { text: 'Mind the docs.', metadata: { evenKeel: { mail: 'Mind the docs.' } } })
    expect((await fold(db)).unansweredMail).toMatchObject({ id: 'msg_1', text: 'Mind the docs.' })
  })

  it('follows the folder of a session that moved', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model, tokens })
    db.message2('msg_2', 'ses_a', 'location-switched', T0 + 1, { location: { directory: '/work/other' }, previous: { location: { directory: '/work/first' } } })
    db.message2('msg_3', 'ses_a', 'assistant', T0 + 2, { model, tokens })
    expect((await fold(db)).workdir).toBe('/work/other')
    expect((await responseRows(db.file))!.map((row) => JSON.parse(row.data).path.cwd)).toEqual(['/work/first', '/work/other'])
  })

  it('serves pictures kept inside the part, in the blobs folder and in the old blob table', async () => {
    const db = sample('v2')
    const stored = 'a'.repeat(64)
    const legacy = 'b'.repeat(64)
    const gone = 'c'.repeat(64)
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model }, [
      tool('c1', 'read', { status: 'completed', input: { path: 'shots' }, content: [
        text('Read image'),
        { type: 'file', mime: 'image/png', uri: 'data:image/png;base64,Zmlyc3Q=' },
        { type: 'file', mime: 'text/plain', uri: 'data:text/plain;base64,bm8=' },
        ...[stored, legacy, gone, '../../auth.json'].map((hash) => ({ type: 'file', mime: 'image/png', uri: `media:${hash}` })),
      ] }),
    ])
    mkdirSync(join(db.dir, 'data', 'opencode', 'blobs'))
    writeFileSync(join(db.dir, 'data', 'opencode', 'blobs', stored), 'second')
    db.write((raw) => raw.prepare('insert into blob values (?, ?)').run(legacy, Buffer.from('third')))
    const base64 = (value: string) => ({ type: 'image/png', data: Buffer.from(value).toString('base64') })
    expect(await sessionImage(db.dir, 'ses_a', 'c1', 0)).toEqual(base64('first'))
    expect(await sessionImage(db.dir, 'ses_a', 'c1', 1)).toEqual(base64('second'))
    expect(await sessionImage(db.dir, 'ses_a', 'c1', 2)).toEqual(base64('third'))
    expect(await sessionImage(db.dir, 'ses_a', 'c1', 3)).toBeUndefined()
    expect(await sessionImage(db.dir, 'ses_a', 'c1', 4)).toBeUndefined()
    expect(await sessionImage(db.dir, 'ses_other', 'c1', 0)).toBeUndefined()
  })

  it('lists the subagents with the call that started each, not a later follow-up', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.session2('ses_b', T0 + 1, 'ses_a', 'find the port')
    const call = (id: string) => tool(id, 'subagent', { status: 'completed', input: { agent: 'explore', description: 'find the port' }, content: [text('started')], metadata: { sessionID: 'ses_b', status: 'running' } })
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model }, [call('c1')])
    db.message2('msg_2', 'ses_a', 'assistant', T0 + 5, { model }, [call('c2')])
    db.message2('msg_b', 'ses_b', 'assistant', T0 + 2, { model }, [text('4748')])
    const [child, ...others] = await subagentRows(db.dir, 'ses_a')
    expect(others).toEqual([])
    expect(child).toMatchObject({ id: 'ses_b', title: 'find the port', call: 'c1' })
    expect(child!.rows.parts).toHaveLength(1)
    expect((await sessionList(db.dir)).map(({ id }) => id)).toEqual(['ses_a'])
    expect(await topSessions(db.file)).toEqual(['ses_a'])
  })

  it('moves the stamp when a part alone changes', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'assistant', T0, { model }, [text('Do')])
    expect(await sessionStamp(db.dir, 'ses_a')).toBe(T0)
    db.write((raw) => raw.prepare('update session_part set time_updated = ?').run(T0 + 9))
    expect(await sessionStamp(db.dir, 'ses_a')).toBe(T0 + 9)
    expect(await sessionStamp(db.dir, 'ses_none')).toBeUndefined()
  })

  it('gives the turns: prompts with text, and the steps and compactions as responses', async () => {
    const db = sample('v2')
    db.session2('ses_a', T0)
    db.session2('ses_b', T0, 'ses_a')
    db.message2('msg_1', 'ses_a', 'user', T0, { text: 'DEMO-1' })
    db.message2('msg_2', 'ses_a', 'assistant', T0 + 1, { model, tokens, time: { created: T0 + 1, completed: T0 + 5 } })
    db.message2('msg_3', 'ses_b', 'user', T0 + 2, { text: 'explore' })
    db.message2('msg_4', 'ses_a', 'synthetic', T0 + 6, { text: '<background-result>' })
    db.message2('msg_5', 'ses_a', 'compaction', T0 + 7, { status: 'completed', reason: 'auto', summary: 'long', model, tokens })
    const rows = (await turnRows(db.file, 'ses_a'))!
    expect(rows.map(({ id, sub, text }) => [id, sub, text])).toEqual([['msg_1', 0, 'DEMO-1'], ['msg_2', 0, null], ['msg_3', 1, 'explore'], ['msg_5', 0, null]])
    expect(JSON.parse(rows[1]!.data)).toMatchObject({ role: 'assistant', time: { completed: T0 + 5 }, tokens })
    expect((await responseRows(db.file))!.map(({ id }) => id)).toEqual(['msg_2', 'msg_5'])
  })
})

describe('a session moved from 1.x', () => {
  const step1 = { role: 'assistant', providerID: 'opencode', modelID: 'big-pickle', path: { cwd: '/work/demo' }, tokens }

  /** The old rows stay; the move copies the session under the same ids, with the parts inside `data.content`. */
  function moved(): SampleDatabase {
    const db = sample('v1', 'v2')
    db.session1('ses_a', T0)
    db.message1('msg_1', 'ses_a', T0, { role: 'user' }, [text('DEMO-1')])
    db.message1('msg_2', 'ses_a', T0 + 1, step1, [{ type: 'tool', tool: 'bash', callID: 'c1', state: { status: 'completed', input: { command: 'ls' }, output: 'a.ts', metadata: { exit: 0 } } }])
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'user', T0, { text: 'DEMO-1' })
    db.message2('msg_2', 'ses_a', 'assistant', T0 + 1, { model, tokens, content: [
      tool('c1', 'bash', { status: 'completed', input: { command: 'ls' }, content: [text('a.ts')], metadata: { exit: 0 } }, { created: T0 + 1, completed: T0 + 2 }),
    ] })
    return db
  }

  it('shows the moved steps and the new ones together', async () => {
    const db = moved()
    db.message2('msg_3', 'ses_a', 'user', T0 + 10, { text: 'and the tests?' })
    db.message2('msg_4', 'ses_a', 'assistant', T0 + 11, { model, tokens }, [text('Green.')])
    const summary = await fold(db, true)
    expect(summary.feed.map(({ kind }) => kind)).toEqual(['prompt', 'tool', 'prompt', 'text'])
    expect(summary.feed[1]).toMatchObject({ tool: 'c1', result: 'a.ts', took: 1 })
    expect((await sessionList(db.dir)).map(({ id }) => id)).toEqual(['ses_a'])
    expect(await topSessions(db.file)).toEqual(['ses_a'])
  })

  it('reads the old tables of a session 1.x went on with after the move', async () => {
    const db = moved()
    db.message1('msg_5', 'ses_a', T0 + 20, step1, [text('Still on 1.x.')])
    expect((await fold(db)).lastMessage).toBe('Still on 1.x.')
    expect((await turnRows(db.file, 'ses_a'))!.map(({ id }) => id)).toEqual(['msg_1', 'msg_2', 'msg_5'])
  })

  it('reads a session made by 1.x after the move', async () => {
    const db = moved()
    db.session1('ses_c', T0 + 30)
    db.message1('msg_c', 'ses_c', T0 + 30, step1, [text('Hi.')])
    expect((await sessionRows(db.dir, 'ses_c'))!.messages).toHaveLength(1)
    expect((await sessionList(db.dir)).map(({ id }) => id)).toEqual(['ses_c', 'ses_a'])
    expect((await topSessions(db.file))!.sort()).toEqual(['ses_a', 'ses_c'])
  })

  it('counts a response once, and keeps those only one of the schemas holds', async () => {
    const db = moved()
    // The move drops the summary step of a 1.x compaction; its tokens were spent all the same.
    db.message1('msg_sum', 'ses_a', T0 + 3, { ...step1, summary: true })
    db.message2('msg_4', 'ses_a', 'assistant', T0 + 11, { model, tokens })
    const rows = (await responseRows(db.file))!
    expect(rows.map(({ id }) => id).sort()).toEqual(['msg_2', 'msg_4', 'msg_sum'])
    expect(rows.find(({ id }) => id === 'msg_4')).toMatchObject({ session: 'ses_a', parent: null, title: 'DEMO-1', at: T0 + 11 })
    expect(JSON.parse(rows.find(({ id }) => id === 'msg_4')!.data)).toMatchObject({ role: 'assistant', providerID: 'opencode', modelID: 'big-pickle', path: { cwd: '/work/demo' }, tokens })
  })
})
