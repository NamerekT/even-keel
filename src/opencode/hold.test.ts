import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { NoticeError } from '../notice/notice.js'
import { OpenCodeCli } from './cli.js'

const roots: string[] = []
const pids: number[] = []

afterEach(() => {
  for (const pid of pids.splice(0)) try { process.kill(pid) } catch { /* already gone */ }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 })
})

/** Node runs this stand-in for the "run" subcommand: it answers at once and lives on as a turn at work does. */
function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'opencode-hold-'))
  roots.push(cwd)
  writeFileSync(join(cwd, 'run'), `
    require('node:fs').readFileSync(0, 'utf8')
    console.log(JSON.stringify({ type: 'step_start', sessionID: 'ses_1' }))
    setTimeout(() => {}, 60_000)
  `)
  const registry = new TurnRegistry(cwd)
  const cli = new OpenCodeCli(() => process.execPath, 1000, () => process.env, registry, undefined, { of: async () => 1, now: () => 1 })
  const home = { key: 'example', dir: cwd, agent: 'opencode' as const, global: false }
  const start = { name: 'ABC-1', cwd, model: 'example/model', prompt: 'go on' }
  return { cli, home, start, registry }
}

const refused = (promise: Promise<unknown>) =>
  promise.then(() => undefined, (error: unknown) => (error as NoticeError).notice.code)

it('takes no new turn while held, and takes one again once let go', async () => {
  const { cli, home, start, registry } = setup()
  const release = cli.hold()
  expect(await refused(cli.launch(home, start))).toBe('agent.opencodeMoving')
  expect(await refused(cli.resume(home, 'ses_1', start))).toBe('agent.opencodeMoving')
  expect(() => cli.login(home, 'chatgpt')).toThrow(NoticeError)
  expect(await cli.models(home)).toEqual([])
  release()
  const id = await cli.launch(home, start)
  pids.push((await registry.get(id))!.pid)
}, 40_000)

it('is busy while a turn runs, and not once its process is gone', async () => {
  const { cli, home, start, registry } = setup()
  expect(await cli.busy()).toBe(false)
  const launching = cli.launch(home, start)
  expect(await cli.busy()).toBe(true)
  const id = await launching
  const { pid } = (await registry.get(id))!
  pids.push(pid)
  expect(await cli.busy()).toBe(true)
  await cli.stop(id)
  expect(await cli.busy()).toBe(false)
}, 40_000)
