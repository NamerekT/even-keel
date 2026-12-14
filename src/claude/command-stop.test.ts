import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { stopCommand } from './command-stop.js'
import { isAlive } from './tree.js'

// Real processes: this test stands for the CLI, whose children write straight into the output files.
const SESSION = '11111111-2222-3333-4444-555555555555'
let base: string
let tasks: string
const started: ChildProcess[] = []

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'ek-command-stop-'))
  tasks = join(base, 'claude', 'abc', SESSION, 'tasks')
  await mkdir(tasks, { recursive: true })
})

afterEach(async () => {
  for (const child of started.splice(0)) child.kill('SIGKILL')
  await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

/** A command with a child of its own that inherits its output; resolves with both pids once they run. */
async function command(id: string): Promise<{ pid: number; child: number }> {
  const output = await open(join(tasks, `${id}.output`), 'w')
  const script = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }); process.send(c.pid); process.channel.unref(); setInterval(() => {}, 1000)`
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', output.fd, output.fd, 'ipc'], windowsHide: true })
  started.push(child)
  const own = await new Promise<number>((done) => child.once('message', (pid) => done(pid as number)))
  await output.close()
  return { pid: child.pid!, child: own }
}

it('kills the command and what it started, and leaves the other command alone', { timeout: 60_000 }, async () => {
  const one = await command('b1')
  const other = await command('b2')
  const { outcome, swept } = await stopCommand({ sessionId: SESSION, pid: process.pid }, { background: 'b1' }, () => {}, base)
  expect(outcome).toBe('stopped')
  expect([one.pid, one.child].map(isAlive)).toEqual([false, false])
  await swept
  expect([other.pid, other.child].map(isAlive)).toEqual([true, true])

  const again = await stopCommand({ sessionId: SESSION, pid: process.pid }, { background: 'b1' }, () => {}, base)
  expect(again.outcome).toBe('ended')
  process.kill(other.child, 'SIGKILL')
})
