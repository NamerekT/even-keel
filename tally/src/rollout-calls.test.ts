import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RolloutBuilder } from './rollout.js'

const SESSION = '01a14a11-16af-7a80-acdb-6fb33607c527'
// As this machine records it: a drive letter on Windows, where a shell command's files are resolved to one.
const CWD = resolve('/work/demo/.claude/worktrees/demo-7')

// The shapes are of a real rollout of codex-cli 0.171.0: a response's calls come before its `token_usage_record`, what
// they did in `item_completed` events, what the model read in the `*_output` items.
const line = (second: string, type: string, payload: Record<string, unknown>) => JSON.stringify({ timestamp: `2026-12-02T10:00:${second}Z`, type, payload })
const ms = (second: string) => Date.parse(`2026-12-02T10:00:${second}Z`)
const meta = line('00.000', 'session_meta', { id: SESSION, cwd: CWD, originator: 'codex_exec', git: { branch: 'demo-7/task' } })
const record = (second: string, response: string) =>
  line(second, 'token_usage_record', { response_id: response, usage: { input_tokens: 100, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 10 } })
const call = (second: string, id: string, name: string, args: Record<string, unknown>, namespace?: string) =>
  line(second, 'response_item', { type: 'function_call', call_id: id, name, arguments: JSON.stringify(args), ...(namespace === undefined ? {} : { namespace }) })
const program = (second: string, id: string, input: string) => line(second, 'response_item', { type: 'custom_tool_call', call_id: id, name: 'exec', input, status: 'completed' })
const output = (second: string, id: string, value: unknown, type = 'function_call_output') => line(second, 'response_item', { type, call_id: id, output: value })
const texts = (...parts: string[]) => parts.map((text) => ({ type: 'input_text', text }))
const item = (second: string, started: string, value: Record<string, unknown>) =>
  line(second, 'event_msg', { type: 'item_completed', started_at_ms: ms(started), completed_at_ms: ms(second), item: value })
const command = (id: string, cmd: string, out: string, exit = 0) => ({
  type: 'CommandExecution', id, command: ['/bin/bash', '-lc', cmd], status: exit === 0 ? 'completed' : 'failed', aggregated_output: out, exit_code: exit,
})
const mcp = (id: string, key: string, text: string, failed = false) => ({
  type: 'McpToolCall', id, server: 'plugin_tasks_tasks', tool: 'task_read', arguments: { key }, status: failed ? 'failed' : 'completed',
  result: { content: [{ type: 'text', text }], isError: failed },
})

function build(lines: string[]) {
  const builder = new RolloutBuilder({ account: 'codex', launches: new Map() }, SESSION)
  for (const text of [meta, ...lines]) builder.push(text)
  return builder.finish()
}

const A = 'call_aaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'call_bbbbbbbbbbbbbbbbbbbbbbbb'
const C = 'call_cccccccccccccccccccccccc'

describe('the tool calls of a Codex rollout', () => {
  it('records a call under the response after it, with its command, times and the size of what the model read', () => {
    const batch = build([
      call('01.000', A, 'exec_command', { cmd: 'npm test\necho more' }),
      record('01.100', 'resp_1'),
      item('03.000', '01.200', command(A, 'npm test\necho more', 'ok\n')),
      output('03.100', A, 'Process exited with code 0\nOutput:\nok\n'),
    ])
    expect([...batch.calls.values()]).toEqual([
      {
        toolUseId: A, sessionId: SESSION, messageId: 'resp_1', task: 'DEMO-7', name: 'Shell', inputHash: expect.stringMatching(/^[0-9a-f]{40}$/),
        brief: 'Shell npm test', command: 'npm test', at: '2026-12-02T10:00:01.200Z',
      },
    ])
    expect([...batch.results.values()]).toEqual([
      { toolUseId: A, resultAt: '2026-12-02T10:00:03.000Z', resultChars: 'Process exited with code 0\nOutput:\nok\n'.length, isError: false, errorKind: null, errorText: null },
    ])
  })

  it('records a failed command with its exit code and a failed MCP call under the name of the server and tool', () => {
    const batch = build([
      call('01.000', A, 'exec_command', { cmd: 'false' }),
      call('01.001', B, 'task_read', { key: 'DEMO-9' }, 'mcp__plugin_tasks_tasks'),
      record('01.100', 'resp_1'),
      item('01.300', '01.200', mcp(B, 'DEMO-9', 'no such task', true)),
      item('01.400', '01.200', command(A, 'false', 'boom', 2)),
      output('01.500', A, 'Process exited with code 2\nOutput:\nboom'),
      output('01.600', B, texts('no such task')),
    ])
    expect(batch.calls.get(B)).toMatchObject({ name: 'mcp__plugin_tasks_tasks__task_read', brief: 'plugin_tasks_tasks task_read DEMO-9', command: null, messageId: 'resp_1' })
    expect(batch.results.get(A)).toMatchObject({ isError: true, errorKind: 'error', errorText: 'Exit code 2\nboom' })
    expect(batch.results.get(B)).toMatchObject({ isError: true, errorKind: 'error', errorText: 'no such task', resultChars: 'no such task'.length })
  })

  it('records what a program of `exec` did in place of the program, splitting its answer by what each call printed', () => {
    const batch = build([
      program('01.000', A, 'await tools.exec_command({cmd:"cat a"}); await tools.mcp__plugin_tasks_tasks__task_read({key:"DEMO-9"})'),
      record('01.100', 'resp_1'),
      item('01.300', '01.200', command('exec-11111111-1111-4111-8111-111111111111', 'cat a', 'x'.repeat(300))),
      item('01.500', '01.400', mcp('exec-22222222-2222-4222-8222-222222222222', 'DEMO-9', 'y'.repeat(100))),
      output('01.600', A, texts('z'.repeat(20), 'z'.repeat(60)), 'custom_tool_call_output'),
    ])
    expect([...batch.calls.values()].map(({ toolUseId, name, messageId }) => [toolUseId, name, messageId])).toEqual([
      ['exec-11111111-1111-4111-8111-111111111111', 'Shell', 'resp_1'],
      ['exec-22222222-2222-4222-8222-222222222222', 'mcp__plugin_tasks_tasks__task_read', 'resp_1'],
    ])
    expect([...batch.results.values()].map(({ resultChars }) => resultChars)).toEqual([60, 20])
  })

  it('records each file of a patch as an edit of its own', () => {
    const batch = build([
      program('01.000', A, 'await tools.apply_patch("…")'),
      record('01.100', 'resp_1'),
      item('01.300', '01.200', {
        type: 'FileChange', id: 'exec-33333333-3333-4333-8333-333333333333', status: 'completed', stdout: 'Success.',
        changes: { [`${CWD}/new.ts`]: { type: 'add', content: 'one\n' }, [`${CWD}/src/old.ts`]: { type: 'update', unified_diff: '@@\n-a\n+b\n' } },
      }),
      output('01.400', A, texts('Script completed'), 'custom_tool_call_output'),
    ])
    expect([...batch.calls.values()].map(({ toolUseId, name, brief }) => [toolUseId, name, brief])).toEqual([
      ['exec-33333333-3333-4333-8333-333333333333', 'Write', 'Write new.ts'],
      ['exec-33333333-3333-4333-8333-333333333333:2', 'Edit', 'Edit src/old.ts'],
    ])
    expect([...batch.results.values()].map(({ resultChars }) => resultChars)).toEqual(['Script completed'.length, 0])
  })

  it('keeps a call that left no event of its own: one the CLI refused, a failed program', () => {
    const batch = build([
      call('01.000', A, 'nothing_there', {}),
      program('01.001', B, 'throw new Error("boom")'),
      record('01.100', 'resp_1'),
      output('01.200', A, 'unsupported call: nothing_there'),
      output('01.300', B, texts('Script failed\n', 'Error: boom'), 'custom_tool_call_output'),
    ])
    expect([...batch.calls.values()].map(({ name, brief, at }) => [name, brief, at])).toEqual([
      ['nothing_there', 'nothing_there', '2026-12-02T10:00:01.000Z'],
      ['exec', 'exec throw new Error("boom")', '2026-12-02T10:00:01.001Z'],
    ])
    expect([...batch.results.values()].map(({ isError, errorText }) => [isError, errorText])).toEqual([
      [true, 'unsupported call: nothing_there'],
      [true, 'Script failed\n\nError: boom'],
    ])
  })

  it('gives a command that ended during a later poll to the call that started it', () => {
    const batch = build([
      call('01.000', A, 'exec_command', { cmd: 'sleep 20' }),
      record('01.100', 'resp_1'),
      output('11.000', A, 'Process running with session ID 7'),
      call('12.000', C, 'write_stdin', { session_id: 7 }),
      record('12.100', 'resp_2'),
      item('21.000', '01.200', command(A, 'sleep 20', 'done\n')),
      output('21.100', C, 'Process exited with code 0\nOutput:\ndone\n'),
    ])
    expect([...batch.calls.values()].map(({ toolUseId, name, messageId }) => [toolUseId, name, messageId])).toEqual([
      [A, 'Shell', 'resp_1'],
      [C, 'write_stdin', 'resp_2'],
    ])
    expect(batch.results.get(A)).toMatchObject({ resultAt: '2026-12-02T10:00:21.000Z', resultChars: 'Process running with session ID 7'.length })
  })

  it('takes the files a shell command writes, as for a Claude session', () => {
    const batch = build([call('01.000', A, 'exec_command', { cmd: 'echo hi > notes.md' }), record('01.100', 'resp_1'), output('01.200', A, 'Process exited with code 0')])
    expect([...batch.shellEdits.values()]).toEqual([{ toolUseId: A, files: ['notes.md'] }])
  })

  it('links the calls of a CLI without usage records to the response of the count after them', () => {
    const usage = { input_tokens: 10, output_tokens: 1 }
    const batch = build([
      call('01.000', A, 'shell_command', { command: 'ls' }),
      output('01.200', A, 'Exit code: 1\nOutput:\nno'),
      line('01.300', 'event_msg', { type: 'token_count', info: { last_token_usage: usage, total_token_usage: { total_tokens: 11 } } }),
    ])
    expect(batch.calls.get(A)).toMatchObject({ name: 'Shell', command: 'ls', messageId: `codex:${SESSION}:11` })
    expect(batch.results.get(A)).toMatchObject({ isError: true, errorKind: 'error' })
  })

  it('writes no call of a session without a single response', () => {
    const batch = build([call('01.000', A, 'exec_command', { cmd: 'ls' })])
    expect(batch.calls.size).toBe(0)
    expect(batch.shellEdits.size).toBe(0)
  })
})
