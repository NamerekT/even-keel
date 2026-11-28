import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentAdapter } from '../agent/contract.js'
import type { BinaryMachine } from '../agent/npm-global.js'
import { codex } from '../codex/adapter.js'
import { codexBinaryIn, codexTarget } from '../codex/release.js'
import { copilot } from '../copilot/adapter.js'
import { copilotBinaryIn } from '../copilot/release.js'
import { opencode } from '../opencode/adapter.js'
import { openCodeBinaryIn } from '../opencode/release.js'
import { cliReport, installedClis, systemBinary } from './cli-report.js'

const linux = (runnable: string[]): BinaryMachine => ({ platform: 'linux', arch: 'x64', home: '/home/node', runnable: (path) => runnable.includes(path) })

describe('the CLIs a machine reports', () => {
  it('finds a CLI in ~/.local/bin off the PATH, as the launch does', () => {
    expect(systemBinary('claude', { PATH: '/usr/local/bin:/usr/bin' }, linux(['/home/node/.local/bin/claude']))).toBe('/home/node/.local/bin/claude')
    expect(systemBinary('claude', { PATH: '/usr/bin' }, linux([]))).toBe('claude')
  })

  it('takes the binary EVEN_KEEL_<AGENT>_BIN names', () => {
    expect(systemBinary('codex', { EVEN_KEEL_CODEX_BIN: '/opt/codex/bin/codex' }, linux([]))).toBe('/opt/codex/bin/codex')
    expect(systemBinary('opencode', { EVEN_KEEL_OPENCODE_BIN: '/opt/opencode' }, linux([]))).toBe('/opt/opencode')
  })

  it('asks each installed CLI found that way, null for one that does not answer', async () => {
    const asked: string[] = []
    const clis = await installedClis({ EVEN_KEEL_CLAUDE_BIN: '/opt/claude' }, async (binary) => {
      asked.push(binary)
      return binary === '/opt/claude' ? '2.1.330 (Claude Code)\n' : null
    })
    expect(asked[0]).toBe('/opt/claude')
    expect(clis).toMatchObject({ claude: '2.1.330', codex: null, opencode: null })
  })

  it("names the copy's version while sessions run on it, with no installed CLI at all", () => {
    const report = cliReport([['claude', { installed: () => true, pinned: () => '2.1.301' }]], () => null)
    expect(report).toEqual({ claude: '2.1.301' })
  })

  it('names the installed version otherwise, and null where the CLI sessions would run on is not found', () => {
    const installed = { claude: '2.1.330', codex: '0.170.0' } as Record<string, string>
    const report = cliReport(
      [
        ['claude', { installed: () => true, pinned: () => null }],
        ['codex', { installed: () => false, pinned: () => null }],
        ['opencode', { installed: () => true }],
      ],
      (agent) => installed[agent] ?? null,
    )
    expect(report).toEqual({ claude: '2.1.330', codex: null, opencode: null })
  })

  describe('an agent other than Claude on the checked copy alone (BTN-1826)', () => {
    let workDir: string
    beforeEach(() => { workDir = mkdtempSync(join(tmpdir(), 'even-keel-cli-report-')) })
    afterEach(() => rmSync(workDir, { recursive: true, force: true }))

    const target = codexTarget(process.platform, process.arch)
    const cases: [string, AgentAdapter, (folder: string) => string][] = [
      ['codex', codex, (folder) => codexBinaryIn(folder, target!)],
      ['opencode', opencode, openCodeBinaryIn],
      ['copilot', copilot, copilotBinaryIn],
    ]

    it.each(cases)("%s names the copy's version, with no installed CLI at all", (name, adapter, binaryIn) => {
      const binary = binaryIn(join(workDir, 'cli', name, adapter.checked))
      mkdirSync(dirname(binary), { recursive: true })
      // An `.exe` under 4 KB is an npm placeholder to `isRunnable` on Windows: the copy must look like a real binary.
      writeFileSync(binary, Buffer.alloc(8192))
      chmodSync(binary, 0o755)
      const agent = adapter.setup({ env: () => ({ PATH: '' }), timeoutMs: 1000, workDir, checkedCli: () => true, log: () => {}, onCliChange: () => {} })
      expect(cliReport([[name, agent]], () => null)).toEqual({ [name]: adapter.checked })
    })

    it.each(cases)('%s names none while sessions run on the installed CLI', (name, adapter) => {
      const agent = adapter.setup({ env: () => ({ PATH: '' }), timeoutMs: 1000, workDir, checkedCli: () => false, log: () => {}, onCliChange: () => {} })
      expect(agent.pinned?.() ?? null).toBeNull()
    })
  })
})
