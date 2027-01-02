import { describe, expect, it } from 'vitest'
import { copilotSession, CopilotBuilder } from './copilot.js'

const SESSION = '11111111-2222-4333-8444-555555555555'
const CWD = '/work/demo/.claude/worktrees/demo-7'

const event = (type: string, data: Record<string, unknown>, at: string, patch: Record<string, unknown> = {}) =>
  JSON.stringify({ type, data, id: `${type}-${at}`, timestamp: `2026-10-22T10:${at}.000Z`, parentId: null, ...patch })

const usage = (tokens: Record<string, number>, model = 'gpt-6-luna') => ({ usage: { model, maxPromptTokens: 272000, ...tokens } })

// The shapes are of real events of Copilot CLI: a response's usage comes before its message, joined by `apiCallId`.
const SHELL_ID = 'toolu_aaaaaaaaaaaaaaaaaaaaaaaa'
const MCP_ID = 'toolu_bbbbbbbbbbbbbbbbbbbbbbbb'
const response = (apiCallId: string, at: string, toolRequests: Record<string, unknown>[]) => [
  event('session.usage_record', { usage: { model: 'gpt-6-luna', inputTokens: 10, outputTokens: 1, apiCallId } }, at),
  event('assistant.message', { apiCallId, content: '', toolRequests }, '00:02'),
]
const request = (toolCallId: string, name: string, args: unknown, extra: Record<string, unknown> = {}) => ({ toolCallId, name, arguments: args, type: 'function', ...extra })
const started = (toolCallId: string, at: string) => event('tool.execution_start', { toolCallId }, at)
const completed = (toolCallId: string, at: string, data: Record<string, unknown>) => event('tool.execution_complete', { toolCallId, ...data }, at)

function batchOf(lines: string[], launches = new Map([[SESSION, { task: 'DEMO-7', reason: 'launch' }]])) {
  const builder = new CopilotBuilder({ account: 'github', launches }, SESSION)
  for (const line of lines) builder.push(line)
  return builder.finish()
}

describe('copilotSession', () => {
  it('takes the session id from the folder of an events file', () => {
    expect(copilotSession(`/home/demo/.copilot/session-state/${SESSION}/events.jsonl`)).toBe(SESSION)
    expect(copilotSession(`C:\\copilot\\session-state\\${SESSION}\\events.jsonl`)).toBe(SESSION)
    expect(copilotSession(`/home/demo/.copilot/session-state/${SESSION}/workspace.yaml`)).toBeNull()
  })
})

describe('CopilotBuilder', () => {
  it('counts each model call, the cache taken out of the prompt and the reasoning in the output, under the launched session', () => {
    const batch = batchOf([
      event('session.start', { sessionId: SESSION, context: { cwd: CWD, branch: 'demo-7/task' } }, '00:00'),
      event('session.usage_record', usage({ inputTokens: 14311, outputTokens: 29, cacheReadTokens: 0, cacheWriteTokens: 14308, reasoningTokens: 0 }), '00:02'),
      event('session.usage_record', usage({ inputTokens: 14437, outputTokens: 115, cacheReadTokens: 14363, cacheWriteTokens: 71, reasoningTokens: 84 }), '00:30'),
    ])
    expect([...batch.messages.values()]).toEqual([
      {
        messageId: 'copilot:session.usage_record-00:02',
        sessionId: SESSION,
        agentId: null,
        account: 'github',
        project: 'demo',
        projectDir: '/work/demo',
        task: 'DEMO-7',
        branch: 'demo-7/task',
        entrypoint: 'copilot',
        model: 'gpt-6-luna',
        speed: null,
        effort: null,
        at: '2026-10-22T10:00:02.000Z',
        input: 3,
        cacheWrite5m: 14308,
        cacheWrite1h: 0,
        cacheRead: 0,
        output: 29,
        provider: null,
      },
      expect.objectContaining({ messageId: 'copilot:session.usage_record-00:30', input: 3, cacheRead: 14363, cacheWrite5m: 71, output: 115 }),
    ])
    expect(batch.sessions.get(SESSION)).toEqual({
      sessionId: SESSION,
      account: 'github',
      project: 'demo',
      customTitle: null,
      aiTitle: null,
      launchTask: 'DEMO-7',
      launchReason: 'launch',
      firstAt: '2026-10-22T10:00:00.000Z',
      lastAt: '2026-10-22T10:00:30.000Z',
    })
  })

  it('takes the folder of a resume and the task from the branch when Even Keel did not launch it', () => {
    const batch = batchOf(
      [
        event('session.resume', { context: { cwd: '/work/demo/.claude/worktrees/demo-9', branch: 'demo-9/task' } }, '01:00'),
        event('session.usage_record', usage({ inputTokens: 10, outputTokens: 1 }), '01:05'),
      ],
      new Map(),
    )
    expect(batch.messages.get('copilot:session.usage_record-01:05')).toMatchObject({ task: 'DEMO-9', branch: 'demo-9/task', input: 10 })
    expect(batch.sessions.get(SESSION)).toMatchObject({ launchTask: null, launchReason: null })
  })

  it("marks a subagent's calls by its agent id", () => {
    const batch = batchOf([event('session.usage_record', usage({ inputTokens: 10, outputTokens: 1 }), '02:00', { agentId: 'explore-1' })])
    expect(batch.messages.get('copilot:session.usage_record-02:00')).toMatchObject({ sessionId: SESSION, agentId: 'explore-1' })
  })

  it('records the calls of a response with their names as Claude has them, times and answer sizes', () => {
    const batch = batchOf([
      event('session.start', { context: { cwd: CWD, branch: 'demo-7/task' } }, '00:00'),
      ...response('resp-1', '00:01', [
        request(SHELL_ID, 'bash', { command: 'npm test\necho more' }),
        request(MCP_ID, 'plugin_tasks_tasks-task_read', { key: 'DEMO-9' }, { mcpServerName: 'plugin_tasks_tasks', mcpToolName: 'task_read' }),
      ]),
      started(SHELL_ID, '00:04'),
      completed(SHELL_ID, '00:06', { success: true, result: { content: 'ok\n' }, shellExecution: { exitCode: 0 } }),
      completed(MCP_ID, '00:07', { success: true, result: { content: 'the task' } }),
    ])
    expect([...batch.calls.values()]).toEqual([
      {
        toolUseId: SHELL_ID, sessionId: SESSION, messageId: 'copilot:session.usage_record-00:01', task: 'DEMO-7', name: 'Shell',
        inputHash: expect.stringMatching(/^[0-9a-f]{40}$/), brief: 'Shell npm test', command: 'npm test', at: '2026-10-22T10:00:04.000Z',
      },
      expect.objectContaining({
        toolUseId: MCP_ID, name: 'mcp__plugin_tasks_tasks__task_read', brief: 'plugin_tasks_tasks task_read DEMO-9', command: null, at: '2026-10-22T10:00:02.000Z',
      }),
    ])
    expect([...batch.results.values()]).toEqual([
      { toolUseId: SHELL_ID, resultAt: '2026-10-22T10:00:06.000Z', resultChars: 3, isError: false, errorKind: null, errorText: null },
      expect.objectContaining({ toolUseId: MCP_ID, resultChars: 'the task'.length, isError: false }),
    ])
  })

  it('records a non-zero exit code and a refused call as errors', () => {
    const batch = batchOf([
      event('session.start', { context: { cwd: CWD } }, '00:00'),
      ...response('resp-1', '00:01', [request(SHELL_ID, 'bash', { command: 'false' }), request(MCP_ID, 'view', { path: `${CWD}/a.ts` })]),
      completed(SHELL_ID, '00:03', { success: true, result: { content: 'boom' }, shellExecution: { exitCode: 2 } }),
      completed(MCP_ID, '00:04', { success: false, error: { code: 'denied', message: 'Permission denied' } }),
    ])
    expect(batch.results.get(SHELL_ID)).toMatchObject({ isError: true, errorKind: 'error', errorText: 'Exit code 2\nboom', resultChars: 4 })
    expect(batch.results.get(MCP_ID)).toMatchObject({ isError: true, errorKind: 'denied', errorText: 'Permission denied' })
    expect(batch.calls.get(MCP_ID)).toMatchObject({ name: 'Read', brief: 'Read a.ts' })
  })

  it('records an edit per file of a patch and names a skill with its plugin', () => {
    const patch = '*** Begin Patch\n*** Update File: a.ts\n@@\n-1\n+2\n*** Add File: b.ts\n+3\n*** End Patch'
    const batch = batchOf([
      ...response('resp-1', '00:01', [request(SHELL_ID, 'apply_patch', patch), request(MCP_ID, 'skill', { skill: 'split' })]),
      event('skill.invoked', { name: 'split', pluginName: 'tasks' }, '00:03'),
      completed(SHELL_ID, '00:04', { success: true, result: { content: 'done' } }),
    ])
    expect([...batch.calls.values()].map((call) => [call.toolUseId, call.name, call.brief])).toEqual([
      [SHELL_ID, 'Edit', 'Edit a.ts'],
      [`${SHELL_ID}:2`, 'Write', 'Write b.ts'],
      [MCP_ID, 'Skill', 'Skill tasks:split'],
    ])
  })

  it('records the same rows from the same file again, and no call of a session without model calls', () => {
    const lines = [...response('resp-1', '00:01', [request(SHELL_ID, 'bash', { command: 'ls' })]), completed(SHELL_ID, '00:04', { success: true, result: { content: 'a' } })]
    expect(batchOf(lines)).toEqual(batchOf(lines))
    expect(batchOf(lines.slice(1)).calls.size).toBe(0)
  })

  it('writes nothing for a session without model calls and skips a line it cannot parse', () => {
    const batch = batchOf([event('session.start', { context: { cwd: CWD } }, '00:00'), '{', event('session.usage_record', usage({ inputTokens: 0, outputTokens: 0 }), '00:01')])
    expect(batch.messages.size).toBe(0)
    expect(batch.sessions.size).toBe(0)
  })
})
