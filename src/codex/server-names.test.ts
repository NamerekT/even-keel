import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { appServer } from './appserver.js'
import { CodexCli } from './cli.js'
import type { CodexPlugins } from './plugins.js'
import { TurnRegistry } from './turns.js'

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'codex-names-'))
  // Node runs this stand-in for the "exec" subcommand with the adapter's actual arguments.
  writeFileSync(join(cwd, 'exec'), `
    require('node:fs').writeFileSync('received.json', JSON.stringify(process.argv.slice(2)))
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'thread-1' }))
  `)
})
afterEach(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }))

const server = (name: string, plugin: string | null = null) => ({ name, plugin, url: `http://127.0.0.1:4748/mcp/p/${name}@a/${name}` })
const answering = (...names: string[]) =>
  vi.fn<typeof appServer>(async () => [{ config: { mcp_servers: Object.fromEntries(names.map((name) => [name, { command: 'x' }])) }, origins: {} }])
const cliWith = (call: typeof appServer) => new CodexCli(() => process.execPath, 1000, () => process.env, new TurnRegistry(cwd), {} as CodexPlugins, false, call)
const home = () => ({ key: 'example', dir: cwd, agent: 'codex' as const, global: false })
const received = (): string[] => JSON.parse(readFileSync(join(cwd, 'received.json'), 'utf8'))

it("asks Codex for the folder's servers and moves a package server off a taken name, on a resumed turn too (BTN-2767)", async () => {
  const call = answering('linear')
  const cli = cliWith(call)
  const start = { name: 'ABC-1', cwd, model: null, prompt: 'Example', mcp: [server('linear')] }
  const id = await cli.launch(home(), start)
  expect(call.mock.calls[0]?.slice(2)).toEqual([cwd, process.env, [['config/read', { cwd }]]])
  const names = () => received().filter((arg) => arg.startsWith('mcp_servers.')).map((arg) => arg.split('=')[0])
  expect(names()).toEqual(['mcp_servers.linear_even_keel.url', 'mcp_servers.linear.enabled'])

  await cli.resume(home(), id, start)
  expect(names()).toEqual(['mcp_servers.linear_even_keel.url', 'mcp_servers.linear.enabled'])
})

it("stops a launch with the entry and its file when a plugin's server name is taken", async () => {
  const start = { name: 'ABC-1', cwd, model: null, prompt: 'Example', mcp: [server('tasks', 'tasks')] }
  await expect(cliWith(answering('plugin_tasks_tasks')).launch(home(), start)).rejects.toMatchObject({
    notice: { code: 'codex.serverTaken', params: { task: 'ABC-1', server: 'plugin_tasks_tasks', file: 'config.toml' } },
  })
})

it('launches under its own names when the configuration cannot be read, and asks nothing for a session without servers', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const failing = vi.fn<typeof appServer>(async () => { throw new Error('codex app-server exited with 1') })
  await cliWith(failing).launch(home(), { name: 'ABC-1', cwd, model: null, prompt: 'Example', mcp: [server('linear')] })
  expect(received()).toContain(`mcp_servers.linear.url="${server('linear').url}"`)

  const unasked = answering()
  await cliWith(unasked).launch(home(), { name: 'ABC-1', cwd, model: null, prompt: 'Example' })
  expect(unasked).not.toHaveBeenCalled()
  vi.restoreAllMocks()
})
