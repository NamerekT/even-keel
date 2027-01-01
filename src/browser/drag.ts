import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CDPSession, Page } from 'playwright-core'
import { FRAME_MS, ownWorld } from './own-world.js'
import type { DropAt } from './tab-input.js'

/**
 * Chromium opens a file dropped where nothing takes it. Told after the page's own listeners, the drag that none of them
 * took is refused here; the agent's drags of elements and text stay as they are.
 */
const REFUSE = `(() => {
  const set = Symbol.for('even-keel.drop')
  if (window[set]) return
  window[set] = true
  addEventListener('dragover', (event) => {
    if (event.defaultPrevented || !event.dataTransfer.types.includes('Files') || event.composedPath()[0]?.matches?.('input[type=file]:enabled')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'none'
  })
})()`

/** How long a file the page opened all the same is waited for: a listener that stops the drag short of ours takes nothing. */
const OPENED_MS = 2_000
const OUTSIDE = { x: -5, y: -5 }

/** The extensions Chromium reads these MIME types from. */
const EXTENSIONS: Record<string, string> = {
  'application/json': 'json',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'audio/mpeg': 'mp3',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'video/mp4': 'mp4',
}

/** Names of files that are not there, of these kinds: a page reads no more than the kinds until they are dropped. */
const standIns = (types: readonly string[]): string[] =>
  (types.length === 0 ? [''] : types).map((type, index) => join(tmpdir(), 'even-keel-dragged', `file-${index}${Object.hasOwn(EXTENSIONS, type) ? `.${EXTENSIONS[type]}` : ''}`))

/** A person's files held over a page of a live tab and dropped there (BTN-2814, `docs/browser/files.md`). */
export class FileDrag {
  /** The kinds of the files the page feels over it; none — nothing is over it. */
  private held: string | undefined
  private at = { x: 0, y: 0 }
  private readonly world

  constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
  ) {
    this.world = ownWorld(page)
  }

  async over({ types, ...at }: DropAt & { types: readonly string[] }): Promise<void> {
    const kinds = types.join()
    const files = standIns(types)
    if (this.held !== kinds) {
      await this.leave()
      await this.enter(at, files)
      this.held = kinds
    } else {
      // Each event goes to the frame under it, and a frame of another site takes none without an entering of its own.
      await this.send('dragEnter', at, files)
    }
    this.at = at
    await this.send('dragOver', at, files)
  }

  async leave(): Promise<void> {
    if (this.held === undefined) return
    this.held = undefined
    // A cancel alone tells the page nothing: past its edge the page hears of the leaving.
    await this.send('dragOver', OUTSIDE, [])
    await this.send('dragCancel', OUTSIDE, [])
  }

  /** Gives the files, by their real paths, to what is at the place. */
  async drop(at: DropAt, paths: string[]): Promise<void> {
    await this.leave()
    const context = this.page.context()
    const came = (page: Page) => void (page.url().startsWith('file:') && page.close().catch(() => {}))
    context.on('page', came)
    try {
      await this.enter(at, paths)
      await this.send('dragOver', at, paths)
      await this.send('drop', at, paths)
    } finally {
      setTimeout(() => context.off('page', came), OPENED_MS).unref()
    }
  }

  private async enter(at: DropAt, paths: string[]): Promise<void> {
    await this.send('dragEnter', at, paths)
    // After the entering: a listener the page adds only then stands before ours.
    await this.world.everyFrame(REFUSE, FRAME_MS)
  }

  private async send(type: 'dragEnter' | 'dragOver' | 'dragCancel' | 'drop', { x, y, mods = 0 }: DropAt, files: string[]): Promise<void> {
    await this.cdp.send('Input.dispatchDragEvent', { type, x, y, modifiers: mods, data: { items: [], files, dragOperationsMask: 1 } })
  }
}
