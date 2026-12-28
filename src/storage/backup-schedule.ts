import { mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { fail, notice, type Notice } from '../notice/notice.js'
import { BackupError, checkOf, closeCopies, lastChecked, ownName, rotate, type CopyCheck, type CopyJob } from './backup.js'
import type { BackupView } from './backup-model.js'
import { rowsTextOf } from './copy.js'
import { databaseVersion, type Database } from './database.js'
import type { SavedRows } from './saved-rows.js'

// The service's daily copy of the state database (BTN-1083): the rows are read here, the copy is written and checked
// on its own thread. So is the copy of the rows the start saved before the schema steps (BTN-2286). `docs/storage/backup.md`.

const MINUTE = 60_000
export const BACKUP_FIRST_LOOK_MS = 5 * MINUTE
export const BACKUP_LOOK_EVERY_MS = 10 * MINUTE
/** A copy is made when the newest checked one is older than this. */
export const BACKUP_EVERY_MS = 24 * 60 * MINUTE
/** A failed copy is tried again after this. */
export const BACKUP_RETRY_MS = 60 * MINUTE

export interface BackupSettings {
  /** The copies' folder, resolved: the setting or its default. */
  dir: string
  keep: number
}

export interface BackupsOptions {
  db: Database
  /** The attachments' folder of the database. */
  files: string
  /** The memory repositories' folder of the database. */
  memory?: string
  /** The rows saved before schema steps that are no copy yet, oldest first (`savedRows`). */
  saved?: () => SavedRows[]
  /** Read at each copy and each view: the settings change on the fly. */
  settings: () => BackupSettings
  /** Writes and checks the copy away from the event loop; `signal` aborts it at the service's stop. */
  run: (job: CopyJob, signal: AbortSignal) => Promise<CopyCheck>
  log: (line: string) => void
  /** The view changed. */
  changed: () => void
  now?: () => Date
}

export class Backups {
  private timer: NodeJS.Timeout | null = null
  private running: Promise<void> | null = null
  private failure: Notice | null = null
  private failedAt = 0
  /** Of the saved rows' copy, apart from the daily one's: a daily copy that succeeds does not make up for it. */
  private savedFailure: Notice | null = null
  private savedFailedAt = 0
  private last: { dir: string; at: string | null } | null = null
  private readonly abort = new AbortController()

  constructor(private readonly options: BackupsOptions) {}

  start(): void {
    this.closeOld()
    void this.copySaved()
    this.timer = setTimeout(() => this.tick(), BACKUP_FIRST_LOOK_MS)
    this.timer.unref()
  }

  async stop(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.abort.abort()
    await this.running
  }

  /** The rows were not saved before the schema steps at the start: shown until a copy succeeds. */
  failedAtStart(failure: Notice): void {
    this.failure = failure
  }

  view(): BackupView {
    const { dir } = this.options.settings()
    return { dir, at: this.lastAt(dir), running: this.running !== null, failure: this.failure ?? this.savedFailure }
  }

  /**
   * Makes the copies of the saved rows, then the daily one when the newest checked copy is older than a day; a failed
   * one waits for its retry.
   */
  async look(): Promise<void> {
    await this.copySaved()
    if (this.running !== null || this.abort.signal.aborted) return
    const now = this.now().getTime()
    const { dir } = this.options.settings()
    this.last = null
    const at = this.lastAt(dir)
    if (at !== null && now - Date.parse(at) < BACKUP_EVERY_MS) return
    if (this.failedAt > 0 && now - this.failedAt < BACKUP_RETRY_MS) return
    this.begin(() => this.copy())
    await this.running
  }

  /** Starts a copy, after those of the saved rows, and returns at once; refused while one runs. */
  copyNow(): void {
    if (this.running !== null) throw fail('storage.backupRunning', {})
    this.begin(async () => {
      await this.copies()
      if (!this.abort.signal.aborted) await this.copy()
    })
  }

  /** The copy under way, if any, ended. */
  async idle(): Promise<void> {
    await this.running
  }

  private tick(): void {
    void this.look().finally(() => {
      if (this.abort.signal.aborted) return
      this.timer = setTimeout(() => this.tick(), BACKUP_LOOK_EVERY_MS)
      this.timer.unref()
    })
  }

  private async copySaved(): Promise<void> {
    if (this.running !== null || this.abort.signal.aborted || this.saved().length === 0) return
    if (this.savedFailedAt > 0 && this.now().getTime() - this.savedFailedAt < BACKUP_RETRY_MS) return
    this.begin(() => this.copies())
    await this.running
  }

  private begin(work: () => Promise<void>): void {
    this.running = work().finally(() => {
      this.running = null
      this.last = null
      this.closeOld()
      this.options.changed()
    })
    this.options.changed()
  }

  /** At the start and after each copy: a copy that stays open to others has only the log to tell of it. */
  private closeOld(): void {
    const { dir } = this.options.settings()
    const open = closeCopies(dir)
    if (open !== null) this.options.log(`storage: the copies in ${dir} stay readable by other users: ${open}`)
  }

  /** A copy of each file of saved rows, named by the time they were read; the file goes only once its copy is checked. */
  private async copies(): Promise<void> {
    const { db, files, memory, run, log } = this.options
    for (const { file, name, version } of this.saved()) {
      if (this.abort.signal.aborted) return
      const { dir, keep } = this.options.settings()
      const target = join(dir, name)
      try {
        // A checked copy already there: the service ended before it removed the file.
        if (checkOf(target) === null) {
          rmSync(target, { recursive: true, force: true })
          mkdirSync(dir, { recursive: true })
          const { rows } = await db.query<{ sha256: string }>('select distinct sha256 from builtin_files')
          const recorded = rows.map(({ sha256 }) => sha256)
          const check = await run({ rows: { file }, version, dir: target, files, memory, recorded }, this.abort.signal)
          const lost = check.removed === undefined ? '' : `, ${check.removed.length} more deleted since the rows were read`
          log(`storage: the copy before the schema steps from ${version} is checked in ${target}: ${check.files} files${lost}`)
        }
      } catch (error) {
        rmSync(target, { recursive: true, force: true })
        if (this.abort.signal.aborted) return
        this.savedFailure = this.failed(`the copy before the schema steps from ${version} into ${target}`, error, `; its rows stay in ${file}`)
        this.savedFailedAt = this.now().getTime()
        return
      }
      this.failure = null
      this.failedAt = 0
      try {
        rmSync(file, { force: true })
        const gone = rotate(dir, keep)
        if (gone.length > 0) log(`storage: removed the older copies ${gone.join(', ')}`)
      } catch (error) {
        log(`storage: ${file} or an older copy is not removed: ${messageOf(error)}`)
      }
    }
    this.savedFailure = null
    this.savedFailedAt = 0
  }

  private failed(what: string, error: unknown, after = ''): Notice {
    const stage = error instanceof BackupError ? error.stage : 'copy'
    this.options.log(`storage: ${what} failed at the ${stage}: ${messageOf(error)}${after}`)
    return notice(stage === 'check' ? 'storage.backupCheckFailed' : 'storage.backupFailed', {})
  }

  private saved(): SavedRows[] {
    return this.options.saved?.() ?? []
  }

  private async copy(): Promise<void> {
    const { db, files, memory, run, log } = this.options
    const { dir, keep } = this.options.settings()
    let target: string | null = null
    try {
      mkdirSync(dir, { recursive: true })
      const from = performance.now()
      const rows = await rowsTextOf(db)
      const version = await databaseVersion(db)
      log(`storage: the backup read the database in ${Math.round(performance.now() - from)} ms`)
      target = join(dir, ownName(this.now(), version))
      const check = await run({ rows, version, dir: target, files, memory }, this.abort.signal)
      const gone = rotate(dir, keep)
      log(`storage: the backup ${target} is checked: ${Object.keys(check.tables).length} tables, ${check.files} files${gone.length > 0 ? `; removed ${gone.join(', ')}` : ''}`)
      this.failure = null
      this.failedAt = 0
    } catch (error) {
      if (target !== null) rmSync(target, { recursive: true, force: true })
      if (this.abort.signal.aborted) return
      this.failure = this.failed(`the backup into ${target ?? dir}`, error)
      this.failedAt = this.now().getTime()
    }
  }

  private lastAt(dir: string): string | null {
    if (this.last?.dir !== dir) this.last = { dir, at: lastChecked(dir)?.check?.at ?? null }
    return this.last.at
  }

  private now(): Date {
    return this.options.now?.() ?? new Date()
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const fromSources = import.meta.url.endsWith('.ts')
// The sources under tsx, the compiled `dist/src/storage/` from the build.
const workerFile = new URL(`./backup-worker${fromSources ? '.ts' : '.js'}`, import.meta.url)
// The sources' `./backup.js` imports resolve only through tsx's loader; a thread inherits it under `npm start` but not
// under vitest, whose resolver stays on its own thread (the e2e service, BTN-1259). Replacing the inherited flags keeps
// tsx from being registered twice; the build needs no loader.
const workerArgv = fromSources ? ['--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href] : undefined

/** What the backup's thread answers: the check, or the stage that failed. */
export type CopyAnswer = { check: CopyCheck } | { stage: BackupError['stage']; error: string }

/** `Backups`' `run` of the service: the copy on its own thread, terminated on abort. */
export function copyOnThread(job: CopyJob, signal: AbortSignal): Promise<CopyCheck> {
  return new Promise((resolve, reject) => {
    // The service stopped while the rows were read: `abort` does not fire again.
    if (signal.aborted) return reject(new BackupError('copy', 'the service is stopping'))
    const thread = new Worker(workerFile, { workerData: job, execArgv: workerArgv })
    let answer: CopyAnswer | null = null
    const onAbort = () => void thread.terminate()
    signal.addEventListener('abort', onAbort, { once: true })
    thread.on('message', (message: CopyAnswer) => {
      answer = message
      void thread.terminate()
    })
    thread.on('error', (error) => {
      answer ??= { stage: 'copy', error: error.stack ?? error.message }
    })
    thread.on('exit', () => {
      signal.removeEventListener('abort', onAbort)
      if (answer !== null && 'check' in answer) resolve(answer.check)
      else reject(new BackupError(answer?.stage ?? 'copy', answer?.error ?? 'the thread ended without an answer'))
    })
  })
}
