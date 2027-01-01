import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PROTECTION } from '../../sessions/protection.js'
import { sessionConfig } from '../cli.js'
import { openCodeEnv, USER_XDG } from '../home.js'
import ownRules from './own-rules/index.js'
import protection from './protection/index.js'
import userEnv from './user-env/index.js'

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function markPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'load-mark-'))
  roots.push(root)
  return join(root, 'mark')
}

interface Request {
  action: string
  resources?: string[]
  metadata?: Record<string, unknown>
}

/** Protection set up with a session's real rules; a request comes with what the project's own rules made of it. */
async function setUp(options: Partial<{ bash: string[]; tools: string[]; loaded: string }> = {}) {
  const [, rules] = JSON.parse(sessionConfig({ protection: DEFAULT_PROTECTION, mcp: [{ name: 'huly', plugin: 'huly', url: 'http://127.0.0.1:4748/mcp/huly' }] }, [], [])).plugin.at(-1)
  let evaluate: ((event: Request & { resources: string[]; effect: string; message?: string }) => void) | undefined
  await protection.setup({
    options: { ...rules, ...options },
    permission: { hook: async (_name, run) => void (evaluate = run) },
    tool: { hook: async () => {} },
  })
  return (request: Request, effect = 'allow') => {
    const event = { resources: ['*'], ...request, effect }
    evaluate!(event)
    return event as typeof event & { message?: string }
  }
}

/** A failed call as 2.6.7 gives it to `execute.after`: the model is shown the message of the error inside. */
async function failed(refused: { _tag: string; permission: string; resources: string[]; reason?: string }) {
  let after: ((event: { status: 'error'; error: { message: string; error: typeof refused } }) => void) | undefined
  await protection.setup({
    options: { bash: ['git reset --hard*'], tools: ['huly_delete_issue'] },
    permission: { hook: async () => {} },
    tool: { hook: async (_name, run) => void (after = run as typeof after) },
  })
  const event = { status: 'error' as const, error: { message: refused.reason ?? `Permission denied: ${refused.permission}`, error: refused } }
  after!(event)
  return event.error
}

describe('Protection under OpenCode 2', () => {
  it("refuses a command of its rules that the project's own rules allowed", async () => {
    const ask = await setUp()
    for (const command of ['git push --force origin probe', 'git push origin probe --force', 'rm -rf ..', 'rm -rf /home']) {
      expect(ask({ action: 'shell', resources: [command] }), command).toMatchObject({ effect: 'deny', message: expect.stringContaining(command) })
    }
  })

  it('refuses a call when any of its subcommands is refused', async () => {
    const ask = await setUp()
    expect(ask({ action: 'shell', resources: ['cd repo', 'git push --mirror origin'] })).toMatchObject({ effect: 'deny', message: expect.stringMatching(/: git push --mirror origin\n/) })
  })

  it('refuses a command OpenCode could not take apart, while it has command rules', async () => {
    const request = { action: 'shell', resources: ['eval "$X"'], metadata: { reason: 'dynamic execution' } }
    expect((await setUp())(request)).toMatchObject({ effect: 'deny', message: expect.stringContaining('dynamic execution') })
    expect((await setUp({ bash: [] }))(request).effect).toBe('allow')
  })

  it('refuses the tools of its rules', async () => {
    const ask = await setUp()
    expect(ask({ action: 'plugin_huly_huly_delete_issue' })).toMatchObject({ effect: 'deny', message: expect.stringContaining('plugin_huly_huly_delete_issue') })
    expect(ask({ action: 'plugin_huly_huly_update_issue' }).effect).toBe('allow')
  })

  it('leaves every other request as the rules before it decided', async () => {
    const ask = await setUp()
    for (const effect of ['allow', 'ask', 'deny']) {
      const event = ask({ action: 'shell', resources: ['git push origin probe'] }, effect)
      expect(event.effect).toBe(effect)
      expect(event.message).toBeUndefined()
    }
    expect(ask({ action: 'edit', resources: ['rm -rf ..'] }).effect).toBe('allow')
  })

  it("gives the model the reason of a refusal by the config's deny, which the hook of the rules never sees", async () => {
    for (const [permission, resources, named] of [
      ['shell', ['cd repo', 'git reset --hard HEAD~1'], 'git reset --hard HEAD~1'],
      ['huly_delete_issue', ['*'], 'huly_delete_issue'],
    ] as const) {
      const error = await failed({ _tag: 'Permission.BlockedError', permission, resources: [...resources] })
      expect(error.message, permission).toContain('Protection of this project refuses')
      expect(error.message, permission).toContain(named)
      expect(error.error.reason, permission).toBe(error.message)
    }
  })

  it("leaves a refusal that is not Protection's, or already has its reason, as it was", async () => {
    for (const refused of [
      { _tag: 'Permission.BlockedError', permission: 'shell', resources: ['git push origin probe'] },
      { _tag: 'Permission.BlockedError', permission: 'edit', resources: ['git reset --hard'] },
      { _tag: 'Permission.BlockedError', permission: 'shell', resources: ['git reset --hard'], reason: 'Managed policy.' },
      { _tag: 'Permission.CorrectedError', permission: 'shell', resources: ['git reset --hard'] },
    ]) {
      const { reason } = refused
      const error = await failed({ ...refused })
      expect(error.message, JSON.stringify(refused)).toBe(reason ?? `Permission denied: ${refused.permission}`)
      expect(error.error.reason).toBe(reason)
    }
  })

  it("reads a pattern as OpenCode does: a trailing ' *' also without an argument, a dot as a dot, over lines", async () => {
    const ask = await setUp({ bash: ['deploy *', 'a.sh', 'say?'], tools: [] })
    const effect = (command: string) => ask({ action: 'shell', resources: [command] }).effect
    expect(['deploy', 'deploy now', 'deploy a\nb', 'a.sh', 'says'].map(effect)).toEqual(Array(5).fill('deny'))
    expect(['deployment', 'predeploy now', 'axsh', 'say'].map(effect)).toEqual(Array(4).fill('allow'))
  })
})

it("gives a command's environment the user's XDG folders back under OpenCode 2", async () => {
  const opencode = openCodeEnv({ PATH: '/bin', XDG_CONFIG_HOME: '/home/john/.xdg', XDG_DATA_HOME: undefined }, '/accounts/zen')
  for (const [name, value] of Object.entries(opencode)) vi.stubEnv(name, value)
  let before: ((event: { env: Record<string, string | undefined> }) => void) | undefined
  await userEnv.setup({ shell: { hook: async (_name, run) => void (before = run) } })
  const env = { ...opencode }
  before!({ env })
  expect(env.XDG_CONFIG_HOME).toBe('/home/john/.xdg')
  expect(env.XDG_DATA_HOME).toBeUndefined()
  expect(env[USER_XDG]).toBeUndefined()
  expect(env.PATH).toBe('/bin')
})

/** A request's system prompt as OpenCode 2.6.7 gives it to a hook: the instructions part keeps each source's text. */
function request(files: [path: string, content: string][]) {
  const rules = files.map(([path, content]) => `Instructions from: ${path}\n${content}`).join('\n\n')
  const sources = [{ key: 'core/skill-guidance', text: 'Skills: none.' }, { key: 'core/instructions', text: rules }, { key: 'core/date', text: "Today's date: today" }]
  return [
    { type: 'text', text: 'You are an agent.' },
    { type: 'text', text: sources.map((source) => source.text).join('\n\n'), metadata: { experimental: { instructions: sources } } },
  ]
}

async function hooks(above: string[]) {
  const registered = new Map<string, (event: { system: ReturnType<typeof request> }) => void>()
  await ownRules.setup({ options: { above }, session: { hook: async (name, run) => void registered.set(name, run) } })
  return registered
}

describe('the rules above the worktree under OpenCode 2', () => {
  const root = join(tmpdir(), 'demo')
  const worktree = join(root, '.claude', 'worktrees', 'demo-1')
  const own: [string, string][] = [[join(worktree, 'AGENTS.md'), 'Own rules.\n\nWith "Instructions from: here".\n']]
  const above: [string, string][] = [[join(root, 'AGENTS.md'), 'Main rules.\n'], [join(root, 'CLAUDE.md'), 'Main rules of Claude.\n']]
  const configured: [string, string][] = [[join(tmpdir(), 'rules', 'style.md'), 'Style.\n']]

  it('are cut from every request that carries them, the rest of the prompt left as it was', async () => {
    const registered = await hooks(above.map(([path]) => path))
    expect([...registered.keys()]).toEqual(['context', 'compaction', 'generate'])
    for (const run of registered.values()) {
      const system = request([...own, ...above, ...configured])
      run({ system })
      expect(system.map((part) => part.text)).toEqual(request([...own, ...configured]).map((part) => part.text))
    }
  })

  it('leave a request without any of them as it was', async () => {
    const run = (await hooks(above.map(([path]) => path))).get('context')!
    for (const system of [request([...own, ...configured]), [{ type: 'text', text: 'Title the session.' }] as ReturnType<typeof request>]) {
      const before = system.map((part) => part.text)
      run({ system })
      expect(system.map((part) => part.text)).toEqual(before)
    }
  })
})

describe('the load mark', () => {
  it('is left by the rules plugin once its hooks are registered', async () => {
    const loaded = markPath()
    const seen: boolean[] = []
    await ownRules.setup({ options: { above: [], loaded }, session: { hook: async () => void seen.push(existsSync(loaded)) } })
    expect(seen).toEqual([false, false, false])
    expect(existsSync(loaded)).toBe(true)
  })

  it('is left by both plugins once their hook is registered', async () => {
    const marks = [markPath(), markPath()]
    const seen: boolean[] = []
    await userEnv.setup({ options: { loaded: marks[0] }, shell: { hook: async () => void seen.push(existsSync(marks[0]!)) } })
    const registered = async () => void seen.push(existsSync(marks[1]!))
    await protection.setup({ options: { bash: [], tools: [], loaded: marks[1] }, permission: { hook: registered }, tool: { hook: registered } })
    expect(seen).toEqual([false, false, false])
    expect(marks.map((mark) => existsSync(mark))).toEqual([true, true])
  })

  it('is not left when the hook could not be registered', async () => {
    const loaded = markPath()
    const refused = () => Promise.reject(new Error('no such hook'))
    await expect(protection.setup({ options: { bash: [], tools: [], loaded }, permission: { hook: refused }, tool: { hook: async () => {} } })).rejects.toThrow('no such hook')
    await expect(protection.setup({ options: { bash: [], tools: [], loaded }, permission: { hook: async () => {} }, tool: { hook: refused } })).rejects.toThrow('no such hook')
    expect(existsSync(loaded)).toBe(false)
  })

  it('breaks nothing when its folder is gone', async () => {
    await expect(userEnv.setup({ options: { loaded: join(markPath(), 'gone') }, shell: { hook: async () => {} } })).resolves.toBeUndefined()
  })
})
