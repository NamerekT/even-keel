import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { TabDownload } from './download-list.js'

/** How many files one chat's list remembers; the oldest goes first. */
export const KEPT_PER_CHAT = 500
const SAVE_MS = 500

export interface DownloadRecord extends TabDownload {
  /** Where its bytes lie on this computer, inside `root`. */
  path?: string
  root?: string
  /** It lies in a folder of the person's own, outside what we keep: never ours to delete. */
  own?: boolean
}

export interface DownloadControl {
  cancel(): void
  /** Takes the address again in its tab; throws a notice when the tab is gone. */
  retry(): Promise<void>
}

/**
 * The files the tabs of this computer have taken (BTN-2479), kept past their tabs: of a browser of a machine or of the
 * desktop app. The bytes of an app's ones are copied into `keptDir`, which goes with their records.
 */
export class DownloadRecords {
  private readonly records = new Map<string, DownloadRecord>()
  private readonly controls = new Map<string, DownloadControl>()
  private readonly listeners = new Set<() => void>()
  private saving: NodeJS.Timeout | undefined

  constructor(
    private readonly dir: string,
    private readonly perChat: number = KEPT_PER_CHAT,
  ) {
    try {
      for (const each of JSON.parse(readFileSync(this.file, 'utf8')) as DownloadRecord[]) {
        // Nobody brings the rest of it any more.
        this.records.set(each.id, each.state === 'coming' ? { ...each, state: 'broken' } : each)
      }
    } catch {
      // None yet, or a file cut short: the list starts over.
    }
  }

  get keptDir(): string {
    return join(this.dir, 'kept')
  }

  private get file(): string {
    return join(this.dir, 'downloads.json')
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  add(record: DownloadRecord, control: DownloadControl): void {
    this.records.set(record.id, record)
    this.controls.set(record.id, control)
    const chat = [...this.records.values()].filter((each) => each.project === record.project && each.chat === record.chat)
    for (const old of chat.slice(0, Math.max(0, chat.length - this.perChat))) this.drop(old)
    this.changed()
  }

  update(id: string, patch: Partial<DownloadRecord>): void {
    const record = this.records.get(id)
    if (record === undefined) return
    this.records.set(id, { ...record, ...patch })
    this.changed()
  }

  remove(id: string): void {
    const record = this.records.get(id)
    if (record === undefined) return
    this.drop(record)
    this.changed()
  }

  find(id: string): DownloadRecord | undefined {
    return this.records.get(id)
  }

  control(id: string): DownloadControl | undefined {
    return this.controls.get(id)
  }

  /** As the page lists them: no paths, an address only for one to take again, a file deleted since as such. */
  list(): TabDownload[] {
    return [...this.records.values()].map(({ path, root: _, own: __, url, ...each }) => ({
      ...each,
      state: each.state === 'ready' && (path === undefined || !existsSync(path)) ? 'gone' : each.state,
      ...(url !== undefined && (each.state === 'broken' || each.state === 'tooLarge') && { url }),
    }))
  }

  /** The files of the person's own folder that are still where they were put. */
  here(): string[] {
    return [...this.records.values()].filter((each) => each.own === true && each.state === 'ready' && each.path !== undefined && existsSync(each.path)).map((each) => each.id)
  }

  /** Writes what waits to be written. */
  flush(): void {
    if (this.saving === undefined) return
    clearTimeout(this.saving)
    this.saving = undefined
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      writeFileSync(`${this.file}.tmp`, JSON.stringify([...this.records.values()]), { mode: 0o600 })
      renameSync(`${this.file}.tmp`, this.file)
    } catch {
      // The list in memory goes on; the next change tries again.
    }
  }

  private drop(record: DownloadRecord): void {
    this.records.delete(record.id)
    this.controls.delete(record.id)
    if (record.root === this.keptDir && record.path !== undefined) rmSync(record.path, { force: true })
  }

  private changed(): void {
    this.saving ??= setTimeout(() => this.flush(), SAVE_MS)
    this.saving.unref?.()
    for (const each of [...this.listeners]) each()
  }
}
