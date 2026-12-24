import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PinnedCli } from '../agent/pinned.js'
import { TurnRegistry, type CodexSession } from '../codex/turns.js'
import { OpenCodeCli } from './cli.js'
import { PreviousCopy } from './previous.js'
import { openCodeBinaryIn } from './release.js'

let root: string
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'opencode-previous-'))))
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

const checked = () => join(root, 'cli', 'opencode')
const latest = () => join(root, 'cli', 'opencode-latest')

function put(folder: string): string {
  const binary = openCodeBinaryIn(folder)
  mkdirSync(dirname(binary), { recursive: true })
  writeFileSync(binary, 'binary')
  return binary
}

const session = (id: string, more: Partial<CodexSession> = {}): CodexSession =>
  ({ sessionId: id, name: 'ABC-1', cwd: root, account: 'example', startedAt: 1, pid: 2147483647, out: join(root, 'none'), ...more })

describe('PreviousCopy', () => {
  it('is the newest whole 1.x of both folders, never a 2.x', () => {
    const copy = new PreviousCopy([checked(), latest()], new TurnRegistry(root))
    expect(copy.path()).toBeUndefined()
    put(join(checked(), '2.6.7'))
    put(join(checked(), '1.19.6.partial'))
    expect(copy.path()).toBeUndefined()
    const old = put(join(checked(), '1.9.0'))
    expect(copy.path()).toBe(old)
    expect(new PreviousCopy([checked(), latest()], new TurnRegistry(root)).path()).toBe(old)
    expect([put(join(latest(), '1.19.6')), copy.path()]).toEqual([openCodeBinaryIn(join(latest(), '1.19.6')), openCodeBinaryIn(join(latest(), '1.19.6'))])
  })

  it('outlives the sweep until the last session of 1.x is stopped', async () => {
    const registry = new TurnRegistry(root)
    const copy = new PreviousCopy([checked(), latest()], registry)
    for (const version of ['1.18.25', '1.19.6', '2.6.7']) put(join(checked(), version))
    const cli = new PinnedCli({ dir: checked(), version: '2.6.7', binary: openCodeBinaryIn, fetch: async () => {}, log: () => {}, onReady: () => {}, keep: (folder) => copy.keeps(folder) })
    registry.save(session('ses_new', { major: 2 }))
    registry.save(session('ses_old', { account: 'another' }))
    await cli.prune()
    expect(readdirSync(checked()).sort()).toEqual(['1.19.6', '2.6.7'])
    registry.save(session('ses_old', { account: 'another', stopped: true }))
    await cli.prune()
    expect(readdirSync(checked())).toEqual(['2.6.7'])
  })
})

describe('a session after the move to OpenCode 2', { timeout: 40_000 }, () => {
  /** Node stands for both CLIs; `of` tells them apart, as the binaries' versions do. */
  function setup(current: number, previous: string | undefined) {
    writeFileSync(join(root, 'run'), `
      require('node:fs').writeFileSync('args', JSON.stringify(process.argv.slice(2)))
      console.log(JSON.stringify({ type: 'error', sessionID: 'ses_1', timestamp: 1, error: {} }))`)
    const registry = new TurnRegistry(root)
    const major = { of: vi.fn(async () => current), now: () => current }
    const cli = new OpenCodeCli(() => process.execPath, 20_000, () => process.env, registry, undefined, major, () => previous)
    const home = { key: 'example', dir: root, agent: 'opencode' as const, global: false }
    const start = { name: 'ABC-1', cwd: root, model: null, prompt: 'go on' }
    const standalone = () => (JSON.parse(readFileSync(join(root, 'args'), 'utf8')) as string[]).includes('--standalone')
    return { cli, home, start, registry, standalone }
  }

  it.each([
    ['begun on 1.x goes on with its copy', 2, true, undefined, 1],
    ['begun on 1.x goes over when there is no copy', 2, false, undefined, 2],
    ['of OpenCode 2 never takes the copy', 2, true, 2, 2],
    ['begun on 1.x stays on the current CLI while that is 1.x', 1, true, 1, 1],
  ] as const)('%s', async (_name, current, copy, ran, expected) => {
    const { cli, home, start, registry, standalone } = setup(current, copy ? process.execPath : undefined)
    registry.save(session('ses_1', ran === undefined ? {} : { major: ran }))
    await cli.resume(home, 'ses_1', start)
    expect((await registry.get('ses_1'))?.major).toBe(expected)
    expect(standalone()).toBe(expected === 2)
  })

  it('that is new starts on the current CLI and keeps its version', async () => {
    const { cli, home, start, registry } = setup(2, process.execPath)
    expect((await registry.get(await cli.launch(home, start)))?.major).toBe(2)
  })
})
