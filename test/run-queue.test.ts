import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HUNG_MS, isLargeRun, LARGE_RUN_FILES, MAX_WAIT_MS, takeTicket, waitForTurn } from './run-queue.js'
import { createRunRoot, RUN_FILE, type RunMark } from './temp-root.js'

const START = Date.parse('2026-12-24T12:00:00Z')
const DEAD = 2147483647
const MINUTE = 60_000
const bases: string[] = []

afterEach(() => bases.splice(0).forEach((base) => rmSync(base, { recursive: true, force: true })))

/** A machine with its own clock: `sleep` moves the clock and runs what was planned for the moments it passed. */
function machine() {
  const base = mkdtempSync(join(tmpdir(), 'queue-'))
  bases.push(base)
  const dead = new Set<number>([DEAD])
  const printed: string[] = []
  const planned: { at: number, act: () => void }[] = []
  let now = START
  let pids = 100
  const options = (root: string) => ({
    base,
    root,
    now: () => now,
    alive: (pid: number) => !dead.has(pid),
    print: (line: string) => printed.push(line),
    sleep: async (ms: number) => {
      now += ms
      for (const plan of planned.filter(({ at }) => at <= now)) {
        planned.splice(planned.indexOf(plan), 1)
        plan.act()
      }
      // The runs of a test take turns, as two processes do.
      await new Promise((resolve) => setImmediate(resolve))
    },
  })
  /** Another run's mark as it lies on the disk. */
  const other = (mark: Partial<RunMark>): { root: string, pid: number, end: () => void } => {
    const pid = mark.pid ?? ++pids
    const root = mkdtempSync(join(base, `${pid}-`))
    writeFileSync(join(root, RUN_FILE), JSON.stringify({ pid, started: now, ...mark }))
    return { root, pid, end: () => rmSync(root, { recursive: true }) }
  }
  const large = (folder = '/work/other', ticket: number | null = START) => other({ files: 1600, folder, queue: { ticket, began: ticket } })
  const mine = () => createRunRoot(base, { pid: ++pids, started: now, files: 1600, folder: '/work/mine', queue: { ticket: null, began: null } })
  const wait = (root = mine(), signal?: AbortSignal) => waitForTurn({ ...options(root), ...(signal ? { signal } : {}) })
  return { base, dead, printed, other, large, mine, wait, options, at: (ms: number, act: () => void) => planned.push({ at: START + ms, act }), pass: (ms: number) => { now += ms } }
}

const markIn = (root: string) => JSON.parse(readFileSync(join(root, RUN_FILE), 'utf8')) as RunMark

describe('which run is large', () => {
  it('counts the test files', () => {
    expect(isLargeRun({ files: LARGE_RUN_FILES - 1, watch: false, ci: false })).toBe(false)
    expect(isLargeRun({ files: LARGE_RUN_FILES, watch: false, ci: false })).toBe(true)
  })

  it('leaves out CI, whose runner has one run, and a watch, which would hold the queue until somebody closes it', () => {
    expect(isLargeRun({ files: 1600, watch: false, ci: true })).toBe(false)
    expect(isLargeRun({ files: 1600, watch: true, ci: false })).toBe(false)
  })
})

describe('the turn of a large run', () => {
  it('comes at once and in silence when nobody is ahead', async () => {
    const pc = machine()
    const root = pc.mine()
    expect(await pc.wait(root)).toBe(0)
    expect(pc.printed).toEqual([])
    expect(markIn(root).queue).toEqual({ ticket: START, began: START })
  })

  it('counts the time of its own reads for no wait', async () => {
    const pc = machine()
    const root = pc.mine()
    let clock = START
    expect(await waitForTurn({ ...pc.options(root), now: () => clock++ })).toBe(0)
    expect(pc.printed).toEqual([])
  })

  it('comes when the run ahead ends', async () => {
    const pc = machine()
    const first = pc.large()
    pc.at(90_000, first.end)
    pc.pass(1000)
    const waited = await pc.wait()
    expect(waited).toBe(89_000)
  })

  it('comes when the process ahead dies and leaves its folder behind', async () => {
    const pc = machine()
    const first = pc.large()
    pc.at(5000, () => pc.dead.add(first.pid))
    pc.pass(1000)
    expect(await pc.wait()).toBe(4000)
  })

  it('is not held by a small run, by a dead one or by one that came later', async () => {
    const pc = machine()
    pc.other({ files: 3, folder: '/work/small' })
    pc.other({ pid: DEAD, files: 1600, folder: '/work/dead', queue: { ticket: START - 1, began: START - 1 } })
    const root = pc.mine()
    takeTicket(pc.options(root))
    pc.large('/work/later', START + 1)
    expect(await pc.wait(root)).toBe(0)
  })

  it('goes by the order of arrival, not by the names of the folders', async () => {
    const pc = machine()
    const running = pc.large('/work/running')
    pc.pass(1000)
    const second = pc.mine()
    takeTicket(pc.options(second))
    pc.pass(1000)
    const third = pc.mine()
    takeTicket(pc.options(third))
    pc.at(10_000, running.end)
    const order: string[] = []
    const run = async (name: string, root: string) => {
      await pc.wait(root)
      order.push(name)
      rmSync(root, { recursive: true })
    }
    await Promise.all([run('third', third), run('second', second)])
    expect(order).toEqual(['second', 'third'])
  })

  // A checkout of the release branch writes only the pid and the start, and does not queue: it is running already.
  it('waits for a run of an older checkout, whose size nobody knows, even one that came later', async () => {
    const pc = machine()
    const old = pc.other({ started: START + 500 })
    pc.at(8000, old.end)
    expect(await pc.wait()).toBe(8000)
    expect(pc.printed[0]).toContain(`an older checkout's run, pid ${old.pid}`)
  })

  it('leaves a folder without a readable mark alone', async () => {
    const pc = machine()
    mkdirSync(join(pc.base, '77-abcdef'))
    expect(await pc.wait()).toBe(0)
  })
})

describe('two runs that start in the same second', () => {
  it('waits for one that has announced itself and has no ticket yet: it may turn out to be ahead', async () => {
    const pc = machine()
    const other = pc.large('/work/other', null)
    pc.at(2000, () => writeFileSync(join(other.root, RUN_FILE), JSON.stringify({ ...markIn(other.root), queue: { ticket: START + 5000, began: null } })))
    expect(await pc.wait()).toBe(2000)
  })

  it('takes a ticket after every ticket it sees, in the same millisecond too', () => {
    const pc = machine()
    pc.large('/work/other', START)
    const root = pc.mine()
    takeTicket(pc.options(root))
    expect(markIn(root).queue?.ticket).toBe(START + 1)
  })

  it('lets exactly one of two equal tickets go', async () => {
    const pc = machine()
    const roots = [pc.mine(), pc.mine()]
    for (const root of roots) writeFileSync(join(root, RUN_FILE), JSON.stringify({ ...markIn(root), queue: { ticket: START, began: null } }))
    let running = 0
    let together = 0
    const order: string[] = []
    await Promise.all(roots.map(async (root) => {
      await pc.wait(root)
      together = Math.max(together, ++running)
      order.push(basename(root))
      for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setImmediate(resolve))
      running--
      rmSync(root, { recursive: true })
    }))
    expect(together).toBe(1)
    expect(order).toEqual(roots.map((root) => basename(root)).sort())
  })
})

describe('a run far past the length of any suite', () => {
  it('holds nobody, though its process lives, and is named', async () => {
    const pc = machine()
    const hung = pc.large('/work/hung')
    pc.pass(HUNG_MS + 1)
    expect(await pc.wait()).toBe(0)
    const time = new Date(START).toTimeString().slice(0, 8)
    expect(pc.printed).toEqual([`vitest queue: not waiting for /work/hung, started ${time}, pid ${hung.pid}: it has run for over 30 min and counts as hung`])
  })

  it('lets go of the one that waits as soon as it is past it', async () => {
    const pc = machine()
    pc.large('/work/hung')
    pc.pass(HUNG_MS - 5000)
    expect(await pc.wait()).toBe(6000)
    expect(pc.printed.filter((line) => line.includes('counts as hung'))).toHaveLength(1)
  })

  it('is told by its own time, without its wait in the line', async () => {
    const pc = machine()
    const other = pc.other({ files: 1600, folder: '/work/waited', queue: { ticket: START, began: START + 10 * MINUTE } })
    pc.pass(HUNG_MS + MINUTE)
    pc.at(HUNG_MS + 2 * MINUTE, other.end)
    expect(await pc.wait()).toBe(MINUTE)
  })

  it('may be one that never got to its start, or an older checkout\'s', async () => {
    const pc = machine()
    pc.other({ files: 1600, folder: '/work/announced', queue: { ticket: null, began: null } })
    pc.other({})
    pc.pass(HUNG_MS + 1)
    expect(await pc.wait()).toBe(0)
  })
})

describe('the limit of the wait', () => {
  it('starts beside a run that does not end, and says so', async () => {
    const pc = machine()
    pc.large('/work/hung')
    expect(await pc.wait()).toBe(MAX_WAIT_MS)
    expect(pc.printed.at(-1)).toMatch(/^vitest queue: waited 10 min, the limit: starting beside \/work\/hung, /)
  })

  it('ends at once when the person cancels the run', async () => {
    const pc = machine()
    pc.large()
    const cancel = new AbortController()
    pc.at(3000, () => cancel.abort())
    await expect(pc.wait(pc.mine(), cancel.signal)).rejects.toThrow('cancelled')
  })
})

describe('what the wait prints', () => {
  it('names the run at once, then a line a minute, then how long it waited', async () => {
    const pc = machine()
    const first = pc.large('/work/btn-1')
    pc.at(2.5 * MINUTE, first.end)
    await pc.wait()
    const time = new Date(START).toTimeString().slice(0, 8)
    expect(pc.printed).toEqual([
      `vitest queue: this run of 1600 test files waits for another large run on this machine: /work/btn-1, started ${time}. It starts by itself, after 10 min at the latest: do not start a second one.`,
      `vitest queue: 1 min, still waiting for /work/btn-1, started ${time}`,
      `vitest queue: 2 min, still waiting for /work/btn-1, started ${time}`,
      'vitest queue: starting after a wait of 150 s',
    ])
  })

  it('names the one that runs and counts those in line before it', async () => {
    const pc = machine()
    const line = pc.other({ files: 900, folder: '/work/in-line', queue: { ticket: START - 1, began: null } })
    const running = pc.large('/work/running', START - 2)
    pc.at(1000, () => { line.end(); running.end() })
    await pc.wait()
    expect(pc.printed[0]).toMatch(/: \/work\/running, started \d\d:\d\d:\d\d, and 1 more in line\. It starts by itself/)
  })
})
