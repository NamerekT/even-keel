import { expect, it } from 'vitest'
import { outputOf } from './git-output.js'

const run = (script: string, graceMs?: number) => outputOf(process.execPath, ['-e', script], 64 * 1024 * 1024, graceMs)

// A grandchild on the same pipes stands in for the session that inherited them.
const LEAVE_HOLDER = "require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit', detached: true, windowsHide: true }).unref();"

it('ends with its process, though another one still holds the pipe', async () => {
  const started = Date.now()
  expect(await run(`${LEAVE_HOLDER} process.stdout.write('head')`, 100)).toBe('head')
  expect(Date.now() - started).toBeLessThan(6000)
})

it('fails with the exit code and the error output of a process whose pipe is held', async () => {
  await expect(run(`${LEAVE_HOLDER} process.stderr.write('no such ref'); process.exitCode = 3`, 100)).rejects.toMatchObject({
    code: 3,
    message: expect.stringContaining('no such ref'),
  })
})

it('keeps the whole of a large output, though the thread was busy when the process ended', async () => {
  const size = 2 * 1024 * 1024
  const output = run(`${LEAVE_HOLDER} process.stdout.write('x'.repeat(${size}))`, 1)
  const busy = setInterval(() => {
    const until = Date.now() + 20
    while (Date.now() < until);
  }, 1)
  try {
    expect((await output).length).toBe(size)
  } finally {
    clearInterval(busy)
  }
})
