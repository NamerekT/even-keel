import { randomUUID } from 'node:crypto'
import { constants, existsSync, mkdirSync, statSync } from 'node:fs'
import { copyFile, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DownloadRecords } from '../../src/browser/download-records.js'
import { savedName } from '../../src/browser/downloads.js'
import { samePath } from '../../src/paths.js'
import { freeName } from '../../src/sessions/inbox.js'
import type { AppDownloadNews, AppDownloadsState } from '../../web/src/desktop/bridge.js'
import type { Settings } from './settings.js'

export type DownloadsSettings = Pick<Settings, 'downloadsFolder' | 'downloadsAsked'>

export interface PersonDownloadsDeps {
  /** The system's own Downloads. */
  system(): string
  settings: { readonly current: DownloadsSettings; save(change: Partial<DownloadsSettings>): void }
  /** Shows a file in its folder. */
  reveal(path: string): void
  /** `state` may be another now. */
  changed(): void
  /** A news of no page of its own: of a tab's file or of a move. */
  say(news: AppDownloadNews): void
}

/** What we use of Electron's `DownloadItem`. */
export interface PageItem {
  getFilename(): string
  setSavePath(path: string): void
  cancel(): void
  on(event: 'updated', listener: (event: unknown, state: 'progressing' | 'interrupted') => void): unknown
  once(event: 'done', listener: (event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void): unknown
}

/**
 * Where the files the person downloads in the app lie (`docs/desktop/tabs.md`): one folder of this computer. A file of
 * that folder is the person's: nothing here deletes it, a move on their own answer aside.
 */
export class PersonDownloads {
  private records: DownloadRecords | undefined
  /** The files of this run, by their ids. */
  private readonly files = new Map<string, string>()
  /** Those saved before the person has answered where they go. */
  private readonly waiting = new Set<string>()
  /** The paths of the page's files still on their way, in small letters. */
  private readonly coming = new Set<string>()

  constructor(private readonly deps: PersonDownloadsDeps) {}

  /** The files of the tabs of the app: its list tells which of them lie here. */
  follow(records: DownloadRecords): void {
    this.records = records
    records.onChange(() => this.deps.changed())
  }

  state(): AppDownloadsState {
    const { downloadsFolder: chosen, downloadsAsked } = this.deps.settings.current
    return {
      folder: chosen ?? this.deps.system(),
      system: chosen === null,
      missing: chosen !== null && !isFolder(chosen),
      ask: !downloadsAsked && this.waiting.size > 0,
      here: this.records?.here() ?? [],
    }
  }

  /** A file a tab of the app has taken, copied into the folder. */
  async take(id: string, from: string, wanted: string): Promise<{ name: string; path: string; size: number }> {
    const { dir, missing } = this.folder()
    const news = { id, from: 'tab' as const, missing }
    let path: string
    try {
      path = await this.copy(from, dir, wanted)
    } catch (error) {
      this.deps.say({ ...news, name: savedName(wanted), what: 'failed' })
      throw error
    }
    const { size } = await stat(path)
    const name = basename(path)
    this.files.set(id, path)
    if (missing) this.deps.say({ ...news, name, what: 'saved' })
    this.wait(id)
    return { name, path, size }
  }

  /** A download of a link of the hub's page: saved with no dialog, and `say` tells how it ended. */
  fromPage(item: PageItem, say: (news: AppDownloadNews) => void): void {
    const { dir, missing } = this.folder()
    const id = `page:${randomUUID()}`
    const path = this.free(dir, item.getFilename())
    const early = !this.deps.settings.current.downloadsAsked
    this.coming.add(path.toLowerCase())
    item.setSavePath(path)
    // Nobody is there to resume it.
    item.on('updated', (_event, state) => void (state === 'interrupted' && item.cancel()))
    item.once('done', (_event, state) => {
      this.coming.delete(path.toLowerCase())
      const news = { id, name: basename(path), from: 'page' as const, missing }
      if (state !== 'completed') return say({ ...news, what: 'failed' })
      this.files.set(id, path)
      if (early) {
        // The answer may have come while the file was on its way.
        if (this.deps.settings.current.downloadsAsked) void this.move(id, this.folder().dir)
        else this.wait(id)
      }
      say({ ...news, what: 'saved' })
    })
  }

  /** The person picks the folder; the files that waited for the answer move there. */
  async choose(pick: (folder: string) => Promise<string | null>): Promise<void> {
    const picked = await pick(this.folder().dir)
    if (picked === null) return
    const waiting = [...this.waiting]
    this.waiting.clear()
    this.deps.settings.save({ downloadsFolder: samePath(picked, this.deps.system()) ? null : picked, downloadsAsked: true })
    for (const id of waiting) await this.move(id, picked)
    this.deps.changed()
  }

  /** The person leaves the folder as it is. */
  stay(): void {
    this.waiting.clear()
    this.deps.settings.save({ downloadsAsked: true })
    this.deps.changed()
  }

  show(id: string): boolean {
    const path = this.fileOf(id)
    if (path === null) return false
    this.deps.reveal(path)
    return true
  }

  /** The person's file of this id where it lies now; `null` — none, or it is not there any more. */
  fileOf(id: string): string | null {
    const record = this.records?.find(id)
    const path = this.files.get(id) ?? (record?.own === true ? record.path : undefined)
    if (path !== undefined && existsSync(path)) return path
    // The list is told of anew, and its row says that the file is gone.
    if (record !== undefined) this.records!.update(id, {})
    return null
  }

  private wait(id: string): void {
    if (!this.deps.settings.current.downloadsAsked) this.waiting.add(id)
    this.deps.changed()
  }

  /** Where the next file goes; `missing` — the chosen folder is gone and it is the system's. */
  private folder(): { dir: string; missing: boolean } {
    const chosen = this.deps.settings.current.downloadsFolder
    if (chosen !== null && isFolder(chosen)) return { dir: chosen, missing: false }
    const dir = this.deps.system()
    mkdirSync(dir, { recursive: true })
    return { dir, missing: chosen !== null }
  }

  private free(dir: string, wanted: string, tried: ReadonlySet<string> = new Set()): string {
    const taken = (name: string): boolean => {
      const path = join(dir, name)
      return tried.has(path) || this.coming.has(path.toLowerCase()) || existsSync(path)
    }
    return join(dir, freeName(savedName(wanted), taken))
  }

  /** Copies under a free name, over nothing; the path there. */
  private async copy(from: string, dir: string, wanted: string): Promise<string> {
    const tried = new Set<string>()
    for (;;) {
      const path = this.free(dir, wanted, tried)
      try {
        await copyFile(from, path, constants.COPYFILE_EXCL)
        return path
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          await rm(path, { force: true }).catch(() => {})
          throw error
        }
        tried.add(path)
      }
    }
  }

  private async move(id: string, dir: string): Promise<void> {
    const from = this.files.get(id)
    if (from === undefined || samePath(dirname(from), dir) || !existsSync(from)) return
    let to: string | undefined
    try {
      // A copy and a removal: a rename would write over, and another disk takes none.
      to = await this.copy(from, dir, basename(from))
      await rm(from)
    } catch {
      if (to !== undefined) await rm(to, { force: true }).catch(() => {})
      return this.deps.say({ id, name: basename(from), from: id.startsWith('page:') ? 'page' : 'tab', what: 'stayed', missing: false })
    }
    this.files.set(id, to)
    this.records?.update(id, { path: to, root: dir, name: basename(to) })
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
