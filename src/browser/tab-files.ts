import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Download, ElementHandle, FileChooser, Locator, Page } from 'playwright-core'
import { fail } from '../notice/notice.js'
import { DOWNLOADS, saveDownload, savedName, type DownloadWatch } from './downloads.js'
import { BrowserRefused } from './engine.js'
import { NO_FOLDER } from './folder.js'
import type { Guard } from './gate.js'
import { CANCEL_CHOICE, FILE_FIELD, type FileField } from './in-page.js'
import type { DownloadRecord, DownloadRecords } from './download-records.js'
import { DROP_ASK, type FilesState } from './live.js'
import { pause, within } from './wait.js'

const FIELD_MS = 2_000
const BEGUN_POLL_MS = 20
/** How often a file on its way tells how far it is. */
const PROGRESS_MS = 500
/** The files one tab takes from its pages: a page may start them without end. */
export const MAX_DOWNLOADS = 50
/** Drops on their way at once; past them the oldest is forgotten. */
const MAX_DROPS = 10

export interface FileDeps {
  /** The session's folder. */
  folder: () => string | undefined
  /** Where the files of a person lie until the tab closes: the browser reads one only when the page sends it. */
  staging: string
  downloads: DownloadWatch
  /** The largest file a person gives, in bytes. */
  limit: number
  /** The largest file a page gives. */
  downloadLimit: number
  /** The list of the chat's files, which outlives the tab (BTN-2479). */
  records: DownloadRecords
  /** Whose tab it is. */
  whose: { project: string; chat: string }
  /** Who drives the tab as a download begins; the agent when not said. */
  by?: () => 'agent' | 'person'
  /** The session's folder is on another computer and the file soon leaves this one: the person's copy stays with `records`. */
  keeps?: boolean
  /** Where the person's own downloads go, in place of the session's folder; throws when the file cannot be put there. */
  own?: (id: string, from: string, name: string) => Promise<{ name: string; path: string; size: number }>
}

/** A person's files brought here, by the id each was given. */
interface Staged {
  staged: Map<string, string>
  bytes: number
}

interface Pending extends Staged {
  ask: NonNullable<FilesState['ask']>
  chooser: FileChooser
}

const fieldOf = (element: Locator | ElementHandle, timeout: number): Promise<FileField | null | undefined> =>
  within((element as ElementHandle).evaluate(new Function(`return ${FILE_FIELD}`)() as (element: unknown) => FileField | null), timeout)

/**
 * The files of one tab both ways (BTN-2211, `docs/browser/files.md`): what the session or a person gives to its pages, and
 * what the pages give to the session.
 */
export class TabFiles {
  private pending: Pending | undefined
  /** Whether the agent was told that the page asks for a file. */
  private asked = true
  private waiting: ((chooser: FileChooser) => void) | undefined
  private readonly saving = new Map<Promise<void>, string>()
  private readonly lines: string[] = []
  private readonly listeners = new Set<() => void>()
  private taken = 0
  /** Files on their way to be dropped on the page (BTN-2814), by the drop's id. */
  private readonly drops = new Map<string, Staged>()

  constructor(
    private readonly name: string,
    private readonly page: Page,
    private readonly guard: Guard,
    private readonly deps: FileDeps | undefined,
  ) {
    page.on('filechooser', (chooser) => void this.opened(chooser).catch(() => {}))
    page.on('download', (download) => this.download(download))
    // The field went with its document, and so did the place a drop was made at.
    page.on('domcontentloaded', () => {
      this.forget()
      this.drops.clear()
    })
    page.on('close', () => {
      this.forget()
      this.drops.clear()
      if (deps !== undefined) void rm(deps.staging, { recursive: true, force: true }).catch(() => {})
    })
  }

  state(): FilesState {
    return { ask: this.pending?.ask ?? null }
  }

  /** Tells every change of `state()`; the returned function ends it. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** What the next answer to the agent says once. */
  told(): string[] {
    const asks = this.asked ? [] : ['the page asks for a file: give it with {do:"attach",on:…,files:[…]}, where on is what was pressed, or go on without it']
    this.asked = true
    return [...this.lines.splice(0), ...asks, ...[...this.saving.values()].map((name) => `${JSON.stringify(name)} is still being downloaded: a later answer names the file`)]
  }

  /** How many downloads the tab's pages have begun. */
  get begun(): number {
    return this.taken
  }

  /** Waits for a download past the first `known`, `ms` at most. */
  async began(known: number, ms: number): Promise<void> {
    for (const until = Date.now() + ms; this.taken === known && Date.now() < until; ) await pause(BEGUN_POLL_MS)
  }

  /** Waits for the downloads that have begun, `ms` at most. */
  async downloaded(ms: number): Promise<void> {
    if (this.saving.size > 0) await within(Promise.all(this.saving.keys()), ms)
  }

  /** Gives files, by real paths, to the file field `element` or to the choice that a press on it opens; what was given, in words. */
  async attach(element: Locator, paths: string[], press: () => Promise<void>, timeout: number): Promise<string> {
    const names = paths.map((path) => basename(path))
    let handle = await element.elementHandle({ timeout })
    let field = await fieldOf(handle, timeout)
    if (field === undefined) throw new BrowserRefused('the page does not answer')
    if (field === null) {
      const chooser = await this.chooserOf(press, timeout)
      handle = chooser.element() as typeof handle
      field = await fieldOf(handle, timeout)
      if (field === null || field === undefined) throw new BrowserRefused('the page changed meanwhile and nothing was attached: look at it again')
    }
    if (field.folder) throw new BrowserRefused('the page takes only a whole folder there, which this browser does not give')
    if (field.disabled) throw new BrowserRefused('the file field is not enabled')
    if (!field.multiple && paths.length > 1) throw new BrowserRefused('the page takes one file there: name one')
    await this.guard.files(names, await this.addressOf(handle, field))
    try {
      await handle.setInputFiles(paths, { timeout })
    } catch {
      throw new BrowserRefused(this.page.isClosed() ? 'the tab is closed' : 'the page changed meanwhile and nothing was attached: look at it again')
    }
    this.forget()
    return `attached ${names.join(', ')}`
  }

  /** Keeps one file of a person for the choice `ask`, or for a drop (`DROP_ASK`); its id for `choose` or `dropped`. Throws a notice, as they do. */
  async upload(ask: string, name: string, size: number, body: AsyncIterable<Uint8Array>): Promise<string> {
    const drop = ask.startsWith(DROP_ASK)
    const pending = drop ? this.dropOf(ask) : this.pendingOf(ask)
    const limit = this.deps!.limit
    if (!Number.isSafeInteger(size) || size < 0 || pending.bytes + size > limit) throw fail('browser.filesTooLarge', { limit })
    pending.bytes += size
    const id = randomUUID()
    const dir = join(this.deps!.staging, id)
    // The page sees the name, so the folder is the file's own and not the name.
    const path = join(dir, savedName(name))
    let came = 0
    const counted = new Transform({
      transform: (chunk: Uint8Array, _encoding, done) => {
        came += chunk.length
        done(came > size ? new Error('more came than was told') : null, chunk)
      },
    })
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await pipeline(body, counted, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
      if (came !== size) throw new Error('less came than was told')
    } catch {
      pending.bytes -= size
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw fail('browser.uploadBroken', { name })
    }
    if ((drop ? this.drops.get(ask) : this.pending) !== pending) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw fail(drop ? 'browser.dropGone' : 'browser.choiceGone', {})
    }
    pending.staged.set(id, path)
    return id
  }

  /** The paths of the drop's files, to be given to the page now. */
  dropped(ask: string, ids: readonly string[]): string[] {
    const drop = this.drops.get(ask)
    const paths = ids.map((id) => drop?.staged.get(id))
    if (paths.length === 0 || paths.includes(undefined)) throw fail('browser.dropGone', {})
    this.drops.delete(ask)
    // Theirs, so nobody is asked about it.
    this.guard.person()
    return paths as string[]
  }

  private dropOf(ask: string): Staged {
    if (this.deps === undefined) throw fail('browser.dropGone', {})
    let drop = this.drops.get(ask)
    if (drop === undefined) {
      this.drops.set(ask, (drop = { staged: new Map(), bytes: 0 }))
      if (this.drops.size > MAX_DROPS) this.drops.delete(this.drops.keys().next().value!)
    }
    return drop
  }

  /** Answers the page's choice with the person's files; none — the choice is cancelled. */
  async choose(ask: string, ids: readonly string[]): Promise<void> {
    const pending = this.pendingOf(ask)
    const paths = ids.map((id) => pending.staged.get(id))
    if (paths.includes(undefined)) throw fail('browser.choiceGone', {})
    if (paths.length > 1 && !pending.ask.multiple) throw fail('browser.oneFile', {})
    // Theirs, so nobody is asked about it.
    this.guard.person()
    try {
      if (paths.length > 0) await pending.chooser.setFiles(paths as string[], { timeout: FIELD_MS })
      else await within(pending.chooser.element().evaluate(new Function(`return ${CANCEL_CHOICE}`)() as (element: unknown) => void), FIELD_MS)
    } catch {
      this.forget(pending)
      throw fail('browser.choiceGone', {})
    }
    this.forget(pending)
  }

  private pendingOf(ask: string): Pending {
    if (this.deps === undefined || this.pending?.ask.id !== ask) throw fail('browser.choiceGone', {})
    return this.pending
  }

  private forget(pending = this.pending): void {
    if (pending === undefined || this.pending !== pending) return
    this.pending = undefined
    this.asked = true
    this.changed()
  }

  private changed(): void {
    for (const each of [...this.listeners]) each()
  }

  private async opened(chooser: FileChooser): Promise<void> {
    const waiting = this.waiting
    if (waiting !== undefined) {
      this.waiting = undefined
      return waiting(chooser)
    }
    const pending: Pending = { ask: { id: randomUUID(), multiple: chooser.isMultiple(), accept: '' }, chooser, staged: new Map(), bytes: 0 }
    const field = await fieldOf(chooser.element(), FIELD_MS).catch(() => undefined)
    if (field?.folder === true) {
      this.lines.push('the page asked for a whole folder, which this browser does not give')
      return
    }
    pending.ask.accept = field?.accept ?? ''
    this.pending = pending
    this.asked = false
    this.changed()
  }

  private async chooserOf(press: () => Promise<void>, timeout: number): Promise<FileChooser> {
    const came = new Promise<FileChooser>((resolve) => (this.waiting = resolve))
    try {
      await press()
      const chooser = await within(came, timeout)
      if (chooser === undefined) throw new BrowserRefused('it is no file field, and the press on it asked for no file: name the field itself or the button that opens the choice')
      return chooser
    } finally {
      this.waiting = undefined
    }
  }

  /** The page a field gives its files to: its document's own address, or that of the frame around one without any. */
  private async addressOf(handle: ElementHandle, field: FileField): Promise<string> {
    if (/^https?:/.test(field.origin)) return field.origin
    for (let frame = await handle.ownerFrame(); frame !== null; frame = frame.parentFrame()) if (/^https?:/.test(frame.url())) return frame.url()
    throw new BrowserRefused('the page has no address of its own, so it is not known who gets the file')
  }

  private download(download: Download): void {
    const name = savedName(download.suggestedFilename())
    const deps = this.deps
    this.taken++
    if (deps === undefined || this.taken > MAX_DOWNLOADS) {
      this.lines.push(`a download was not saved: ${JSON.stringify(name)}${deps === undefined ? '' : `, one tab takes ${MAX_DOWNLOADS} files at most`}`)
      return void download.cancel().catch(() => {})
    }
    const id = randomUUID()
    const url = download.url()
    let cancelled = false
    const by = deps.by?.() ?? 'agent'
    deps.records.add(
      { id, ...deps.whose, name, site: hostOf(url) || hostOf(this.page.url()), by, at: Date.now(), size: 0, got: 0, state: 'coming', url },
      {
        cancel: () => {
          cancelled = true
          void download.cancel().catch(() => {})
        },
        retry: async () => {
          if (this.page.isClosed()) throw fail('browser.tabClosed', { name: this.name })
          deps.records.remove(id)
          // An address that only gives a file leaves the page where it is, and the call ends in an error that says so.
          await this.page.goto(url).catch(() => {})
        },
      },
    )
    const progress = setInterval(() => {
      const at = deps.downloads.progress(url)
      if (at !== undefined) deps.records.update(id, at)
    }, PROGRESS_MS)
    const work = this.save(download, { id, name, url, by }, deps, () => cancelled).finally(() => {
      clearInterval(progress)
      this.saving.delete(work)
    })
    this.saving.set(work, name)
  }

  private async save(download: Download, { id, name, url, by }: Pick<DownloadRecord, 'id' | 'name' | 'by'> & { url: string }, { folder, downloads, downloadLimit, keeps, own, records }: FileDeps, cancelled: () => boolean): Promise<void> {
    // What the person took in their app stays with them: the agent neither hears of it nor gets the file.
    const theirs = keeps === true && by === 'person'
    const tell = (line: string) => {
      if (!theirs) this.lines.push(line)
    }
    const failed = (why: string, state: 'broken' | 'tooLarge') => {
      tell(`${JSON.stringify(name)} was not downloaded: ${why}`)
      records.update(id, { state })
    }
    try {
      const from = await download.path().catch(() => undefined)
      if (cancelled()) {
        tell(`${JSON.stringify(name)} was not downloaded: the person cancelled it`)
        return records.remove(id)
      }
      if (from === undefined) return downloads.tooLarge(url) ? failed(`it is larger than ${downloadLimit} bytes`, 'tooLarge') : failed('it broke off', 'broken')
      if (theirs && own !== undefined) {
        const file = await own(id, from, name)
        return records.update(id, { state: 'ready', name: file.name, size: file.size, got: undefined, url: undefined, path: file.path, root: dirname(file.path), own: true })
      }
      const to = folder()
      if (to === undefined) return failed(NO_FOLDER, 'broken')
      const file = await saveDownload(to, from, name)
      let at = { path: file.path, root: dirname(file.path) }
      if (keeps === true) {
        const kept = join(records.keptDir, id)
        // Without the copy the session has its file all the same.
        const copied = await mkdir(records.keptDir, { recursive: true, mode: 0o700 }).then(() => copyFile(from, kept)).then(() => true, () => false)
        if (copied) at = { path: kept, root: records.keptDir }
      }
      records.update(id, { state: 'ready', name: file.name, size: file.size, got: undefined, url: undefined, ...at })
      tell(`downloaded ${[...DOWNLOADS, file.name].join('/')} in the session's folder, ${file.size} bytes`)
    } catch {
      failed("it could not be written into the session's folder", 'broken')
    } finally {
      await download.delete().catch(() => {})
    }
  }
}

/** The host of a web address; empty for a `blob:` or `data:` one. */
function hostOf(address: string): string {
  try {
    return new URL(address).host
  } catch {
    return ''
  }
}
