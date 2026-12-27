import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { releaseOwn } from '../storage/claim.js'
import type { TrackerPlace } from '../tracker/source.js'
import { TALLY_DISABLED, TALLY_UNCHOSEN, type TallyHealth, type TallyMode } from './mode.js'
import { readerSettings, type ReaderSettings } from './model.js'
import { HALTED, TALLY_SCHEMA_VERSION } from './tally-schema.js'

// Tally inside the service (BTN-70): the collector runs every few minutes on a thread of its own, and in the local mode
// the database is PGlite in <state>/tally, owned by another thread and served on a loopback port.

export type HostRequest = { type: 'close' }
export type HostMessage = { type: 'ready'; settings: ReaderSettings } | { type: 'failed'; error: string } | { type: 'closed' }

// settings null — the server database from the environment, as the writer role.
export interface CollectRun {
  /** The code of Even Keel: `tally/tally.config.json`. */
  root: string
  /** Its data: `state/` and the config of an install from before BTN-199 (BTN-265). */
  home: string
  settings: ReaderSettings | null
  huly: HulyProfiles
  trackers: TimeTracker[]
  /** The schema version this service loaded at its start: a worker built later with more steps halts (BTN-1208). */
  schema: number
}

/** A profile of a tracker that takes a task's time (`TrackerAdapter.logsTime`, EKR-35): the collector writes through it. */
export interface TimeTracker {
  kind: string
  values: Record<string, string>
  /** Its projects' places by id, as the adapter's `setup` takes them. */
  places: Record<string, TrackerPlace>
  /** The task id prefixes of its projects. */
  prefixes: string[]
}

/** The Huly profiles' values the collector reads task titles and writes times with (BTN-200), not the environment's. */
export interface HulyProfiles {
  /** By the key of each project on Huly: the profile it runs on. */
  projects: Record<string, Record<string, string>>
  /** The default Huly profile, for a task of a project the config no longer has; `null` — none. */
  fallback: Record<string, string> | null
  /** The task id prefixes of projects and feeds on another tracker (BTN-66): Huly is not asked for them, nor the fallback. */
  elsewhere?: string[]
  /**
   * The task id prefixes of every project and feed now (BTN-1497): an old id a switch off the built-in tracker left
   * behind belongs to the project or feed that gives its prefix.
   */
  prefixes?: string[]
  /** Every Huly profile by its id: a task launched through one is asked with it, whatever its project runs on now. */
  byId?: Record<string, Record<string, string>>
}

export interface TallyOptions {
  /** `off` and `null` (not chosen) neither collect nor open a database (BTN-247). */
  mode: TallyMode | null
  root: string
  home: string
  stateDir: string
  env: Record<string, string | undefined>
  intervalMs: number
  firstDelayMs: number
  /** Read at each pass: the address changes on the fly. */
  evenKeelUrl: () => string
  /** Read at each pass: the profiles change on the fly. */
  huly: () => HulyProfiles
  /** Read at each pass, like `huly`. */
  trackers: () => TimeTracker[]
  log: (message: string) => void
  /** Each run's end and a failed open of the embedded database: `health()` changed. */
  changed?: () => void
  /** A run ended without halting: what the hub computes over the rows (the stored attribution) is refreshed. */
  ran?: () => void
}

const HOST_CLOSE_MS = 10_000
// The sources under tsx, the compiled `dist/tally/src/` from the build (the npm package).
const workerFile = (name: string) => new URL(`../../tally/src/${name}${import.meta.url.endsWith('.ts') ? '.ts' : '.js'}`, import.meta.url)

export class TallyService {
  readonly reader: ReaderSettings | string | Promise<ReaderSettings>
  private readonly local: Promise<ReaderSettings> | null = null
  private host: Worker | null = null
  private running: Worker | null = null
  private timer: NodeJS.Timeout | null = null
  private stopped = false
  private collecting = false
  private last: { at: string; code: number } | null = null

  constructor(private readonly options: TallyOptions) {
    const { mode } = options
    if (mode !== 'local') {
      this.reader = mode === 'server' ? readerSettings(options.env) : mode === 'off' ? TALLY_DISABLED : TALLY_UNCHOSEN
      return
    }
    this.local = this.openHost()
    this.local.catch((error: unknown) => {
      options.log(`tally: the local database did not open: ${(error as Error).message}`)
      this.collecting = false
      options.changed?.()
    })
    this.reader = this.local
  }

  start(): void {
    const { env, log, mode } = this.options
    if (mode === null || mode === 'off') {
      log(mode === null ? 'tally: stats are not set up yet, the service does not collect' : 'tally: stats are off')
      return
    }
    if (mode === 'server' && (!env.TALLY_DB_HOST || !env.TALLY_WRITER_PASSWORD || !env.TALLY_DB_NAME)) {
      log('tally: TALLY_DB_HOST, TALLY_DB_NAME or TALLY_WRITER_PASSWORD is not set, the service does not collect')
      return
    }
    this.collecting = true
    this.schedule(this.options.firstDelayMs)
  }

  health(): TallyHealth {
    const lastRunAt = this.last?.at ?? null
    if (this.last?.code === HALTED) return { state: 'halted', lastRunAt }
    if (!this.collecting) return { state: 'off', lastRunAt }
    if (this.last === null) return { state: 'waiting', lastRunAt }
    return { state: this.last.code === 0 ? 'ok' : 'failed', lastRunAt }
  }

  /**
   * Where the rows of machines elsewhere are written (BTN-1280): the database this service collects into, as its
   * writer. `null` — it collects nothing now: stats off, not chosen, short of the server's variables, or the local
   * database did not open.
   */
  async writer(): Promise<ReaderSettings | null> {
    if (!this.collecting || this.stopped) return null
    if (this.local !== null) return this.local.catch(() => null)
    const { env } = this.options
    return { host: env.TALLY_DB_HOST!, port: Number(env.TALLY_DB_PORT || 5432), database: env.TALLY_DB_NAME!, user: env.TALLY_WRITER_USER || 'tally_writer', password: env.TALLY_WRITER_PASSWORD! }
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer !== null) clearTimeout(this.timer)
    await this.running?.terminate()
    const host = this.host
    if (host === null) return
    await new Promise<void>((done) => {
      const timeout = setTimeout(done, HOST_CLOSE_MS)
      host.on('message', (message: HostMessage) => {
        if (message.type !== 'closed') return
        clearTimeout(timeout)
        done()
      })
      host.postMessage({ type: 'close' } satisfies HostRequest)
    })
    await host.terminate()
    // A thread terminated mid-open leaves its claim without a port, which would hold the folder from the next one.
    releaseOwn(this.hostDir)
  }

  private get hostDir(): string {
    return join(this.options.stateDir, 'tally')
  }

  private openHost(): Promise<ReaderSettings> {
    const host = new Worker(workerFile('host-worker'), { workerData: { dir: this.hostDir } })
    this.host = host
    return new Promise((resolve, reject) => {
      host.on('message', (message: HostMessage) => {
        if (message.type === 'ready') resolve(message.settings)
        if (message.type === 'failed') reject(new Error(message.error))
      })
      host.on('error', reject)
      host.on('exit', (code) => {
        reject(new Error(`its thread exited with code ${code}`))
        if (!this.stopped) this.options.log(`tally: the local database thread exited (code ${code}), stats are off until a restart`)
      })
    })
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return
    this.timer = setTimeout(() => void this.collect(), delayMs)
    this.timer.unref()
  }

  // The next run starts an interval after this one started, and never while it is still going.
  private async collect(): Promise<void> {
    const started = Date.now()
    let settings: ReaderSettings | null = null
    if (this.local !== null) {
      try {
        settings = await this.local
      } catch {
        return
      }
    }
    const { root, home, env, evenKeelUrl, huly, trackers, log } = this.options
    const run = new Worker(workerFile('collect-worker'), {
      workerData: { root, home, settings, huly: huly(), trackers: trackers(), schema: TALLY_SCHEMA_VERSION } satisfies CollectRun,
      env: { ...process.env, EVEN_KEEL_URL: env.EVEN_KEEL_URL ?? evenKeelUrl() },
    })
    this.running = run
    let code = 1
    run.on('message', (exit: number) => {
      code = exit
      void run.terminate()
    })
    run.on('error', (error) => log(`tally: ${error.stack ?? error.message}`))
    run.on('exit', () => {
      this.running = null
      this.last = { at: new Date().toISOString(), code }
      this.options.changed?.()
      if (code !== HALTED && !this.stopped) this.options.ran?.()
      if (code !== HALTED) this.schedule(Math.max(0, this.options.intervalMs - (Date.now() - started)))
    })
  }
}
