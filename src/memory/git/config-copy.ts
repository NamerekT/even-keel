import { type FSWatcher, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { linkAgentSkills } from '../../account/agent-skills.js'
import { configStore, settleStores } from '../../account/share.js'
import { notice } from '../../notice/notice.js'
import type { ConfigConflictView } from '../../state.js'
import { CONFIG_FILES, ConfigFiles } from './config-files.js'
import { pendingConflicts } from './conflicts.js'
import { MemorySync, type MemorySyncDeps, type SyncOutcome } from './sync.js'
import { watchWhileThere } from './watch.js'

/** The repository id of the global configuration among the projects' memory repositories (BTN-1690). */
export const CONFIG_REPOSITORY = 'config'

/** Of each version of a conflict, this much goes to the page: the banner's tip shows it whole. */
export const CONFIG_CONFLICT_TEXT = 16 * 1024

export interface ConfigCopyDeps {
  /** The global folder, `~/.claude`. */
  globalDir: string
  /** The configuration repository as git reaches it from here: a path on the hub, the link's relay on a machine. */
  remote: string
  author: string
  log(line: string): void
  git?: MemorySyncDeps['git']
  schedule?: MemorySyncDeps['schedule']
  /** Watches both the copy and the global folder; `(folder, changed, nested)`. */
  watch?: MemorySyncDeps['watch']
  pushed?(): void
  /** Its conflicts file was written: `conflicts` may say otherwise now. */
  conflictsSaved?(): void
  /**
   * The machine's "Own configuration" now (BTN-1745): its `CLAUDE.md` and `settings.json` stay out of the sync, the
   * rest syncs. Read at every sync; `syncNow` after a change applies it at once.
   */
  apart?(): boolean
}

/**
 * The user's global configuration kept as a working copy of the configuration repository on the hub and on every
 * machine (BTN-1690, `docs/sessions/memory.md`): `configStore` synced by a `MemorySync` of kind `config`, with
 * `CLAUDE.md` and `settings.json` of the global folder carried in and out of it by `ConfigFiles`. The stores of before
 * the config store are moved into it first (`settleStores`), and its skills are linked into `~/.agents/skills`.
 */
export class ConfigCopy {
  readonly folder: string
  private readonly sync: MemorySync
  private unwatch: (() => void) | null = null

  constructor(private readonly deps: ConfigCopyDeps) {
    this.folder = configStore(deps.globalDir)
    const apart = () => deps.apart?.() === true
    const files = new ConfigFiles({ globalDir: deps.globalDir, folder: this.folder, log: deps.log, apart })
    this.sync = new MemorySync({
      kind: 'config',
      folder: this.folder,
      remote: deps.remote,
      author: deps.author,
      log: deps.log,
      git: deps.git,
      schedule: deps.schedule,
      watch: deps.watch,
      pushed: deps.pushed,
      beforeCommit: () => {
        files.takeIn()
        this.linkSkills()
      },
      meetings: () => files.meetings(),
      apart: () => (apart() ? CONFIG_FILES : []),
      afterSync: () => {
        files.giveOut()
        this.linkSkills()
      },
      conflictsSaved: deps.conflictsSaved,
    })
  }

  start(): Promise<SyncOutcome> {
    settleStores(this.deps.globalDir, (line) => this.deps.log(line))
    this.linkSkills()
    try {
      this.unwatch = (this.deps.watch ?? watchGlobal)(this.deps.globalDir, () => this.sync.touched(), false)
    } catch (error) {
      this.deps.log(`config: ${this.deps.globalDir} cannot be watched, its CLAUDE.md and settings.json sync with the next sync: ${(error as Error).message}`)
    }
    return this.sync.start()
  }

  /** A sync now: a push from elsewhere, the link back. */
  syncNow(): Promise<SyncOutcome> {
    return this.sync.sync()
  }

  /**
   * The open conflicts a person settles, as the page shows them (BTN-1692). `nameOf` gives a machine's name by the id
   * its commits carry (EKR-166); a commit author it does not know, such as a host name of an older build, stays as it is.
   */
  conflicts(nameOf: (author: string) => string | undefined = () => undefined): ConfigConflictView[] {
    return pendingConflicts(this.folder)
      .filter((conflict) => conflict.human === true)
      .map((conflict) => {
        const machine = conflict.by === undefined ? null : (nameOf(conflict.by) ?? conflict.by)
        return {
          file: conflict.file,
          machine,
          since: conflict.since,
          notice:
            machine === null
              ? notice('memory.configConflictAnywhere', { file: conflict.file })
              : notice('memory.configConflict', { file: conflict.file, machine }),
          hash: conflict.hash,
          kept: cut(readFileSync(join(this.folder, conflict.file), 'utf8')),
          other: cut(conflict.otherText),
        }
      })
  }

  /** A person's choice for a conflict of `conflicts` (`MemorySync.settle`); `false` — it is settled or changed already. */
  settle(file: string, hash: string, take: 'kept' | 'other'): Promise<boolean> {
    return this.sync.settle(file, hash, take)
  }

  /**
   * The store's skills laid into `~/.claude/skills` and `~/.agents/skills`, at the start and around every sync
   * (`linkAgentSkills`): before the commit, so a skill deleted from `~/.claude/skills` leaves the store in it.
   */
  private linkSkills(): void {
    try {
      linkAgentSkills(this.deps.globalDir, this.deps.log)
    } catch (error) {
      this.deps.log(`skills: ~/.agents/skills not linked: ${(error as Error).message}`)
    }
  }

  stop(): void {
    this.unwatch?.()
    this.unwatch = null
    this.sync.stop()
  }
}

function cut(text: string): string {
  return text.length > CONFIG_CONFLICT_TEXT ? `${text.slice(0, CONFIG_CONFLICT_TEXT)}\n[…]` : text
}

/**
 * The global folder's own files and its `skills` (a skill deleted there, BTN-1736): everything else in it is the CLI's.
 * `skills` absent at the start, or removed and made anew, is watched once an event of the global folder names it: the
 * sync that lays it comes after the start (EKR-194). A watcher of a removed folder does not always close by itself
 * (Linux), so the folder is told from its successor by its `ino`.
 */
export function watchGlobal(folder: string, changed: () => void): () => void {
  const names = new Set<string>(CONFIG_FILES)
  const path = join(folder, 'skills')
  let skills: { watcher: FSWatcher; ino: number } | undefined
  let closed = false
  const watchSkills = () => {
    if (closed) return
    const ino = inoOf(path)
    if (skills !== undefined && skills.ino === ino) return
    skills?.watcher.close()
    skills = undefined
    if (ino === undefined) return
    try {
      skills = { watcher: watchWhileThere(path, {}, () => changed()), ino }
    } catch {
      // gone again: an event of the global folder names it once a sync lays it
    }
  }
  const watcher = watchWhileThere(folder, {}, (name) => {
    if (name === 'skills') watchSkills()
    else if (name !== null && names.has(name)) changed()
  })
  watchSkills()
  return () => {
    closed = true
    watcher.close()
    skills?.watcher.close()
  }
}

function inoOf(path: string): number | undefined {
  try {
    return statSync(path).ino
  } catch {
    return undefined
  }
}
