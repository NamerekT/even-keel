/** The tabs of a chat's side panel (BTN-2219): which are open, which is shown, and their record in this browser. */
import { moveItem } from '../ui/drag.js'

export type TabKind = 'page' | 'file' | 'media'

/** A picture or a video of the feed in a tab (BTN-2387): its own `ref`, and `from`, what gives its address with no feed (`mediaUrl`). */
export interface TabMedia {
  kind: 'image' | 'video'
  name: string
  ref: string
  from: string
}

export interface ChatTab {
  kind: TabKind
  /** What the tab shows, unique within its kind: opened again, it goes to the tab already there. */
  ref: string
  title: string
  /** The last address of a page: its tab opens again with it. */
  url?: string
  /** The person opened it in the desktop app: gone with the app's last run, it opens there again by itself (`docs/desktop/tabs.md`). */
  app?: true
  /** Where the file of a `file` tab lies on the session's machine: only told to the agent (BTN-2385). A tab kept by an older page has none. */
  path?: string
  /**
   * A file of the chat whose `ref` is not the tab's own: an HTML, in a page of the browser or in the page's own frame (BTN-2217),
   * with its path to open it in the browser, and a file the person opened from their device, once it was sent (BTN-2382).
   */
  file?: { ref: string; path: string }
  /** The page file the session opened its tab from (BTN-2566): the address ends with the tab, so it opens again by this path. */
  pageFile?: string
  /** What a tab of pictures shows: one, or a folded group in its order. */
  media?: TabMedia[]
}

/** A tab of a desktop app from before BTN-2473, which was no tab of the session: shown again, it opens as one. No name of the agent has a colon. */
export const isOldAppTab = (ref: string): boolean => ref.startsWith('app:')

export interface ChatTabs {
  tabs: ChatTab[]
  /** `tabId` of the tab on view; `null` — none: an open panel shows its start screen (BTN-2382). */
  active: string | null
  /** The panel stands beside the chat. On a phone, where it covers the chat, a chat opens without it. */
  open: boolean
}

export const NO_TABS: ChatTabs = { tabs: [], active: null, open: false }

const KEY = 'even-keel.chat.tabs'
/** The chats whose tabs are remembered, the last changed first. */
export const KEPT_CHATS = 50

type Kept = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Entry = ChatTabs & { chat: string }

export function tabId({ kind, ref }: Pick<ChatTab, 'kind' | 'ref'>): string {
  return `${kind}:${ref}`
}

/** The tab that shows it already: its own, or that of the same picture opened from the person's device before it was sent. */
export function findTab(tabs: readonly ChatTab[], tab: ChatTab): ChatTab | undefined {
  const alone = ({ media }: ChatTab) => (media?.length === 1 ? media[0]!.ref : undefined)
  const picture = alone(tab)
  return tabs.find((each) => tabId(each) === tabId(tab)) ?? (picture === undefined ? undefined : tabs.find((each) => alone(each) === picture))
}

/**
 * A new tab goes before the one at `at`, or last; one already open keeps its place. A group of pictures only grows, so
 * the one a remark remembers (BTN-2388) takes none away.
 */
export function openTab(now: ChatTabs, tab: ChatTab, at: number = now.tabs.length): ChatTabs {
  const id = tabId(tab)
  const there = findTab(now.tabs, tab)
  if (there !== undefined && tabId(there) !== id) return { ...now, active: tabId(there), open: true }
  const newer = (was: ChatTab) => ((was.media?.length ?? 0) > (tab.media?.length ?? 0) ? was : tab)
  return {
    tabs: there !== undefined ? now.tabs.map((each) => (each === there ? newer(each) : each)) : now.tabs.toSpliced(at, 0, tab),
    active: id,
    open: true,
  }
}

/** A tab nobody asked to see: it goes last, and the view and the panel stay as they are; one already there does too. */
export function addTab(now: ChatTabs, tab: ChatTab): ChatTabs {
  const id = tabId(tab)
  if (now.tabs.some((each) => tabId(each) === id)) return now
  return { ...now, tabs: [...now.tabs, tab], active: now.active ?? (now.open ? null : id) }
}

/** `tab` takes the place of the tab `id` and the view stays where it was; one already open elsewhere stands for both. */
export function swapTab(now: ChatTabs, id: string, tab: ChatTab): ChatTabs {
  const place = now.tabs.findIndex((each) => tabId(each) === id)
  if (place < 0) return now
  const next = tabId(tab)
  const there = now.tabs.some((each) => tabId(each) === next)
  return { ...now, tabs: there ? now.tabs.toSpliced(place, 1) : now.tabs.with(place, tab), active: now.active === id ? next : now.active }
}

/** The person moves a tab to the place `to`; the view stays where it was. */
export function moveTab(now: ChatTabs, id: string, to: number): ChatTabs {
  const from = now.tabs.findIndex((each) => tabId(each) === id)
  if (from < 0 || to === from || to < 0 || to >= now.tabs.length) return now
  return { ...now, tabs: moveItem(now.tabs, from, to) }
}

/** The start screen comes on view, the tabs stay in the strip. */
export const startTab = (now: ChatTabs): ChatTabs => ({ ...now, active: null, open: true })

/** The last tab closes the panel with it, unless the start screen is what is on view. */
export function closeTab(now: ChatTabs, id: string): ChatTabs {
  const place = now.tabs.findIndex((each) => tabId(each) === id)
  if (place < 0) return now
  const tabs = now.tabs.filter((_, index) => index !== place)
  if (now.active === null) return { ...now, tabs }
  const heir = tabs[place] ?? tabs[place - 1]
  if (heir === undefined) return NO_TABS
  return { ...now, tabs, active: now.active === id ? tabId(heir) : now.active }
}

/** What a tab tells of itself. */
export type TabNews = Pick<ChatTab, 'title' | 'url' | 'media' | 'file'>

const sameFile = (a: ChatTab['file'], b: ChatTab['file']) => a?.ref === b?.ref && a?.path === b?.path

/** What a tab says of itself: its place, the active one and the panel stay as they are. */
export function retitle(now: ChatTabs, id: string, { title, url, media, file }: TabNews): ChatTabs {
  const tab = now.tabs.find((each) => tabId(each) === id)
  if (tab === undefined || (tab.title === title && tab.url === url && (media === undefined || media === tab.media) && (file === undefined || sameFile(file, tab.file)))) return now
  const shown = media ?? tab.media
  const from = file ?? tab.file
  const { url: _, ...rest } = tab
  const next: ChatTab = { ...rest, title, ...(url !== undefined && { url }), ...(from !== undefined && { file: from }), ...(shown !== undefined && { media: shown }) }
  return { ...now, tabs: now.tabs.map((each) => (each === tab ? next : each)) }
}

const isFile = (value: unknown): boolean => {
  const { ref, path } = (value ?? {}) as Record<string, unknown>
  return typeof ref === 'string' && typeof path === 'string'
}

export const isMedia = (value: unknown): value is TabMedia => {
  const { kind, name, ref, from } = (value ?? {}) as Partial<Record<keyof TabMedia, unknown>>
  return (kind === 'image' || kind === 'video') && [name, ref, from].every((each) => typeof each === 'string')
}

export const isTab = (value: unknown): value is ChatTab => {
  const { kind, ref, title, url, path, file, media } = (value ?? {}) as Partial<Record<keyof ChatTab, unknown>>
  if (kind === 'media' ? !(Array.isArray(media) && media.length > 0 && media.every(isMedia)) : kind !== 'page' && kind !== 'file') return false
  return typeof ref === 'string' && typeof title === 'string' && [url, path].every((each) => each === undefined || typeof each === 'string') && (file === undefined || isFile(file))
}

function readAll(storage: Kept): Entry[] {
  try {
    const kept: unknown = JSON.parse(storage.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((each): each is Entry => typeof each?.chat === 'string' && Array.isArray(each.tabs) && each.tabs.every(isTab)) : []
  } catch {
    return []
  }
}

/** The tabs `chat` was left with; one the page has nothing to show for (`shows`) is left out. */
export function readTabs(storage: Kept, chat: string, shows: (tab: ChatTab) => boolean): ChatTabs {
  const kept = readAll(storage).find((each) => each.chat === chat)
  if (kept === undefined) return NO_TABS
  const tabs = kept.tabs.filter(shows)
  const first = tabs[0]
  // The panel was open for its tabs, not for the start screen: with none left it is shut.
  if (first === undefined && kept.active !== null) return NO_TABS
  const there = kept.active === null || tabs.some((each) => tabId(each) === kept.active)
  return { tabs, active: there ? kept.active : first === undefined ? null : tabId(first), open: kept.open === true }
}

export function writeTabs(storage: Kept, chat: string, now: ChatTabs): void {
  const others = readAll(storage).filter((each) => each.chat !== chat)
  const all = now.tabs.length === 0 && !now.open ? others : [{ chat, ...now }, ...others].slice(0, KEPT_CHATS)
  try {
    if (all.length === 0) storage.removeItem(KEY)
    else storage.setItem(KEY, JSON.stringify(all))
  } catch {}
}
