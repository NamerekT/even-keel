import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { isAlive } from '../../agent/process.js'
import { replyPrompt, type Ask } from '../../sessions/ask.js'
import { forkAnswer, messageContent, replyMove, SdkSessions, sessionOptions, sessionTitle, type SdkHostOptions } from './host.js'
import type { SdkMessage } from './types.js'
import { newPipe, startExecutor } from './pipe.js'

const ask: Ask = {
  id: 'toolu_01',
  questions: [
    { question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] },
    { question: 'Which animal?', header: 'Animal', multiSelect: false, options: [{ label: 'Cat', description: '' }, { label: 'Dog', description: '' }] },
  ],
}
const prompt = (answers: Record<string, string>, text = '', files: string[] = []) => replyPrompt({ from: 'page', answers, text, files }, ask, 'en')

describe('replyMove', () => {
  it('answers the pending call with the answers alone', () => {
    expect(replyMove(prompt({ 'Which colour?': 'Red', 'Which animal?': 'Dog' }), ask)).toEqual({
      kind: 'answer',
      answers: { 'Which colour?': 'Red', 'Which animal?': 'Dog' },
    })
  })

  it('refuses the call with the whole reply when the user wrote words or sent files of their own', () => {
    const worded = prompt({ 'Which colour?': 'Red' }, 'Ask me about the animal later.')
    expect(replyMove(worded, ask)).toEqual({ kind: 'deny', message: worded.trim() })
    const filed = prompt({}, '', ['C:\\repos\\example-project\\.temp\\inbox\\shot.png'])
    expect(replyMove(filed, ask)).toEqual({ kind: 'deny', message: filed.trim() })
  })

  it('sends the reply as the next message to a session that waits on no call', () => {
    expect(replyMove('Go on with the task.', null)).toEqual({ kind: 'message' })
  })
})

// BTN-2102, checked live on CLI 2.1.345: `@` attaches a picture only in a message that starts a turn.
describe('messageContent', () => {
  it('names a picture by @ between turns and puts it as an image block mid-turn', () => {
    const dir = mkdtempSync(join(tmpdir(), 'even-keel-sdk-picture-'))
    try {
      const shot = join(dir, 'shot one.png')
      writeFileSync(shot, 'png bytes')
      const message = replyPrompt({ from: 'page', answers: {}, text: 'What is this?', files: [shot] }, null, 'en')
      expect(messageContent('idle', message)).toBe(message.replace(`- ${shot}`, `- @"${shot}"`))
      const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from('png bytes').toString('base64') } }
      for (const status of ['busy', 'waiting'] as const) expect(messageContent(status, message)).toEqual([image, { type: 'text', text: message }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('forkAnswer', () => {
  async function* stream(...messages: SdkMessage[]) {
    yield* messages
  }
  const usage = { input_tokens: 2, output_tokens: 122, cache_read_input_tokens: 22_440, cache_creation_input_tokens: 2_700 }
  const empty = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  // As SDK 0.3.330 streams a fork of a session waiting on a background command (BTN-1860).
  const notified: SdkMessage[] = [
    { type: 'system', subtype: 'task_notification' },
    { type: 'system', subtype: 'init' },
    { type: 'result', subtype: 'success', num_turns: 0, result: '', usage: empty },
    { type: 'system', subtype: 'init' },
    { type: 'assistant' },
    { type: 'result', subtype: 'success', num_turns: 1, result: 'ok', usage },
  ]

  it("reads past the turn of a background command's notice to the ping's own request (BTN-1860)", async () => {
    expect(await forkAnswer(stream(...notified))).toMatchObject({ num_turns: 1, usage })
  })

  it('gives the first result of a fork with nothing queued', async () => {
    const first = { type: 'result', subtype: 'success', num_turns: 1, result: 'ok', usage }
    expect(await forkAnswer(stream({ type: 'system', subtype: 'init' }, first, { ...first, result: 'again' }))).toBe(first)
  })

  it('gives the turn with no request when no other comes, and an error result as it is', async () => {
    expect(await forkAnswer(stream(...notified.slice(0, 3)))).toMatchObject({ num_turns: 0, usage: empty })
    const failed = { type: 'result', subtype: 'error_during_execution', num_turns: 0, result: '', is_error: true }
    expect(await forkAnswer(stream(failed))).toBe(failed)
  })

  it('throws on a stream with no result', async () => {
    await expect(forkAnswer(stream({ type: 'system', subtype: 'init' }))).rejects.toThrow('the fork ended with no result')
  })
})

describe('SdkSessions.stop', () => {
  it('leaves no socket file of the killed executor behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'even-keel-sdk-'))
    try {
      const sessions = new SdkSessions({ dir, log: () => undefined } as unknown as SdkHostOptions)
      const pipe = newPipe()
      const executor = await startExecutor(pipe, sessions.registry.executorFiles('session-1', 1))
      sessions.registry.save({ sessionId: 'session-1', name: 'ABC-1', cwd: dir, account: 'global', startedAt: 1, executor, pipe, model: null })
      await sessions.stop('session-1')
      expect(isAlive(executor)).toBe(false)
      // Windows reports the process as gone a moment before it closes the handles that hold the named pipe.
      await expect.poll(() => existsSync(pipe), { timeout: 10_000, interval: 50 }).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

// BTN-2319; the CLI answers as `sdk.d.ts` 0.3.356 describes `setMcpServers`.
describe('SdkSessions.change', () => {
  const home = { key: 'global', dir: '/accounts/global', agent: 'claude', global: true }
  const server = (name: string) => ({ name, plugin: name === 'tasks' ? 'tasks' : null, url: `http://127.0.0.1:1/${name}` })
  const names = (servers: object) => Object.keys(servers)

  /** A live session whose CLI was started with `given` and lets go of a server only once a call has named it. */
  async function changed(given: string[], change: Parameters<SdkSessions['change']>[2], stopped = false) {
    const dir = mkdtempSync(join(tmpdir(), 'even-keel-sdk-change-'))
    try {
      const sessions = new SdkSessions({ dir, log: () => undefined } as unknown as SdkHostOptions)
      sessions.registry.save({ sessionId: 'session-1', name: 'ABC-1', cwd: dir, account: 'global', startedAt: 1, executor: 1, pipe: 'pipe', model: null, ...(stopped && { stopped }) } as never)
      const has = new Set(given)
      let known: string[] = []
      const setMcpServers = vi.fn(async (servers: object) => {
        const removed = known.filter((name) => !names(servers).includes(name))
        const added = names(servers).filter((name) => !has.has(name))
        for (const name of removed) has.delete(name)
        for (const name of added) has.add(name)
        known = names(servers)
        return { added, removed, errors: { ...(has.has('broken') && { broken: 'refused' }) } }
      })
      const reloadPlugins = vi.fn(async (_: unknown) => ({}))
      vi.spyOn(sessions as unknown as { connected: () => Promise<unknown> }, 'connected').mockResolvedValue({ query: { setMcpServers, reloadPlugins } })
      return { answer: await sessions.change(home, 'session-1', change), has: [...has].sort(), setMcpServers, reloadPlugins }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('gives the CLI the whole set, a plugin\'s server under its own name, and the servers that failed back', async () => {
    const { answer, has, setMcpServers, reloadPlugins } = await changed(['plugin_tasks_tasks'], { mcp: [server('tasks'), server('broken')], gone: [], plugins: [] })
    expect(answer).toEqual({ errors: { broken: 'refused' } })
    expect(has).toEqual(['broken', 'plugin_tasks_tasks'])
    expect(setMcpServers).toHaveBeenCalledTimes(1)
    expect(reloadPlugins).not.toHaveBeenCalled()
  })

  it('names a server given at the start once before it goes', async () => {
    const { has, setMcpServers } = await changed(['plugin_tasks_tasks', 'mail'], { mcp: [server('tasks')], gone: [server('mail')], plugins: [] })
    expect(has).toEqual(['plugin_tasks_tasks'])
    expect(setMcpServers.mock.calls.map(([servers]) => names(servers))).toEqual([['plugin_tasks_tasks'], ['plugin_tasks_tasks', 'mail'], ['plugin_tasks_tasks']])
  })

  it('loads the plugins the session lacks', async () => {
    const plugin = { package: 'docs@example', dir: '/cache/docs', name: 'docs', marketplace: 'm', marketplaceFile: 'm.json', servers: [] }
    const { reloadPlugins } = await changed([], { mcp: [], gone: [], plugins: [plugin] })
    expect(reloadPlugins).toHaveBeenCalledExactlyOnceWith({ addPlugins: [{ type: 'local', path: '/cache/docs' }] })
  })

  it('has no say in a session that is stopped', async () => {
    const { answer, setMcpServers } = await changed([], { mcp: [], gone: [], plugins: [] }, true)
    expect(answer).toBeNull()
    expect(setMcpServers).not.toHaveBeenCalled()
  })
})

/** The CLI the sessions of these tests run on. */
const CLI = '2.1.350'

describe('sessionOptions', () => {
  it("uses Claude Code's own system prompt, with the lone AGENTS.md the CLI will not read appended", () => {
    const cwd = mkdtempSync(join(tmpdir(), 'ek-sdk-'))
    try {
      const start = { name: 'ABC-1', cwd, prompt: 'ABC-1', model: null }
      writeFileSync(join(cwd, 'AGENTS.md'), 'Run the checks.')
      expect(sessionOptions(start, CLI, () => undefined).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' })
      expect(sessionOptions(start, CLI, () => join(cwd, 'AGENTS.md')).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: 'Run the checks.' })
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it("passes the effort of the task's run as the CLI's own flag, and none without one", () => {
    const start = { name: 'ABC-1', cwd: tmpdir(), prompt: 'ABC-1', model: null }
    expect(sessionOptions({ ...start, effort: 'max' }, CLI, () => undefined).extraArgs).toEqual({ effort: 'max' })
    expect(sessionOptions(start, CLI, () => undefined)).not.toHaveProperty('extraArgs')
  })

  it("hands the gateway's servers over the way the CLI reads them, and sets no delivery without them (BTN-2194)", () => {
    const start = { name: 'ABC-1', cwd: tmpdir(), prompt: 'ABC-1', model: null }
    const mcp = [{ name: 'tasks', plugin: 'tasks', url: 'http://127.0.0.1:4000/mcp/p/tasks@1/tasks?task=ABC-1' }]
    const servers = { mcpServers: { plugin_tasks_tasks: { type: 'http', url: mcp[0].url } }, strictMcpConfig: true }
    expect(sessionOptions({ ...start, mcp }, '2.1.326', () => undefined)).toMatchObject({ ...servers, mcpServersDelivery: 'initialize' })
    expect(sessionOptions({ ...start, mcp }, '2.1.325', () => undefined)).toMatchObject({ ...servers, mcpServersDelivery: 'argv' })
    expect(sessionOptions(start, CLI, () => undefined)).not.toHaveProperty('mcpServersDelivery')
  })

  it('hands the settings over the way the CLI reads them, and sets no delivery without them (BTN-2181)', () => {
    const settings = JSON.stringify({ permissions: { deny: ['Read(.env)'] } })
    const start = { name: 'ABC-1', cwd: tmpdir(), prompt: 'ABC-1', model: null }
    expect(sessionOptions({ ...start, settings }, '2.1.327', () => undefined)).toMatchObject({ settings, settingsDelivery: 'initialize' })
    expect(sessionOptions({ ...start, settings }, '2.1.326', () => undefined)).toMatchObject({ settings, settingsDelivery: 'argv' })
    expect(sessionOptions(start, CLI, () => undefined)).not.toHaveProperty('settingsDelivery')
  })

  it("hands a server's own call timeout over in its entry (BTN-2154)", () => {
    const start = { name: 'ABC-1', cwd: tmpdir(), prompt: 'ABC-1', model: null }
    const mcp = [{ name: 'secrets', plugin: 'secrets', url: 'http://127.0.0.1:4000/mcp/p/secrets@1/secrets?task=ABC-1', timeout: 720_000 }]
    expect(sessionOptions({ ...start, mcp }, CLI, () => undefined).mcpServers).toEqual({ plugin_secrets_secrets: { type: 'http', url: mcp[0].url, timeout: 720_000 } })
  })
})

describe('sessionTitle', () => {
  it('titles a session by its name, and leaves a project chat untitled so the CLI generates its title (BTN-1777)', () => {
    const start = { name: 'ABC-1', cwd: tmpdir(), prompt: 'ABC-1', model: null }
    expect(sessionTitle(start)).toEqual({ title: 'ABC-1' })
    expect(sessionTitle({ ...start, name: 'chat-0123456789ab', autoTitle: true })).toEqual({})
  })
})
