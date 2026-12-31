import { describe, expect, it } from 'vitest'
import { outcomeText } from '../secret-requests/outcome.js'
import { claudeCall, foldEvents, foldSubagents, patchCalls } from './transcript.js'

/** Events as Copilot CLI 1.0.98 writes them into `session-state/<id>/events.jsonl`, trimmed to the fields read. */
const T0 = Date.parse('2026-10-22T10:00:00.000Z')
const CWD = 'C:\\work\\demo'

function event(offset: number, type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ type, data, id: `e${offset}`, timestamp: new Date(T0 + offset * 1000).toISOString(), parentId: null, ...extra })
}

function usage(offset: number, tokens: { input: number; output: number; read: number; write: number }, extra: Record<string, unknown> = {}): string {
  const record = { model: 'gpt-6-luna', inputTokens: tokens.input, outputTokens: tokens.output, cacheReadTokens: tokens.read, cacheWriteTokens: tokens.write, reasoningTokens: 0, cost: 1, maxPromptTokens: 272_000 }
  return event(offset, 'session.usage_record', { usage: record }, extra)
}

function call(offset: number, id: string, name: string, args: unknown, content = ''): string {
  return event(offset, 'assistant.message', { messageId: `m${offset}`, model: 'gpt-6-luna', content, toolRequests: [{ toolCallId: id, name, arguments: args }] })
}

function reply(offset: number, content: string): string {
  return event(offset, 'assistant.message', { messageId: `m${offset}`, model: 'gpt-6-luna', content, toolRequests: [] })
}

const start = event(0, 'session.start', { sessionId: 'abc', copilotVersion: '1.0.98', context: { cwd: CWD, gitRoot: CWD, branch: 'demo-1/task' } })
const prompt = event(1, 'user.message', { content: 'DEMO-1', transformedContent: '<current_datetime>…</current_datetime>\n\nDEMO-1' })

describe('foldEvents', () => {
  it('takes the folder and branch from the start, the context and window from the last call, the tokens summed', () => {
    const summary = foldEvents(
      [
        start,
        prompt,
        event(2, 'assistant.turn_start', { turnId: '0' }),
        usage(3, { input: 14_311, output: 29, read: 0, write: 14_308 }),
        call(3, 'call_1', 'powershell', { command: 'git status --short', description: 'Check short Git status' }),
        event(4, 'tool.execution_complete', { toolCallId: 'call_1', success: true, result: { content: '' } }),
        usage(5, { input: 14_366, output: 19, read: 14_308, write: 55 }),
        reply(5, 'The working tree is clean.'),
      ].join('\n'),
    )
    expect(summary.workdir).toBe(CWD)
    expect(summary.gitBranch).toBe('demo-1/task')
    expect(summary.model).toBe('gpt-6-luna')
    expect(summary.contextTokens).toBe(14_366)
    expect(summary.contextWindow).toBe(272_000)
    expect(summary.tokens).toEqual({ input: 6, output: 48, cacheRead: 14_308, cacheWrite: 14_363 })
    expect(summary.turn).toEqual({ startedAt: '2026-10-22T10:00:01.000Z', tool: null })
    expect(summary.feed.map((line) => [line.kind, line.text])).toEqual([
      ['prompt', 'DEMO-1'],
      ['tool', 'Shell Check short Git status'],
      ['text', 'The working tree is clean.'],
    ])
    expect(summary.lastMessage).toBe('The working tree is clean.')
  })

  it('takes the cache from the last own call: its lifetime counted from the call start, its end as written', () => {
    // As 1.0.98 writes it: `cacheExpiresAt` is 1800 s after the call started, `duration` milliseconds before the record.
    const cached = (offset: number, duration: number, expires: string | null, extra: Record<string, unknown> = {}) =>
      event(offset, 'session.usage_record', { usage: { model: 'gpt-6-luna', inputTokens: 100, outputTokens: 1, duration, ...(expires === null ? {} : { cacheExpiresAt: expires }) } }, extra)
    const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString()
    expect(foldEvents([start, prompt].join('\n')).cache).toBeNull()
    // A two-minute call: its record is written 28 minutes before the expiry, still a half-hour cache.
    expect(foldEvents([start, prompt, cached(200, 120_000, at(200 - 120 + 1800))].join('\n')).cache).toEqual({ ttl: '30m', until: at(1880) })
    expect(foldEvents([start, prompt, cached(10, 900, at(10 + 300))].join('\n')).cache?.ttl).toBe('5m')
    expect(foldEvents([start, prompt, cached(10, 900, at(10 + 12 * 3600))].join('\n')).cache?.ttl).toBe('1h')
    // A subagent's call is not the session's cache; a later own call without the field leaves it unknown.
    expect(foldEvents([start, prompt, cached(10, 900, at(1810)), cached(20, 900, at(5000), { agentId: 'sub' })].join('\n')).cache?.until).toBe(at(1810))
    expect(foldEvents([start, prompt, cached(10, 900, at(1810)), cached(20, 900, null)].join('\n')).cache).toBeNull()
  })

  it('tells from the last tool baseline whether other MCP tools lose the prompt cache', () => {
    const baseline = (offset: number, tools: Record<string, boolean>) =>
      event(offset, 'session.tool_baseline', { model: 'claude-sonnet-5.5', tools: Object.entries(tools).map(([name, deferred]) => ({ name, deferred })) })
    const broken = (...lines: string[]) => foldEvents([start, prompt, ...lines].join('\n')).toolsBreakCache
    expect(broken()).toBeUndefined()
    expect(broken(baseline(1, { view: false, 'github-list_issues': false }))).toBe(true)
    expect(broken(baseline(1, { view: false, 'github-list_issues': true }))).toBeUndefined()
    expect(broken(baseline(1, { 'github-list_issues': false }), baseline(2, { 'github-list_issues': true }))).toBeUndefined()
    // No MCP tool in the set yet: a session with the tool search would defer one.
    expect(broken(baseline(1, { view: false, tool_search_tool: false }))).toBeUndefined()
    expect(broken(baseline(1, { view: false, read_powershell: false }))).toBe(true)
  })

  it('shows a call without its result as the running tool and moves the stage by the command', () => {
    const summary = foldEvents([start, prompt, call(2, 'call_1', 'powershell', { command: 'npm test' })].join('\n'))
    expect(summary.turn?.tool).toBe('Shell npm test')
    expect(summary.stage).toBe('test')
  })

  it("counts a subagent's tokens in the totals but not in the context", () => {
    const summary = foldEvents(
      [start, prompt, usage(2, { input: 1000, output: 10, read: 0, write: 0 }), usage(3, { input: 50_000, output: 5, read: 0, write: 0 }, { agentId: 'sub' })].join('\n'),
    )
    expect(summary.contextTokens).toBe(1000)
    expect(summary.tokens.input).toBe(51_000)
  })

  it('reads the checkpoint, the pull request and NO CHANGES from the last text, and resets them at a new prompt', () => {
    const ended = foldEvents([start, prompt, reply(2, 'Saved the notes.\nCHECKPOINT: .temp/handoff.md')].join('\n'))
    expect(ended.checkpoint).toBe('.temp/handoff.md')
    const again = foldEvents([start, prompt, reply(2, 'CHECKPOINT: .temp/handoff.md'), event(3, 'user.message', { content: 'go on' })].join('\n'))
    expect(again.checkpoint).toBeNull()
  })

  it('takes a rate limit as a limit and a missing billing as credit', () => {
    const limit = foldEvents([start, prompt, event(2, 'session.error', { errorType: 'rate_limit', message: 'You have hit the rate limit' })].join('\n'))
    expect(limit.apiError).toMatchObject({ kind: 'limit', text: 'You have hit the rate limit' })
    expect(limit.action).toMatchObject({ kind: 'error', text: 'You have hit the rate limit' })
    const credit = foldEvents([start, prompt, event(2, 'session.error', { errorType: 'error', errorCode: 'billing_not_configured', message: 'Billing is off' })].join('\n'))
    expect(credit.apiError?.kind).toBe('credit')
    const other = foldEvents([start, prompt, event(2, 'session.error', { errorType: 'error', message: 'socket hang up' })].join('\n'))
    expect(other.apiError?.kind).toBe('error')
  })

  // The first is from a transcript of 2026-12-31 (Copilot CLI 1.0.129, a stand-in provider answering 401).
  it.each([
    [{ errorType: 'authentication', statusCode: 401, message: 'Authentication failed with provider at http://127.0.0.1/v1 (HTTP 401).' }, 'auth'],
    [{ errorType: 'authentication', message: 'Authentication failed.' }, 'auth'],
    [{ errorType: 'authentication', statusCode: 403, message: 'Authentication failed with provider at http://127.0.0.1/v1 (HTTP 403).' }, 'error'],
    [{ errorType: 'authorization', statusCode: 403, message: 'This model is not enabled.' }, 'error'],
  ])('reads %j as %s (BTN-2719)', (data, kind) => {
    expect(foldEvents([start, prompt, event(2, 'session.error', data)].join('\n')).apiError?.kind).toBe(kind)
  })

  it('takes Copilot turned off for the account as a refusal of its plan (BTN-2729)', () => {
    const off = foldEvents([start, prompt, event(2, 'session.error', { errorType: 'authorization', message: 'Access denied by policy settings (Request ID: 0000:1111)' })].join('\n'))
    expect(off.apiError).toMatchObject({ kind: 'plan', notice: { code: 'account.copilotOff' } })
  })

  it('adds the commands and the failed results to the whole feed', () => {
    const summary = foldEvents(
      [
        start,
        prompt,
        call(2, 'call_1', 'powershell', { command: 'npm test', description: 'Run tests' }),
        event(3, 'tool.execution_complete', { toolCallId: 'call_1', success: false, shellExecution: { exitCode: 1 }, result: { content: '1 failed' } }),
      ].join('\n'),
      Infinity,
      true,
    )
    expect(summary.feed[1]).toMatchObject({ kind: 'tool', detail: 'npm test', tool: 'call_1' })
    expect(summary.feed[2]).toMatchObject({ kind: 'failed', tool: 'call_1' })
    expect(summary.feed[2]!.text).toContain('Exit code 1')
  })

  it("puts the calls' outputs on their lines and folds each subagent alone, only when asked (BTN-1879)", () => {
    const sub = { agentId: 'ag-1' }
    const text = [
      start,
      prompt,
      call(2, 'call_1', 'powershell', { command: 'npm test', description: 'Run tests' }),
      event(3, 'tool.execution_complete', { toolCallId: 'call_1', success: false, shellExecution: { exitCode: 1 }, result: { content: '1 failed' } }),
      call(4, 'call_2', 'task', { description: 'find the port', prompt: 'find it' }),
      event(5, 'subagent.started', { toolCallId: 'call_2', agentName: 'explore', agentType: 'explore', agentDescription: 'find the port' }, sub),
      event(6, 'user.message', { content: 'find it' }, sub),
      call(7, 'call_3', 'grep', { pattern: 'port' }),
      event(7, 'assistant.message', { messageId: 'm7s', model: 'gpt-6-luna', content: '', toolRequests: [{ toolCallId: 'call_s', name: 'grep', arguments: { pattern: 'port' } }] }, sub),
      event(8, 'tool.execution_complete', { toolCallId: 'call_s', success: true, shellExecution: { exitCode: 0 }, result: { content: 'src/port.ts:4748' } }, sub),
      event(9, 'tool.execution_complete', { toolCallId: 'call_2', success: true, result: { content: 'The port is 4748.' } }),
    ].join('\n')
    const results = (summary: ReturnType<typeof foldEvents>) => summary.feed.filter((line) => line.kind === 'tool').map((line) => line.result)
    expect(results(foldEvents(text, Infinity, true, [], { results: true }))).toEqual(['Exit code 1\n1 failed', 'The port is 4748.', undefined])
    expect(results(foldEvents(text, Infinity, true))).toEqual([undefined, undefined, undefined])
    const [agent, ...more] = foldSubagents(text, true)
    expect(more).toEqual([])
    expect(agent).toMatchObject({ id: 'ag-1', type: 'explore', description: 'find the port', call: 'call_2' })
    expect(agent!.lines.map((line) => [line.kind, line.result])).toEqual([['prompt', undefined], ['tool', 'src/port.ts:4748']])
  })

  it("takes a call's time from its run's start to its completion, or from its request without a start (BTN-1303)", () => {
    const text = [
      start,
      prompt,
      call(2, 'call_1', 'powershell', { command: 'npm test', description: 'Run tests' }),
      event(4, 'tool.execution_start', { toolCallId: 'call_1', toolName: 'powershell' }),
      event(99, 'tool.execution_complete', { toolCallId: 'call_1', success: true, result: { content: 'ok' } }),
      call(100, 'call_2', 'grep', { pattern: 'port' }),
      event(103, 'tool.execution_complete', { toolCallId: 'call_2', success: true, result: { content: 'x' } }),
      call(104, 'call_3', 'grep', { pattern: 'host' }),
    ].join('\n')
    const took = (whole: boolean) => foldEvents(text, Infinity, whole).feed.filter((line) => line.kind === 'tool').map((line) => line.took)
    expect(took(true)).toEqual([95_000, 3_000, undefined])
    expect(took(false)).toEqual([undefined, undefined, undefined])
  })

  it("keeps a shell call's end: failed by its exit code, the tail for a possible check (BTN-1304)", () => {
    const text = [
      start,
      prompt,
      call(2, 'call_1', 'powershell', { command: 'npm test', description: 'Run tests' }),
      event(9, 'tool.execution_complete', { toolCallId: 'call_1', success: true, shellExecution: { exitCode: 1 }, result: { content: 'Tests  1 failed' } }),
      call(10, 'call_2', 'powershell', { command: 'git status', description: 'Status' }),
      event(11, 'tool.execution_complete', { toolCallId: 'call_2', success: true, result: { content: 'clean' } }),
    ].join('\n')
    const ended = foldEvents(text, Infinity, true).feed.filter((line) => line.kind === 'tool').map((line) => line.ended)
    expect(ended).toEqual([{ failed: true, tail: 'Exit code 1\nTests  1 failed', found: expect.anything() }, { failed: false }])
  })

  it('says how a secret request ended, awaiting its answer until then or until the turn is cut off (BTN-2404)', () => {
    const ask = call(2, 'call_1', 'plugin_secrets_secrets-secret_request', { name: 'photos-api-key', label: 'Photos API key', why: 'to read the album' })
    const ended = (content: string, success = true) => event(9, 'tool.execution_complete', { toolCallId: 'call_1', success, result: { content } })
    const secret = (events: string[], whole = true) => foldEvents([start, prompt, ask, ...events].join('\n'), Infinity, whole).feed[1]!.secret
    const answer = outcomeText({ name: 'photos-api-key', outcome: 'given', scope: 'chat' })
    expect(secret([])).toEqual({ name: 'photos-api-key', outcome: 'waiting' })
    expect(secret([ended(answer)])).toEqual({ name: 'photos-api-key', outcome: 'given' })
    expect(secret([ended(outcomeText({ name: 'photos-api-key', outcome: 'declined' }))])).toEqual({ name: 'photos-api-key', outcome: 'declined' })
    expect(secret([ended('why is required', false)])).toBeUndefined()
    expect(secret([event(5, 'abort', { reason: 'user initiated' })])).toBeUndefined()
    expect(secret([event(5, 'user.message', { content: 'Go on.' })])).toBeUndefined()
    expect(secret([ended(answer)], false)).toBeUndefined()
  })

  it('skips broken lines and events without a time', () => {
    const summary = foldEvents(['{oops', JSON.stringify({ type: 'user.message', data: { content: 'x' } }), start, prompt].join('\n'))
    expect(summary.feed).toHaveLength(1)
  })
})

describe('chat messages a hook delivered', () => {
  const marked = (id: number, text: string) => `The user wrote to you.\n\n<even-keel-message id="${id}">\n${text}\n</even-keel-message>`
  // As TSK-41 (1.0.105) wrote a `postToolUse` answer; on `preToolUse` (BTN-516) `hook.end` held only these two.
  const hookEnd = (offset: number, hookType: string, context?: string) =>
    event(offset, 'hook.end', { hookInvocationId: `h${offset}`, hookType, success: true, ...(context === undefined ? {} : { output: { additionalContext: context } }) })
  const feedOf = (lines: string[], mail: { id: number; at: string; prompt: string }[] = []) =>
    foldEvents(lines.join('\n'), Infinity, true, mail).feed.map((line) => [line.kind, line.text, line.files])

  it("feeds a message from the text of a hook's end as the user's prompt, once", () => {
    const hook = hookEnd(4, 'postToolUse', marked(7, 'Use the dark theme.\n\nFiles from the user:\n- C:/work/.temp/inbox/a.png'))
    expect(feedOf([start, prompt, call(2, 'call_1', 'view', { path: 'a.ts' }), hook, hook, reply(5, 'Done.')])).toEqual([
      ['prompt', 'DEMO-1', undefined],
      ['tool', 'Read a.ts', undefined],
      ['prompt', 'Use the dark theme.', ['C:/work/.temp/inbox/a.png']],
      ['text', 'Done.', undefined],
    ])
  })

  it('feeds a delivered message the transcript lacks at the time it was delivered, once', () => {
    const delivered = { id: 7, at: new Date(T0 + 3500).toISOString(), prompt: 'Use the dark theme.\n' }
    const lines = [start, prompt, call(2, 'call_1', 'view', { path: 'a.ts' }), hookEnd(3, 'preToolUse'), reply(5, 'Done.')]
    const expected = [
      ['prompt', 'DEMO-1', undefined],
      ['tool', 'Read a.ts', undefined],
      ['prompt', 'Use the dark theme.', undefined],
      ['text', 'Done.', undefined],
    ]
    expect(feedOf(lines, [delivered])).toEqual(expected)
    expect(feedOf([...lines.slice(0, 4), hookEnd(4, 'postToolUse', marked(7, 'Use the dark theme.')), lines[4]!], [delivered])).toEqual(expected)
  })

  it('feeds a message delivered after the last event at the end', () => {
    const delivered = { id: 8, at: new Date(T0 + 60_000).toISOString(), prompt: 'Stop here.\n' }
    expect(feedOf([start, prompt], [delivered]).at(-1)).toEqual(['prompt', 'Stop here.', undefined])
  })
})

describe('claudeCall', () => {
  it("names Copilot's tools and their input keys as Claude Code does", () => {
    expect(claudeCall('view', { path: 'src/a.ts' })).toEqual({ name: 'Read', input: { file_path: 'src/a.ts' } })
    expect(claudeCall('edit', { path: 'a.ts', old_str: 'x', new_str: 'y' })).toEqual({ name: 'Edit', input: { file_path: 'a.ts', old_string: 'x', new_string: 'y' } })
    expect(claudeCall('bash', { command: 'ls' }).name).toBe('Shell')
  })

  it("reads an MCP tool as the gateway's server and the tool, and leaves Copilot's own dashed names", () => {
    expect(claudeCall('plugin_huly_huly-get_issue', {}).name).toBe('mcp__plugin_huly_huly__get_issue')
    expect(claudeCall('github-mcp-server-get_me', {}).name).toBe('mcp__github-mcp-server__get_me')
    expect(claudeCall('read_powershell', {}).name).toBe('read_powershell')
  })
})

describe('patchCalls', () => {
  it('makes a line per file of the patch with its size, a new file its text, a changed one its diff (BTN-2079)', () => {
    const patch = ['*** Begin Patch', '*** Add File: b.txt', '+hi', '*** Update File: a.ts', '@@ run', '-old', '+new', '+more', '*** End Patch'].join('\n')
    expect(patchCalls(patch)).toEqual([
      { name: 'Write', input: { file_path: 'b.txt', content: 'hi' }, size: { added: 1, removed: 0 } },
      { name: 'Edit', input: { file_path: 'a.ts', diff: '@@ run\n-old\n+new\n+more' }, size: { added: 2, removed: 1 } },
    ])
  })

  it('falls back to one edit for a patch it cannot read', () => {
    expect(patchCalls(undefined)).toEqual([{ name: 'Edit', input: {} }])
  })
})
