/**
 * The live tab's channel (BTN-2208, `docs/browser/live.md`): what goes over it, the same on every leg — browser to
 * machine, machine to hub, hub to page. The page's client reads it too, so nothing of Node here.
 */
import type { Notice } from '../notice/notice.js'
import type { Cast, MirrorBatch, MirrorHead, PageAsset, PicturedBox } from './mirror-shape.js'
import type { PageOf } from './page-shape.js'
import type { PickedPlace } from './place.js'
import { BUTTON_BITS, type DropAt, type MouseButton, type TabInput } from './tab-input.js'

export { PICKED_FIELDS, type OpenTab, type PagePicker, type PickOption, type TabCursor } from './page-shape.js'
export { dropAtOf, GOES, inputsOf, MAX_BATCH, MAX_DRAGGED, MAX_LABEL, MAX_PICK, MAX_TEXT, type DropAt, type MouseButton, type OnElement, type TabInput, type TouchPoint } from './tab-input.js'

/** An upload under an id that starts so is no answer to a page's choice: it waits for a drop (BTN-2814). */
export const DROP_ASK = 'drop:'

const QUIET: ReadonlySet<TabInput['kind']> = new Set(['size', 'name', 'look', 'point', 'marks', 'check'])

/** Whether an input takes the tab over from the agent: a mouse that only moves, a new size, a name, pointing at a place and a check of the mirror do not. */
export const takesOver = (input: TabInput): boolean => !QUIET.has(input.kind) && !(input.kind === 'mouse' && input.type === 'move')

/** Whether an input only lets go of what an earlier one pressed: it starts nothing new. */
export const letsGo = (input: TabInput): boolean =>
  input.kind === 'key' || input.kind === 'mouse' ? input.type === 'up' : input.kind === 'drag' ? input.type === 'leave' : input.kind === 'touch' && (input.type === 'end' || input.type === 'cancel')

/** The page's visible part in its CSS pixels and its own zoom (a pinch), told with every frame. */
export interface FrameInfo {
  width: number
  height: number
  scale: number
  /** What of this picture a mirror takes, while one is watched. */
  boxes?: PicturedBox[]
}

export interface TabFrame {
  info: FrameInfo
  jpeg: Uint8Array
}

/** The next piece of a tab's video (BTN-2480): H.264 as Annex B, each needs the one before it but for a key one. */
export interface TabVideo {
  info: FrameInfo
  key: boolean
  /** As `VideoDecoder` takes it: `avc1.420033`. */
  codec: string
  body: Uint8Array
}

/** The head of a piece of the video; its bytes are the record's. */
export type VideoHead = Omit<TabVideo, 'body' | 'info'>

/** Whose tab and which one. */
export interface TabTarget {
  project: string
  task?: string
  chat?: string
  name: string
}

/** The page asks for a file, as a file field pressed by hand does. */
export interface FileAsk {
  id: string
  multiple: boolean
  /** The field's own `accept`: `image/*,.pdf`; empty — any file. */
  accept: string
}

/** What a tab's page waits for in files (BTN-2211, `docs/browser/files.md`): told whole at every change. */
export interface FilesState {
  ask: FileAsk | null
}

/** A person's file for the choice `ask`, told before its bytes. */
export interface FileUpload {
  ask: string
  name: string
  size: number
}

export type PageState = PageOf<Notice>

/** How long the drawn cursor of the agent goes from one point to another, ms: the press waits for it. */
export const glideMs = (from: { x: number; y: number } | null, to: { x: number; y: number }): number =>
  from === null ? 200 : Math.round(Math.min(450, 180 + Math.hypot(to.x - from.x, to.y - from.y) * 0.35))

/** Where a watched tab's frames go. `frame` resolves when the next one may come: until then only the newest is kept. */
export interface TabSink {
  frame(frame: TabFrame): Promise<void>
  /**
   * The next of the video, every one in its order; `null` — there is none any more, and pictures come in its place.
   * Resolves once it is on its way to a viewer: how many may wait for that is `Pace`.
   */
  video?(video: TabVideo | null): Promise<void>
  /** The tab's sound while somebody has it on (BTN-2481): packets as `soundPackets` reads them. Dropped on a slow way. */
  sound?(packets: Uint8Array): void
  /** The mirror's next batch, every one in its order; `null` — the page cannot be mirrored. Resolves as `frame` does. */
  mirror?(batch: MirrorBatch | null): Promise<void>
  /** Told once the tab is watched and at every change. */
  files(state: FilesState): void
  /** As `files`. */
  page(state: PageState): void
  /** The answer to a `point`; the picture is empty when there is none. */
  place(picked: PickedPlace, jpeg: Uint8Array): void
  /** The tab or the way to it is gone; nothing comes after. */
  ended(notice: Notice): void
}

export interface TabChannel {
  input(batch: readonly TabInput[]): void
  /** What the viewers want now: pictures, the mirror, or both. */
  cast?(next: Cast): void
  /** The next piece of the video is a key one: a viewer came or lost one. */
  key?(): void
  /** What the page shows by this address; `undefined` — its browser has none to give. */
  asset?(url: string): Promise<PageAsset | undefined>
  /** Carries one file to the tab's machine as it comes; its id for `choose`. Throws a notice, as `choose` does. */
  upload(file: FileUpload, body: AsyncIterable<Uint8Array>): Promise<string>
  /** Answers the page's choice `ask` with the files of these ids; none — the choice is cancelled. With `at` they are dropped there (`DROP_ASK`). */
  choose(ask: string, ids: readonly string[], at?: DropAt): Promise<void>
  close(): void
}

/** What a machine tells of an upload or a choice it was asked for over a tab's channel. */
export interface FilesDone {
  id: string
  /** The id of the file that came. */
  file?: string
  failed?: Notice
}

/** An asset a machine was asked for by its hub: its bytes are the record's; no `type` — there is none. */
export interface AssetDone {
  id: string
  type?: string
}

/** The head of a record: `watch` — the watch's id, the page's first record; `end` — why it is over; none of them — a pulse. */
export interface RecordHead {
  watch?: string
  /** With `watch`: the key the mirror asks for its assets by. */
  assets?: string
  /** With `watch`: the tab stands in the desktop app on the person's computer. */
  app?: true
  n?: number
  info?: FrameInfo
  /** The record's bytes are a piece of the video, with `info` and numbered by `n` as well; `null` — there is none any more. */
  video?: VideoHead | null
  /** The record's bytes are Opus packets of the tab's sound (`soundPackets`). */
  sound?: true
  /** The record's bytes are a batch of the mirror, numbered by `n` as well; `null` — the page cannot be mirrored. */
  mirror?: MirrorHead | null
  /** Only from a machine to its hub. */
  asset?: AssetDone
  files?: FilesState
  page?: PageState
  /** Its picture is the record's. */
  place?: PickedPlace
  /** Only from a machine to its hub. */
  done?: FilesDone
  end?: Notice
}

/** The Opus packets of a piece of a tab's sound: each comes after its length of 2 bytes. */
export function soundPackets(piece: Uint8Array): Uint8Array<ArrayBuffer>[] {
  const bytes = new Uint8Array(piece)
  const lengths = new DataView(bytes.buffer)
  const packets: Uint8Array<ArrayBuffer>[] = []
  for (let at = 0; at + 2 <= bytes.length; ) {
    const end = at + 2 + lengths.getUint16(at)
    packets.push(bytes.subarray(at + 2, end))
    at = end
  }
  return packets
}

const HEAD_BYTES = 8
/** A longer record is no frame: the stream is not one of ours. */
export const MAX_RECORD_BYTES = 8 * 1024 * 1024

/** One record: the lengths of the head and of the picture, 4 bytes each, then both. */
export function encodeRecord(head: RecordHead, jpeg: Uint8Array = new Uint8Array()): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify(head))
  const record = new Uint8Array(HEAD_BYTES + text.length + jpeg.length)
  const lengths = new DataView(record.buffer)
  lengths.setUint32(0, text.length)
  lengths.setUint32(4, jpeg.length)
  record.set(text, HEAD_BYTES)
  record.set(jpeg, HEAD_BYTES + text.length)
  return record
}

/** Reads records from pieces of a stream as they come; throws on what is not one. */
export function recordReader(record: (head: RecordHead, jpeg: Uint8Array<ArrayBuffer>) => void): (chunk: Uint8Array) => void {
  let chunks: Uint8Array[] = []
  let size = 0
  let wanted = HEAD_BYTES
  const take = (): Uint8Array<ArrayBuffer> => {
    const whole = new Uint8Array(size)
    let at = 0
    for (const chunk of chunks) {
      whole.set(chunk, at)
      at += chunk.length
    }
    chunks = []
    size = 0
    return whole
  }
  return (chunk) => {
    chunks.push(chunk)
    size += chunk.length
    if (size < wanted) return
    let rest = take()
    for (;;) {
      if (rest.length < HEAD_BYTES) {
        wanted = HEAD_BYTES
        break
      }
      const lengths = new DataView(rest.buffer, rest.byteOffset)
      const head = lengths.getUint32(0)
      const total = HEAD_BYTES + head + lengths.getUint32(4)
      if (total > MAX_RECORD_BYTES) throw new Error(`a record of ${total} bytes is not a frame`)
      if (rest.length < total) {
        wanted = total
        break
      }
      const parsed = JSON.parse(new TextDecoder().decode(rest.subarray(HEAD_BYTES, HEAD_BYTES + head))) as RecordHead
      record(parsed, rest.slice(HEAD_BYTES + head, total))
      rest = rest.subarray(total)
    }
    if (rest.length > 0) {
      chunks = [rest]
      size = rest.length
    }
  }
}

/**
 * Adds to a queue not sent yet: a move replaces the move right before it and a wheel turn is added to one at the same
 * place, so a slow way does not grow the queue; everything else keeps its place.
 */
export function queueInput(queue: TabInput[], next: TabInput): void {
  const last = queue.at(-1)
  if (last !== undefined && last.kind === next.kind) {
    if (last.kind === 'wheel' && next.kind === 'wheel' && last.x === next.x && last.y === next.y && last.mods === next.mods) {
      queue[queue.length - 1] = { ...next, dx: last.dx + next.dx, dy: last.dy + next.dy }
      return
    }
    if (last.kind === 'scroll' && next.kind === 'scroll' && last.id === next.id) {
      queue[queue.length - 1] = next
      return
    }
    const moves = (last.kind === 'mouse' && next.kind === 'mouse') || (last.kind === 'touch' && next.kind === 'touch')
    const hovers = last.kind === 'drag' && next.kind === 'drag' && last.type === 'over' && next.type === 'over'
    if (hovers || last.kind === 'size' || last.kind === 'look' || last.kind === 'marks' || (moves && (last as { type: string }).type === 'move' && (next as { type: string }).type === 'move')) {
      queue[queue.length - 1] = next
      return
    }
  }
  queue.push(next)
}

/** What a person holds down: a way that breaks off lets it all go, or the page would drag and repeat for good. */
export class Held {
  private readonly buttons = new Set<MouseButton>()
  private readonly keys = new Map<string, Extract<TabInput, { kind: 'key' }>>()
  private at = { x: 0, y: 0 }
  private touched = false
  /** Files are held over the page: nothing the agent waits for, but a way that breaks off takes them away. */
  private hovering = false

  note(input: TabInput): void {
    if (input.kind === 'mouse') {
      this.at = { x: input.x, y: input.y }
      if (input.type === 'down') this.buttons.add(input.button ?? 'left')
      else if (input.type === 'up') this.buttons.delete(input.button ?? 'left')
    } else if (input.kind === 'key') {
      if (input.type === 'down') this.keys.set(input.code, input)
      else this.keys.delete(input.code)
    } else if (input.kind === 'touch') this.touched = input.type !== 'cancel' && input.points.length > 0
    else if (input.kind === 'drag') this.hovering = input.type === 'over'
  }

  get any(): boolean {
    return this.touched || this.buttons.size > 0 || this.keys.size > 0
  }

  /** The buttons held, as `MouseEvent.buttons` counts them. */
  mask(): number {
    return [...this.buttons].reduce((mask, button) => mask | BUTTON_BITS[button], 0)
  }

  /** One of the buttons held, for a move that drags. */
  dragging(): MouseButton | undefined {
    return this.buttons.values().next().value
  }

  /** The input that lets go of all of it; nothing is held after. */
  release(): TabInput[] {
    const ups: TabInput[] = [
      ...[...this.keys.values()].map(({ key, code, keyCode, location }): TabInput => ({ kind: 'key', type: 'up', key, code, keyCode, ...(location !== undefined && { location }) })),
      ...[...this.buttons].map((button): TabInput => ({ kind: 'mouse', type: 'up', ...this.at, button, clicks: 1 })),
      ...(this.touched ? [{ kind: 'touch', type: 'cancel', points: [] } satisfies TabInput] : []),
      ...(this.hovering ? [{ kind: 'drag', type: 'leave' } satisfies TabInput] : []),
    ]
    this.keys.clear()
    this.buttons.clear()
    this.touched = this.hovering = false
    return ups
  }
}

/** A click of the picture as a point of the page: `box` — where the picture is drawn, whatever its size and the screen's DPI. */
export function pagePoint(info: FrameInfo, box: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number): { x: number; y: number } {
  const along = (at: number, start: number, shown: number, whole: number) => Math.min(Math.max(((at - start) * whole) / (shown || 1), 0), Math.max(whole - 1, 0))
  return { x: along(clientX, box.left, box.width, info.width), y: along(clientY, box.top, box.height, info.height) }
}
