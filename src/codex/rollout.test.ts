import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { outcomeText } from '../secret-requests/outcome.js'
import { limitsOfRollout, RolloutFold, rolloutSessionId, sessionLimitsOf } from './rollout.js'

const CWD = 'C:\\repos\\example'
const THREAD = '01a14a11-16af-7a80-acdb-6fb33607c527'
let clock = 0

function at(): string {
  clock += 1000
  return new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + clock).toISOString()
}

const line = (type: string, payload: Record<string, unknown>) => JSON.stringify({ timestamp: at(), ordinal: clock, type, payload })
const event = (payload: Record<string, unknown>) => line('event_msg', payload)
const item = (value: Record<string, unknown>) => event({ type: 'item_completed', thread_id: THREAD, item: value })

const meta = (branch = 'btn-1/task') =>
  line('session_meta', { id: THREAD, session_id: THREAD, cwd: CWD, source: 'exec', cli_version: '0.162.1', git: { branch } })
const started = () => event({ type: 'task_started', model_context_window: 258400 })
const user = (text: string) => item({ type: 'UserMessage', content: [{ type: 'text', text, text_elements: [] }] })
const agent = (text: string, phase = 'final_answer') => item({ type: 'AgentMessage', content: [{ type: 'Text', text }], phase })
const complete = (last: string) => event({ type: 'task_complete', last_agent_message: last })
const shell = (command: string) =>
  item({ type: 'CommandExecution', command: ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', '-Command', command], cwd: 'file:///C:/repos/example', status: 'completed' })
const patch = (path: string, kind = 'update') => item({ type: 'FileChange', changes: { [path]: { type: kind } }, status: 'completed' })

interface Window {
  used: number
  minutes: number
  resets: number
}

function tokens(context: number, cached: number, total: [number, number, number], primary?: Window, secondary?: Window): string {
  const [input, cache, output] = total
  const window = (value: Window | undefined) =>
    value === undefined ? null : { used_percent: value.used, window_minutes: value.minutes, resets_at: value.resets }
  return event({
    type: 'token_count',
    info: {
      total_token_usage: { input_tokens: input, cached_input_tokens: cache, cache_write_input_tokens: 0, output_tokens: output },
      last_token_usage: { input_tokens: context, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: 1 },
      model_context_window: 258400,
    },
    rate_limits: primary === undefined ? null : { limit_id: 'codex', primary: window(primary), secondary: window(secondary), plan_type: 'plus' },
  })
}

function fold(lines: string[], whole = false): RolloutFold {
  const result = new RolloutFold(30, whole)
  for (const value of lines) result.push(value)
  return result
}

describe('RolloutFold', () => {
  it('takes the branch, the folder and the activity span', () => {
    const summary = fold([meta(), started(), user('BTN-1'), agent('Done.'), complete('Done.')]).summary()
    expect(summary.gitBranch).toBe('btn-1/task')
    expect(summary.workdir).toBe(CWD)
    expect(summary.firstActivityAt).not.toBeNull()
    expect(summary.lastActivityAt).not.toBe(summary.firstActivityAt)
    expect(summary.lastMessage).toBe('Done.')
    expect(summary.ask).toBeNull()
    expect(summary.cache).toBeNull()
  })

  it('counts the compactions by their rollout lines, not by the event that announces one', () => {
    const compacted = () => line('compacted', { message: 'Summary of the work so far' })
    const announced = () => event({ type: 'context_compacted' })
    expect(fold([meta(), started(), user('BTN-1')]).summary().compactions).toBe(0)
    expect(fold([meta(), started(), compacted(), announced(), agent('Going on.'), compacted(), announced()]).summary().compactions).toBe(2)
  })

  it('shows a compaction as a divider without numbers, never its summary (BTN-1703)', () => {
    const compacted = () => line('compacted', { message: 'Summary of the work so far' })
    const feed = fold([meta(), started(), compacted(), event({ type: 'context_compacted' }), agent('Going on.')]).summary().feed
    expect(feed.map(({ kind, text }) => ({ kind, text }))).toEqual([
      { kind: 'compact', text: '' },
      { kind: 'text', text: 'Going on.' },
    ])
  })

  it('names the model of the last turn', () => {
    const context = (model: string) => line('turn_context', { cwd: CWD, model, effort: 'medium' })
    expect(fold([meta(), context('gpt-6-luna'), started(), context('gpt-6.1-sol')]).summary().model).toBe('gpt-6.1-sol')
    expect(fold([meta(), started()]).summary().model).toBeNull()
  })

  it('names the effort of the last turn, from the collaboration mode where the turn has no own', () => {
    const context = (effort: string) => line('turn_context', { cwd: CWD, model: 'gpt-6.1-sol', effort })
    expect(fold([meta(), context('high'), started(), context('low')]).summary().effort).toBe('low')
    const mode = line('turn_context', { cwd: CWD, model: 'gpt-6.1-sol', collaboration_mode: { mode: 'default', settings: { reasoning_effort: 'xhigh' } } })
    expect(fold([meta(), context('high'), mode]).summary().effort).toBe('xhigh')
    expect(fold([meta(), line('turn_context', { cwd: CWD, model: 'gpt-6.1-sol' })]).summary().effort).toBeNull()
  })

  it('feeds the prompt, the texts and the tool calls with a stage', () => {
    const summary = fold([
      meta(),
      user('BTN-1\nsecond line'),
      agent('Reading the task.', 'commentary'),
      patch('C:\\repos\\example\\src\\a.ts'),
      shell('npx vitest run'),
      shell('git commit -m "[BTN-1] Done"'),
    ]).summary()
    expect(summary.feed.map((value) => [value.kind, value.text])).toEqual([
      ['prompt', 'BTN-1 second line'],
      ['text', 'Reading the task.'],
      ['tool', 'Edit src/a.ts'],
      ['tool', 'Shell npx vitest run'],
      ['tool', 'Shell git commit -m "[BTN-1] Done"'],
    ])
    expect(summary.stage).toBe('commit')
    expect(summary.action?.text).toBe('Shell git commit -m "[BTN-1] Done"')
  })

  it('keeps the whole command and the prompt as written in a whole transcript', () => {
    const summary = fold([user('BTN-1\nsecond line'), shell('git status\ngit log')], true).summary()
    expect(summary.feed[0]?.text).toBe('BTN-1\nsecond line')
    expect(summary.feed[1]).toMatchObject({ kind: 'tool', text: 'Shell git status', detail: 'git status\ngit log' })
  })

  it('names every file of a patch and marks the edit stage', () => {
    const summary = fold([meta(), patch('C:\\repos\\example\\a.ts', 'add'), patch('C:\\elsewhere\\b.ts', 'delete')]).summary()
    expect(summary.feed.map((value) => value.text)).toEqual(['Edit a.ts', 'Edit C:/elsewhere/b.ts'])
    expect(summary.stage).toBe('edit')
  })

  it('names the tool, the file and the size of each change in a whole transcript', () => {
    const changes = {
      'C:\\repos\\example\\a.ts': { type: 'add', content: 'one\ntwo\n' },
      'C:\\repos\\example\\b.ts': { type: 'delete', content: 'gone\n' },
      'C:\\repos\\example\\c.ts': { type: 'update', unified_diff: '--- a/c.ts\n+++ b/c.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n+more\n same\n' },
      'C:\\repos\\example\\d.ts': { type: 'update' },
    }
    const summary = fold([meta(), item({ id: 'exec-1', type: 'FileChange', changes, status: 'completed' }), shell('git status')], true).summary()
    expect(summary.feed.map(({ name, subject, added, removed, tool }) => ({ name, subject, added, removed, tool }))).toEqual([
      { name: 'Edit', subject: 'C:\\repos\\example\\a.ts', added: 2, removed: 0, tool: 'exec-1' },
      { name: 'Edit', subject: 'C:\\repos\\example\\b.ts', added: 0, removed: 1, tool: 'exec-1' },
      { name: 'Edit', subject: 'C:\\repos\\example\\c.ts', added: 2, removed: 1, tool: 'exec-1' },
      { name: 'Edit', subject: 'C:\\repos\\example\\d.ts', added: undefined, removed: undefined, tool: 'exec-1' },
      { name: 'Shell', subject: undefined, added: undefined, removed: undefined, tool: undefined },
    ])
    expect(fold([meta(), item({ id: 'exec-1', type: 'FileChange', changes, status: 'completed' })]).summary().feed[0]?.added).toBeUndefined()
  })

  it('adds a failed line after a call that failed, in a whole transcript only', () => {
    const failed = item({ id: 'exec-2', type: 'CommandExecution', command: ['pwsh', '-Command', 'npm test'], status: 'failed', exit_code: 1, aggregated_output: 'FAIL a.test.ts\n' })
    expect(fold([failed], true).summary().feed.map(({ at: _, ...value }) => value)).toEqual([
      { kind: 'tool', text: 'Shell npm test', detail: 'npm test', name: 'Shell', tool: 'exec-2', ended: { failed: true, tail: 'Exit code 1\nFAIL a.test.ts', found: expect.anything() } },
      { kind: 'failed', text: 'Exit code 1\nFAIL a.test.ts', tool: 'exec-2' },
    ])
    expect(fold([failed]).summary().feed.map((value) => value.kind)).toEqual(['tool'])
  })

  it('tells no output of a call from an empty one: only the second is a silent check (BTN-2418)', () => {
    const ran = (output: Record<string, unknown>) =>
      fold([item({ id: 'exec-3', type: 'CommandExecution', command: ['bash', '-lc', 'npx tsc --noEmit | tail -3; ls'], status: 'completed', exit_code: 0, ...output })], true).summary().feed[0]!.ended
    expect(ran({})).toEqual({ failed: false })
    expect(ran({ aggregated_output: '' })).toEqual({ failed: false, tail: '', found: {} })
  })

  it("puts each call's output on its tool line only when results are asked for (BTN-1879)", () => {
    const ok = item({ id: 'exec-6', type: 'CommandExecution', command: ['pwsh', '-Command', 'git status'], status: 'completed', exit_code: 0, aggregated_output: 'On branch main\n' })
    const failed = item({ id: 'exec-7', type: 'CommandExecution', command: ['pwsh', '-Command', 'npm test'], status: 'failed', exit_code: 1, aggregated_output: 'FAIL a.test.ts\n' })
    const mcp = item({ id: 'mcp-1', type: 'McpToolCall', server: 'tasks', tool: 'task_read', arguments: {}, status: 'completed', result: { content: [{ type: 'text', text: '# ABC-1' }] } })
    const rejected = item({ id: 'exec-8', type: 'FileChange', changes: { 'C:\\repos\\example\\a.ts': { type: 'add', content: 'x\n' } }, status: 'failed', stderr: 'patch rejected' })
    const done = item({ id: 'exec-9', type: 'FileChange', changes: { 'C:\\repos\\example\\b.ts': { type: 'add', content: 'x\n' } }, status: 'completed' })
    const read = (results: boolean) => {
      const each = new RolloutFold(30, true, results)
      for (const value of [ok, failed, mcp, rejected, done]) each.push(value)
      return each.summary().feed.filter((line) => line.kind === 'tool').map((line) => line.result)
    }
    expect(read(true)).toEqual(['On branch main', 'Exit code 1\nFAIL a.test.ts', '# ABC-1', 'patch rejected', undefined])
    expect(read(false)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  it("takes a call's time from its duration in a whole transcript; a patch has none (BTN-1303)", () => {
    const command = item({ id: 'exec-1', type: 'CommandExecution', command: ['pwsh', '-Command', 'npm test'], status: 'completed', duration: { secs: 95, nanos: 400_000_000 } })
    const mcp = item({ id: 'mcp-1', type: 'McpToolCall', server: 'tasks', tool: 'task_read', arguments: {}, status: 'completed', duration: { secs: 0, nanos: 250_000_000 } })
    const edit = patch('C:\\repos\\example\\a.ts')
    const took = (whole: boolean) => fold([command, mcp, edit], whole).summary().feed.map((line) => line.took)
    expect(took(true)).toEqual([95_400, 250, undefined])
    expect(took(false)).toEqual([undefined, undefined, undefined])
  })

  it("keeps a finished command's end, the output's tail only for a possible check (BTN-1304)", () => {
    const test = item({ id: 'exec-1', type: 'CommandExecution', command: ['pwsh', '-Command', 'npm test'], status: 'failed', exit_code: 1, aggregated_output: 'Tests  1 failed\n' })
    const status = item({ id: 'exec-2', type: 'CommandExecution', command: ['pwsh', '-Command', 'git status'], status: 'completed', exit_code: 0, aggregated_output: 'clean\n' })
    const ended = (whole: boolean) => fold([test, status], whole).summary().feed.filter((line) => line.kind === 'tool').map((line) => line.ended)
    expect(ended(true)).toEqual([{ failed: true, tail: 'Exit code 1\nTests  1 failed', found: expect.anything() }, { failed: false }])
    expect(ended(false)).toEqual([undefined, undefined])
  })

  it('names the exit code of a failed command whose output is ordinary, and of one the sandbox did not start', () => {
    const quiet = item({ id: 'exec-3', type: 'CommandExecution', command: ['pwsh', '-Command', 'git status; rg --files -g AGENTS.md'], status: 'failed', exit_code: 1, aggregated_output: 'On branch main\nnothing to commit\n' })
    const unstarted = item({ id: 'exec-4', type: 'CommandExecution', command: ['pwsh', '-Command', 'git status'], status: 'failed', exit_code: -1, aggregated_output: 'Failed to create unified exec process: helper_unknown_error: setup refresh had errors' })
    const patch = item({ id: 'exec-5', type: 'FileChange', changes: { 'C:\\repos\\example\\a.ts': { type: 'add', content: 'x\n' } }, status: 'failed', stderr: 'patch rejected' })
    const failures = fold([quiet, unstarted, patch], true).summary().feed.filter((line) => line.kind === 'failed').map((line) => line.text)
    expect(failures).toEqual([
      'Exit code 1\nOn branch main\nnothing to commit',
      'Exit code -1\nFailed to create unified exec process: helper_unknown_error: setup refresh had errors',
      'patch rejected',
    ])
  })

  it("names a call to a package server under its own name when it ran under another one (BTN-2767)", () => {
    const each = fold([item({ type: 'McpToolCall', server: 'linear_even_keel', tool: 'list_issues', arguments: {} })], true)
    expect(each.summary().feed[0]!.name).toBe('mcp__linear__list_issues')
  })

  it('reads a tracker call as the task stage', () => {
    const summary = fold([item({ type: 'McpToolCall', server: 'huly', tool: 'get_issue', arguments: { identifier: 'BTN-1' } })]).summary()
    expect(summary.feed[0]?.text).toBe('huly get_issue BTN-1')
    expect(summary.stage).toBe('task')
  })

  it('takes the context from the last request and the tokens from the session totals', () => {
    const summary = fold([tokens(14000, 0, [14000, 0, 100]), tokens(25000, 24000, [39000, 24000, 120])]).summary()
    expect(summary.contextTokens).toBe(25000)
    expect(summary.tokens).toEqual({ input: 15000, cacheRead: 24000, cacheWrite: 0, output: 120 })
  })

  it("takes the cache for warm 30 minutes from the last model call, which a limits-only count is not", () => {
    expect(fold([meta(), started(), user('BTN-1')]).summary().cache).toBeNull()
    const call = tokens(25000, 24000, [39000, 24000, 120])
    const limitsOnly = event({ type: 'token_count', info: null, rate_limits: { limit_id: 'premium' } })
    const until = new Date(Date.parse(JSON.parse(call).timestamp) + 30 * 60_000).toISOString()
    expect(fold([meta(), tokens(14000, 0, [14000, 0, 100]), call, agent('Done.'), limitsOnly]).summary().cache).toEqual({ ttl: '30m', until })
  })

  it('takes the context window the model runs with from the turn start and each token count', () => {
    expect(fold([meta()]).summary().contextWindow).toBeNull()
    expect(fold([meta(), started()]).summary().contextWindow).toBe(258400)
    const smaller = event({ type: 'token_count', info: { last_token_usage: { input_tokens: 9000 }, model_context_window: 128000 } })
    expect(fold([meta(), started(), smaller]).summary().contextWindow).toBe(128000)
  })

  it('follows the turn from its start, with no call known to be running', () => {
    const turn = started()
    const summary = fold([started(), tokens(14000, 0, [14000, 0, 100]), turn, user('Go on.')]).summary()
    expect(summary.turn).toEqual({ startedAt: JSON.parse(turn).timestamp, tool: null })
    expect(fold([meta(), user('BTN-1')]).summary().turn).toBeNull()
  })

  it('finds a checkpoint on the last line of the last message, and a new prompt clears it', () => {
    const marked = fold([agent('Handing over.\nCHECKPOINT: .temp/handoff.md')])
    expect(marked.summary().checkpoint).toBe('.temp/handoff.md')
    marked.push(user('go on'))
    expect(marked.summary().checkpoint).toBeNull()
  })

  it('finds a pull request mark on the last line of the last message, and a new prompt clears it', () => {
    const marked = fold([agent('Ready.\nPULL REQUEST: .temp/pull-request.md')])
    expect(marked.summary().pullRequest).toBe('.temp/pull-request.md')
    marked.push(user('go on'))
    expect(marked.summary().pullRequest).toBeNull()
  })

  it('finds a no changes mark on the last line of the last message, and a new prompt clears it', () => {
    const marked = fold([agent('Checked.\nNO CHANGES: the work is already in main')])
    expect(marked.summary().noChanges).toBe('the work is already in main')
    marked.push(user('go on'))
    expect(marked.summary().noChanges).toBeNull()
  })

  it('reads an error event as an API error and a limit by its text', () => {
    expect(fold([event({ type: 'error', message: 'stream disconnected' })]).summary().apiError).toMatchObject({ kind: 'error', text: 'stream disconnected' })
    const limit = fold([event({ type: 'error', message: "You've hit your usage limit. Try again later." })]).summary()
    expect(limit.apiError?.kind).toBe('limit')
    expect(limit.action).toMatchObject({ kind: 'error', text: "You've hit your usage limit. Try again later." })
    expect(limit.feed.at(-1)?.kind).toBe('error')
  })

  it('reads an API key out of money as credit, not as a limit', () => {
    const quota = fold([event({ type: 'error', message: 'Quota exceeded. Check your plan and billing details.' })]).summary()
    expect(quota.apiError).toMatchObject({ kind: 'credit', text: 'Quota exceeded. Check your plan and billing details.' })
    const body = JSON.stringify({
      type: 'error',
      status: 429,
      error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' },
    })
    const failed = event({ type: 'task_complete', last_agent_message: null, error: { message: body, codex_error_info: 'other' } })
    expect(fold([meta(), started(), user('TSK-1'), failed]).summary().apiError?.kind).toBe('credit')
  })

  it('reads the error of a failed turn from task_complete, unwrapping the JSON of the API answer', () => {
    const body = JSON.stringify({ type: 'error', status: 400, error: { type: 'invalid_request_error', message: "The 'example-model' model is not supported." } })
    const failed = event({ type: 'task_complete', last_agent_message: null, error: { message: body, codex_error_info: 'other' } })
    const summary = fold([meta(), started(), user('TSK-1'), failed]).summary()
    expect(summary.apiError).toMatchObject({ kind: 'error', text: "The 'example-model' model is not supported." })
    expect(summary.feed.at(-1)?.kind).toBe('error')
    const plain = event({ type: 'task_complete', last_agent_message: null, error: { message: 'plain text' } })
    expect(fold([plain]).summary().apiError?.text).toBe('plain text')
  })

  // The first is from a rollout of 2026-12-31 (codex-cli 0.169.0, a stand-in provider answering 401); `unauthorized` is its schema's.
  it.each([
    ['unexpected status 401 Unauthorized: Incorrect API key provided: sk-fake., url: http://127.0.0.1/v1/responses', { http_connection_failed: { http_status_code: 401 } }, 'auth'],
    ['Your access token could not be refreshed.', 'unauthorized', 'auth'],
    ['unexpected status 403 Forbidden: Invalid API key.', { response_too_many_failed_attempts: { http_status_code: 403 } }, 'auth'],
    ['unexpected status 403 Forbidden: Project does not have access to model.', { http_connection_failed: { http_status_code: 403 } }, 'error'],
    ['unexpected status 500 Internal Server Error', { http_connection_failed: { http_status_code: 500 } }, 'error'],
  ])('reads "%s" with %j as %s (BTN-2719)', (message, codex_error_info, kind) => {
    const failed = event({ type: 'task_complete', last_agent_message: null, error: { message, codex_error_info } })
    expect(fold([meta(), started(), user('TSK-1'), failed]).summary().apiError?.kind).toBe(kind)
  })

  // From a rollout of 2026-11-23 (codex-cli 0.169.0): a free ChatGPT sign-in launched on a model its plan lacks.
  it("reads a ChatGPT account's model refusal as a model error with the Model/Account guidance", () => {
    const context = line('turn_context', { cwd: CWD, model: 'gpt-6.2-astra' })
    const error = { message: "The 'gpt-6.2-astra' model is not supported when using Codex with a ChatGPT account.", codex_error_info: 'model_not_found' }
    const summary = fold([meta(), context, started(), user('TSK-1'), event({ type: 'task_complete', last_agent_message: null, error })]).summary()
    const diagnostic = { code: 'chain.modelUnavailable', params: { model: 'gpt-6.2-astra', agent: 'Codex' } }
    expect(summary.apiError).toMatchObject({ kind: 'model', notice: diagnostic })
    expect(summary.apiError?.text).toContain('Codex')
    expect(summary.feed.at(-1)).toMatchObject({ kind: 'error', notice: diagnostic })
    const bare = fold([event({ type: 'error', message: 'Model not found', codex_error_info: 'model_not_found' })]).summary()
    expect(bare.apiError).toMatchObject({ kind: 'model', notice: { params: { model: 'the model', agent: 'Codex' } } })
  })

  it('reads the 429 body of a reached usage limit, written as the turn error, as a limit', () => {
    const answer = JSON.parse(readFileSync('test/fixtures/limits/codex-429-plus-premium.json', 'utf8')) as { body: unknown }
    const premium = event({ type: 'token_count', info: null, rate_limits: { limit_id: 'premium', primary: null, secondary: null } })
    const failed = event({ type: 'task_complete', last_agent_message: null, error: { message: JSON.stringify(answer.body), codex_error_info: 'usage_limit_exceeded' } })
    const summary = fold([meta(), started(), user('TSK-1'), premium, failed]).summary()
    expect(summary.apiError).toMatchObject({ kind: 'limit', text: 'The usage limit has been reached' })
  })

  it('clears the API error once the session answers again', () => {
    expect(fold([event({ type: 'error', message: 'boom' }), agent('Back.')]).summary().apiError).toBeNull()
  })

  // From a rollout of 2026-10-25: the build the turn's end killed completed 27 ms after the limit.
  const TURN = '01a174ce-e6ff-7fc2-b68e-db9bb90bab8a'
  const killed = (turn: string) =>
    event({
      type: 'item_completed',
      thread_id: THREAD,
      turn_id: turn,
      item: { type: 'CommandExecution', command: ['pwsh.exe', '-Command', 'npm run build'], status: 'failed', exit_code: -1 },
    })
  const turnShell = (turn: string) =>
    event({ type: 'item_completed', thread_id: THREAD, turn_id: turn, item: { type: 'CommandExecution', command: ['pwsh.exe', '-Command', 'npm test'], status: 'completed' } })

  it('keeps the limit of a turn whose killed command completes after its end', () => {
    const limited = event({
      type: 'task_complete',
      turn_id: TURN,
      last_agent_message: null,
      error: { message: 'You’ve hit your usage limit. Upgrade to Pro or try again at Oct 26th, 2026 12:48 AM.', codex_error_info: 'usage_limit_exceeded' },
    })
    const summary = fold([meta(), started(), user('TSK-1'), turnShell(TURN), limited, killed(TURN)]).summary()
    expect(summary.apiError?.kind).toBe('limit')
  })

  it('puts a command the end of its turn killed where it started, marked as interrupted', () => {
    const stamped = (timestamp: string, payload: Record<string, unknown>) => JSON.stringify({ timestamp, type: 'event_msg', payload })
    const startedAt = Date.parse('2026-10-25T21:02:59.800Z')
    const limited = stamped('2026-10-25T21:03:12.456Z', {
      type: 'task_complete',
      turn_id: TURN,
      last_agent_message: null,
      error: { message: 'You’ve hit your usage limit.', codex_error_info: 'usage_limit_exceeded' },
    })
    const build = stamped('2026-10-25T21:03:12.483Z', {
      type: 'item_completed',
      turn_id: TURN,
      item: { id: 'exec-9', type: 'CommandExecution', command: ['pwsh.exe', '-Command', 'npm run build'], status: 'failed', exit_code: -1, started_at_ms: startedAt, aggregated_output: 'npm run build' },
    })
    const feed = fold([limited, build], true).summary().feed
    expect(feed.map((each) => each.kind)).toEqual(['tool', 'error', 'failed'])
    expect(feed[0]).toMatchObject({ at: '2026-10-25T21:02:59.800Z', tool: 'exec-9' })
    expect(feed[2]).toMatchObject({ interrupted: true, tool: 'exec-9' })
  })

  it('keeps the marks of the last message when a command of the ended turn completes after it', () => {
    const marks = ['CHECKPOINT: .temp/handoff.md', 'PULL REQUEST: .temp/pull-request.md', 'NO CHANGES: the work is already in main']
    for (const mark of marks) {
      const ended = event({ type: 'task_complete', turn_id: TURN, last_agent_message: mark })
      const summary = fold([user('TSK-1'), agent(`Done.\n${mark}`), ended, killed(TURN)]).summary()
      expect([summary.checkpoint, summary.pullRequest, summary.noChanges].filter((value) => value !== null)).toHaveLength(1)
    }
  })

  it('keeps the note of a last message with an intro before its head, the forgotten mark given in the next one (BTN-2180)', () => {
    const note = '# Handoff note\nCompleted `05.md`.\nNext: `06.md`.'
    const summary = fold([user('TSK-1'), agent(`\`05.md\` is committed as \`f9a2225\`. I’m checkpointing here.\n\n${note}`), user('End with the line.'), agent('CHECKPOINT:')]).summary()
    expect(summary.note).toBe(note)
    expect(summary.checkpoint).toBe('')
  })

  it('clears the API error on an item of a later turn', () => {
    const limited = event({ type: 'task_complete', turn_id: TURN, last_agent_message: null, error: { message: "You've hit your usage limit." } })
    expect(fold([limited, killed('01a174ce-e6ff-7fc2-b68e-000000000002')]).summary().apiError).toBeNull()
  })

  it('feeds each chat message a hook gave the session as the user prompt, once', () => {
    const marked = (id: number, text: string) => `<even-keel-message id="${id}">\n${text}\n</even-keel-message>`
    const context = (text: string) => line('response_item', { type: 'message', role: 'developer', content: [{ type: 'input_text', text }] })
    const hook = context(`The user wrote to you.\n\n${marked(10, 'first')}\n\n${marked(11, 'second')}`)
    const summary = fold([meta(), started(), user('BTN-1'), shell('Start-Sleep 5'), hook, hook, context('Plain instructions.'), agent('Seen.')]).summary()
    expect(summary.feed.map((value) => [value.kind, value.text])).toEqual([
      ['prompt', 'BTN-1'],
      ['tool', 'Shell Start-Sleep 5'],
      ['prompt', 'first'],
      ['prompt', 'second'],
      ['text', 'Seen.'],
    ])
  })

  it('feeds the chat messages of a marked prompt instead of the prompt itself', () => {
    const summary = fold([meta(), user(`Go on.\n\n<even-keel-message id="3">\nthird\n</even-keel-message>`)]).summary()
    expect(summary.feed.map((value) => [value.kind, value.text])).toEqual([['prompt', 'third']])
  })

  // BTN-1903: the picture goes in by `--image` too, as the message's local_image block and an input_image response item.
  it.each([false, true])('feeds a message with an attached picture once, with its file, as before the flag (whole: %s)', (whole) => {
    const path = '/work/.temp/inbox/shot.png'
    const text = `What is in the picture?\n\nFiles from the user:\n- ${path}\n`
    const attached = line('response_item', {
      type: 'message',
      role: 'user',
      content: [
        { type: 'input_text', text: `<image name=[Image #1] path="${path}">` },
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'original' },
        { type: 'input_text', text: '</image>' },
        { type: 'input_text', text },
      ],
    })
    const message = item({ type: 'UserMessage', content: [{ type: 'local_image', path }, { type: 'text', text, text_elements: [] }] })
    const summary = fold([meta(), started(), attached, message], whole).summary()
    expect(summary.feed).toEqual([{ at: expect.any(String), kind: 'prompt', text: 'What is in the picture?', files: [path] }])
  })

  it.each([false, true])('reads Stop HookPrompt fragments once without clearing final marks (whole: %s)', (whole) => {
    const message = '<even-keel-message id="12">\nReply PONG.\nFiles from the user:\n- C:/repo/.temp/inbox/a.png\n</even-keel-message>'
    const hook = item({ type: 'HookPrompt', fragments: [{ text: 'The user wrote to you.' }, { text: message }] })
    const escaped = line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<hook_prompt>${message.replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</hook_prompt>` }] })
    for (const [mark, field, value] of [
      ['NO CHANGES: research only', 'noChanges', 'research only'],
      ['CHECKPOINT: .temp/handoff.md', 'checkpoint', '.temp/handoff.md'],
      ['PULL REQUEST: .temp/pull-request.md', 'pullRequest', '.temp/pull-request.md'],
    ] as const) {
      const marked = fold([started(), agent(mark)], whole)
      const before = marked.summary()
      for (const entry of [hook, escaped, hook, item({ type: 'HookPrompt', fragments: [{ text: 'Other hook instructions.' }] })]) marked.push(entry)
      expect(marked.summary()).toMatchObject({
        [field]: value,
        action: before.action,
        lastMessage: before.lastMessage,
        lastReplyAt: before.lastReplyAt,
        turn: before.turn,
      })
      expect(marked.summary().feed.filter((entry) => entry.kind === 'prompt')).toEqual([
        { at: expect.any(String), kind: 'prompt', text: 'Reply PONG.', files: ['C:/repo/.temp/inbox/a.png'] },
      ])
      marked.push(agent(`PONG\n${mark}`))
      expect(marked.summary()[field]).toBe(value)
      marked.push(user('Continue with a different task.'))
      expect(marked.summary()[field]).toBeNull()
    }
  })

  it('skips reasoning, response items and lines that are not JSON', () => {
    const summary = fold(['not json', line('response_item', { type: 'message' }), item({ type: 'Reasoning' }), '']).summary()
    expect(summary.feed).toEqual([])
    expect(summary.firstActivityAt).toBeNull()
  })
})

describe('secretsHeard (BTN-2401)', () => {
  const answer = { content: [{ type: 'text', text: outcomeText({ name: 'photos-api-key', outcome: 'given', scope: 'chat' }) }] }
  const call = line('response_item', { type: 'custom_tool_call', name: 'exec', input: 'const r = await tools.mcp__plugin_secrets_secrets__secret_request({name:"photos-api-key"}); text(r)' })
  const running = line('response_item', { type: 'custom_tool_call_output', output: 'Script running with cell ID 3\nWall time 31.0 seconds\nOutput:\n' })
  const finished = item({ type: 'McpToolCall', server: 'plugin_secrets_secrets', tool: 'secret_request', arguments: { name: 'photos-api-key' }, result: answer, status: 'completed' })
  const polled = line('response_item', {
    type: 'function_call_output',
    output: [{ type: 'input_text', text: 'Script completed\nOutput:\n' }, { type: 'input_text', text: JSON.stringify(answer) }],
  })

  it('counts an answer once a poll brought it to the model, not when the call finished', () => {
    expect(fold([call, running, finished]).summary().secretsHeard).toEqual([])
    expect(fold([call, running, finished, polled]).summary().secretsHeard).toEqual([{ name: 'photos-api-key', at: JSON.parse(polled).timestamp }])
  })

  it('is absent for a session that never named the tool', () => {
    expect(fold([running, polled]).summary().secretsHeard).toBeUndefined()
  })
})

describe('rolloutSessionId', () => {
  it('is the thread of the first line', () => {
    expect(rolloutSessionId(meta())).toBe(THREAD)
    expect(rolloutSessionId(started())).toBeUndefined()
    expect(rolloutSessionId('garbage')).toBeUndefined()
  })
})

describe('limitsOfRollout', () => {
  const resets = Date.parse('2026-01-01T14:00:00Z') / 1000

  it('maps the five-hour and the weekly window from the newest token count, as of its time', () => {
    const newest = tokens(1, 0, [1, 0, 1], { used: 12.5, minutes: 300, resets }, { used: 40, minutes: 10080, resets: resets + 3600 })
    const text = [tokens(1, 0, [1, 0, 1], { used: 1, minutes: 300, resets }), newest, tokens(1, 0, [1, 0, 1])].join('\n')
    expect(limitsOfRollout(text)).toEqual({
      fiveHour: { usedPercentage: 12.5, resetsAt: '2026-01-01T14:00:00.000Z' },
      sevenDay: { usedPercentage: 40, resetsAt: '2026-01-01T15:00:00.000Z' },
      updatedAt: JSON.parse(newest).timestamp,
      source: 'usage',
    })
  })

  it('maps the free plan 30-day window to the month, with no five-hour or weekly one', () => {
    expect(limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 12, minutes: 43200, resets }))).toMatchObject({
      fiveHour: null,
      sevenDay: null,
      month: { usedPercentage: 12, resetsAt: '2026-01-01T14:00:00.000Z' },
    })
  })

  it('has no month for a plan without the 30-day window', () => {
    expect(limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 1, minutes: 300, resets }))).not.toHaveProperty('month')
  })

  it('leaves out windows of other lengths', () => {
    expect(limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 6, minutes: 1440, resets }))).toEqual(expect.objectContaining({ fiveHour: null, sevenDay: null }))
    expect(limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 6, minutes: 1440, resets }))).not.toHaveProperty('month')
  })

  it('is undefined without any rate limits', () => {
    expect(limitsOfRollout([meta(), tokens(1, 0, [1, 0, 1])].join('\n'))).toBeUndefined()
  })

  it('passes over a token count whose rate limits have no window, as the "premium" one written at a refused turn', () => {
    const premium = event({
      type: 'token_count',
      info: null,
      rate_limits: { limit_id: 'premium', limit_name: null, primary: null, secondary: null, credits: null, plan_type: null },
    })
    const text = [tokens(1, 0, [1, 0, 1], { used: 100, minutes: 43200, resets }), premium].join('\n')
    expect(limitsOfRollout(text)).toMatchObject({ month: { usedPercentage: 100, resetsAt: '2026-01-01T14:00:00.000Z' } })
    expect(limitsOfRollout(premium)).toBeUndefined()
  })
})

describe('RolloutFold.limits (BTN-1320)', () => {
  const resets = Date.parse('2026-01-01T14:00:00Z') / 1000
  const premium = event({ type: 'token_count', info: null, rate_limits: { limit_id: 'premium', primary: null, secondary: null } })

  it('follows the newest token count with windows, as limitsOfRollout reads the whole file', () => {
    const lines = [
      meta(),
      tokens(1, 0, [1, 0, 1], { used: 95, minutes: 300, resets }, { used: 46, minutes: 10080, resets }),
      tokens(1, 0, [1, 0, 1], { used: 100, minutes: 300, resets }, { used: 47, minutes: 10080, resets }),
      premium,
    ]
    const folded = fold(lines)
    expect(folded.limits()).toEqual(limitsOfRollout(lines.join('\n')))
    expect(folded.limits()?.fiveHour?.usedPercentage).toBe(100)
    expect(fold([meta(), premium]).limits()).toBeUndefined()
  })
})

describe('sessionLimitsOf', () => {
  const resets = Date.parse('2026-01-01T14:00:00Z') / 1000

  it('reports the windows a rollout gave and marks the ones it left out absent', () => {
    const plus = limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 12, minutes: 300, resets }, { used: 40, minutes: 10080, resets }))!
    expect(sessionLimitsOf(plus, 'acct-1')).toEqual({ fiveHour: plus.fiveHour, sevenDay: plus.sevenDay, pool: 'chatgpt:acct-1' })
    const weekOnly = limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 40, minutes: 10080, resets }))!
    expect(sessionLimitsOf(weekOnly, null)).toEqual({ fiveHour: null, sevenDay: weekOnly.sevenDay, absent: ['fiveHour'] })
    const free = limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 12, minutes: 43200, resets }))!
    expect(sessionLimitsOf(free, null)).toEqual({ fiveHour: null, sevenDay: null, month: free.month, absent: ['fiveHour', 'sevenDay'] })
  })

  it('reports nothing of a rollout whose windows are all of other lengths', () => {
    expect(sessionLimitsOf(limitsOfRollout(tokens(1, 0, [1, 0, 1], { used: 6, minutes: 1440, resets }))!, null)).toBeUndefined()
  })
})
