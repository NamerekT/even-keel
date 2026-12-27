import type { BrowserContext } from 'playwright-core'
import { expect, it, vi } from 'vitest'
import { Launcher, StartClock } from './launch.js'

const CONTEXT = {} as BrowserContext
const timedOut = () => Object.assign(new Error('Timeout 20000ms exceeded.\nCall log:\n\u001b[2m  - <launching> /opt/shell --no-first-run --user-data-dir=/p1 about:blank\u001b[22m\n\u001b[2m  - <launched> pid=7\u001b[22m'), { name: 'TimeoutError' })

function launcher(...answers: Array<Error | BrowserContext>) {
  const log: string[] = []
  const open = vi.fn(async (_profile: string, _options: { chromiumSandbox?: boolean }) => {
    const next = answers.shift()!
    if (next instanceof Error) throw next
    return next
  })
  const made = new Launcher({ env: () => ({}), log: (line) => log.push(line), open })
  const launch = async () => {
    const clock = new StartClock()
    try {
      return await made.launch('p1', { profile: '/p1', executable: '/opt/shell', downloadsPath: '/d' }, clock)
    } finally {
      clock.stop()
    }
  }
  return { launch, log, sandboxes: () => open.mock.calls.map(([, options]) => options.chromiumSandbox) }
}

it('goes without the sandbox where the browser refuses to start in it, and says why', async () => {
  const { launch, log, sandboxes } = launcher(new Error('Chromium sandboxing failed!'), CONTEXT, CONTEXT)
  expect(await launch()).toBe(CONTEXT)
  expect(await launch()).toBe(CONTEXT)
  expect(sandboxes()).toEqual([true, false, false])
  expect(log).toHaveLength(2)
  expect(log[0]).toContain('Chromium sandboxing failed!')
  expect(log[1]).toContain("does not allow Chromium's sandbox")
})

it('makes no second try once the time is out, and keeps the sandbox for the next start (BTN-2476)', async () => {
  const { launch, log, sandboxes } = launcher(timedOut(), CONTEXT)
  await expect(launch()).rejects.toThrow('the browser did not start')
  expect(await launch()).toBe(CONTEXT)
  expect(sandboxes()).toEqual([true, true])
  expect(log).toHaveLength(1)
  expect(log[0]).toMatch(/^browser: p1: it did not start with the sandbox: stopped at process after \d+ ms \(process \d+ ms; the event loop was \d+ ms late on average, \d+ ms at most\): Timeout 20000ms exceeded\./)
  expect(log[0]).toContain('<launched> pid=7')
  expect(log[0]).not.toMatch(/--no-first-run|\n|\u001b/)
})

it('lets a tab be heard by a capture and never by the speakers of the machine', async () => {
  const open = vi.fn(async (_profile: string, _options: { args?: string[]; ignoreDefaultArgs?: string[] }) => CONTEXT)
  const made = new Launcher({ env: () => ({}), log: () => {}, open })
  const clock = new StartClock()
  await made.launch('p1', { profile: '/p1', executable: '/opt/chromium', downloadsPath: '/d', flags: ['--one'] }, clock)
  clock.stop()
  expect(open.mock.calls[0]![1]).toMatchObject({ args: ['--one', '--disable-audio-output'], ignoreDefaultArgs: ['--mute-audio'] })
})

it('writes the failure of each try', async () => {
  const { launch, log } = launcher(new Error('no sandbox'), new Error('no library'))
  await expect(launch()).rejects.toThrow('the browser did not start')
  expect(log.map((line) => /did not start (\w+) the sandbox.*: (.+)$/.exec(line)?.slice(1))).toEqual([['with', 'no sandbox'], ['without', 'no library']])
})

it('tells how late the event loop was over the steps', async () => {
  const clock = new StartClock()
  clock.step('connection')
  await new Promise((resolve) => setTimeout(resolve, 30))
  const until = Date.now() + 150
  while (Date.now() < until);
  await new Promise((resolve) => setTimeout(resolve, 30))
  clock.stop()
  const [, total, connection, most] = /^(\d+) ms \(process \d+ ms, connection (\d+) ms; .* average, (\d+) ms at most\)$/.exec(clock.told())!.map(Number)
  expect(total).toBeGreaterThanOrEqual(connection!)
  expect(connection).toBeGreaterThanOrEqual(150)
  expect(most).toBeGreaterThan(100)
})
