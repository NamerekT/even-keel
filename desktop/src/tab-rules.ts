/** The rules of the app's own tabs (docs/desktop/tabs.md) that need no Electron. */
import { isPlaceId, MAX_MARKS, type Box, type PlaceSpot } from '../../src/browser/place.js'
import type { SignOut } from '../../src/browser/site-book.js'
import { comboOf, parseCombo } from '../../src/hotkeys.js'
import type { AppPickKeys, AppTabCover, AppTabMark } from '../../web/src/desktop/bridge.js'

interface Point {
  x: number
  y: number
}

const inside = (box: Box, { x, y }: Point): boolean => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height

/** Who gets a mouse event that came to the hub's page while it lies over the tab on view. All in the pixels of the view. */
export class MouseRoute {
  private holder: 'page' | 'tab' | null = null
  private held = 0

  /** `place` — where the tab stands. A press keeps who got it until every button is let go. */
  take(type: 'down' | 'up' | 'move', at: Point, place: Box | null, cover: AppTabCover): 'page' | 'tab' {
    const under = place !== null && cover !== null && cover.boxes !== null && inside(place, at) && !cover.boxes.some((box) => inside(box, at)) ? 'tab' : 'page'
    const to = this.holder ?? under
    if (type === 'down') {
      this.holder = to
      this.held++
    }
    if (type === 'up') this.held = Math.max(this.held - 1, 0)
    if (this.held === 0) this.holder = null
    return to
  }

  clear(): void {
    this.holder = null
    this.held = 0
  }
}

/** A box of the page as pixels of its view, whole ones: each edge is rounded by itself, so that neighbours still meet. */
export function scaled({ x, y, width, height }: Box, zoom: number): Box {
  const [left, top] = [Math.round(x * zoom), Math.round(y * zoom)]
  return { x: left, y: top, width: Math.max(Math.round((x + width) * zoom) - left, 0), height: Math.max(Math.round((y + height) * zoom) - top, 0) }
}

/** Half of a mark's circle, as `LiveMarks` draws it. */
export const HALF_MARK = 12

/** The mark whose circle is at the point, the last drawn of several. */
export function markAt(spots: readonly PlaceSpot[], size: { width: number; height: number }, at: Point): string | null {
  const held = (value: number, whole: number) => Math.max(HALF_MARK, Math.min(value, whole - HALF_MARK))
  const found = spots.findLast(({ box, seen }) => box !== null && seen && Math.hypot(held(box.x + box.width, size.width) - at.x, held(box.y, size.height) - at.y) <= HALF_MARK)
  return found?.id ?? null
}

export interface KeyPress {
  type: string
  key: string
  code: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

export type SiteKey = 'leave' | 'reload' | 'back' | 'forward' | 'tools' | 'element' | 'area'

/** The combinations of `AppTabs.keys` as the page sent them; one that is none is left out. */
export function pickKeysOf(raw: unknown): Partial<AppPickKeys> {
  const { element, area } = (raw ?? {}) as Partial<Record<keyof AppPickKeys, unknown>>
  const is = (combo: unknown): combo is string => typeof combo === 'string' && parseCombo(combo) !== null
  return { ...(is(element) && { element }), ...(is(area) && { area }) }
}

/** What a key pressed in a site is for when it is not the site's: the same as over the picture of a tab (`keyMeaning`). By the key's place: under a Cyrillic layout its letter is another. `own` — the page's keys of pointing. */
export function siteKeys({ type, key, code, control, meta, alt, shift }: KeyPress, mac: boolean, own: Partial<AppPickKeys> = {}): SiteKey | null {
  if (type !== 'keyDown') return null
  if (key === 'Escape' && shift) return 'leave'
  const combo = comboOf({ code, ctrlKey: control, metaKey: meta, altKey: alt, shiftKey: shift }, mac)
  if (combo !== null && combo === own.element) return 'element'
  if (combo !== null && combo === own.area) return 'area'
  const primary = mac ? meta : control
  if (key === 'F5' || (primary && !shift && !alt && code === 'KeyR')) return 'reload'
  if (primary && shift && code === 'KeyI') return 'tools'
  if (mac) return primary && code === 'BracketLeft' ? 'back' : primary && code === 'BracketRight' ? 'forward' : null
  if (alt && !control) return key === 'ArrowLeft' ? 'back' : key === 'ArrowRight' ? 'forward' : null
  return null
}

const ALLOWED = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'storage-access', 'top-level-storage-access'])

/** Whether a site gets a permission without a question; `url` — of another program (`openExternal`). */
export const siteMayUse = (permission: string, url?: string): boolean => (permission === 'openExternal' ? /^(?:mailto|tel):/i.test(url ?? '') : ALLOWED.has(permission))

/** Chromium's names that CSS has another word for, and the CSS cursors it names the same way. */
const RENAMED: Record<string, string> = { hand: 'pointer', ibeam: 'text', nodrop: 'no-drop', panning: 'all-scroll' }
const SAME = /^(?:crosshair|text|wait|help|move|vertical-text|cell|context-menu|alias|progress|no-drop|copy|none|not-allowed|zoom-in|zoom-out|grab|grabbing|(?:e|n|ne|nw|s|se|sw|w|ns|ew|nesw|nwse|col|row)-resize)$/

/** The CSS cursor for a `cursor-changed` of Electron, whose `pointer` is the plain arrow. */
export const cssCursor = (type: string): string => RENAMED[type] ?? (SAME.test(type) ? type : 'default')

/** The tab of a session, as `agentTabId` makes it. */
export const isAgentTabId = (value: unknown): value is string => typeof value === 'string' && value.length < 300 && /^agent:[^/]+\/[^/]+\/[^/]+$/.test(value)

/** The open chats as a page told them, each a `chatKey`. */
export const chatsOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.slice(0, 50).filter((each): each is string => typeof each === 'string' && each.length <= 200) : [])

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** A box as the page sent it; `null` — it is none. */
export function boxOf(raw: unknown): Box | null {
  const { x, y, width, height } = (raw ?? {}) as Partial<Box>
  return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height) && width >= 0 && height >= 0 ? { x, y, width, height } : null
}

/** `undefined` — it is no cover, and the one there stays. */
export function coverOf(raw: unknown): AppTabCover | undefined {
  if (raw === null) return null
  const boxes = (raw as { boxes?: unknown } | undefined)?.boxes
  if (boxes === null) return { boxes: null }
  return Array.isArray(boxes) ? { boxes: boxes.flatMap((each) => boxOf(each) ?? []) } : undefined
}

export function marksOf(raw: unknown): AppTabMark[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_MARKS).flatMap((each: Partial<AppTabMark> | null) => (each !== null && isPlaceId(each.id) && isNumber(each.n) ? [{ id: each.id, n: each.n, active: each.active === true }] : []))
}

/** What of the hub no tab opens (`AddressesDeps`): a hub on this machine is closed by its port, under any name of the machine. */
export function hubClosed(hub: string | null): { ports: number[]; urls: string[] } {
  if (hub === null) return { ports: [], urls: [] }
  const { hostname, port, protocol } = new URL(hub)
  const here = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || hostname.startsWith('127.')
  return { ports: here ? [port === '' ? (protocol === 'https:' ? 443 : 80) : Number(port)] : [], urls: [hub] }
}

/** The tabs past the `limit`, the longest hidden first; `hidden` — since when, `null` — on view. */
export function toForget(tabs: readonly { id: string; hidden: number | null }[], limit: number): string[] {
  const hidden = tabs.filter((tab) => tab.hidden !== null).sort((a, b) => a.hidden! - b.hidden!)
  return hidden.slice(0, Math.max(tabs.length - limit, 0)).map(({ id }) => id)
}

interface SiteCookie {
  domain?: string
  secure?: boolean
}

const bare = ({ domain = '' }: SiteCookie): string => domain.replace(/^\./, '').toLowerCase()

/** The cookies of `old` whose site has none among `own`: a sign-in made of the cookies of two is no sign-in. */
export function broughtCookies<T extends SiteCookie>(own: readonly SiteCookie[], old: readonly T[]): T[] {
  const has = [...new Set(own.map(bare))]
  return old.filter((cookie) => {
    const site = bare(cookie)
    return site !== '' && !has.some((each) => each === site || each.endsWith(`.${site}`) || site.endsWith(`.${each}`))
  })
}

/** A page's ask to sign out, as the hub's page may be of another version: a broken one signs out of nothing. */
export function signOutOf(asked: unknown): SignOut | undefined {
  const { sites, keep } = (asked ?? {}) as { sites?: unknown; keep?: unknown }
  const names = (list: unknown): list is string[] => Array.isArray(list) && list.every((each) => typeof each === 'string')
  return names(sites) ? { sites } : names(keep) ? { keep } : undefined
}

/** Where the sites of the cookies may keep a sign-in in their storage as well; not `localhost`, which is another site on each port. */
export function originsOf(cookies: readonly SiteCookie[]): string[] {
  const hosts = new Set(cookies.map(bare).filter((host) => host.includes('.') && !/^[\d.]+$/.test(host) && !host.endsWith('.localhost')))
  return [...new Set([...hosts].flatMap((host) => (host.split('.').length === 2 ? [host, `www.${host}`] : [host])))].map((host) => `https://${host}`)
}
