/**
 * The hub's side of the cleanup of Claude sessions' temporary folders (BTN-2487, `docs/chain/cleanup.md`): which of the
 * folders a machine holds are due. Only sessions of the launch log and of the project chats are Even Keel's; the machine
 * then leaves those not at rest (`cleanTempFolders`).
 */
import { isOwnName } from '../chain/fix.js'
import type { LaunchEntry } from '../chain/model.js'
import { chatActivity } from '../chats/store.js'
import type { MachineTemp } from '../machine/services.js'
import { englishOf, noticeOf } from '../notice/notice.js'
import type { ServiceContext } from '../service.js'
import type { TempFolder, TempTarget } from '../sessions/job-temp.js'
import type { TaskStatus } from '../tracker/model.js'

/** How long without messages a chat, or a task's session with no Done to wait for, keeps its temporary files. */
export const TEMP_IDLE_MS = 7 * 24 * 60 * 60_000
export const TEMP_SWEEP_MS = 60 * 60_000
/** After a Done: the monitor has by then seen the sessions the cleanup stopped. */
export const TEMP_SOON_MS = 60_000

export interface TempSweepDeps {
  /** The machines to clean, by id. */
  machines: () => readonly string[]
  /** `undefined` — the machine is off the link. */
  temp: (machine: string) => MachineTemp | undefined
  launches: () => readonly LaunchEntry[]
  chats: () => Promise<readonly { sessionId: string; lastAt: number }[]>
  skipped: (project: string) => readonly string[]
  /** Each task's status in its tracker, `null` — it has no such task; a task left out could not be read. */
  statuses: (project: string, tasks: string[]) => Promise<ReadonlyMap<string, TaskStatus | null>>
  now: () => number
  log: (line: string) => void
}

type TempContext = Pick<ServiceContext, 'db' | 'dispatcher' | 'launches' | 'linkOf' | 'machineLink' | 'readerFor'>

/** Tasks asked of a tracker in one read: the first run finds every task ever launched with files left. */
const STATUS_CHUNK = 50

export function wireTempSweep(ctx: TempContext): TempSweep {
  const log = (line: string): void => console.warn(line)
  return new TempSweep({
    machines: () => ctx.machineLink.network.live(),
    temp: (machine) => {
      const link = ctx.machineLink
      if (machine === link.own()) return link.services.temp
      return link.network.connected(machine) ? link.mirror(machine)?.services().temp : undefined
    },
    launches: () => ctx.launches,
    chats: () => chatActivity(ctx.db),
    skipped: (project) => ctx.dispatcher.skipped(project),
    statuses: async (project, tasks) => {
      const found = new Map<string, TaskStatus | null>()
      const byReader = new Map<string, string[]>()
      for (const task of tasks) {
        const reader = ctx.readerFor(project, task)
        byReader.set(reader, [...(byReader.get(reader) ?? []), task])
      }
      for (const [reader, ids] of byReader) {
        const link = ctx.linkOf(reader)
        if (link === undefined) continue
        for (let from = 0; from < ids.length; from += STATUS_CHUNK) {
          const chunk = ids.slice(from, from + STATUS_CHUNK)
          try {
            const read = await link.run((tracker) => tracker.tasks(chunk), JSON.stringify(['tasks', ...chunk]))
            const statuses = new Map(read.map((task) => [task.id, task.status]))
            for (const id of chunk) found.set(id, statuses.get(id) ?? null)
          } catch (error) {
            log(`cleanup: the statuses of ${chunk.join(', ')} were not read, their sessions keep the temporary files: ${englishOf(noticeOf(error))}`)
          }
        }
      }
      return found
    },
    now: () => Date.now(),
    log,
  })
}

/** Sessions by their id, and by a job's name, which begins the id of its session. */
class Sessions<T> {
  private readonly byId = new Map<string, T>()
  private readonly byJob = new Map<string, T>()

  add(sessionId: string, value: T): void {
    if (sessionId === '') return
    this.byId.set(sessionId, value)
    this.byJob.set(sessionId.split('-')[0]!, value)
  }

  of({ sessionIds, job }: TempFolder): T | undefined {
    const id = sessionIds.find((each) => this.byId.has(each))
    return id === undefined ? this.byJob.get(job) : this.byId.get(id)
  }
}

export class TempSweep {
  private running: Promise<void> = Promise.resolve()
  private waiting: NodeJS.Timeout | undefined

  constructor(private readonly deps: TempSweepDeps) {}

  /** Every hour, and once shortly after the start, when the machines have read their sessions. */
  start(): void {
    this.soon(5 * TEMP_SOON_MS)
    setInterval(() => void this.run(), TEMP_SWEEP_MS).unref()
  }

  /** A run a little later; the calls before it is due are one run. */
  soon(wait = TEMP_SOON_MS): void {
    this.waiting ??= setTimeout(() => {
      this.waiting = undefined
      void this.run()
    }, wait).unref()
  }

  /** One run at a time; never throws. */
  run(): Promise<void> {
    this.running = this.running.then(async () => {
      for (const machine of this.deps.machines()) {
        try {
          await this.sweep(machine)
        } catch (error) {
          this.deps.log(`cleanup: the temporary files of the sessions on ${machine} were not cleaned: ${englishOf(noticeOf(error))}`)
        }
      }
    })
    return this.running
  }

  private async sweep(machine: string): Promise<void> {
    const temp = this.deps.temp(machine)
    const folders = temp === undefined ? [] : await temp.list()
    if (folders.length === 0) return
    const targets = await this.due(folders)
    if (targets.length > 0) await temp!.clean(targets)
  }

  private async due(folders: TempFolder[]): Promise<TempTarget[]> {
    const launched = new Sessions<LaunchEntry>()
    for (const entry of this.deps.launches()) launched.add(entry.sessionId, entry)
    const chats = new Sessions<number>()
    for (const chat of await this.deps.chats()) chats.add(chat.sessionId, chat.lastAt)

    const cutoff = this.deps.now() - TEMP_IDLE_MS
    const targets: TempTarget[] = []
    const tasks = new Map<string, { entry: LaunchEntry; folder: TempFolder }[]>()
    for (const folder of folders) {
      const { home, job } = folder
      const lastAt = chats.of(folder)
      const entry = launched.of(folder)
      if (lastAt !== undefined) {
        if (lastAt < cutoff) targets.push({ home, job, idleBefore: cutoff })
      } else if (entry !== undefined && isOwnName(entry.task)) {
        targets.push({ home, job, idleBefore: cutoff })
      } else if (entry !== undefined) {
        tasks.set(entry.project, [...(tasks.get(entry.project) ?? []), { entry, folder }])
      }
    }

    for (const [project, held] of tasks) {
      const statuses = await this.deps.statuses(project, [...new Set(held.map(({ entry }) => entry.task))])
      const skipped = new Set(this.deps.skipped(project))
      for (const { entry, folder: { home, job } } of held) {
        const status = statuses.get(entry.task)
        if (status === undefined) continue
        if (status?.category === 'Won') targets.push({ home, job })
        else if (status === null || status.category === 'Lost' || skipped.has(entry.task)) targets.push({ home, job, idleBefore: cutoff })
      }
    }
    return targets
  }
}
