import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEMP_KEYS } from '../../test/temp-root.js'
import { runToFile } from './output-file.js'

const node = (code: string, timeoutMs = 20_000) => runToFile(process.execPath, ['-e', code], { env: process.env, timeoutMs })

const temps: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

/** The run's temp folder is shared: a test of another worker may run `runToFile` at the same moment (BTN-2395). */
function ownTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'output-file-test-'))
  temps.push(dir)
  for (const key of TEMP_KEYS) vi.stubEnv(key, dir)
  return dir
}

describe('runToFile', () => {
  it('gives the command a file for its output, so nothing waits for this process to read (BTN-2107)', async () => {
    expect(await node("process.stdout.write(String(require('node:fs').fstatSync(1).isFile()))")).toBe('true')
  })

  it('gives the whole output and leaves no file behind', async () => {
    const temp = ownTemp()
    const out = await node("console.log(fs.readdirSync(os.tmpdir()).join()); for (let i = 0; i < 2000; i++) process.stdout.write(`demo/model-${i}\\n`); process.exit()")
    const [during, ...models] = out.trim().split('\n')
    expect(during).toMatch(/^even-keel-output-\w+$/)
    expect(models).toHaveLength(2000)
    expect(readdirSync(temp)).toEqual([])
  })

  it('fails on a non-zero exit with what the command said', async () => {
    await expect(node("console.error('no such provider'); process.exitCode = 3")).rejects.toThrow('exited with 3: no such provider')
  })

  it('fails past the timeout', async () => {
    await expect(node('setInterval(() => {}, 1000)', 300)).rejects.toThrow('timed out after 300 ms')
  })

  it('fails when there is no such command', async () => {
    await expect(runToFile('/no/such/command', [], { env: {}, timeoutMs: 1000 })).rejects.toThrow('ENOENT')
  })
})
