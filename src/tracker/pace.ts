import type { TaskEditor } from './editor.js'

/** At most `count` writes in any `ms` milliseconds. */
export interface WriteWindow {
  count: number
  ms: number
}

export interface PaceClock {
  now(): number
  sleep(ms: number): Promise<void>
}

/** A timer that does not keep the service from stopping. */
export const realClock: PaceClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()),
}

/**
 * GitHub's secondary limits allow 80 content-creating requests a minute and 500 an hour; the copy keeps below both, as
 * one create may make more than one request (its labels, its status) and the token may write elsewhere meanwhile.
 */
export const GITHUB_WRITES: readonly WriteWindow[] = [
  { count: 60, ms: 60_000 },
  { count: 400, ms: 3_600_000 },
]

/** Where the writes are kept past the service's run, so that a restart counts them too (BTN-2827). */
export interface WriteLog {
  /** The times (ms) of the writes after `since`, oldest first. */
  after(since: number): Promise<number[]>
  /** Keeps a write at `at` and forgets those up to `since`, which no window holds any more. */
  add(at: number, since: number): Promise<void>
}

/** The writes of one token, held so that none of the windows gets more than its count (BTN-1190). */
export class WritePace {
  private readonly stamps: number[] = []
  private readonly keep: number
  private readonly longest: number
  private loaded: Promise<void> | undefined

  constructor(
    private readonly windows: readonly WriteWindow[],
    private readonly clock: PaceClock = realClock,
    private readonly log?: WriteLog,
  ) {
    this.keep = Math.max(0, ...windows.map((each) => each.count))
    this.longest = Math.max(0, ...windows.map((each) => each.ms))
  }

  /** Waits until one more write fits every window and counts it; `sleep` is the caller's wait, to tell of a long one. */
  async next(sleep: (ms: number) => Promise<void> = (ms) => this.clock.sleep(ms)): Promise<void> {
    if (this.keep === 0) return
    await this.load()
    for (;;) {
      const now = this.clock.now()
      const wait = Math.max(0, ...this.windows.map((window) => this.waitFor(window, now)))
      if (wait <= 0) break
      await sleep(wait)
    }
    const at = this.clock.now()
    this.stamps.push(at)
    if (this.stamps.length > this.keep) this.stamps.splice(0, this.stamps.length - this.keep)
    await this.log?.add(at, at - this.longest)
  }

  /** The log's writes, read once; a read that failed is tried again at the next write. */
  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const past = await this.log?.after(this.clock.now() - this.longest)
      if (past !== undefined) this.stamps.unshift(...past.slice(-this.keep))
    })().catch((error: unknown) => {
      this.loaded = undefined
      throw error
    })
    return this.loaded
  }

  private waitFor({ count, ms }: WriteWindow, now: number): number {
    const inside = this.stamps.filter((at) => at > now - ms)
    return inside.length < count ? 0 : inside[inside.length - count]! + ms - now
  }
}

/** The editor whose every write waits for `pace` first, through `sleep` if given; the reads go as they are. */
export function pacedEditor(editor: TaskEditor, pace: WritePace, sleep?: (ms: number) => Promise<void>): TaskEditor {
  const held =
    <A extends unknown[], R>(write: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      await pace.next(sleep)
      return write(...args)
    }
  const { files, estimate, noteRun, describeLabels } = editor
  return {
    ...editor,
    list: (project) => editor.list(project),
    revision: (id) => editor.revision(id),
    create: held((project, draft, notes, marker) => editor.create(project, draft, notes, marker)),
    set: held((id, field) => editor.set(id, field)),
    describe: held((id, text, rev, notes) => editor.describe(id, text, rev, notes)),
    patch: held((id, patches, append, notes) => editor.patch(id, patches, append, notes)),
    link: held((id, other, link, on) => editor.link(id, other, link, on)),
    relabel: held((id, change) => editor.relabel(id, change)),
    comment: held((id, body, model, notes) => editor.comment(id, body, model, notes)),
    ...(estimate === undefined ? {} : { estimate: held((id: string, minutes: number) => estimate.call(editor, id, minutes)) }),
    ...(noteRun === undefined ? {} : { noteRun: held((...args: Parameters<typeof noteRun>) => noteRun.apply(editor, args)) }),
    ...(describeLabels === undefined ? {} : { describeLabels: held((...args: Parameters<typeof describeLabels>) => describeLabels.apply(editor, args)) }),
    ...(files === undefined
      ? {}
      : {
          files: {
            attach: held((id, uploads, notes) => files.attach(id, uploads, notes)),
            comment: held((id, body, uploads, model, notes) => files.comment(id, body, uploads, model, notes)),
          },
        }),
  }
}
