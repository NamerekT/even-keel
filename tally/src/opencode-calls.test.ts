import { rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { responseRows, toolRows } from '../../src/opencode/db.js'
import { SampleDatabase } from '../../src/opencode/db-v2.fixture.js'
import { openCodeBatch } from './opencode.js'

const T0 = Date.parse('2026-10-22T10:00:00.000Z')
const CWD = '/work/demo/.claude/worktrees/demo-7'
const launches = new Map([['ses_root', { task: 'DEMO-7', reason: 'launch' }]])
const tokens = { input: 100, output: 20 }
const answered = { role: 'assistant', path: { cwd: CWD }, providerID: 'opencode', modelID: 'big-pickle', tokens }

// The shapes are of real parts of OpenCode 1.x and of the `session_part` rows of 2.6.7.
const tool = (name: string, callID: string, state: Record<string, unknown>) => ({ type: 'tool', tool: name, callID, state: { status: 'completed', time: { start: T0 + 1000, end: T0 + 3000 }, ...state } })
const part2 = (name: string, id: string, state: Record<string, unknown>) => ({ type: 'tool', name, id, time: { created: T0, ran: T0 + 1000, completed: T0 + 3000 }, state: { status: 'completed', ...state } })
const texts = (text: string) => [{ type: 'text', text }]

const A = 'call_aaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'call_bbbbbbbbbbbbbbbbbbbbbbbb'
const C = 'call_cccccccccccccccccccccccc'

let db: SampleDatabase

async function build() {
  return openCodeBatch((await responseRows(db.file))!, { account: 'zen', launches }, await toolRows(db.file))
}

describe('the tool calls of an OpenCode database', () => {
  beforeEach(() => {
    db = new SampleDatabase('v1', 'v2')
  })
  afterEach(() => rmSync(db.dir, { recursive: true, force: true }))

  it('records a call of 1.x under its response, with its command, times and the size of its answer', async () => {
    db.session1('ses_root', T0)
    db.message1('msg_1', 'ses_root', T0, answered, [tool('bash', A, { input: { command: 'npm test\necho more' }, output: 'ok\n', metadata: { exit: 0 } })])
    const batch = await build()
    expect([...batch.calls.values()]).toEqual([
      {
        toolUseId: A, sessionId: 'ses_root', messageId: 'opencode:msg_1', task: 'DEMO-7', name: 'Shell', inputHash: expect.stringMatching(/^[0-9a-f]{40}$/),
        brief: 'Shell npm test', command: 'npm test', at: '2026-10-22T10:00:01.000Z',
      },
    ])
    expect([...batch.results.values()]).toEqual([{ toolUseId: A, resultAt: '2026-10-22T10:00:03.000Z', resultChars: 3, isError: false, errorKind: null, errorText: null }])
  })

  it('records a non-zero exit code, a failed call and a refused one as errors, and no result of a running one', async () => {
    db.session1('ses_root', T0)
    db.message1('msg_1', 'ses_root', T0, answered, [
      tool('bash', A, { input: { command: 'false' }, output: 'boom', metadata: { exit: 2 } }),
      tool('read', B, { status: 'error', input: { filePath: `${CWD}/a.ts` }, error: 'The user rejected permission to use this specific tool call.' }),
      tool('bash', C, { status: 'running', input: { command: 'sleep 1' } }),
    ])
    const batch = await build()
    expect(batch.results.get(A)).toMatchObject({ isError: true, errorKind: 'error', errorText: 'Exit code 2\nboom', resultChars: 4 })
    expect(batch.results.get(B)).toMatchObject({ isError: true, errorKind: 'denied' })
    expect(batch.calls.get(B)).toMatchObject({ name: 'Read', brief: 'Read a.ts' })
    expect(batch.calls.has(C)).toBe(true)
    expect(batch.results.has(C)).toBe(false)
  })

  it("names an MCP tool and a plugin's skill as Claude does, and records an edit per file of a patch", async () => {
    db.session1('ses_root', T0)
    db.message1('msg_1', 'ses_root', T0, answered, [
      tool('plugin_tasks_tasks_task_read', A, { input: { key: 'DEMO-9' }, output: 'the task' }),
      tool('skill', B, { input: { name: 'split' }, output: 'x', metadata: { name: 'split', dir: '/state/packages/tasks@even-keel/abc/plugin/skills/split' } }),
      tool('apply_patch', C, { input: { patchText: '*** Begin Patch\n*** Update File: a.ts\n@@\n+2\n*** Add File: b.ts\n+3\n*** End Patch' }, output: 'done' }),
    ])
    const batch = await build()
    expect([...batch.calls.values()].map((call) => [call.toolUseId, call.name, call.brief])).toEqual([
      [A, 'mcp__plugin_tasks_tasks__task_read', 'plugin_tasks_tasks task_read DEMO-9'],
      [B, 'Skill', 'Skill tasks:split'],
      [C, 'Edit', 'Edit a.ts'],
      [`${C}:2`, 'Write', 'Write b.ts'],
    ])
    expect(batch.results.get(C)).toMatchObject({ resultChars: 4 })
    expect(batch.results.get(`${C}:2`)).toMatchObject({ resultChars: 0 })
  })

  it("records the calls of OpenCode 2's shell and of its program, and a subagent's under the parent session", async () => {
    db.session2('ses_root', T0)
    db.message2('msg_1', 'ses_root', 'assistant', T0, { model: { providerID: 'opencode', id: 'big-pickle' }, tokens }, [
      part2('shell', A, { input: { command: 'ls' }, content: texts('a.ts'), metadata: { exit: 1 } }),
      part2('execute', B, {
        input: { code: 'return 1' },
        content: texts('y'.repeat(50)),
        metadata: { toolCalls: [{ tool: 'plugin_tasks_tasks.task_read', status: 'completed', input: { key: 'DEMO-9' } }, { tool: 'docs.search', status: 'error', input: { query: 'q' } }] },
      }),
    ])
    db.session2('ses_child', T0, 'ses_root', 'explore')
    db.message2('msg_2', 'ses_child', 'assistant', T0, { model: { providerID: 'opencode', id: 'big-pickle' }, tokens }, [part2('read', C, { input: { path: 'b.ts' }, content: texts('b') })])
    const batch = await build()
    expect([...batch.calls.values()].map((call) => [call.sessionId, call.messageId, call.name])).toEqual([
      ['ses_root', 'opencode:msg_1', 'Shell'],
      ['ses_root', 'opencode:msg_1', 'mcp__plugin_tasks_tasks__task_read'],
      ['ses_root', 'opencode:msg_1', 'mcp__docs__search'],
      ['ses_root', 'opencode:msg_2', 'Read'],
    ])
    expect(batch.results.get(A)).toMatchObject({ isError: true, errorText: 'Exit code 1\na.ts', resultChars: 4 })
    expect(batch.results.get(B)).toMatchObject({ isError: false, resultChars: 50 })
    expect(batch.results.get(`${B}:2`)).toMatchObject({ isError: true, resultChars: 0 })
  })

  it('records a call of a session moved to OpenCode 2 once, and none of a session without responses', async () => {
    const call = { input: { command: 'ls' }, output: 'a', metadata: { exit: 0 } }
    db.session1('ses_root', T0)
    db.message1('msg_1', 'ses_root', T0, answered, [tool('bash', A, call)])
    db.session2('ses_root', T0)
    db.message2('msg_1', 'ses_root', 'assistant', T0, { model: { providerID: 'opencode', id: 'big-pickle' }, tokens }, [part2('bash', A, { input: { command: 'ls' }, content: texts('a') })])
    db.session1('ses_silent', T0)
    db.message1('msg_9', 'ses_silent', T0, { role: 'assistant', path: { cwd: CWD } }, [tool('bash', B, call)])
    const batch = await build()
    expect([...batch.calls.keys()]).toEqual([A])
    expect(batch.results.size).toBe(1)
    expect(await build()).toEqual(batch)
  })
})
