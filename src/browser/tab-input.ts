/**
 * A person's input into a live tab, and its reading as it came. The desktop app is built with this file (`desktop/`), so
 * nothing of the notices here: their types bring the whole service along.
 */
import { lookOf, type Look } from './mirror-look.js'
import { isPlaceId, marksOf, type PlaceMark } from './place.js'

export type MouseButton = 'left' | 'middle' | 'right' | 'back' | 'forward'

/** A place inside an element of the mirror: `fx` and `fy` — how far across it and down it, 0 to 1. */
export interface OnElement {
  id: number
  fx: number
  fy: number
}

export const GOES = ['back', 'forward', 'reload', 'stop'] as const

/**
 * A person's input, in the page's own CSS pixels. `mods` — Alt 1, Ctrl 2, Meta 4, Shift 8. `on` — from a mirror: the
 * press goes to that place of the element, wherever the page has moved it meanwhile.
 */
export type TabInput =
  | { kind: 'mouse'; type: 'move' | 'down' | 'up'; x: number; y: number; button?: MouseButton; clicks?: number; mods?: number; on?: OnElement }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number; mods?: number }
  /**
   * `text` — what the key types; none for a key that types nothing. `primary` — held with the person's own main
   * modifier, Cmd on a Mac and Ctrl elsewhere, not named in `mods`: the browser's machine may be of another system.
   */
  | { kind: 'key'; type: 'down' | 'up'; key: string; code: string; keyCode: number; text?: string; location?: number; repeat?: boolean; mods?: number; primary?: boolean }
  | { kind: 'text'; text: string }
  /** `points` — every finger still on the page. */
  | { kind: 'touch'; type: 'start' | 'move' | 'end' | 'cancel'; points: TouchPoint[]; on?: OnElement }
  /** From a mirror, where the person scrolls at once: the element of this id is scrolled there now. */
  | { kind: 'scroll'; id: number; x: number; y: number }
  /** From a mirror, before what a phone's keyboard typed: this of the field's text is what the next typing takes the place of. */
  | { kind: 'caret'; id: number; start: number; end: number }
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
  /** From a mirror after a press: what it shows, to be checked against the page. */
  | { kind: 'check'; look: Look }
  /** The person holds files of theirs over the page, of these MIME types (BTN-2814), or takes them away. */
  | { kind: 'drag'; type: 'over'; x: number; y: number; types: string[]; mods?: number; on?: OnElement }
  | { kind: 'drag'; type: 'leave' }

/** The place of the page a person's files are dropped at, as that of `drag`. */
export interface DropAt {
  x: number
  y: number
  mods?: number
  on?: OnElement
}

export interface TouchPoint {
  id: number
  x: number
  y: number
}

export const BUTTON_BITS: Record<MouseButton, number> = { left: 1, right: 2, middle: 4, back: 8, forward: 16 }

export const MAX_BATCH = 500
export const MAX_TEXT = 200_000
export const MAX_LABEL = 60
/** The longest value a `pick` gives back. */
export const MAX_PICK = 1_000
/** A hover tells the kinds of the first files only: the page sees no more than that it is some. */
export const MAX_DRAGGED = 20
const MAX_URL = 4_096
const MIN_SIDE = 200
const MAX_SIDE = 4_096
const TYPES: Record<string, readonly string[]> = { mouse: ['move', 'down', 'up'], key: ['down', 'up'], touch: ['start', 'move', 'end', 'cancel'], drag: ['over', 'leave'] }

/** A batch of input as the page sent it; `undefined` — it is not one, and none of it is taken. */
export function inputsOf(raw: unknown): TabInput[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_BATCH) return undefined
  const inputs = raw.map(inputOf)
  return inputs.includes(undefined) ? undefined : (inputs as TabInput[])
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isShort = (value: unknown): value is string => typeof value === 'string' && value.length <= 40
const isSpot = (value: unknown): value is { x: number; y: number } => typeof value === 'object' && value !== null && isNumber((value as { x?: unknown }).x) && isNumber((value as { y?: unknown }).y)
const isElement = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isPart = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= 1
const isOn = (value: unknown): value is OnElement => {
  const on = value as Partial<OnElement> | null
  return typeof on === 'object' && on !== null && isElement(on.id) && isPart(on.fx) && isPart(on.fy)
}
const isPoint = (value: unknown): value is TouchPoint => {
  const point = value as Partial<TouchPoint> | null
  return typeof point === 'object' && point !== null && isNumber(point.id) && isNumber(point.x) && isNumber(point.y)
}

/** A drop's place as the page sent it; `undefined` — it is not one. */
export function dropAtOf(raw: unknown): DropAt | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { x, y, mods, on } = raw as Record<string, unknown>
  if (!isNumber(x) || !isNumber(y) || (mods !== undefined && !isNumber(mods)) || (on !== undefined && !isOn(on))) return undefined
  return { x, y, ...(mods !== undefined && { mods }), ...(on !== undefined && { on: { id: on.id, fx: on.fx, fy: on.fy } }) }
}

function inputOf(raw: unknown): TabInput | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { kind, type, x, y, dx, dy, button, clicks, mods, key, code, keyCode, text, location, repeat, primary, points, width, height, to, url, name, id, value, at, area, marks, on, start, end, look, types } = raw as Record<string, unknown>
  if (typeof kind !== 'string' || (TYPES[kind] !== undefined && !TYPES[kind].includes(type as string))) return undefined
  if (mods !== undefined && !isNumber(mods)) return undefined
  if (on !== undefined && !isOn(on)) return undefined
  const held = mods === undefined ? {} : { mods }
  const placed = on === undefined ? {} : { on: { id: on.id, fx: on.fx, fy: on.fy } }
  if (kind === 'mouse') {
    if (!isNumber(x) || !isNumber(y) || (button !== undefined && !Object.hasOwn(BUTTON_BITS, button as string)) || (clicks !== undefined && !isNumber(clicks))) return undefined
    return { kind, type: type as 'move', x, y, ...(button !== undefined && { button: button as MouseButton }), ...(clicks !== undefined && { clicks }), ...held, ...placed }
  }
  if (kind === 'drag') {
    if (type === 'leave') return { kind, type }
    if (!isNumber(x) || !isNumber(y) || !Array.isArray(types) || types.length > MAX_DRAGGED || !types.every((each) => typeof each === 'string' && each.length <= 100)) return undefined
    return { kind, type: 'over', x, y, types: types as string[], ...held, ...placed }
  }
  if (kind === 'wheel') return isNumber(x) && isNumber(y) && isNumber(dx) && isNumber(dy) ? { kind, x, y, dx, dy, ...held } : undefined
  if (kind === 'scroll') return isElement(id) && isNumber(x) && isNumber(y) ? { kind, id, x, y } : undefined
  if (kind === 'caret') return isElement(id) && isIndex(start) && isIndex(end) ? { kind, id, start, end } : undefined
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
  if (kind === 'check') {
    const read = lookOf(look)
    return read && { kind, look: read }
  }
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
    return { kind, type: type as 'start', points: points.map((point) => ({ id: point.id, x: point.x, y: point.y })), ...placed }
  }
  if (kind === 'size') {
    if (!isNumber(width) || !isNumber(height)) return undefined
    const side = (value: number) => Math.round(Math.min(Math.max(value, MIN_SIDE), MAX_SIDE))
    return { kind, width: side(width), height: side(height) }
  }
  return undefined
}
