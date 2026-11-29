import { exec } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { YIELD_OOM_SCORE, yieldingCommand, yieldMemory } from './oom.js'

describe('yieldMemory', () => {
  it('raises the oom_score_adj of a process on Linux', () => {
    const write = vi.fn()
    yieldMemory(4242, 'linux', write)
    expect(write).toHaveBeenCalledWith('/proc/4242/oom_score_adj', String(YIELD_OOM_SCORE))
  })

  it('does nothing elsewhere or without a pid', () => {
    const write = vi.fn()
    yieldMemory(4242, 'win32', write)
    yieldMemory(4242, 'darwin', write)
    yieldMemory(undefined, 'linux', write)
    expect(write).not.toHaveBeenCalled()
  })

  it('leaves a refused raise alone', () => {
    const write = vi.fn(() => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
    })
    expect(() => yieldMemory(4242, 'linux', write)).not.toThrow()
  })
})

describe('yieldingCommand', () => {
  it('raises the shell before the command on Linux only', () => {
    expect(yieldingCommand('npm test', 'linux')).toBe(`{ echo ${YIELD_OOM_SCORE} > /proc/self/oom_score_adj; } 2>/dev/null; npm test`)
    expect(yieldingCommand('npm test', 'win32')).toBe('npm test')
    expect(yieldingCommand('npm test', 'darwin')).toBe('npm test')
  })

  it.runIf(process.platform === 'linux')('gives the command and what it starts the raised score, keeping its exit code', async () => {
    const run = promisify(exec)
    const { stdout } = await run(yieldingCommand('sh -c "cat /proc/self/oom_score_adj"'))
    expect(Number(stdout.trim())).toBeGreaterThanOrEqual(YIELD_OOM_SCORE)
    await expect(run(yieldingCommand('exit 3'))).rejects.toMatchObject({ code: 3 })
  })
})
