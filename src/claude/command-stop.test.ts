import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Steps } from '../diagnostics/steps.js'
import { backgroundLines, stopCommand } from './command-stop.js'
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
async function command(id: string, childScript = 'setInterval(() => {}, 1000)'): Promise<{ pid: number; child: number }> {
  const output = await open(join(tasks, `${id}.output`), 'w')
  const script = `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(childScript)}], { stdio: 'inherit' }); process.send(c.pid); process.channel.unref(); setInterval(() => {}, 1000)`
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', output.fd, output.fd, 'ipc'], windowsHide: true })
  started.push(child)
  const own = await new Promise<number>((done) => child.once('message', (pid) => done(pid as number)))
  await output.close()
  return { pid: child.pid!, child: own }
}

it('kills the command and what it started, and leaves the other command alone', { timeout: 60_000 }, async () => {
  const one = await command('b1')
  const other = await command('b2')
  const log: string[] = []
  const steps = new Steps()
  const { outcome, swept } = await stopCommand({ sessionId: SESSION, pid: process.pid }, { background: 'b1' }, (line) => log.push(line), steps, base)
  expect(outcome).toBe('stopped')
  expect(isAlive(one.pid)).toBe(false)
  expect(String(steps)).toMatch(/^the processes \d+ ms, the shell's end \d+ ms$/)
  await swept
  expect(isAlive(one.child)).toBe(false)
  expect(log.at(-1)).toMatch(/after the stopped command b1: the kill \d+ ms, the end of the rest \d+ ms, the second look \d+ ms$/)
  expect([other.pid, other.child].map(isAlive)).toEqual([true, true])

  const again = await stopCommand({ sessionId: SESSION, pid: process.pid }, { background: 'b1' }, () => {}, new Steps(), base)
  expect(again.outcome).toBe('ended')
  process.kill(other.child, 'SIGKILL')
})

it('names the processes of a background command that runs, and none of one that ended (BTN-2423)', { timeout: 60_000 }, async () => {
  await command('b1', 'setInterval(() => {}, 1234)')
  const lines = await backgroundLines({ sessionId: SESSION, pid: process.pid }, ['b1', 'b2'], base)
  expect([...lines.keys()]).toEqual(['b1'])
  expect(lines.get('b1')!.length).toBeGreaterThanOrEqual(2)
  expect(lines.get('b1')!.some((line) => line.includes('1234') && !line.includes('spawn'))).toBe(true)
})

// Windows has no signal to ignore.
it.skipIf(process.platform === 'win32')('answers once the shell is gone, and kills a child that ignores SIGTERM after it', { timeout: 60_000 }, async () => {
  const stubborn = await command('b1', `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('ready')`)
  await vi.waitFor(async () => expect(await readFile(join(tasks, 'b1.output'), 'utf8')).toContain('ready'), { timeout: 20_000 })
  const { outcome, swept } = await stopCommand({ sessionId: SESSION, pid: process.pid }, { background: 'b1' }, () => {}, new Steps(), base)
  expect(outcome).toBe('stopped')
  expect([stubborn.pid, stubborn.child].map(isAlive)).toEqual([false, true])
  await swept
  expect(isAlive(stubborn.child)).toBe(false)
})
