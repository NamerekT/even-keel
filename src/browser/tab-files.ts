import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Download, ElementHandle, FileChooser, Locator, Page } from 'playwright-core'
import { fail } from '../notice/notice.js'
import { DOWNLOADS, saveDownload, savedName, type DownloadWatch } from './downloads.js'
import { BrowserRefused } from './engine.js'
import { NO_FOLDER } from './folder.js'
import type { Guard } from './gate.js'
import { CANCEL_CHOICE, FILE_FIELD, type FileField } from './in-page.js'
import type { FilesState, SavedFile } from './live.js'
import { pause, within } from './wait.js'

const FIELD_MS = 2_000
const BEGUN_POLL_MS = 20
/** The files one tab takes from its pages: a page may start them without end. */
export const MAX_DOWNLOADS = 50

export interface FileDeps {
  /** The session's folder. */
  folder: () => string | undefined
  /** Where the files of a person lie until the tab closes: the browser reads one only when the page sends it. */
  staging: string
  downloads: DownloadWatch
  /** The largest file either way, in bytes. */
  limit: number
  /** The session's folder is on another computer and the file soon leaves this one: the person's copy stays in `staging`. */
  keeps?: boolean
}

interface Pending {
  ask: NonNullable<FilesState['ask']>
  chooser: FileChooser
  staged: Map<string, string>
  bytes: number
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
  private readonly saved: Array<SavedFile & { path?: string }> = []
  private readonly saving = new Map<Promise<void>, string>()
  private readonly lines: string[] = []
  private readonly listeners = new Set<() => void>()
  private taken = 0

  constructor(
    private readonly page: Page,
    private readonly guard: Guard,
    private readonly deps: FileDeps | undefined,
  ) {
    page.on('filechooser', (chooser) => void this.opened(chooser).catch(() => {}))
    page.on('download', (download) => this.download(download))
    // The field went with its document.
    page.on('domcontentloaded', () => this.forget())
    page.on('close', () => {
      this.forget()
      if (deps !== undefined) void rm(deps.staging, { recursive: true, force: true }).catch(() => {})
    })
  }

  state(): FilesState {
    return { ask: this.pending?.ask ?? null, saved: this.saved.map(({ path: _, ...file }) => file) }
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

  /** Keeps one file of a person for the choice `ask`; its id for `choose`. Throws a notice, as `choose` does. */
  async upload(ask: string, name: string, size: number, body: AsyncIterable<Uint8Array>): Promise<string> {
    const pending = this.pendingOf(ask)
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
    if (this.pending !== pending) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw fail('browser.choiceGone', {})
    }
    pending.staged.set(id, path)
    return id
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

  /** The file of a download, for the person. */
  savedAt(id: string): { path: string; name: string } | undefined {
    const file = this.saved.find((each) => each.id === id)
    return file?.path === undefined ? undefined : { path: file.path, name: file.name }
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
    this.taken++
    if (this.deps === undefined || this.taken > MAX_DOWNLOADS) {
      this.lines.push(`a download was not saved: ${JSON.stringify(name)}${this.deps === undefined ? '' : `, one tab takes ${MAX_DOWNLOADS} files at most`}`)
      return void download.cancel().catch(() => {})
    }
    const work = this.save(download, name, this.deps).finally(() => {
      this.saving.delete(work)
      this.changed()
    })
    this.saving.set(work, name)
  }

  private async save(download: Download, name: string, { folder, downloads, limit, keeps, staging }: FileDeps): Promise<void> {
    const failed = (why: string, kind: NonNullable<SavedFile['failed']>) => {
      this.lines.push(`${JSON.stringify(name)} was not downloaded: ${why}`)
      this.saved.push({ id: randomUUID(), name, size: 0, failed: kind })
    }
    try {
      const from = await download.path().catch(() => undefined)
      if (from === undefined) return downloads.tooLarge(download.url()) ? failed(`it is larger than ${limit} bytes`, 'tooLarge') : failed('it broke off', 'broken')
      const to = folder()
      if (to === undefined) return failed(NO_FOLDER, 'broken')
      const file = await saveDownload(to, from, name)
      const id = randomUUID()
      const kept = join(staging, id)
      // Without the copy the session has its file all the same.
      const copied = keeps === true && !this.page.isClosed() && (await mkdir(staging, { recursive: true, mode: 0o700 }).then(() => copyFile(from, kept)).then(() => true, () => false))
      this.saved.push({ id, ...file, ...(copied && { path: kept }) })
      this.lines.push(`downloaded ${[...DOWNLOADS, file.name].join('/')} in the session's folder, ${file.size} bytes`)
    } catch {
      failed("it could not be written into the session's folder", 'broken')
    } finally {
      await download.delete().catch(() => {})
    }
  }
}
