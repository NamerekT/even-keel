import { basename, join } from 'node:path'
import { liveRuns, markOf, pidAlive, writeMark, type LiveRun, type QueuePlace } from './temp-root.js'

/** A run of at least this many test files is large; what stands on each side of it is in docs/tests.md, "Large runs wait for each other". */
export const LARGE_RUN_FILES = 40
/** The merge check gives a command 20 minutes and the hook 30 (`plugins/agent-bridge/hooks`): the wait and a suite of 5-8 minutes fit into both, a suite slowed to 16 does not fit into the first. */
export const MAX_WAIT_MS = 10 * 60_000
/** A run this long after its start holds nobody, whatever its process does: a suite slowed by another takes 16 minutes (docs/tests.md, "A hung run"). */
export const HUNG_MS = 30 * 60_000
const POLL_MS = 1000
const NOTE_MS = 60_000

export interface QueueOptions {
  /** The folder of every run's root on this machine, and this run's own one with its mark in it. */
  base: string
  root: string
  now?: () => number
  alive?: (pid: number) => boolean
  sleep?: (ms: number) => Promise<void>
  print?: (line: string) => void
  signal?: AbortSignal
}

export function isLargeRun(run: { files: number, watch: boolean, ci: boolean }): boolean {
  return !run.ci && !run.watch && run.files >= LARGE_RUN_FILES
}

const others = ({ base, root, now = Date.now, alive = pidAlive }: QueueOptions): LiveRun[] =>
  liveRuns(base, now(), alive).filter((run) => run.name !== basename(root))

function place(options: QueueOptions, queue: QueuePlace): void {
  const mark = markOf(options.root)
  if (mark === null) throw new Error(`vitest queue: ${options.root} has no mark of its run`)
  writeMark(options.root, { ...mark, queue })
}

/**
 * Lamport's bakery: the run's mark, with no ticket yet, is on the disk before this reads the others', and the ticket is
 * above every one it finds. So of two runs that start together each either sees the other's ticket or is seen without
 * one and waited for. Nothing is locked, so a killed run leaves nothing to break.
 */
export function takeTicket(options: QueueOptions): number {
  const tickets = others(options).map((run) => run.mark.queue?.ticket ?? 0)
  const ticket = Math.max((options.now ?? Date.now)(), ...tickets.map((other) => other + 1))
  place(options, { ticket, began: null })
  return ticket
}

/** A mark without a count of files is an older checkout's: it does not queue, so it runs already, and its size is unknown. */
const isOlder = (run: LiveRun): boolean => run.mark.files === undefined

function isAhead({ mark, name }: LiveRun, own: { ticket: number, name: string }): boolean {
  if (mark.files === undefined) return true
  if (mark.queue === undefined) return false
  const { ticket } = mark.queue
  return ticket === null || ticket < own.ticket || (ticket === own.ticket && name < own.name)
}

const began = (run: LiveRun): number | null => (isOlder(run) ? run.mark.started : run.mark.queue?.began ?? null)

/** A run waits for {@link MAX_WAIT_MS} at most, so one that has not begun is told by its arrival as well. */
const startOf = (run: LiveRun): number => began(run) ?? run.mark.started

const isHung = (run: LiveRun, now: number): boolean => now - startOf(run) > HUNG_MS

function describe(run: LiveRun): string {
  const who = run.mark.folder ?? `an older checkout's run, pid ${run.mark.pid}`
  return `${who}, started ${new Date(startOf(run)).toTimeString().slice(0, 8)}`
}

function describeAhead(ahead: LiveRun[]): string {
  const running = ahead.filter((run) => began(run) !== null)
  const first = running[0] ?? ahead.toSorted((a, b) => (a.mark.queue?.ticket ?? Infinity) - (b.mark.queue?.ticket ?? Infinity))[0]!
  return `${describe(first)}${ahead.length > 1 ? `, and ${ahead.length - 1} more in line` : ''}`
}

/** Waits until no large run but a hung one is ahead of this one, {@link MAX_WAIT_MS} at most; returns the milliseconds it waited. */
export async function waitForTurn(options: QueueOptions): Promise<number> {
  const { root, now = Date.now, sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)), print = console.error, signal } = options
  const arrived = now()
  const own = { ticket: markOf(root)?.queue?.ticket ?? takeTicket(options), name: basename(root) }
  let nextNote = arrived
  let queued = false
  const named = new Set<string>()
  for (;;) {
    const before = others(options).filter((run) => isAhead(run, own))
    const ahead = before.filter((run) => !isHung(run, now()))
    for (const run of before) {
      if (ahead.includes(run) || named.has(run.name)) continue
      named.add(run.name)
      print(`vitest queue: not waiting for ${describe(run)}${run.mark.folder === undefined ? '' : `, pid ${run.mark.pid}`}: it has run for over ${HUNG_MS / 60_000} min and counts as hung`)
    }
    const waited = queued ? now() - arrived : 0
    if (ahead.length === 0 || waited >= MAX_WAIT_MS) {
      place(options, { ticket: own.ticket, began: now() })
      if (ahead.length > 0) print(`vitest queue: waited ${MAX_WAIT_MS / 60_000} min, the limit: starting beside ${describeAhead(ahead)}. Tests may time out under the load of both`)
      else if (waited > 0) print(`vitest queue: starting after a wait of ${Math.round(waited / 1000)} s`)
      return waited
    }
    if (!queued) {
      queued = true
      print(`vitest queue: this run of ${markOf(root)?.files} test files waits for another large run on this machine: ${describeAhead(ahead)}. It starts by itself, after ${MAX_WAIT_MS / 60_000} min at the latest: do not start a second one.`)
      nextNote += NOTE_MS
    } else if (now() >= nextNote) {
      print(`vitest queue: ${Math.round(waited / 60_000)} min, still waiting for ${describeAhead(ahead)}`)
      nextNote += NOTE_MS
    }
    await sleep(POLL_MS)
    if (signal?.aborted) throw new Error('vitest queue: the run was cancelled while it waited for its turn')
  }
}
