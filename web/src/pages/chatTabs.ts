/** The tabs of a chat's side panel (BTN-2219): which are open, which is shown, and their record in this browser. */

export type TabKind = 'page' | 'file'

export interface ChatTab {
  kind: TabKind
  /** What the tab shows, unique within its kind: opened again, it goes to the tab already there. */
  ref: string
  title: string
  /** The last address of a page: its tab opens again with it. */
  url?: string
  /** An HTML file of the chat, in a page of the browser or in the page's own frame (BTN-2217): the file's own `ref`, and its path to open it in the browser. */
  file?: { ref: string; path: string }
}

export interface ChatTabs {
  tabs: ChatTab[]
  /** `tabId` of the tab on view; `null` — no tabs. */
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

export function openTab(now: ChatTabs, tab: ChatTab): ChatTabs {
  const id = tabId(tab)
  const there = now.tabs.some((each) => tabId(each) === id)
  return {
    tabs: there ? now.tabs.map((each) => (tabId(each) === id ? tab : each)) : [...now.tabs, tab],
    active: id,
    open: true,
  }
}

export function closeTab(now: ChatTabs, id: string): ChatTabs {
  const place = now.tabs.findIndex((each) => tabId(each) === id)
  if (place < 0) return now
  const tabs = now.tabs.filter((_, index) => index !== place)
  const heir = tabs[place] ?? tabs[place - 1]
  if (heir === undefined) return NO_TABS
  return { ...now, tabs, active: now.active === id ? tabId(heir) : now.active }
}

/** What a tab says of itself: its place, the active one and the panel stay as they are. */
export function retitle(now: ChatTabs, id: string, { title, url }: Pick<ChatTab, 'title' | 'url'>): ChatTabs {
  const tab = now.tabs.find((each) => tabId(each) === id)
  if (tab === undefined || (tab.title === title && tab.url === url)) return now
  return { ...now, tabs: now.tabs.map((each) => (each === tab ? { kind: tab.kind, ref: tab.ref, title, ...(url !== undefined && { url }), ...(tab.file !== undefined && { file: tab.file }) } : each)) }
}

const isFile = (value: unknown): boolean => {
  const { ref, path } = (value ?? {}) as Record<string, unknown>
  return typeof ref === 'string' && typeof path === 'string'
}

const isTab = (value: unknown): value is ChatTab => {
  const { kind, ref, title, url, file } = (value ?? {}) as Partial<Record<keyof ChatTab, unknown>>
  return (kind === 'page' || kind === 'file') && typeof ref === 'string' && typeof title === 'string' && (url === undefined || typeof url === 'string') && (file === undefined || isFile(file))
}

function readAll(storage: Kept): Entry[] {
  try {
    const kept: unknown = JSON.parse(storage.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((each): each is Entry => typeof each?.chat === 'string' && Array.isArray(each.tabs) && each.tabs.every(isTab)) : []
  } catch {
    return []
  }
}

/** The tabs `chat` was left with; a kind the page has nothing to show for (`shows`) is left out. */
export function readTabs(storage: Kept, chat: string, shows: (kind: TabKind) => boolean): ChatTabs {
  const kept = readAll(storage).find((each) => each.chat === chat)
  const tabs = kept?.tabs.filter((each) => shows(each.kind)) ?? []
  const first = tabs[0]
  if (kept === undefined || first === undefined) return NO_TABS
  const active = tabs.some((each) => tabId(each) === kept.active) ? kept.active : tabId(first)
  return { tabs, active, open: kept.open === true }
}

export function writeTabs(storage: Kept, chat: string, now: ChatTabs): void {
  const others = readAll(storage).filter((each) => each.chat !== chat)
  const all = now.tabs.length === 0 ? others : [{ chat, ...now }, ...others].slice(0, KEPT_CHATS)
  try {
    if (all.length === 0) storage.removeItem(KEY)
    else storage.setItem(KEY, JSON.stringify(all))
  } catch {}
}
