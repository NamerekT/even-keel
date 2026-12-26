import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { viewOf, type DownloadRow, type DownloadsAsk, type DownloadsView, type TabDownload } from '../browser/download-list.js'
import { fail } from '../notice/notice.js'
import { sameJson } from '../machine/facts.js'

const SAVE_MS = 1_000

/** What one computer last told of its files: a machine by its id, a desktop app by its device. */
interface Told {
  /** Set for a desktop app: the device it signed in as, `null` — none. Its files are its person's alone. */
  app?: { device: string | null }
  files: TabDownload[]
}

export interface DownloadBookDeps {
  /** By machine, what its tabs have taken; `undefined` — it has told nothing yet. */
  machines: () => ReadonlyArray<[machine: string, files: TabDownload[] | undefined]>
  connected: (machine: string) => boolean
  appConnected: (device: string | undefined) => boolean
  /** Whether the viewer's device is of the same person as the app's. */
  same: (device: string | undefined, viewer: string | undefined) => boolean
}

export interface FoundDownload {
  file: DownloadRow
  /** The machine that has it, or the app's device. */
  at: { machine: string } | { app: string | undefined }
}

/**
 * The downloads of every chat as the hub knows them (BTN-2479, `docs/browser/files.md`): each computer's word on its own
 * files, kept so that the list stands while that computer is away.
 */
export class DownloadBook {
  private readonly sources = new Map<string, Told>()
  private saving: NodeJS.Timeout | undefined

  constructor(
    private readonly file: string | undefined,
    private readonly deps: DownloadBookDeps,
  ) {
    if (file === undefined) return
    try {
      for (const [source, told] of Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, Told>)) this.sources.set(source, told)
    } catch {
      // None yet, or a file cut short: the computers tell again.
    }
  }

  /** Takes what the machines' facts say now. */
  settle(): void {
    for (const [machine, files] of this.deps.machines()) {
      if (files !== undefined) this.keep(machine, { files })
    }
  }

  appTold(device: string | undefined, files: TabDownload[]): void {
    this.keep(appSource(device), { app: { device: device ?? null }, files })
  }

  view(project: string, chat: string, viewer: string | undefined, ask: DownloadsAsk): DownloadsView {
    return viewOf(this.rows(project, chat, viewer).map((each) => each.file), ask)
  }

  find(project: string, chat: string, viewer: string | undefined, id: string): FoundDownload {
    const found = this.rows(project, chat, viewer).find((each) => each.file.id === id)
    if (found === undefined) throw fail('browser.fileGone', {})
    if (found.file.away !== undefined) throw fail(found.file.away === 'app' ? 'browser.appOffline' : 'browser.fileMachineOffline', {})
    return found
  }

  private rows(project: string, chat: string, viewer: string | undefined): FoundDownload[] {
    this.settle()
    return [...this.sources].flatMap(([source, { app, files }]) => {
      const device = app?.device ?? undefined
      if (app !== undefined && !(device === viewer || this.deps.same(device, viewer))) return []
      const away = app === undefined ? (this.deps.connected(source) ? undefined : 'machine') : this.deps.appConnected(device) ? undefined : 'app'
      const at = app === undefined ? { machine: source } : { app: device }
      return files.filter((file) => file.project === project && file.chat === chat).map((file) => ({ file: { ...file, ...(away !== undefined && { away }) }, at }))
    })
  }

  private keep(source: string, told: Told): void {
    if (sameJson(this.sources.get(source)?.files ?? [], told.files)) return
    this.sources.set(source, told)
    if (this.file === undefined) return
    this.saving ??= setTimeout(() => this.flush(), SAVE_MS)
    this.saving.unref?.()
  }

  flush(): void {
    if (this.saving === undefined || this.file === undefined) return
    clearTimeout(this.saving)
    this.saving = undefined
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      writeFileSync(`${this.file}.tmp`, JSON.stringify(Object.fromEntries(this.sources)), { mode: 0o600 })
      renameSync(`${this.file}.tmp`, this.file)
    } catch {
      // The list in memory goes on; the next change tries again.
    }
  }
}

const appSource = (device: string | undefined): string => `app:${device ?? ''}`
