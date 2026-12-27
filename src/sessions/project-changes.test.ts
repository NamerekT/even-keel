import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RolloutFold } from '../codex/rollout.js'
import { foldEvents } from '../copilot/transcript.js'
import { foldSession } from '../opencode/transcript.js'
import { TranscriptFold } from './transcript.js'

// A fold reads the paths of its own machine, so they are the ones of the system the test runs on.
const CWD = resolve('/work/demo')
const OUTSIDE = resolve('/home/jdoe/.claude-memory/note.md')
const inProject = (...parts: string[]) => join(CWD, ...parts)
const AT = '2026-10-22T10:00:00.000Z'

/** A Claude transcript of calls, each with its result; `edited` is what the summary says after them. */
function claude(...calls: Array<{ name: string; input: Record<string, unknown>; failed?: boolean; cwd?: string }>): true | undefined {
  const fold = new TranscriptFold()
  calls.forEach(({ name, input, failed = false, cwd = CWD }, index) => {
    const id = `call-${index}`
    fold.pushEntry({ type: 'assistant', cwd, timestamp: AT, message: { id, content: [{ type: 'tool_use', id, name, input }] } })
    fold.pushEntry({ type: 'user', cwd, timestamp: AT, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'out', is_error: failed }] } })
  })
  return fold.summary().edited
}

const edit = (file_path: string, failed = false) => ({ name: 'Edit', input: { file_path, old_string: 'a', new_string: 'b' }, failed })
const bash = (command: string, failed = false) => ({ name: 'Bash', input: { command }, failed })

describe('edited of a Claude session', () => {
  it('is not said after reading, searching and running tests alone', () => {
    expect(claude({ name: 'Read', input: { file_path: inProject('src', 'a.ts') } }, { name: 'Grep', input: { pattern: 'x' } }, bash('npm test'))).toBeUndefined()
  })

  it.each(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])('is said once %s changed a file of the project', (name) => {
    const path = name === 'NotebookEdit' ? { notebook_path: inProject('a.ipynb') } : { file_path: inProject('src', 'a.ts') }
    expect(claude({ name, input: path })).toBe(true)
  })

  it('leaves out a refused edit, a temporary file and the note, and a file outside the project', () => {
    expect(claude(edit(inProject('src', 'a.ts'), true))).toBeUndefined()
    expect(claude(edit(inProject('.temp', 'handoff.md')), edit(inProject('.claude', 'worktrees', 'x', '.temp', 'shot', 'a.md')), edit(OUTSIDE))).toBeUndefined()
  })

  it('counts a file of the folder the session started in after it went into a subfolder', () => {
    expect(claude(bash('ls'), { ...edit(inProject('src', 'a.ts')), cwd: inProject('web') })).toBe(true)
  })

  it('counts a plain shell write, not one into .temp or nowhere', () => {
    expect(claude(bash('npm test > .temp/test.log 2>&1'), bash('echo x > /dev/null'))).toBeUndefined()
    expect(claude(bash("sed -i 's/a/b/' src/a.ts"))).toBe(true)
  })

  it('counts a commit that went through, as a script may have written the files it holds', () => {
    expect(claude(bash('git commit -m done', true), bash('git log --oneline'))).toBeUndefined()
    expect(claude(bash('git add -A && git commit -m done'))).toBe(true)
  })
})

describe('edited of a Codex session', () => {
  const line = (type: string, payload: Record<string, unknown>) => JSON.stringify({ timestamp: AT, type, payload })
  const item = (value: Record<string, unknown>) => line('event_msg', { type: 'item_completed', item: value })
  const edited = (...items: Record<string, unknown>[]): true | undefined => {
    const fold = new RolloutFold()
    for (const each of [line('session_meta', { cwd: CWD }), ...items.map(item)]) fold.push(each)
    return fold.summary().edited
  }
  const patch = (path: string, status = 'completed') => ({ type: 'FileChange', changes: { [path]: { type: 'update' } }, status })
  const shell = (command: string, exit_code = 0) => ({ type: 'CommandExecution', command: ['pwsh', '-Command', command], status: exit_code === 0 ? 'completed' : 'failed', exit_code })

  it('counts a patch that went through on a file of the project', () => {
    expect(edited(patch(inProject('a.ts'), 'failed'), patch(inProject('.temp', 'a.md')), patch(OUTSIDE), shell('npm test'))).toBeUndefined()
    expect(edited(patch('src/a.ts'))).toBe(true)
  })

  it('counts a plain shell write and a commit', () => {
    expect(edited(shell('Set-Content -Path src/a.ts -Value x', 1), shell('git commit -m x', 1))).toBeUndefined()
    expect(edited(shell('Set-Content -Path src/a.ts -Value x'))).toBe(true)
    expect(edited(shell('git commit -m x'))).toBe(true)
  })
})

describe('edited of a Copilot session', () => {
  const event = (type: string, data: Record<string, unknown>) => JSON.stringify({ type, data, timestamp: AT })
  const call = (id: string, name: string, args: unknown, success = true) => [
    event('assistant.message', { content: '', toolRequests: [{ toolCallId: id, name, arguments: args }] }),
    event('tool.execution_complete', { toolCallId: id, success, result: { content: 'out' } }),
  ]
  const edited = (...calls: string[][]) => foldEvents([event('session.start', { context: { cwd: CWD } }), ...calls.flat()].join('\n')).edited
  const patch = (path: string) => `*** Begin Patch\n*** Update File: ${path}\n@@\n-a\n+b\n*** End Patch`

  it('counts an edit, a patch and a shell write that went through on a file of the project', () => {
    expect(edited(call('1', 'edit', { path: inProject('a.ts') }, false), call('2', 'view', { path: inProject('a.ts') }), call('3', 'create', { path: inProject('.temp', 'a.md') }))).toBeUndefined()
    expect(edited(call('1', 'edit', { path: inProject('a.ts') }))).toBe(true)
    expect(edited(call('1', 'apply_patch', patch('src/a.ts')))).toBe(true)
    expect(edited(call('1', 'powershell', { command: 'Set-Content src/a.ts x' }))).toBe(true)
  })
})

describe('edited of an OpenCode session', () => {
  const at = Date.parse(AT)
  const message = { id: 'msg_1', at, data: JSON.stringify({ role: 'assistant', path: { cwd: CWD, root: CWD } }) }
  const edited = (...calls: Array<{ tool: string; input: Record<string, unknown>; status?: string; exit?: number }>) =>
    foldSession(
      [message],
      calls.map(({ tool, input, status = 'completed', exit }, index) => ({
        id: `prt_${index}`,
        message: 'msg_1',
        at,
        data: JSON.stringify({ type: 'tool', tool, callID: `c${index}`, state: { status, input, ...(exit !== undefined && { metadata: { exit } }) } }),
      })),
    ).edited

  it('counts a write, a patch and a shell write that went through on a file of the project', () => {
    expect(edited({ tool: 'edit', input: { filePath: inProject('a.ts') }, status: 'error' }, { tool: 'write', input: { filePath: inProject('.temp', 'a.md') } }, { tool: 'read', input: { filePath: inProject('a.ts') } })).toBeUndefined()
    expect(edited({ tool: 'write', input: { filePath: inProject('a.ts') } })).toBe(true)
    expect(edited({ tool: 'apply_patch', input: { patchText: '*** Begin Patch\n*** Add File: src/a.ts\n+x\n*** End Patch' } })).toBe(true)
    expect(edited({ tool: 'bash', input: { command: 'echo x > src/a.ts' }, exit: 1 })).toBeUndefined()
    expect(edited({ tool: 'bash', input: { command: 'echo x > src/a.ts' }, exit: 0 })).toBe(true)
  })
})
