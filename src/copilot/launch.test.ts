import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { CopilotCli } from './cli.js'

const cliOutput = vi.hoisted(() => ({ text: '', args: [] as string[], env: {} as NodeJS.ProcessEnv }))

vi.mock('node:child_process', async (original) => ({
  ...await original<typeof import('node:child_process')>(),
  spawn: (_bin: string, args: string[], options: { stdio: [string, number, number]; env: NodeJS.ProcessEnv }) => {
    cliOutput.args = args
    cliOutput.env = options.env
    writeSync(options.stdio[1], cliOutput.text)
    const stdin = Object.assign(new EventEmitter(), { end: () => {} })
    const child = Object.assign(new EventEmitter(), { pid: 2147483647, stdin, unref: () => {} })
    queueMicrotask(() => child.emit('exit', 1))
    return child
  },
}))

describe('Copilot launch without a transcript', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  async function launch(output: string) {
    cliOutput.text = output
    dir = mkdtempSync(join(tmpdir(), 'copilot-launch-'))
    const registry = new TurnRegistry(dir)
    const cli = new CopilotCli(() => 'copilot', 1000, () => ({}), registry)
    const home = { key: 'copilot', dir, global: false, agent: 'copilot' }
    const result = cli.launch(home, { name: 'DEMO-1', cwd: dir, model: 'missing-model', prompt: 'DEMO-1' })
    return { result, registry, home }
  }

  it('reports the model fix when the CLI exits before writing any events', async () => {
    const { result, registry, home } = await launch('Error: Model "missing-model" from --model flag is not available.\n')
    await expect(result).rejects.toMatchObject({
      notice: { code: 'copilot.modelUnavailable', params: { model: 'missing-model' } },
    })
    expect(await registry.list(home.key)).toEqual([])
  })

  it('reports the sign-in fix when the CLI exits unauthenticated', async () => {
    const { result } = await launch('Copilot can be authenticated with GitHub using an OAuth Token or a Fine-Grained Personal Access Token.\n\nTo authenticate, you can use any of the following methods:\n  • Run \'gh auth login\' to authenticate with the GitHub CLI\n')
    await expect(result).rejects.toMatchObject({ notice: { code: 'copilot.notSignedIn' } })
  })

  it("trusts the session's folder in the account folder before the CLI starts", async () => {
    const { result } = await launch('Error: Model "missing-model" from --model flag is not available.\n')
    await expect(result).rejects.toBeDefined()
    expect(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))).toEqual({ trustedFolders: [dir] })
  })

  it('fails the launch without starting the CLI when config.json cannot be read', async () => {
    dir = mkdtempSync(join(tmpdir(), 'copilot-launch-'))
    writeFileSync(join(dir, 'config.json'), '{ broken')
    const cli = new CopilotCli(() => 'copilot', 1000, () => ({}), new TurnRegistry(dir))
    const result = cli.launch({ key: 'copilot', dir, global: false, agent: 'copilot' }, { name: 'DEMO-1', cwd: dir, model: null, prompt: 'DEMO-1' })
    await expect(result).rejects.toMatchObject({ notice: { code: 'copilot.startFailed', detail: expect.stringMatching(/trustedFolders/) } })
  })

  it('adds no folder of Even Keel’s own, such as the attachments’ store: a session reads copies in its folder (BTN-1538)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'copilot-launch-'))
    const cli = new CopilotCli(() => 'copilot', 1000, () => ({}), new TurnRegistry(dir))
    cliOutput.text = 'Error: Model "missing-model" from --model flag is not available.\n'
    await expect(cli.launch({ key: 'copilot', dir, global: false, agent: 'copilot' }, { name: 'DEMO-1', cwd: dir, model: null, prompt: 'DEMO-1' })).rejects.toBeDefined()
    expect(cliOutput.args).not.toContain('--add-dir')
  })

  it("points the CLI at the user's rules files (BTN-2185)", async () => {
    dir = mkdtempSync(join(tmpdir(), 'copilot-launch-'))
    writeFileSync(join(dir, 'a.md'), 'Text.\n')
    const cli = new CopilotCli(() => 'copilot', 1000, () => ({}), new TurnRegistry(dir))
    cliOutput.text = 'Error: Model "missing-model" from --model flag is not available.\n'
    const start = { name: 'DEMO-1', cwd: dir, model: null, prompt: 'DEMO-1', ruleFiles: { user: dir, switches: {} }, env: { EVEN_KEEL_RULES_DIR: dir } }
    await expect(cli.launch({ key: 'copilot', dir: join(dir, 'home'), global: false, agent: 'copilot' }, start)).rejects.toBeDefined()
    expect(cliOutput.env.EVEN_KEEL_RULES_DIR).toBe(dir)
    const copies = cliOutput.env.COPILOT_CUSTOM_INSTRUCTIONS_DIRS!
    expect(readFileSync(join(copies, '.claude', 'rules', 'a.md'), 'utf8')).toBe('Text.\n')
    // The CLI tells the model to `view` the copies, which it refuses outside the session's folders (BTN-2855).
    expect(cliOutput.args.join('\n')).toContain(`--add-dir\n${copies}\n`)
  })
})
