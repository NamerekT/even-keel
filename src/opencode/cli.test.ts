import { describe, expect, it } from 'vitest'
import type { AgentEntry } from '../sessions/agents.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULT_PROTECTION, PROTECTION_GROUPS } from '../sessions/protection.js'
import {
  hungEntry,
  parseModels,
  parseWriteAnswer,
  projectServers,
  resolveOpenCodeBinary,
  sessionConfig,
  sessionOf,
  skillDirs,
  turnArgs,
  turnEnded,
  turnError,
  TURN_HANG_MS,
  writeArgs,
  writeConfig,
} from './cli.js'
import { pluginFiles } from './plugins.js'

describe('turnArgs', () => {
  it('titles a new session with its task and resumes one by its id', () => {
    expect(turnArgs({ name: 'DEMO-1', model: 'opencode/big-pickle' })).toEqual(['run', '--format', 'json', '-m', 'opencode/big-pickle', '--title', 'DEMO-1'])
    expect(turnArgs({ name: 'DEMO-1', model: null }, 'ses_abc')).toEqual(['run', '--format', 'json', '-s', 'ses_abc'])
  })

  it("passes the run's effort as the model's variant on a new session and a resume", () => {
    expect(turnArgs({ name: 'DEMO-1', model: 'openai/gpt-example', effort: 'high' })).toEqual([
      'run', '--format', 'json', '-m', 'openai/gpt-example', '--variant', 'high', '--title', 'DEMO-1',
    ])
    expect(turnArgs({ name: 'DEMO-1', model: null, effort: 'max' }, 'ses_abc')).toEqual(['run', '--format', 'json', '--variant', 'max', '-s', 'ses_abc'])
  })

  it('writes the effort into the model on OpenCode 2, whose run has no --variant', () => {
    expect(turnArgs({ name: 'DEMO-1', model: 'openai/gpt-example', effort: 'high' }, undefined, { major: 2 })).toEqual([
      'run', '--format', 'json', '-m', 'openai/gpt-example#high', '--title', 'DEMO-1', '--standalone',
    ])
    expect(turnArgs({ name: 'DEMO-1', model: 'openai/gpt-example' }, 'ses_abc', { major: 2, ran: 'openai/other' })).toEqual([
      'run', '--format', 'json', '-m', 'openai/gpt-example', '-s', 'ses_abc', '--standalone',
    ])
  })

  it('without a model on OpenCode 2 puts the effort on the one the session ran on, and drops it when there is none', () => {
    const start = { name: 'DEMO-1', model: null, effort: 'max' }
    expect(turnArgs(start, 'ses_abc', { major: 2, ran: 'openai/gpt-example' })).toEqual(['run', '--format', 'json', '-m', 'openai/gpt-example#max', '-s', 'ses_abc', '--standalone'])
    expect(turnArgs(start, undefined, { major: 2 })).toEqual(['run', '--format', 'json', '--title', 'DEMO-1', '--standalone'])
    expect(turnArgs({ name: 'DEMO-1', model: null }, 'ses_abc', { major: 2, ran: 'openai/gpt-example' })).toEqual(['run', '--format', 'json', '-s', 'ses_abc', '--standalone'])
  })
})

describe('projectServers', () => {
  function folders() {
    const home = mkdtempSync(join(tmpdir(), 'ek-opencode-servers-'))
    const cwd = join(home, 'repo', '.claude', 'worktrees', 'demo-1')
    mkdirSync(join(cwd, '.opencode'), { recursive: true })
    return { home, cwd, write: (file: string, mcp: unknown) => writeFileSync(join(home, file), JSON.stringify({ mcp })) }
  }

  it('reads the names of both forms: beside each other, and under servers with a timeout next to them', () => {
    const { home, cwd, write } = folders()
    try {
      write('repo/.claude/worktrees/demo-1/opencode.json', { 'local-db': { type: 'local', command: ['db'] }, off: { enabled: false } })
      write('repo/.claude/worktrees/demo-1/.opencode/opencode.jsonc', { timeout: { startup: 10 }, servers: { docs: { type: 'remote', url: 'https://example.com' } } })
      expect(projectServers(cwd, 1, home)).toEqual(['local-db', 'off', 'docs'])
      write('repo/.claude/worktrees/demo-1/opencode.json', { servers: { type: 'local', command: ['a'] }, timeout: { type: 'local', command: ['b'] } })
      write('repo/.claude/worktrees/demo-1/.opencode/opencode.jsonc', { timeout: 5000 })
      expect(projectServers(cwd, 1, home)).toEqual(['servers', 'timeout'])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('on OpenCode 2 also reads the folders above the worktree, up to the home folder, which is not the project', () => {
    const { home, cwd, write } = folders()
    try {
      write('opencode.json', { own: { type: 'local', command: ['a'] } })
      write('repo/opencode.json', { main: { type: 'local', command: ['b'] } })
      write('repo/.claude/worktrees/demo-1/opencode.json', { tree: { type: 'local', command: ['c'] } })
      expect(projectServers(cwd, 1, home)).toEqual(['tree'])
      expect(projectServers(cwd, 2, home)).toEqual(['tree', 'main'])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('skillDirs', () => {
  it("passes the plugins' skills, the project's .claude/skills and .agents/skills and the home's .agents/skills that exist", () => {
    const root = mkdtempSync(join(tmpdir(), 'ek-opencode-skills-'))
    try {
      const plugin = join(root, 'plugin')
      const cwd = join(root, 'work')
      mkdirSync(join(plugin, 'skills'), { recursive: true })
      mkdirSync(join(cwd, '.claude', 'skills'), { recursive: true })
      const plugins = [{ dir: plugin, name: 'p', marketplace: 'ek-a', marketplaceFile: join(root, 'm.json'), servers: [] }]
      const home = join(root, 'home')
      expect(skillDirs({ plugins }, cwd, home)).toEqual([join(plugin, 'skills'), join(cwd, '.claude', 'skills')])
      mkdirSync(join(cwd, '.agents', 'skills'), { recursive: true })
      expect(skillDirs({}, cwd, home)).toEqual([join(cwd, '.claude', 'skills'), join(cwd, '.agents', 'skills')])
      mkdirSync(join(home, '.agents', 'skills'), { recursive: true })
      expect(skillDirs({}, cwd, home)).toEqual([join(cwd, '.claude', 'skills'), join(cwd, '.agents', 'skills'), join(home, '.agents', 'skills')])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('sessionConfig', () => {
  const server = { name: 'huly', plugin: 'huly', url: 'http://127.0.0.1:4748/mcp/huly' }

  it('passes command denies and Huly tool denies using the actual gateway names', () => {
    const mcp = [server, { ...server, plugin: null }, { ...server, name: 'tracker' }, { ...server, name: 'other', plugin: null }]
    const protection = { ...DEFAULT_PROTECTION, opencode: ['terraform destroy*', 'terraform destroy*'] }
    const config = JSON.parse(sessionConfig({ mcp, protection }, [], []))
    expect(config.permission.external_directory).toBe('allow')
    for (const pattern of ['git push --force*', 'git push * --force*', 'git push * +*', 'git push --mirror*', 'git push * --delete*', 'git push * :*', 'rm -rf /*', 'rm -fr ~*', 'rm -rf $HOME*', 'rm -rf ..*', 'terraform destroy*']) {
      expect(config.permission.bash[pattern]).toBe('deny')
    }
    for (const gateway of ['plugin_huly_huly', 'huly', 'plugin_huly_tracker']) {
      for (const tool of ['delete_issue', 'delete_project', 'delete_attachment', 'delete_issue_template', 'delete_activity_reply']) expect(config.permission[`${gateway}_${tool}`]).toBe('deny')
      expect(config.permission[`${gateway}_get_issue`]).toBeUndefined()
    }
    expect(config.permission.other_delete_issue).toBeUndefined()
    expect(Object.keys(config.permission.bash).filter(pattern => pattern === 'terraform destroy*')).toHaveLength(1)
  })

  it('honours disabled groups and keeps additional command patterns when every group is off', () => {
    const protection = { ...DEFAULT_PROTECTION, disabled: [...PROTECTION_GROUPS], opencode: ['git reset --hard*'] }
    expect(JSON.parse(sessionConfig({ mcp: [server], protection }, [], [])).permission).toEqual({ external_directory: 'allow', bash: { 'git reset --hard*': 'deny' } })
    expect(JSON.parse(sessionConfig({ protection: { ...protection, opencode: [] } }, [], [])).permission).toEqual({ external_directory: 'allow' })
    const config = JSON.parse(sessionConfig({ mcp: [server], protection: { ...DEFAULT_PROTECTION, disabled: ['forcePush', 'deleteHuly'] } }, [], []))
    expect(Object.keys(config.permission)).toEqual(['external_directory', 'bash'])
    expect(Object.keys(config.permission.bash).some(pattern => pattern.includes('--force') || pattern.includes('+'))).toBe(false)
    expect(config.permission.bash['git push --mirror*']).toBe('deny')
  })

  it('goes on with the turn after a rejected ask, since run rejects every ask on its own and nobody answers it', () => {
    expect(JSON.parse(sessionConfig({}, [], [])).experimental).toEqual({ continue_loop_on_deny: true })
    const window = { model: 'openrouter/minimax/minimax-m3.1-flash', window: 250_000, output: 64_000 }
    expect(JSON.parse(sessionConfig({ mcp: [server] }, [], [], [], window)).experimental).toEqual({ continue_loop_on_deny: true })
  })

  it("turns the project's own servers off and puts the gateway's in their place", () => {
    const config = JSON.parse(sessionConfig({ mcp: [server] }, ['local-db'], []))
    expect(config.permission.external_directory).toBe('allow')
    expect(config.mcp).toEqual({
      'local-db': { enabled: false },
      plugin_huly_huly: { type: 'remote', url: server.url, enabled: true },
    })
    expect(config.skills).toBeUndefined()
  })

  it("on OpenCode 2 turns the project's own servers off by policy, all but the names the gateway took", () => {
    const own = { ...server, plugin: null }
    const config = JSON.parse(sessionConfig({ mcp: [own] }, ['local-db', 'huly'], [], [], undefined, [], '/marks'))
    expect(config.policies).toEqual([{ action: 'mcp.use', resource: 'local-db', effect: 'deny' }])
    expect(config.mcp).toEqual({ servers: { huly: { type: 'remote', url: server.url } } })
    expect(JSON.parse(sessionConfig({}, ['local-db'], [], [], undefined, [], '/marks'))).not.toHaveProperty('policies')
    expect(JSON.parse(sessionConfig({ mcp: [server] }, ['local-db'], []))).not.toHaveProperty('policies')
  })

  it("carries a server's own call timeout, one number on 1.x and the calls' own key on OpenCode 2 (BTN-2433)", () => {
    const mcp = [server, { name: 'secrets', plugin: 'secrets', url: 'http://127.0.0.1:4748/mcp/secrets', timeout: 720_000 }]
    const first = JSON.parse(sessionConfig({ mcp }, [], [])).mcp
    expect(first.plugin_secrets_secrets.timeout).toBe(720_000)
    expect(first.plugin_huly_huly).not.toHaveProperty('timeout')
    const second = JSON.parse(sessionConfig({ mcp }, [], [], [], undefined, [], '/marks')).mcp.servers
    expect(second.plugin_secrets_secrets.timeout).toEqual({ execution: 720_000 })
    expect(second.plugin_huly_huly).not.toHaveProperty('timeout')
  })

  it("leaves the servers alone without packages and hands the plugins' skills folders", () => {
    const config = JSON.parse(sessionConfig({}, ['local-db'], ['/packages/huly/skills']))
    expect(config.mcp).toBeUndefined()
    expect(config.skills).toEqual({ paths: ['/packages/huly/skills'] })
    expect(config.plugin).toHaveLength(2)
  })

  it('names the rules files without masks, which OpenCode does not read itself (BTN-2185)', () => {
    expect(JSON.parse(sessionConfig({}, [], [], [], undefined, ['/home/john/.claude/rules/a.md'])).instructions).toEqual(['/home/john/.claude/rules/a.md'])
    expect(JSON.parse(sessionConfig({}, [], []))).not.toHaveProperty('instructions')
  })

  it("loads the plugin packages' OpenCode plugins", () => {
    const config = JSON.parse(sessionConfig({}, [], [], ['file:///packages/agent-bridge/opencode/agent-bridge.mjs']))
    expect(config.plugin[0]).toBe('file:///packages/agent-bridge/opencode/agent-bridge.mjs')
    expect(config.plugin).toHaveLength(3)
  })

  it('loads the built-in permission overlay last, with exactly the active Protection rules', () => {
    const config = JSON.parse(sessionConfig({ mcp: [server] }, [], []))
    const [file, rules] = config.plugin.at(-1)
    expect(file).toMatch(/\/opencode\/protection-plugin\.(ts|js)$/)
    expect(rules.bash).toContain('git push --force*')
    expect(rules.tools).toContain('plugin_huly_huly_delete_issue')

    const protection = { ...DEFAULT_PROTECTION, disabled: [...PROTECTION_GROUPS], opencode: ['echo BLOCK_*'] }
    const custom = JSON.parse(sessionConfig({ protection }, [], []))
    expect(custom.plugin.at(-1)[1]).toEqual({ bash: ['echo BLOCK_*'], tools: [] })
    const off = JSON.parse(sessionConfig({ protection: { ...protection, opencode: [] } }, [], []))
    expect(off.plugin).toEqual([expect.stringMatching(/\/opencode\/user-env-plugin\.(ts|js)$/)])
    const packagesOnly = JSON.parse(sessionConfig({ protection: { ...protection, opencode: [] } }, [], [], ['file:///packages/agent-bridge.mjs']))
    expect(packagesOnly.plugin).toEqual(['file:///packages/agent-bridge.mjs', off.plugin[0]])
  })

  it("sets the session's window over the model's limit, and leaves the model's own without one", () => {
    const window = { model: 'openrouter/minimax/minimax-m3.1-flash', window: 250_000, output: 64_000 }
    const config = JSON.parse(sessionConfig({}, [], [], [], window))
    expect(config.provider.openrouter.models['minimax/minimax-m3.1-flash'].limit).toEqual({ context: 250_000, input: 250_000, output: 64_000 })
    expect(config.compaction).toEqual({ reserved: 32_000 })
    expect(config.permission.external_directory).toBe('allow')
    const own = JSON.parse(sessionConfig({}, [], []))
    expect(own.provider).toBeUndefined()
    expect(own.compaction).toBeUndefined()
  })
})

describe('pluginFiles', () => {
  it("takes the scripts of a package's opencode folder as file URLs, and nothing of a package without one", () => {
    const root = mkdtempSync(join(tmpdir(), 'ek-opencode-'))
    try {
      const bridge = join(root, 'agent-bridge')
      mkdirSync(join(bridge, 'opencode'), { recursive: true })
      for (const file of ['agent-bridge.mjs', 'notes.md', 'old.js']) writeFileSync(join(bridge, 'opencode', file), '')
      mkdirSync(join(root, 'huly'))
      const plugin = (dir: string, name: string) => ({ dir, name, marketplace: `ek-${name}`, marketplaceFile: '', servers: [] })
      expect(pluginFiles({ plugins: [plugin(bridge, 'agent-bridge'), plugin(join(root, 'huly'), 'huly')] })).toEqual([
        pathToFileURL(join(bridge, 'opencode', 'agent-bridge.mjs')).href,
        pathToFileURL(join(bridge, 'opencode', 'old.js')).href,
      ])
      expect(pluginFiles({})).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('a turn of its own', () => {
  const event = (value: Record<string, unknown>) => JSON.stringify({ timestamp: 1, sessionID: 'ses_abc', ...value })

  const finish = (tokens: Record<string, unknown>, cost: number) => event({ type: 'step_finish', part: { type: 'step-finish', reason: 'stop', tokens, cost } })

  it('runs with no external plugin, the prompt on stdin and the model when one is asked for', () => {
    expect(writeArgs(null)).toEqual(['run', '--pure', '--format', 'json', '--title', 'Even Keel'])
    expect(writeArgs('openai/gpt-6.1-sol')).toEqual(['run', '--pure', '--format', 'json', '--title', 'Even Keel', '-m', 'openai/gpt-6.1-sol'])
  })

  it("only reads: every other tool is denied, and the project's own servers are off", () => {
    const config = JSON.parse(writeConfig(['local-db']))
    for (const tool of ['edit', 'bash', 'webfetch', 'websearch', 'task', 'todowrite', 'skill', 'external_directory']) expect(config.permission[tool]).toBe('deny')
    expect(config.mcp).toEqual({ 'local-db': { enabled: false } })
    expect(config.experimental).toEqual({ continue_loop_on_deny: true })
  })

  it('on OpenCode 2 has no --pure and a server of its own; policies keep external plugins and every MCP server off', () => {
    expect(writeArgs('openai/gpt-6.1-sol', 2)).toEqual(['run', '--standalone', '--format', 'json', '--title', 'Even Keel', '-m', 'openai/gpt-6.1-sol'])
    const config = JSON.parse(writeConfig(['local-db'], 2))
    expect(config.policies).toEqual([
      { action: 'plugin.use', resource: '*', effect: 'deny' },
      { action: 'mcp.use', resource: '*', effect: 'deny' },
    ])
    expect(config).not.toHaveProperty('mcp')
    expect(JSON.parse(writeConfig(['local-db']))).not.toHaveProperty('policies')
  })

  it('allows OpenCode 2 only the reading tools, whatever others it has or brings', () => {
    const config = JSON.parse(writeConfig(['local-db'], 2))
    expect(Object.entries(config.permission)).toEqual([
      ['*', 'deny'],
      ['read', { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' }],
      ['glob', 'allow'],
      ['grep', 'allow'],
    ])
    expect(config).not.toHaveProperty('experimental')
  })

  it("answers with the last step's text and every step's tokens and cost", () => {
    const stdout = [
      event({ type: 'step_start' }),
      event({ type: 'text', part: { type: 'text', text: 'Let me look.' } }),
      event({ type: 'tool_use', part: { type: 'tool', tool: 'read' } }),
      event({ type: 'step_finish', part: { type: 'step-finish', reason: 'tool-calls', tokens: { input: 100, output: 10, reasoning: 5, cache: { read: 1000, write: 50 } }, cost: 0.01 } }),
      event({ type: 'step_start' }),
      event({ type: 'text', part: { type: 'text', text: '## Changes\n' } }),
      event({ type: 'text', part: { type: 'text', text: '- one\n' } }),
      finish({ input: 20, output: 30, reasoning: 0, cache: { read: 1200, write: 0 } }, 0.02),
    ].join('\n')
    const answer = parseWriteAnswer(stdout, 'opencode/big-pickle', 1500)
    expect(answer.text).toBe('## Changes\n\n- one')
    const { cost, ...spend } = answer.spend
    expect(spend).toEqual({ model: 'opencode/big-pickle', tokens: { input: 120, output: 45, cacheRead: 2200, cacheWrite: 50 }, durationMs: 1500 })
    expect(cost).toBeCloseTo(0.03)
  })

  it("throws with the provider's words on an error, and when the turn said nothing", () => {
    const failed = event({ type: 'error', error: { name: 'APIError', data: { message: 'Rate limit exceeded' } } })
    expect(() => parseWriteAnswer(failed, null, 0)).toThrow('Rate limit exceeded')
    expect(() => parseWriteAnswer(finish({ input: 1 }, 0), null, 0)).toThrow('the turn ended with no message')
  })
})

describe('the output of opencode run', () => {
  const event = (value: Record<string, unknown>) => JSON.stringify({ timestamp: 1, sessionID: 'ses_abc', ...value })

  it.each([{ type: 'step_finish', part: { reason: 'stop' } }, { type: 'error' }])('ignores stderr after $type', (last) => {
    expect(turnEnded(`${event(last)}\nERROR cleanup\n`)).toBe(true)
    expect(turnEnded(`${event(last)}\n${event({ type: 'tool_use' })}\nERROR retrying`)).toBe(false)
    expect(turnEnded(`${event({ type: 'step_finish', part: { reason: 'tool-calls' } })}\nERROR cleanup`)).toBe(false)
    expect(turnEnded('ERROR cleanup')).toBe(false)
  })

  it('names the session from its first event', () => {
    expect(sessionOf(`not json\n${event({ type: 'step_start' })}\n`)).toBe('ses_abc')
    expect(sessionOf('')).toBeUndefined()
  })

  it('ends the turn on a step that did not stop for a tool, or on an error', () => {
    expect(turnEnded(`${event({ type: 'step_finish', part: { reason: 'tool-calls' } })}\n`)).toBe(false)
    expect(turnEnded(`${event({ type: 'step_finish', part: { reason: 'stop' } })}\n`)).toBe(true)
    expect(turnEnded(`${event({ type: 'error', error: { name: 'APIError' } })}\n`)).toBe(true)
    expect(turnEnded(`${event({ type: 'tool_use' })}\n`)).toBe(false)
  })

  it("gives the error that ended the session's turn, with its time", () => {
    const error = { name: 'UnknownError', data: { message: 'Unexpected server error. Check server logs for details.' } }
    const failed = `${event({ type: 'step_start' })}\n${event({ type: 'error', timestamp: 1792776798957, error })}\n`
    expect(turnError(failed, 'ses_abc')).toEqual({ at: 1792776798957, error })
    expect(turnError(`${failed}ERROR cleanup\n`, 'ses_abc')).toEqual({ at: 1792776798957, error })
    expect(turnError(failed, 'ses_other')).toBeUndefined()
    expect(turnError(`${event({ type: 'step_finish', part: { reason: 'stop' } })}\n`, 'ses_abc')).toBeUndefined()
    expect(turnError('', 'ses_abc')).toBeUndefined()
  })
})

describe('opencode models', () => {
  it('lists the models one per line as `-m` takes them', () => {
    const stdout = 'opencode/big-pickle\r\nopencode/deepseek-v4.1-flash-free\n\nsome warning line\n'
    expect(parseModels(stdout)).toEqual(['opencode/big-pickle', 'opencode/deepseek-v4.1-flash-free'])
  })
})

describe('a hung turn', () => {
  const busy: AgentEntry = { sessionId: 'ses_abc', kind: 'opencode', cwd: '/repo', startedAt: 0, pid: 42, status: 'busy', state: 'working' }
  const now = Date.parse('2026-10-22T12:00:00Z')

  it('keeps a turn busy while it wrote something within the threshold', () => {
    expect(hungEntry(busy, now - TURN_HANG_MS + 1, now)).toEqual({ ...busy, silentSince: now - TURN_HANG_MS + 1 })
  })

  it('takes a live turn silent past the threshold for hung: idle, with its process kept to be stopped', () => {
    expect(hungEntry(busy, now - TURN_HANG_MS, now)).toEqual({ ...busy, status: 'idle', silentSince: now - TURN_HANG_MS, hungSince: now - TURN_HANG_MS })
  })

  it('leaves a session alone that has no live turn', () => {
    const resting: AgentEntry = { sessionId: 'ses_abc', kind: 'opencode', cwd: '/repo', startedAt: 0, status: 'idle', state: 'working', resting: true }
    expect(hungEntry(resting, 0, now)).toEqual(resting)
  })
})

describe('resolveOpenCodeBinary', () => {
  const machine = (platform: NodeJS.Platform, ...files: string[]) => ({ platform, arch: 'x64', home: '/home/john', runnable: (path: string) => files.includes(path) })

  it('takes the native opencode.exe of the global npm package on Windows', () => {
    const native = 'C:\\Users\\john\\AppData\\Roaming\\npm\\node_modules\\opencode-ai\\node_modules\\opencode-windows-x64\\bin\\opencode.exe'
    expect(resolveOpenCodeBinary({ APPDATA: 'C:\\Users\\john\\AppData\\Roaming' }, undefined, machine('win32', native))).toBe(native)
  })

  it('takes the postinstall\'s binary on Linux, else the platform package\'s behind the placeholder', () => {
    const modules = '/home/john/.nvm/versions/node/v24.1.0/lib/node_modules/opencode-ai'
    const env = { PATH: '/home/john/.nvm/versions/node/v24.1.0/bin' }
    const placed = `${modules}/bin/opencode.exe`
    const baseline = `${modules}/node_modules/opencode-linux-x64-baseline/bin/opencode`
    expect(resolveOpenCodeBinary(env, undefined, machine('linux', placed, baseline))).toBe(placed)
    expect(resolveOpenCodeBinary(env, undefined, machine('linux', baseline))).toBe(baseline)
    expect(resolveOpenCodeBinary(env, undefined, machine('linux'))).toBe('opencode')
  })

  it('takes OpenCode 2 of `@opencode/cli`, before an opencode-ai left beside it', () => {
    const modules = '/usr/local/lib/node_modules'
    const env = { PATH: '/usr/local/bin' }
    const inside = `${modules}/@opencode/cli/node_modules/@opencode/cli-linux-x64/bin/opencode`
    const hoisted = `${modules}/@opencode/cli-linux-x64/bin/opencode`
    const old = `${modules}/opencode-ai/bin/opencode.exe`
    expect(resolveOpenCodeBinary(env, undefined, machine('linux', old, hoisted, inside))).toBe(inside)
    expect(resolveOpenCodeBinary(env, undefined, machine('linux', old, hoisted))).toBe(hoisted)
    expect(resolveOpenCodeBinary(env, undefined, machine('linux', old))).toBe(old)
  })
})
