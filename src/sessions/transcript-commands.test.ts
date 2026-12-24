import { describe, expect, it } from 'vitest'
import { mailMessage } from './mail.js'
import { stoppedCall, stoppedNote } from './stopped-note.js'
import { TranscriptFold } from './transcript.js'

let clock = 0
const at = () => new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + (clock += 1000)).toISOString()

const call = (id: string, input: Record<string, unknown>, name = 'Bash') =>
  JSON.stringify({ type: 'assistant', timestamp: at(), message: { id: `m_${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })
const result = (id: string, toolUseResult: unknown = { stdout: '' }, error = false) =>
  JSON.stringify({ type: 'user', timestamp: at(), toolUseResult, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: error ? 'Exit code 1\npart' : 'ok', is_error: error }] } })
const user = (content: string) => JSON.stringify({ type: 'user', timestamp: at(), message: { role: 'user', content } })
const turnEnd = () => JSON.stringify({ type: 'system', subtype: 'turn_duration', timestamp: at(), durationMs: 1000 })

/** The CLI's notice on a background command, as CLI 2.1.346 writes it. */
const noticeOf = (tool: string, task: string, status: string) =>
  `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${tool}</tool-use-id>\n<output-file>C:\\Temp\\${task}.output</output-file>\n<status>${status}</status>\n<summary>Background command "Wait" ${status}</summary>\n</task-notification>`
const queued = (prompt: string) => JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'queued_command', prompt, commandMode: 'task-notification' } })
const enqueue = (content: string) => JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(), content })
/** What a hook of the session added to its context. */
const hookContext = (content: string) =>
  JSON.stringify({ type: 'attachment', timestamp: at(), attachment: { type: 'hook_additional_context', hookEvent: 'PostToolUseFailure', content: [content] } })

function whole(...lines: string[]): TranscriptFold {
  const fold = new TranscriptFold(undefined, true)
  for (const line of lines) fold.push(line)
  return fold
}
const commandsOf = (...lines: string[]) => whole(...lines).summary().commands

it('keeps the folder a command was called in, in the background too (BTN-2423)', () => {
  const placed = JSON.stringify({ ...JSON.parse(call('toolu_1', { command: 'npm test' })), cwd: '/abc/web' })
  expect(commandsOf(placed)).toEqual([{ tool: 'toolu_1', cwd: '/abc/web' }])
  expect(commandsOf(placed, result('toolu_1', { backgroundTaskId: 'b1' }))).toEqual([{ tool: 'toolu_1', background: 'b1', cwd: '/abc/web' }])
})

describe('the running commands of a whole transcript (BTN-2129)', () => {
  it('holds a shell call until its result, and no call of another tool', () => {
    const open = [user('ABC-1'), call('toolu_1', { command: 'npm test' }), call('toolu_2', { command: 'dir' }, 'PowerShell'), call('toolu_3', { file_path: 'a.ts' }, 'Read')]
    expect(commandsOf(...open)).toEqual([{ tool: 'toolu_1' }, { tool: 'toolu_2' }])
    expect(commandsOf(...open, result('toolu_1'))).toEqual([{ tool: 'toolu_2' }])
  })

  it('goes on in the background under the id its result names, in a later turn too', () => {
    const moved = [call('toolu_1', { command: 'npm run dev', run_in_background: true }), result('toolu_1', { stdout: '', backgroundTaskId: 'b1' })]
    expect(commandsOf(...moved)).toEqual([{ tool: 'toolu_1', background: 'b1' }])
    expect(commandsOf(...moved, turnEnd(), user('Go on.'))).toEqual([{ tool: 'toolu_1', background: 'b1' }])
  })

  it.each(['completed', 'failed', 'killed', 'stopped'])('ends a background command by the notice %s, however the CLI writes it', (status) => {
    const moved = [call('toolu_1', { command: 'a' }), result('toolu_1', { backgroundTaskId: 'b1' }), call('toolu_2', { command: 'b' }), result('toolu_2', { backgroundTaskId: 'b2' })]
    const notice = noticeOf('toolu_1', 'b1', status)
    for (const line of [enqueue(notice), user(notice), queued(notice)]) expect(commandsOf(...moved, line)).toEqual([{ tool: 'toolu_2', background: 'b2' }])
  })

  it('keeps a command whose notice carries no status: it waits for input', () => {
    const notice = noticeOf('toolu_1', 'b1', 'failed').replace('<status>failed</status>\n', '')
    expect(commandsOf(call('toolu_1', { command: 'a' }), result('toolu_1', { backgroundTaskId: 'b1' }), queued(notice))).toHaveLength(1)
  })

  it('ends a background command the model stopped', () => {
    const moved = [call('toolu_1', { command: 'a' }), result('toolu_1', { backgroundTaskId: 'b1' })]
    expect(commandsOf(...moved, call('toolu_2', { task_id: 'b1' }, 'TaskStop'))).toEqual([])
    expect(commandsOf(...moved, call('toolu_2', { shell_id: 'b1' }, 'KillShell'))).toEqual([])
  })

  it('drops the calls a cut-off turn left without a result once the next one starts', () => {
    expect(commandsOf(user('ABC-1'), call('toolu_1', { command: 'a' }), user('Go on.'))).toEqual([])
  })

  it('is only in a whole transcript', () => {
    const fold = new TranscriptFold()
    fold.push(call('toolu_1', { command: 'a' }))
    expect(fold.summary().commands).toBeUndefined()
  })
})

describe('the note on a stopped command in the feed (BTN-2129)', () => {
  const note = stoppedNote('toolu_1', 'Wait for <the log>', 'en')
  const stopped = [call('toolu_1', { command: 'a' }), result('toolu_1', { stdout: '' }, true)]

  it('names its call and the command', () => {
    expect(stoppedCall(note)).toBe('toolu_1')
    expect(note).toContain('"Wait for the log"')
    expect(stoppedCall('Stop the command.')).toBeNull()
  })

  it.each([
    ['a hook gave it', (text: string) => hookContext(mailMessage([{ id: 7, task: 'ABC-1', sessionId: 's1', text, files: [], postedAt: '', fate: 'delivered', event: 'PostToolUse', reason: null, settledAt: '' }], 'PostToolUse', 'en'))],
    ['it came mid-turn', (text: string) => queued(text).replace('"commandMode":"task-notification"', '"origin":{"kind":"human"}')],
    ['it began a turn', user],
  ])('marks the call and shows no message of the user: %s', (_name, line) => {
    const feed = whole(...stopped, line(note)).summary().feed
    expect(feed.filter((each) => each.kind === 'stopped')).toEqual([{ at: expect.any(String), kind: 'stopped', text: '', tool: 'toolu_1' }])
    expect(feed.some((each) => each.kind === 'prompt')).toBe(false)
  })

  it('shows no waiting message while the CLI queues it', () => {
    expect(whole(user('ABC-1'), ...stopped, enqueue(note)).summary().turn?.queued).toBeUndefined()
  })
})
