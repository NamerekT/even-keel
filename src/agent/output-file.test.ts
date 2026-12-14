import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { runToFile } from './output-file.js'

const node = (code: string, timeoutMs = 20_000) => runToFile(process.execPath, ['-e', code], { env: process.env, timeoutMs })
const left = () => readdirSync(tmpdir()).filter((name) => name.startsWith('even-keel-output-'))

describe('runToFile', () => {
  it('gives the command a file for its output, so nothing waits for this process to read (BTN-2107)', async () => {
    expect(await node("process.stdout.write(String(require('node:fs').fstatSync(1).isFile()))")).toBe('true')
  })

  it('gives the whole output and leaves no file behind', async () => {
    const before = left()
    const out = await node("for (let i = 0; i < 2000; i++) process.stdout.write(`demo/model-${i}\\n`); process.exit()")
    expect(out.trim().split('\n')).toHaveLength(2000)
    expect(left().filter((name) => !before.includes(name))).toEqual([])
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
