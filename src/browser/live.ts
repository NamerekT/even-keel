/**
 * The live tab's channel (BTN-2208, `docs/browser/live.md`): what goes over it, the same on every leg — browser to
 * machine, machine to hub, hub to page. The page's client reads it too, so nothing of Node here.
 */
import type { Notice } from '../notice/notice.js'
import { isPlaceId, marksOf, type Box, type PickedPlace, type PlaceMark, type PlaceSpot } from './place.js'

export type MouseButton = 'left' | 'middle' | 'right' | 'back' | 'forward'

export const GOES = ['back', 'forward', 'reload', 'stop'] as const

/** A person's input, in the page's own CSS pixels. `mods` — Alt 1, Ctrl 2, Meta 4, Shift 8. */
export type TabInput =
  | { kind: 'mouse'; type: 'move' | 'down' | 'up'; x: number; y: number; button?: MouseButton; clicks?: number; mods?: number }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number; mods?: number }
  /**
   * `text` — what the key types; none for a key that types nothing. `primary` — held with the person's own main
   * modifier, Cmd on a Mac and Ctrl elsewhere, not named in `mods`: the browser's machine may be of another system.
   */
  | { kind: 'key'; type: 'down' | 'up'; key: string; code: string; keyCode: number; text?: string; location?: number; repeat?: boolean; mods?: number; primary?: boolean }
  | { kind: 'text'; text: string }
  /** `points` — every finger still on the page. */
  | { kind: 'touch'; type: 'start' | 'move' | 'end' | 'cancel'; points: TouchPoint[] }
  | { kind: 'size'; width: number; height: number }
  | { kind: 'go'; to: (typeof GOES)[number] }
  /** The address as the person wrote it. */
  | { kind: 'url'; url: string }
  /** The person's name for the tab; empty — none any more. */
  | { kind: 'name'; name: string }
  /** The answer to `PagePicker` `id`; `null` — it closes with nothing picked. */
  | { kind: 'pick'; id: string; value: string | null }
  /** Lights up the element under the point; no point — none any more. Neither it nor `point` reaches the page. */
  | { kind: 'look'; at: { x: number; y: number } | null }
  /** What is at the point, or inside the area; answered by a `place` of the same id. */
  | { kind: 'point'; id: string; x: number; y: number; area?: { width: number; height: number } }
  /** Every place this viewer keeps marked: `PageState.spots` says where each is. */
  | { kind: 'marks'; marks: PlaceMark[] }
  /** Scrolls the page to a marked place. */
  | { kind: 'show'; id: string }

const QUIET: ReadonlySet<TabInput['kind']> = new Set(['size', 'name', 'look', 'point', 'marks'])

/** Whether an input takes the tab over from the agent: a mouse that only moves, a new size, a name and pointing at a place do not. */
export const takesOver = (input: TabInput): boolean => !QUIET.has(input.kind) && !(input.kind === 'mouse' && input.type === 'move')

/** Whether an input only lets go of what an earlier one pressed: it starts nothing new. */
export const letsGo = (input: TabInput): boolean => (input.kind === 'key' || input.kind === 'mouse') ? input.type === 'up' : input.kind === 'touch' && (input.type === 'end' || input.type === 'cancel')

export interface TouchPoint {
  id: number
  x: number
  y: number
}

/** The page's visible part in its CSS pixels and its own zoom (a pinch), told with every frame. */
export interface FrameInfo {
  width: number
  height: number
  scale: number
}

export interface TabFrame {
  info: FrameInfo
  jpeg: Uint8Array
}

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

/** A file the page gave, kept in the session's folder; `failed` — it was not saved: too large, or broken off. */
export interface SavedFile {
  id: string
  name: string
  size: number
  failed?: 'tooLarge' | 'broken'
}

/** The files of a tab (BTN-2211, `docs/browser/files.md`): told whole at every change. */
export interface FilesState {
  ask: FileAsk | null
  /** Oldest first. */
  saved: SavedFile[]
}

/** A person's file for the choice `ask`, told before its bytes. */
export interface FileUpload {
  ask: string
  name: string
  size: number
}

/** Where the agent's step is about to act, in the page's CSS pixels. */
export interface TabCursor {
  x: number
  y: number
  /** The step of `tab_act`: `click`, `type`… */
  act: string
  /** The element's own name, never what it holds; a key for `press`. */
  name: string | null
  /** Grows with every press: the page draws a wave for each. */
  n: number
}

export const PICKED_FIELDS = ['date', 'datetime-local', 'month', 'week', 'time', 'color'] as const

/** The longest value a `pick` gives back. */
export const MAX_PICK = 1_000

export interface PickOption {
  /** Its index in the page's list; of a suggestion — what it puts into the field. */
  value: string
  label: string
  /** What the page says of a suggestion beside its value. */
  note?: string
  group: string | null
  /** Shown, but cannot be picked. */
  off: boolean
}

/** A list, a calendar or a palette open in the page: the browser draws it in a window of its own, which the picture does not have (BTN-2316). */
export interface PagePicker {
  id: string
  /** `datalist` — the suggestions of a field the person types in: the keyboard stays with the page (BTN-2317). */
  type: 'select' | 'datalist' | (typeof PICKED_FIELDS)[number]
  name: string | null
  /** Where the field stands, in the page's CSS pixels. */
  box: { x: number; y: number; width: number; height: number }
  /** Empty for `datalist`: what is typed is in the picture. */
  value: string
  /** Of a `select` and a `datalist`. */
  options: PickOption[]
  /** The field's own limits, empty — none. */
  min: string
  max: string
  step: string
}

/** An open tab of the session, whichever of them is watched (BTN-2390). */
export interface OpenTab {
  /** Its own for as long as it is open: a name is given again once its tab is closed. */
  id: string
  name: string
  /** Whose doing made a page open it: a page that did it by itself counts as the agent's; `null` — no page opened it. */
  opener: 'agent' | 'person' | null
  /** The person's name for it. */
  label: string | null
  url: string
}

/** What a watched tab is and who drives it: told whole at every change. */
export interface PageState {
  url: string
  title: string
  /** The person's name for the tab. */
  label: string | null
  back: boolean
  forward: boolean
  loading: boolean
  driver: 'agent' | 'person' | null
  /** The agent's step waits for the person to be done. */
  waits: boolean
  cursor: TabCursor | null
  /** The text selected in the page: the person's browser takes it for "copy" without asking anybody. */
  selection: string
  /** Why the address the person wrote did not open, or a tab the page opened was closed (`browser.popupFull`). */
  failed: Notice | null
  picker: PagePicker | null
  /** The element lit up by `look`. */
  under: Box | null
  /** Where the marked places are, those of every viewer. */
  spots: PlaceSpot[]
  /** Every open tab of the session, this one too, the oldest first. */
  tabs: OpenTab[]
}

/** How long the drawn cursor of the agent goes from one point to another, ms: the press waits for it. */
export const glideMs = (from: { x: number; y: number } | null, to: { x: number; y: number }): number =>
  from === null ? 200 : Math.round(Math.min(450, 180 + Math.hypot(to.x - from.x, to.y - from.y) * 0.35))

/** Where a watched tab's frames go. `frame` resolves when the next one may come: until then only the newest is kept. */
export interface TabSink {
  frame(frame: TabFrame): Promise<void>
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
  /** Carries one file to the tab's machine as it comes; its id for `choose`. Throws a notice, as `choose` does. */
  upload(file: FileUpload, body: AsyncIterable<Uint8Array>): Promise<string>
  /** Answers the page's choice `ask` with the files of these ids; none — the choice is cancelled. */
  choose(ask: string, ids: readonly string[]): Promise<void>
  close(): void
}

/** What a machine tells of an upload or a choice it was asked for over a tab's channel. */
export interface FilesDone {
  id: string
  /** The id of the file that came. */
  file?: string
  failed?: Notice
}

/** The head of a record: `watch` — the watch's id, the page's first record; `end` — why it is over; none of them — a pulse. */
export interface RecordHead {
  watch?: string
  n?: number
  info?: FrameInfo
  files?: FilesState
  page?: PageState
  /** Its picture is the record's. */
  place?: PickedPlace
  /** Only from a machine to its hub. */
  done?: FilesDone
  end?: Notice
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
    const moves = (last.kind === 'mouse' && next.kind === 'mouse') || (last.kind === 'touch' && next.kind === 'touch')
    if (last.kind === 'size' || last.kind === 'look' || last.kind === 'marks' || (moves && (last as { type: string }).type === 'move' && (next as { type: string }).type === 'move')) {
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

  note(input: TabInput): void {
    if (input.kind === 'mouse') {
      this.at = { x: input.x, y: input.y }
      if (input.type === 'down') this.buttons.add(input.button ?? 'left')
      else if (input.type === 'up') this.buttons.delete(input.button ?? 'left')
    } else if (input.kind === 'key') {
      if (input.type === 'down') this.keys.set(input.code, input)
      else this.keys.delete(input.code)
    } else if (input.kind === 'touch') this.touched = input.type !== 'cancel' && input.points.length > 0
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
    ]
    this.keys.clear()
    this.buttons.clear()
    this.touched = false
    return ups
  }
}

const BUTTON_BITS: Record<MouseButton, number> = { left: 1, right: 2, middle: 4, back: 8, forward: 16 }

/** A click of the picture as a point of the page: `box` — where the picture is drawn, whatever its size and the screen's DPI. */
export function pagePoint(info: FrameInfo, box: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number): { x: number; y: number } {
  const along = (at: number, start: number, shown: number, whole: number) => Math.min(Math.max(((at - start) * whole) / (shown || 1), 0), Math.max(whole - 1, 0))
  return { x: along(clientX, box.left, box.width, info.width), y: along(clientY, box.top, box.height, info.height) }
}

export const MAX_BATCH = 500
export const MAX_TEXT = 200_000
export const MAX_LABEL = 60
const MAX_URL = 4_096
const MIN_SIDE = 200
const MAX_SIDE = 4_096
const TYPES: Record<string, readonly string[]> = { mouse: ['move', 'down', 'up'], key: ['down', 'up'], touch: ['start', 'move', 'end', 'cancel'] }

/** A batch of input as the page sent it; `undefined` — it is not one, and none of it is taken. */
export function inputsOf(raw: unknown): TabInput[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_BATCH) return undefined
  const inputs = raw.map(inputOf)
  return inputs.includes(undefined) ? undefined : (inputs as TabInput[])
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isShort = (value: unknown): value is string => typeof value === 'string' && value.length <= 40
const isSpot = (value: unknown): value is { x: number; y: number } => typeof value === 'object' && value !== null && isNumber((value as { x?: unknown }).x) && isNumber((value as { y?: unknown }).y)
const isPoint = (value: unknown): value is TouchPoint => {
  const point = value as Partial<TouchPoint> | null
  return typeof point === 'object' && point !== null && isNumber(point.id) && isNumber(point.x) && isNumber(point.y)
}

function inputOf(raw: unknown): TabInput | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { kind, type, x, y, dx, dy, button, clicks, mods, key, code, keyCode, text, location, repeat, primary, points, width, height, to, url, name, id, value, at, area, marks } = raw as Record<string, unknown>
  if (typeof kind !== 'string' || (TYPES[kind] !== undefined && !TYPES[kind].includes(type as string))) return undefined
  if (mods !== undefined && !isNumber(mods)) return undefined
  const held = mods === undefined ? {} : { mods }
  if (kind === 'mouse') {
    if (!isNumber(x) || !isNumber(y) || (button !== undefined && !Object.hasOwn(BUTTON_BITS, button as string)) || (clicks !== undefined && !isNumber(clicks))) return undefined
    return { kind, type: type as 'move', x, y, ...(button !== undefined && { button: button as MouseButton }), ...(clicks !== undefined && { clicks }), ...held }
  }
  if (kind === 'wheel') return isNumber(x) && isNumber(y) && isNumber(dx) && isNumber(dy) ? { kind, x, y, dx, dy, ...held } : undefined
  if (kind === 'key') {
    if (!isShort(key) || !isShort(code) || !isNumber(keyCode) || (text !== undefined && !isShort(text)) || (location !== undefined && !isNumber(location))) return undefined
    return { kind, type: type as 'down', key, code, keyCode, ...(text !== undefined && { text }), ...(location !== undefined && { location }), ...(repeat === true && { repeat }), ...(primary === true && { primary }), ...held }
  }
  if (kind === 'text') return typeof text === 'string' && text.length <= MAX_TEXT ? { kind, text } : undefined
  if (kind === 'go') return GOES.includes(to as 'back') ? { kind, to: to as 'back' } : undefined
  if (kind === 'url') return typeof url === 'string' && url.length <= MAX_URL ? { kind, url } : undefined
  if (kind === 'name') return typeof name === 'string' && name.length <= MAX_LABEL ? { kind, name: name.replace(/\s+/g, ' ').trim() } : undefined
  if (kind === 'pick') return isShort(id) && (value === null || (typeof value === 'string' && value.length <= MAX_PICK)) ? { kind, id, value } : undefined
  if (kind === 'look') return at === null ? { kind, at } : isSpot(at) ? { kind, at: { x: at.x, y: at.y } } : undefined
  if (kind === 'show') return isPlaceId(id) ? { kind, id } : undefined
  if (kind === 'point') {
    if (!isPlaceId(id) || !isNumber(x) || !isNumber(y)) return undefined
    if (area === undefined) return { kind, id, x, y }
    const { width: wide, height: high } = (area ?? {}) as Record<string, unknown>
    return isNumber(wide) && isNumber(high) && wide > 0 && high > 0 ? { kind, id, x, y, area: { width: wide, height: high } } : undefined
  }
  if (kind === 'marks') {
    const read = marksOf(marks)
    return read && { kind, marks: read }
  }
  if (kind === 'touch') {
    if (!Array.isArray(points) || points.length > 10 || !points.every(isPoint)) return undefined
    return { kind, type: type as 'start', points: points.map((point) => ({ id: point.id, x: point.x, y: point.y })) }
  }
  if (kind === 'size') {
    if (!isNumber(width) || !isNumber(height)) return undefined
    const side = (value: number) => Math.round(Math.min(Math.max(value, MIN_SIDE), MAX_SIDE))
    return { kind, width: side(width), height: side(height) }
  }
  return undefined
}
