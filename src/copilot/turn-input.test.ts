import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { CopilotCli, withInstructions } from './cli.js'

const standIn = vi.hoisted(() => ({ script: '' }))

// Node runs the stand-in with the adapter's actual arguments and stdio: its first flag, -C, is one of Node's own.
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  return { ...real, spawn: (_bin: string, args: string[], options: object) => real.spawn(process.execPath, [standIn.script, ...args], options) }
})

it('delivers prompts longer than a Windows command line on stdin at launch and resume', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'copilot-input-'))
  try {
    standIn.script = join(cwd, 'copilot.js')
    writeFileSync(standIn.script, `
      const fs = require('node:fs')
      const args = process.argv.slice(2)
      const prompt = fs.readFileSync(0, 'utf8')
      fs.writeFileSync('received.json', JSON.stringify({ args, prompt, mark: process.env.EVEN_KEEL_TASK ?? null, instructions: process.env.COPILOT_CUSTOM_INSTRUCTIONS_DIRS ?? null }))
      const id = args.find((arg) => arg.startsWith('--resume='))?.slice(9) ?? args[args.indexOf('--session-id') + 1]
      console.log(JSON.stringify({ type: 'result', sessionId: id }))
    `)
    const cli = new CopilotCli(() => 'copilot', 1000, () => process.env, new TurnRegistry(cwd))
    const home = { key: 'example', dir: cwd, agent: 'copilot' as const, global: false }
    const start = { name: 'ABC-1', cwd, model: null, prompt: '- "café"\n'.repeat(5000), mark: 'project-1/ABC-1', plugins: [{ dir: join(cwd, 'bridge'), servers: [] }] }
    mkdirSync(join(cwd, 'bridge', 'copilot'), { recursive: true })
    const received = () => JSON.parse(readFileSync(join(cwd, 'received.json'), 'utf8'))
    const id = await cli.launch(home, start)
    expect(received()).toMatchObject({ prompt: start.prompt, mark: 'project-1/ABC-1', instructions: join(cwd, 'bridge', 'copilot') })
    expect(received().args).toEqual(expect.arrayContaining(['--session-id', id, '--name', 'ABC-1']))

    const reply = `- "Q" → yes\n${start.prompt}`
    expect(await cli.resume(home, id, { ...start, prompt: reply })).toBe(id)
    expect(received()).toMatchObject({ prompt: reply, mark: 'project-1/ABC-1', instructions: join(cwd, 'bridge', 'copilot') })
    expect(received().args).toContain(`--resume=${id}`)
    expect(received().args.some((arg: string) => arg.startsWith('--prompt') || arg === '-p')).toBe(false)
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
})

it("adds the instruction folders of the plugin packages to the user's own, and leaves the rest of the environment (EKR-229)", () => {
  const root = mkdtempSync(join(tmpdir(), 'copilot-instructions-'))
  try {
    const bridge = { dir: join(root, 'bridge'), servers: [] }
    const other = { dir: join(root, 'other'), servers: [] }
    mkdirSync(join(bridge.dir, 'copilot'), { recursive: true })
    mkdirSync(other.dir)
    expect(withInstructions({ A: '1' }, [other, bridge])).toEqual({ A: '1', COPILOT_CUSTOM_INSTRUCTIONS_DIRS: join(bridge.dir, 'copilot') })
    expect(withInstructions({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: '/own' }, [bridge])).toEqual({ COPILOT_CUSTOM_INSTRUCTIONS_DIRS: `/own,${join(bridge.dir, 'copilot')}` })
    expect(withInstructions({ A: '1' }, [other])).toEqual({ A: '1' })
    expect(withInstructions({ A: '1' }, undefined)).toEqual({ A: '1' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it("ships the agent-bridge package's word on its hooks where the CLI looks for it, for every file (EKR-229)", () => {
  const text = readFileSync(new URL('../../plugins/agent-bridge/copilot/.github/instructions/even-keel.instructions.md', import.meta.url), 'utf8')
  expect(text).toMatch(/^---\r?\napplyTo: "\*\*"\r?\n---\r?\n/)
  // The heads the CLI puts over a hook's context (1.0.129).
  expect(text).toContain('Additional guidance from postToolUse hooks:')
  expect(text).toContain('Additional context from preToolUse hook:')
})
