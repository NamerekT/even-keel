import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { AgentOptions } from '../agent/contract.js'
import { copilot } from './adapter.js'
import { copilotBinaryIn } from './release.js'

let workDir: string
afterEach(() => rmSync(workDir, { recursive: true, force: true }))

function setup(env: NodeJS.ProcessEnv, options: Partial<AgentOptions> = {}) {
  workDir = mkdtempSync(join(tmpdir(), 'copilot-packages-'))
  const agent = copilot.setup({
    env: () => env,
    timeoutMs: 1000,
    workDir,
    checkedCli: () => true,
    version: '2.0.0',
    log: () => {},
    onCliChange: () => {},
    ...options,
  })
  const home: AccountHome = { key: 'copilot', dir: workDir, global: false, agent: 'copilot' }
  return { agent, home }
}

/** A version folder of a copy, with the package its binary unpacked and the mark of the process `pid` in it. */
function version(dir: string, name: string, pid?: number): string {
  const folder = join(dir, name)
  const unpacked = join(folder, 'pkg', `${process.platform}-${process.arch}`, name)
  mkdirSync(unpacked, { recursive: true })
  writeFileSync(copilotBinaryIn(folder), '')
  if (pid !== undefined) writeFileSync(join(unpacked, `inuse.${pid}.lock`), '')
  return folder
}

const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid

describe("Copilot's unpacked packages", () => {
  it.each([
    ['checked', 'copilot', false],
    ['latest', 'copilot-latest', true],
  ])('go into the folder of Even Keel’s own copy (%s)', (_source, folder, latest) => {
    const { agent, home } = setup({ COPILOT_PKG_CACHE_HOME: '/the/persons' }, { latestCli: () => latest })
    // The newest release's copy is found on the disk when the agent is set up, so it is made first.
    version(join(workDir, 'cli', folder), '2.0.0')
    const again = latest
      ? copilot.setup({ env: () => ({}), timeoutMs: 1000, workDir, checkedCli: () => true, latestCli: () => true, log: () => {}, onCliChange: () => {} })
      : agent

    expect(again.env(home).COPILOT_PKG_CACHE_HOME).toBe(join(workDir, 'cli', folder, '2.0.0'))
  })

  it.each([
    ['the installed CLI', {}, { checkedCli: () => false }],
    ['a binary named by hand', { EVEN_KEEL_COPILOT_BIN: '/usr/bin/copilot' }, {}],
  ])('stay where the person’s are for %s', (_source, env, options) => {
    const { agent, home } = setup({ ...env, COPILOT_PKG_CACHE_HOME: '/the/persons' }, options)
    version(join(workDir, 'cli', 'copilot'), '2.0.0')

    expect(agent.env(home).COPILOT_PKG_CACHE_HOME).toBe('/the/persons')
  })

  it('go with the version the sweep removes, not while a process runs on it', async () => {
    const { agent } = setup({})
    const dir = join(workDir, 'cli', 'copilot')
    const current = version(dir, '2.0.0')
    const busy = version(dir, '1.0.0', process.pid)
    const left = version(dir, '0.9.0', deadPid())
    const persons = version(join(workDir, 'persons'), '0.9.0')

    await agent.cli!.prune()

    expect([current, busy, left, persons].map((folder) => existsSync(folder))).toEqual([true, true, false, true])
  })
})
