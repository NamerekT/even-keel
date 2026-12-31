import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { motionMs, stillMotion } from '../ui/landing.js'
import { addTab, closeTab, moveTab, openTab, readTabs, retitle, startTab, swapTab, tabId, writeTabs, type ChatTab, type ChatTabs, type TabKind, type TabNews } from './chatTabs.js'
import { canReopen } from './openedFiles.js'
import { readPlace, writePlace, type PanelPlace } from './panelSplit.js'

/** `--motion-appear` when the page's cannot be read, ms. */
const APPEAR_MS = 200

export interface TabViewProps {
  tab: ChatTab
  onClose: () => void
  /** Another tab takes the place of this one. */
  onSwap?: (tab: ChatTab) => void
  /** What the tab shows now: its title in the strip and the address to open it again with. */
  onTell?: (what: TabNews) => void
  /** Takes the function that gives the tab a person's name; `null` — it takes none now. */
  onRename?: (rename: ((name: string) => void) | null) => void
  /** The strip the tab stands in: whether it has a tab by its `tabId`, and a tab added to it with nothing else changed (BTN-2390). */
  strip?: { has: (id: string) => boolean; add: (tab: ChatTab) => void }
}

/** A kind of tab draws its tab whole through `TabFrame`: its own controls, its state, its content. */
export type TabView = ComponentType<TabViewProps>

/**
 * What draws each kind of tab. A kind that is not here is not offered: `openTab` of it does nothing and its remembered
 * tabs are not shown, so without any the chat has no panel.
 */
export const tabViews: Partial<Record<TabKind, TabView>> = {}

const shows = ({ kind }: ChatTab) => tabViews[kind] !== undefined
const returns = (tab: ChatTab) => shows(tab) && canReopen(tab)

/** Opens a tab beside the chat, or goes to the one already open; from anywhere in the chat's window. */
export const ChatPanelOpen = createContext<(tab: ChatTab) => void>(() => {})
export const useOpenTab = () => useContext(ChatPanelOpen)

export interface ChatPanelState {
  /** Whose panel it is: `<project>/<task>`, `chat:<id>` for a project chat, `session:<id>` with neither. */
  chat: string
  tabs: ChatTab[]
  /** `null` — the start screen is on view (BTN-2382), or there is nothing to show at all. */
  active: ChatTab | null
  /** The person may open tabs here: the panel opens with none too, on its start screen. */
  starts: boolean
  /** The panel is on view: beside the chat, or over all of it on a phone. */
  shown: boolean
  /** Closed and going out: it stays on the page for the length of the motion. */
  leaving: boolean
  /** The panel takes the whole window and the chat is a small one over it (BTN-2220); `folded` — a bubble. Neither is kept. */
  full: boolean
  folded: boolean
  place: PanelPlace
  /** `at` — the place of a new tab among the others; last without it. */
  open: (tab: ChatTab, at?: number) => void
  /** Puts a tab last without going to it. */
  add: (tab: ChatTab) => void
  close: (id: string) => void
  /** Puts `tab` in the place of the tab `id`, with the view as it is. */
  swap: (id: string, tab: ChatTab) => void
  pick: (id: string) => void
  /** Puts the tab `id` in the place `to` of the strip, with the view as it is. */
  move: (id: string, to: number) => void
  tell: (id: string, what: TabNews) => void
  show: (shown: boolean) => void
  /** Brings the start screen on view. */
  start: () => void
  /** Whether it is still the panel of `chat`: the window may show another by the end of a wait. */
  isOf: (chat: string) => boolean
  expand: (full: boolean) => void
  fold: (folded: boolean) => void
  setPlace: (place: PanelPlace) => void
}

/** The side panel of `chat`: its tabs and the panel's place, both kept in this browser. `starts` — `ChatPanelState.starts`. */
export function useChatPanel(chat: string, narrow: boolean, starts = false): ChatPanelState {
  const [kept, setKept] = useState(() => ({ chat, now: readTabs(localStorageOrNone(), chat, returns) }))
  const [place, setPlaceState] = useState(() => readPlace(localStorageOrNone()))
  // The chat a phone's panel covers: a chat opens as a chat, its tabs a press away.
  const [covers, setCovers] = useState<string | null>(null)
  /** The chat whose panel goes out: another chat in the window has none to see off. */
  const [leaving, setLeaving] = useState<string | null>(null)
  const [mini, setMini] = useState<{ chat: string; folded: boolean } | null>(null)
  const current = useRef(kept)
  if (current.current.chat !== chat) current.current = { chat, now: readTabs(localStorageOrNone(), chat, returns) }
  const { now } = current.current
  const shown = (now.tabs.length > 0 || starts) && (narrow ? covers === chat : now.open)
  const full = shown && !narrow && mini?.chat === chat
  // Shut or on a phone's width, the panel comes back beside the chat.
  useEffect(() => {
    if (!full) setMini(null)
  }, [full])

  const actions = useMemo(() => {
    const change = (to: (now: ChatTabs) => ChatTabs) => {
      const was = current.current
      const next = to(was.now)
      if (next === was.now) return
      current.current = { chat: was.chat, now: next }
      writeTabs(localStorageOrNone(), was.chat, next)
      setKept(current.current)
    }
    return {
      open: (tab: ChatTab, at?: number) => {
        if (!shows(tab)) return
        change((each) => openTab(each, tab, at))
        setCovers(current.current.chat)
      },
      add: (tab: ChatTab) => {
        if (shows(tab)) change((each) => addTab(each, tab))
      },
      close: (id: string) => {
        change((each) => closeTab(each, id))
        // On a phone too the last tab takes the panel with it.
        if (current.current.now.tabs.length === 0 && !current.current.now.open) setCovers(null)
      },
      swap: (id: string, tab: ChatTab) => change((each) => swapTab(each, id, tab)),
      start: () => {
        change(startTab)
        setCovers(current.current.chat)
      },
      isOf: (chat: string) => current.current.chat === chat,
      pick: (id: string) => change((each) => ({ ...each, active: id })),
      tell: (id: string, what: TabNews) => change((each) => retitle(each, id, what)),
      change,
    }
  }, [])

  const show = (next: boolean) => {
    if (narrow) setCovers(next ? chat : null)
    else actions.change((each) => ({ ...each, open: next }))
  }

  const last = useRef<{ chat: string; shown: boolean; tabs: ChatTab[]; active: ChatTab | null }>({ chat, shown: false, tabs: [], active: null })
  const active = now.tabs.find((each) => tabId(each) === now.active) ?? (starts ? null : (now.tabs[0] ?? null))
  const goes = last.current.shown && last.current.chat === chat && !shown && !narrow && !stillMotion()
  useEffect(() => {
    if (shown) last.current = { chat, shown, tabs: now.tabs, active }
    else last.current.shown = false
  })
  useEffect(() => {
    setLeaving(goes ? chat : null)
    if (!goes) return
    const timer = setTimeout(() => setLeaving(null), motionMs(document.documentElement, '--motion-appear', APPEAR_MS))
    return () => clearTimeout(timer)
  }, [shown, chat])
  // The last tab closed takes the panel with it: what goes out is the panel as it was.
  const out = !shown && (goes || leaving === chat)

  return {
    chat,
    tabs: out && now.tabs.length === 0 ? last.current.tabs : now.tabs,
    active: out && active === null ? last.current.active : active,
    starts,
    shown,
    leaving: out,
    full,
    folded: full && mini.folded,
    place,
    open: actions.open,
    add: actions.add,
    close: actions.close,
    swap: actions.swap,
    pick: actions.pick,
    // With no tab chosen the first one is on view: it stays there wherever it is moved.
    move: (id, to) => actions.change((each) => moveTab({ ...each, active: each.active ?? (active === null ? null : tabId(active)) }, id, to)),
    tell: actions.tell,
    show,
    start: actions.start,
    isOf: actions.isOf,
    expand: (next) => setMini(next ? { chat, folded: false } : null),
    fold: (next) => setMini({ chat, folded: next }),
    setPlace: (next) => {
      setPlaceState(next)
      writePlace(localStorageOrNone(), next)
    },
  }
}

const NO_STORAGE = { getItem: () => null, setItem: () => {}, removeItem: () => {} }

/** A browser that blocks its storage throws at the word itself: the tabs then live as long as the page. */
function localStorageOrNone(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    return localStorage
  } catch {
    return NO_STORAGE
  }
}
