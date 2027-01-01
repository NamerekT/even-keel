import { randomBytes, randomUUID } from 'node:crypto'
import { Held, type DropAt, type FilesState, type FileUpload, type PageState, type TabChannel, type TabFrame, type TabInput, type TabSink, type TabVideo } from '../browser/live.js'
import type { Cast, MirrorBatch, PageAsset } from '../browser/mirror-shape.js'
import { Pace } from '../browser/pace.js'
import type { PickedPlace, PlaceMark } from '../browser/place.js'
import { fail, notice, type Notice } from '../notice/notice.js'

/** How long a frame waits for a viewer free to take it before the source may send a newer one in its place. */
export const FRAME_WAIT_MS = 100
/** A viewer that does not confirm a frame for this long is gone, whatever its socket says. */
export const ACK_MS = 20_000
/** More of the mirror than this waiting for one viewer is dropped, and the viewer is told the page whole again. */
const MAX_WAITING_BYTES = 16 * 1024 * 1024

/** A piece of the video waits for a viewer free to take it this long at most: the source is told of a slow way sooner than its post gives up. */
export const VIDEO_WAIT_MS = 1_000
/** More pieces than this waiting for one viewer are dropped, and it goes on from a key one. */
const MAX_PIECES = 15
/** A key piece is the whole page: viewers who come and fall behind get one between them. */
export const KEY_EACH_MS = 1_000

/** A tab to watch: viewers of one `key` share its source. */
export interface WatchedTab {
  key: string
  name: string
  /** It stands in the desktop app on the person's computer. */
  app?: true
  /** `cast` — what is wanted of it from the start; none — its pictures. */
  open(sink: TabSink, cast?: Cast): Promise<TabChannel>
}

/** One page looking at a tab. */
export interface TabViewer {
  /** The tab is open; `id` — what the page's input and confirmations name, `assets` — the key `asset` takes. */
  start(id: string, assets: string): void
  /** Not called again until the page confirmed frame `n`. */
  frame(n: number, frame: TabFrame): void
  /** As `frame`, with numbers of its own (`drawn`); `null` — the page cannot be mirrored. Only to one who asked for the mirror. */
  mirror?(n: number, batch: MirrorBatch | null): void
  /** The next piece of the video, the first a key one; `n` as of `frame`, several on their way at once. Only to one who asked for the video. */
  video?(n: number, piece: TabVideo): void
  /** A piece of the tab's sound, only while this page has it on. Nothing confirms it. */
  sound?(packets: Uint8Array): void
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
  /** The number of the mirror's batch the page has drawn. */
  drawn?: number
  /** The number of the last piece of the video the page has shown, and with it of all before. */
  shown?: number
  /** The page lost the video, and goes on from a key piece. */
  key?: true
  /** The page switched its theme. */
  dark?: boolean
  /** The person turned the tab's sound on or off (BTN-2481). */
  sound?: boolean
  input?: readonly TabInput[]
}

interface Watching {
  id: string
  device: string | undefined
  viewer: TabViewer
  source: Source
  held: Held
  /** It looks at the mirror: of the frames it gets only those with a part of the page on them. */
  mirrored: Mirrored | undefined
  /** It wants the video: pictures come to it only while there is none. */
  filmed: Filmed | undefined
  /** It has the sound on. */
  hears: boolean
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

interface Mirrored {
  /** The document it follows; another one starts whole. */
  doc: string | undefined
  waiting: MirrorBatch[]
  bytes: number
  n: number
  sent: number | undefined
  late: NodeJS.Timeout | undefined
}

interface Filmed {
  density: number
  pace: Pace
  waiting: Array<{ piece: TabVideo; taken: () => void }>
  /** It goes on from the next key piece. */
  lost: boolean
  n: number
  late: NodeJS.Timeout | undefined
}

interface Source {
  /** Names the source to the mirror's requests, which come with no sign-in: nobody guesses it. */
  assets: string
  tab: WatchedTab
  /** What the tab was last asked for. */
  wants: Cast
  /** The theme of the page that came or switched last; none leaving changes it, or the two would swap it to and fro. */
  dark: boolean | undefined
  channel: Promise<TabChannel>
  open: TabChannel | undefined
  viewers: Set<Watching>
  /** Viewers waiting for it to open. */
  waiting: number
  over: boolean
  n: number
  newest: TabFrame | undefined
  /** The video goes. */
  video: boolean
  keyAt: number
  keyDue: NodeJS.Timeout | undefined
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
   * left, or its device was signed out, while the tab was opening. `density` — the tab is wanted as video, of so many
   * pixels to one of the page.
   */
  async watch(tab: WatchedTab, viewer: TabViewer, who: { device?: string; gone?: AbortSignal; mirror?: boolean; density?: number; dark?: boolean } = {}): Promise<() => void> {
    const source = this.sources.get(tab.key) ?? this.source(tab, who)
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
    const watching: Watching = { id: randomUUID(), device: who.device, viewer, source, held: new Held(), mirrored: who.mirror === true ? { doc: undefined, waiting: [], bytes: 0, n: 0, sent: undefined, late: undefined } : undefined, filmed: who.density !== undefined && who.mirror !== true ? { density: who.density, pace: new Pace(), waiting: [], lost: true, n: 0, late: undefined } : undefined, hears: false, marks: [], looks: false, sent: undefined, seen: 0, late: undefined }
    source.viewers.add(watching)
    this.watching.set(watching.id, watching)
    viewer.start(watching.id, source.assets)
    if (who.dark !== undefined) source.dark = who.dark
    this.cast(source, who.mirror === true)
    if (watching.filmed !== undefined && source.video) this.key(source)
    if (source.files !== undefined) viewer.files(source.files)
    if (source.page !== undefined) viewer.page(source.page)
    this.show(watching)
    return () => this.leave(watching)
  }

  /** What a page sent: `false` — no such watch, or another device's. */
  take(id: string, device: string | undefined, { ack, drawn, shown, key, dark, sound, input = [] }: ViewerInput): boolean {
    const watching = this.watching.get(id)
    if (watching === undefined || watching.device !== device) return false
    if (dark !== undefined) watching.source.dark = dark
    if (sound !== undefined) watching.hears = sound
    if (dark !== undefined || sound !== undefined) this.cast(watching.source)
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
    const { filmed } = watching
    if (shown !== undefined && filmed !== undefined) this.seen(watching, filmed, shown)
    if (key === true && filmed !== undefined) {
      this.skip(filmed)
      this.key(watching.source)
    }
    const { mirrored } = watching
    if (drawn !== undefined && mirrored !== undefined && drawn === mirrored.sent) {
      clearTimeout(mirrored.late)
      mirrored.sent = undefined
      this.mirror(watching)
    }
    return true
  }

  /** What the page of the tab shows by this address, for the mirror that holds the source's key. */
  async asset(key: string, url: string): Promise<PageAsset | undefined> {
    const source = [...this.sources.values()].find(({ assets }) => assets === key)
    return source?.open?.asset?.(url)
  }

  /** Tells the source what its viewers want; `full` — one of them follows no document yet. */
  private cast(source: Source, full = false): void {
    const viewers = [...source.viewers]
    const [picture, mirror] = [viewers.some(({ mirrored }) => mirrored === undefined), viewers.some(({ mirrored }) => mirrored !== undefined)]
    const densities = viewers.flatMap(({ filmed }) => (filmed === undefined ? [] : [filmed.density]))
    const video = densities.length === 0 ? undefined : { density: Math.max(...densities), alone: viewers.every(({ filmed, mirrored }) => filmed !== undefined || mirrored !== undefined) }
    const sound = viewers.some(({ hears }) => hears)
    const { dark, wants } = source
    const same = picture === wants.picture && mirror === wants.mirror && dark === wants.dark && video?.density === wants.video?.density && video?.alone === wants.video?.alone && sound === (wants.sound === true)
    if (source.over || viewers.length === 0 || (!full && same)) return
    source.wants = { picture, mirror, ...(video !== undefined && { video }), ...(dark !== undefined && { dark }), ...(sound && { sound }) }
    source.open?.cast?.({ ...source.wants, ...(full && { full }) })
  }

  /** Asks for a key piece now, or once the last one asked for is old enough. */
  private key(source: Source): void {
    if (source.keyDue !== undefined) return
    source.keyDue = setTimeout(() => {
      source.keyDue = undefined
      if (source.over || !source.video) return
      source.keyAt = Date.now()
      source.open?.key?.()
    }, Math.max(0, source.keyAt + KEY_EACH_MS - Date.now()))
  }

  /** What waits for this viewer is left out, and it goes on from a key piece. */
  private skip(filmed: Filmed): void {
    for (const { taken } of filmed.waiting.splice(0)) taken()
    filmed.lost = true
  }

  /** The next piece of the source's video. Resolves once the first of its viewers has taken it. */
  private video(source: Source, piece: TabVideo | null): Promise<void> {
    source.video = piece !== null
    const viewers = [...source.viewers].flatMap((watching) => (watching.filmed === undefined ? [] : [{ watching, filmed: watching.filmed }]))
    if (piece === null) {
      for (const { filmed } of viewers) this.skip(filmed)
      return Promise.resolve()
    }
    // What was drawn before the video would come back over it.
    source.newest = undefined
    return new Promise((resolve) => {
      const late = setTimeout(resolve, VIDEO_WAIT_MS)
      const taken = () => {
        clearTimeout(late)
        resolve()
      }
      let waits = false
      for (const { watching, filmed } of viewers) {
        if (filmed.lost && !piece.key) continue
        if (piece.key) this.skip(filmed)
        filmed.lost = false
        filmed.waiting.push({ piece, taken })
        // Asked for a key piece only once it has room for one (`seen`).
        if (filmed.waiting.length > MAX_PIECES) this.skip(filmed)
        else this.film(watching, filmed)
        waits = true
      }
      if (!waits) taken()
    })
  }

  /** Gives the viewer as many of the pieces waiting for it as its way takes. */
  private film(watching: Watching, filmed: Filmed): void {
    while (filmed.waiting.length > 0 && filmed.pace.free > 0) {
      const { piece, taken } = filmed.waiting.shift()!
      filmed.pace.sent(++filmed.n)
      filmed.late ??= this.lateOf(watching)
      watching.viewer.video?.(filmed.n, piece)
      taken()
    }
  }

  private seen(watching: Watching, filmed: Filmed, n: number): void {
    filmed.pace.arrived(n)
    clearTimeout(filmed.late)
    filmed.late = filmed.pace.onWay > 0 ? this.lateOf(watching) : undefined
    this.film(watching, filmed)
    if (filmed.lost && filmed.pace.onWay === 0) this.key(watching.source)
  }

  private lateOf(watching: Watching): NodeJS.Timeout {
    return setTimeout(() => this.end(watching, notice('browser.channelLost', { name: watching.source.tab.name })), ACK_MS)
  }

  private batch(source: Source, batch: MirrorBatch | null): void {
    for (const watching of [...source.viewers]) {
      const { mirrored } = watching
      if (mirrored === undefined) continue
      if (batch === null) {
        watching.viewer.mirror?.(0, null)
        continue
      }
      // One in step skips the document told whole for another viewer: the ids of its nodes are the same.
      if (batch.full === (mirrored.doc === batch.doc)) continue
      if (batch.full) {
        mirrored.waiting = []
        mirrored.bytes = 0
      }
      mirrored.doc = batch.doc
      mirrored.waiting.push(batch)
      mirrored.bytes += batch.body.length
      if (mirrored.waiting.length > 1 && mirrored.bytes > MAX_WAITING_BYTES) {
        Object.assign(mirrored, { waiting: [], bytes: 0, doc: undefined })
        this.cast(source, true)
      } else this.mirror(watching)
    }
  }

  /** Gives the viewer the mirror's next batch if it has drawn the last one. */
  private mirror({ viewer, source, mirrored, ...watching }: Watching): void {
    if (mirrored === undefined || mirrored.sent !== undefined) return
    const next = mirrored.waiting.shift()
    if (next === undefined) return
    mirrored.bytes -= next.body.length
    mirrored.sent = ++mirrored.n
    mirrored.late = setTimeout(() => {
      const late = this.watching.get(watching.id)
      if (late !== undefined) this.end(late, notice('browser.channelLost', { name: source.tab.name }))
    }, ACK_MS)
    viewer.mirror?.(mirrored.sent, next)
  }

  /** The tab keeps one list: another page's marks are not lost to this one's. */
  private marksOf(source: Source): TabInput {
    return { kind: 'marks', marks: [...source.viewers].flatMap(({ marks }) => marks) }
  }

  /** Carries one file of the page to the tab's machine; its id for `choose`. Throws a notice, as `choose` does. */
  async upload(id: string, device: string | undefined, file: FileUpload, body: AsyncIterable<Uint8Array>): Promise<string> {
    return this.openOf(id, device).upload(file, body)
  }

  /** Answers the tab's choice of files; none — it is cancelled. With `at` they are dropped there. */
  async choose(id: string, device: string | undefined, ask: string, files: readonly string[], at?: DropAt): Promise<void> {
    await this.openOf(id, device).choose(ask, files, at)
  }

  private openOf(id: string, device: string | undefined): TabChannel {
    const watching = this.watching.get(id)
    if (watching === undefined || watching.device !== device || watching.source.open === undefined) throw fail('browser.choiceGone', {})
    return watching.source.open
  }

  private source(tab: WatchedTab, { mirror = false, density, dark }: { mirror?: boolean; density?: number; dark?: boolean }): Source {
    // The mirror starts once its viewer is here to take the page whole.
    const wants: Cast = { picture: !mirror, mirror: false, ...(density !== undefined && !mirror && { video: { density, alone: true } }), ...(dark !== undefined && { dark }) }
    const source: Source = { assets: randomBytes(24).toString('base64url'), wants, dark, tab, channel: undefined as never, open: undefined, viewers: new Set(), waiting: 0, over: false, n: 0, newest: undefined, video: false, keyAt: 0, keyDue: undefined, files: undefined, page: undefined, taken: undefined }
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
    const sound = (packets: Uint8Array) => {
      for (const { viewer, hears } of source.viewers) if (hears) viewer.sound?.(packets)
    }
    source.channel = tab.open({ frame: (frame) => this.frame(source, frame), mirror: async (batch) => this.batch(source, batch), video: (piece) => this.video(source, piece), sound, files, page, place, ended: (why) => this.ended(source, why) }, wants).then(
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
    if (watching.filmed !== undefined && source.video) return false
    if (watching.mirrored !== undefined && !source.newest.info.boxes?.length) return false
    watching.sent = watching.seen = source.n
    watching.late = this.lateOf(watching)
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
    clearTimeout(watching.mirrored?.late)
    const { source, filmed } = watching
    clearTimeout(filmed?.late)
    if (filmed !== undefined) this.skip(filmed)
    source.viewers.delete(watching)
    const held = watching.held.release()
    if (watching.looks) held.push({ kind: 'look', at: null })
    if (watching.marks.length > 0) held.push(this.marksOf(source))
    if (held.length > 0 && !source.over) source.open?.input(held)
    this.cast(source)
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
    clearTimeout(source.keyDue)
    source.taken?.()
    if (this.sources.get(source.tab.key) === source) this.sources.delete(source.tab.key)
  }
}
