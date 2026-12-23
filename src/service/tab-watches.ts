import { randomUUID } from 'node:crypto'
import { Held, type FilesState, type FileUpload, type PageState, type TabChannel, type TabFrame, type TabInput, type TabSink } from '../browser/live.js'
import type { PickedPlace, PlaceMark } from '../browser/place.js'
import { fail, notice, type Notice } from '../notice/notice.js'

/** How long a frame waits for a viewer free to take it before the source may send a newer one in its place. */
export const FRAME_WAIT_MS = 100
/** A viewer that does not confirm a frame for this long is gone, whatever its socket says. */
export const ACK_MS = 20_000

/** A tab to watch: viewers of one `key` share its source. */
export interface WatchedTab {
  key: string
  name: string
  open(sink: TabSink): Promise<TabChannel>
}

/** One page looking at a tab. */
export interface TabViewer {
  /** The tab is open; `id` — what the page's input and confirmations name. */
  start(id: string): void
  /** Not called again until the page confirmed frame `n`. */
  frame(n: number, frame: TabFrame): void
  /** What the page asks for and what it gave: told after `start` and at every change, whatever the frames wait for. */
  files(state: FilesState): void
  /** What the tab is and who drives it, as `files`. */
  page(state: PageState): void
  /** The answer to a `point` of any page that looks at the tab: known by its id. */
  place(picked: PickedPlace, jpeg: Uint8Array): void
  end(why: Notice): void
}

export interface ViewerInput {
  /** The number of the frame the page has drawn. */
  ack?: number
  input?: readonly TabInput[]
}

interface Watching {
  id: string
  device: string | undefined
  viewer: TabViewer
  source: Source
  held: Held
  /** The places it keeps marked. */
  marks: readonly PlaceMark[]
  /** An element is lit up for it. */
  looks: boolean
  /** The frame on its way to the page, not confirmed yet. */
  sent: number | undefined
  /** The number of the last frame given to it. */
  seen: number
  late: NodeJS.Timeout | undefined
}

interface Source {
  tab: WatchedTab
  channel: Promise<TabChannel>
  open: TabChannel | undefined
  viewers: Set<Watching>
  /** Viewers waiting for it to open. */
  waiting: number
  over: boolean
  n: number
  newest: TabFrame | undefined
  files: FilesState | undefined
  page: PageState | undefined
  /** Lets the source send its next frame. */
  taken: (() => void) | undefined
}

/**
 * The hub's viewers of the sessions' tabs (BTN-2208, `docs/browser/live.md`): one source a tab however many pages look
 * at it, and each page gets the newest frame when it has drawn the one before.
 */
export class TabWatches {
  private readonly sources = new Map<string, Source>()
  private readonly watching = new Map<string, Watching>()

  /**
   * Throws why the tab cannot be shown, before a word to the viewer; returns what its leaving calls. `gone` — the page
   * left, or its device was signed out, while the tab was opening.
   */
  async watch(tab: WatchedTab, viewer: TabViewer, who: { device?: string; gone?: AbortSignal } = {}): Promise<() => void> {
    const source = this.sources.get(tab.key) ?? this.source(tab)
    source.waiting++
    try {
      await source.channel
      if (source.over || who.gone?.aborted === true) throw fail('browser.channelLost', { name: tab.name })
    } catch (error) {
      source.waiting--
      this.closeUnwatched(source)
      throw error
    }
    source.waiting--
    const watching: Watching = { id: randomUUID(), device: who.device, viewer, source, held: new Held(), marks: [], looks: false, sent: undefined, seen: 0, late: undefined }
    source.viewers.add(watching)
    this.watching.set(watching.id, watching)
    viewer.start(watching.id)
    if (source.files !== undefined) viewer.files(source.files)
    if (source.page !== undefined) viewer.page(source.page)
    this.show(watching)
    return () => this.leave(watching)
  }

  /** What a page sent: `false` — no such watch, or another device's. */
  take(id: string, device: string | undefined, { ack, input = [] }: ViewerInput): boolean {
    const watching = this.watching.get(id)
    if (watching === undefined || watching.device !== device) return false
    if (input.length > 0) {
      for (const each of input) {
        watching.held.note(each)
        if (each.kind === 'marks') watching.marks = each.marks
        else if (each.kind === 'look') watching.looks = each.at !== null
      }
      watching.source.open?.input(input.map((each) => (each.kind === 'marks' ? this.marksOf(watching.source) : each)))
    }
    if (ack !== undefined && ack === watching.sent) {
      clearTimeout(watching.late)
      watching.sent = undefined
      this.show(watching)
    }
    return true
  }

  /** The tab keeps one list: another page's marks are not lost to this one's. */
  private marksOf(source: Source): TabInput {
    return { kind: 'marks', marks: [...source.viewers].flatMap(({ marks }) => marks) }
  }

  /** Carries one file of the page to the tab's machine; its id for `choose`. Throws a notice, as `choose` does. */
  async upload(id: string, device: string | undefined, file: FileUpload, body: AsyncIterable<Uint8Array>): Promise<string> {
    return this.openOf(id, device).upload(file, body)
  }

  /** Answers the tab's choice of files; none — it is cancelled. */
  async choose(id: string, device: string | undefined, ask: string, files: readonly string[]): Promise<void> {
    await this.openOf(id, device).choose(ask, files)
  }

  private openOf(id: string, device: string | undefined): TabChannel {
    const watching = this.watching.get(id)
    if (watching === undefined || watching.device !== device || watching.source.open === undefined) throw fail('browser.choiceGone', {})
    return watching.source.open
  }

  private source(tab: WatchedTab): Source {
    const source: Source = { tab, channel: undefined as never, open: undefined, viewers: new Set(), waiting: 0, over: false, n: 0, newest: undefined, files: undefined, page: undefined, taken: undefined }
    this.sources.set(tab.key, source)
    const files = (state: FilesState) => {
      source.files = state
      for (const { viewer } of source.viewers) viewer.files(state)
    }
    const page = (state: PageState) => {
      source.page = state
      for (const { viewer } of source.viewers) viewer.page(state)
    }
    const place = (picked: PickedPlace, jpeg: Uint8Array) => {
      for (const { viewer } of source.viewers) viewer.place(picked, jpeg)
    }
    source.channel = tab.open({ frame: (frame) => this.frame(source, frame), files, page, place, ended: (why) => this.ended(source, why) }).then(
      (channel) => (source.open = channel),
      (error: unknown) => {
        this.forget(source)
        throw error
      },
    )
    return source
  }

  private frame(source: Source, frame: TabFrame): Promise<void> {
    source.taken?.()
    if (source.over) return Promise.resolve()
    source.n++
    source.newest = frame
    let shown = false
    for (const watching of source.viewers) shown = this.show(watching) || shown
    if (shown) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(() => source.taken?.(), FRAME_WAIT_MS)
      source.taken = () => {
        clearTimeout(timer)
        source.taken = undefined
        resolve()
      }
    })
  }

  /** Gives the viewer the newest frame if it has drawn the last one and there is a newer. */
  private show(watching: Watching): boolean {
    const { source } = watching
    if (watching.sent !== undefined || source.newest === undefined || watching.seen === source.n) return false
    watching.sent = watching.seen = source.n
    watching.late = setTimeout(() => this.end(watching, notice('browser.channelLost', { name: source.tab.name })), ACK_MS)
    watching.viewer.frame(source.n, source.newest)
    source.taken?.()
    return true
  }

  private ended(source: Source, why: Notice): void {
    this.forget(source)
    for (const watching of [...source.viewers]) this.end(watching, why)
  }

  private end(watching: Watching, why: Notice): void {
    if (!this.watching.has(watching.id)) return
    this.leave(watching)
    watching.viewer.end(why)
  }

  private leave(watching: Watching): void {
    if (!this.watching.delete(watching.id)) return
    clearTimeout(watching.late)
    const { source } = watching
    source.viewers.delete(watching)
    const held = watching.held.release()
    if (watching.looks) held.push({ kind: 'look', at: null })
    if (watching.marks.length > 0) held.push(this.marksOf(source))
    if (held.length > 0 && !source.over) source.open?.input(held)
    this.closeUnwatched(source)
  }

  private closeUnwatched(source: Source): void {
    if (source.over || source.viewers.size > 0 || source.waiting > 0) return
    this.forget(source)
    source.open?.close()
  }

  private forget(source: Source): void {
    source.over = true
    source.newest = undefined
    source.taken?.()
    if (this.sources.get(source.tab.key) === source) this.sources.delete(source.tab.key)
  }
}
