import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CUT_MARK } from './check-runners.js'
import { readCommandOutput } from './command-output.js'
import { summaryFeed } from './took.js'
import { TranscriptFold } from './transcript.js'

const START = Date.UTC(2026, 0, 1, 12, 0, 0)
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString()

const call = (id: string, seconds: number, command: string, input: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'assistant', timestamp: at(seconds), message: { id: `m_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...input } }] } })
const stop = (id: string, seconds: number, input: Record<string, unknown>, name = 'TaskStop') =>
  JSON.stringify({ type: 'assistant', timestamp: at(seconds), message: { id: `m_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const result = (id: string, seconds: number, toolUseResult: unknown, content: string) =>
  JSON.stringify({ type: 'user', timestamp: at(seconds), toolUseResult, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: false }] } })
const user = (seconds: number, content: string) => JSON.stringify({ type: 'user', timestamp: at(seconds), message: { role: 'user', content } })
const turnEnd = (seconds: number) => JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: at(seconds), durationMs: 1000 })
const enqueue = (seconds: number, content: string) => JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(seconds), content })
const queued = (seconds: number, prompt: string) =>
  JSON.stringify({ type: 'attachment', timestamp: at(seconds), attachment: { type: 'queued_command', prompt, commandMode: 'task-notification', origin: { kind: 'task-notification' } } })

const fileOf = (task: string) => `/tmp/claude-1000/project/session/tasks/${task}.output`
/** A command the session asked to run in the background, as CLI 2.1.357 answers it. */
const asked = (id: string, seconds: number, task: string, command = 'npm test') => [
  call(id, seconds, command, { run_in_background: true }),
  result(id, seconds + 3, { stdout: '', stderr: '', backgroundTaskId: task, backgroundOutputPath: fileOf(task) }, `Command running in background with ID: ${task}. Output is being written to: ${fileOf(task)}.`),
]
/** The CLI's notice on a background command's end. */
const noticeOf = (id: string, task: string, status: string, summary: string) =>
  `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<output-file>${fileOf(task)}</output-file>\n<status>${status}</status>\n<summary>Background command "Run the tests (exit code 7)" ${summary}</summary>\n</task-notification>`
const passed = (id: string, task: string) => noticeOf(id, task, 'completed', 'completed (exit code 0)')

function whole(lines: string[], outputs: Record<string, string> = {}): TranscriptFold {
  const fold = new TranscriptFold(Infinity, true, undefined, { output: (path) => outputs[path] })
  for (const line of lines) fold.push(line)
  return fold
}
const lineOf = (fold: TranscriptFold, id: string) => fold.summary().feed.find((line) => line.kind === 'tool' && line.tool === id)!

describe('the end of a command in the background (BTN-2417)', () => {
  it('is not its first result: a command asked for in the background runs on', () => {
    const fold = whole(asked('toolu_1', 0, 'b1'))
    expect(lineOf(fold, 'toolu_1').took).toBeUndefined()
    expect(lineOf(fold, 'toolu_1').ended).toBeUndefined()
    expect(fold.summary().commands).toMatchObject([{ tool: 'toolu_1', background: 'b1' }])
  })

  it('is not the result of a command the CLI moved there on its timeout, and the sites it had printed are kept', () => {
    const moved = [
      call('toolu_1', 0, 'npm run dev'),
      result('toolu_1', 120, { stdout: 'Local: http://localhost:5173/', backgroundTaskId: 'b1', timedOutAfterMs: 120_000 }, 'Local: http://localhost:5173/\nCommand did not complete within its 120s timeout and was moved to the background (ID: b1).'),
    ]
    const fold = whole(moved)
    expect(lineOf(fold, 'toolu_1').took).toBeUndefined()
    expect(lineOf(fold, 'toolu_1').ended).toBeUndefined()
    expect(fold.summary().commands).toEqual([{ tool: 'toolu_1', background: 'b1', sites: ['http://localhost:5173'] }])
  })

  it('is the notice queued mid-turn, at the moment it was queued, with the end of the output file', () => {
    const notice = passed('toolu_1', 'b1')
    const fold = whole([...asked('toolu_1', 0, 'b1'), call('toolu_2', 10, 'ls'), enqueue(360, notice), queued(400, notice)], { [fileOf('b1')]: 'Tests  12 passed (12)\n' })
    expect(lineOf(fold, 'toolu_1')).toMatchObject({ took: 360_000, ended: { failed: false, tail: 'Tests  12 passed (12)' } })
    expect(fold.summary().commands).toEqual([{ tool: 'toolu_2' }])
  })

  it('is the notice that begins the next turn', () => {
    const fold = whole([...asked('toolu_1', 0, 'b1'), turnEnd(20), user(300, passed('toolu_1', 'b1'))])
    expect(lineOf(fold, 'toolu_1')).toMatchObject({ took: 300_000, ended: { failed: false } })
    expect(lineOf(fold, 'toolu_1').ended!.tail).toBeUndefined()
  })

  it.each([
    ['a failed run', 'failed', 'failed with exit code 1', { failed: true }],
    ['a run the CLI does not call an error, as a grep of nothing', 'completed', 'completed (exit code 1: No matches found)', { failed: false }],
    ['a run whose exit code the CLI does not know', 'completed', 'completed (exit code -1)', { failed: false, unsure: true }],
    ['a run without an exit code', 'completed', 'completed', { failed: false, unsure: true }],
    ['a killed run', 'killed', 'was killed', { failed: false, stopped: true }],
  ])('tells %s by the status and the exit code', (_name, status, summary, ended) => {
    const fold = whole([...asked('toolu_1', 0, 'b1'), enqueue(60, noticeOf('toolu_1', 'b1', status, summary))])
    expect(lineOf(fold, 'toolu_1').ended).toEqual(ended)
  })

  it.each([['TaskStop', { task_id: 'b1' }], ['KillShell', { shell_id: 'b1' }]])('is the stop of the model by %s, which sends no notice', (name, input) => {
    const fold = whole([...asked('toolu_1', 0, 'b1'), stop('toolu_2', 90, input, name)], { [fileOf('b1')]: 'RUN  v5' })
    expect(lineOf(fold, 'toolu_1')).toMatchObject({ took: 90_000, ended: { stopped: true, tail: 'RUN  v5' } })
  })

  it('has no time and no outcome when the CLI finds after a resume that the command was lost', () => {
    const lost = `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<status>stopped</status>\n<summary>Background shell command didn't finish before the previous session ended</summary>\n</task-notification>`
    const fold = whole([...asked('toolu_1', 0, 'b1'), enqueue(9000, lost)])
    expect(lineOf(fold, 'toolu_1').took).toBeUndefined()
    expect(lineOf(fold, 'toolu_1').ended).toBeUndefined()
    expect(fold.summary().commands).toEqual([])
  })

  it('goes to each of two runs side by side', () => {
    const fold = whole([
      ...asked('toolu_1', 0, 'b1'),
      ...asked('toolu_2', 10, 'b2', 'npm run typecheck'),
      enqueue(50, passed('toolu_2', 'b2')),
      enqueue(200, noticeOf('toolu_1', 'b1', 'failed', 'failed with exit code 1')),
    ])
    expect(lineOf(fold, 'toolu_1')).toMatchObject({ took: 200_000, ended: { failed: true } })
    expect(lineOf(fold, 'toolu_2')).toMatchObject({ took: 40_000, ended: { failed: false } })
  })

  it('reaches a reader that holds the lines already, by the id of its call', () => {
    const fold = whole([...asked('toolu_1', 0, 'b1'), call('toolu_2', 1700, 'ls'), enqueue(1800, passed('toolu_1', 'b1'))])
    const feed = summaryFeed(fold.summary(), 2)
    expect(feed.took).toEqual({ toolu_1: 1_800_000 })
    expect(feed.ended).toMatchObject({ toolu_1: { failed: false } })
  })

  it('reads only the output file of the command itself', () => {
    const asks: string[] = []
    const fold = new TranscriptFold(Infinity, true, undefined, { output: (path) => void asks.push(path) })
    for (const line of [...asked('toolu_1', 0, 'b1'), enqueue(60, passed('toolu_1', 'b1').replace(fileOf('b1'), '/etc/passwd'))]) fold.push(line)
    expect(asks).toEqual([fileOf('b1')])
  })
})

describe('readCommandOutput', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  })

  it('gives the end of a long file, and nothing for a missing one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ek-output-'))
    dirs.push(dir)
    await mkdir(join(dir, 'tasks'))
    const file = join(dir, 'tasks', 'b1.output')
    await writeFile(file, `${'x'.repeat(200_000)}\nTests  3 passed (3)\n`)
    const read = readCommandOutput(file)!
    expect(read.endsWith('Tests  3 passed (3)\n')).toBe(true)
    expect(read.startsWith(CUT_MARK)).toBe(true)
    expect(read.length).toBeLessThan(70_000)
    expect(readCommandOutput(join(dir, 'tasks', 'b2.output'))).toBeUndefined()
  })
})
