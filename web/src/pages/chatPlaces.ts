import { createContext, useContext, useSyncExternalStore } from 'react'
import type { PlaceAnchor } from '../../../src/browser/place.js'
import type { MediaPlace } from '../../../src/sessions/page-note.js'
import type { ChatTab } from './chatTabs.js'
import type { BesideBlock, FileBlock } from './replyBlocks.js'

interface Mark {
  id: string
  /** The tab it is on. */
  ref: string
  n: number
  words: string
}
export interface PageMark extends Mark {
  anchor: PlaceAnchor
}
export interface MediaMark extends Mark {
  media: MediaPlace
}

/** A remark's place as its mark beside the chat shows it. */
export type FieldMark = PageMark | MediaMark

/** What the message field gives the tab beside it. */
export interface PlacesField {
  marks: readonly FieldMark[]
  /** The replies to the text of files (BTN-2385), the one being written too: they have no numbers. */
  quotes: readonly FileBlock[]
  /** The block written about or pointed at. */
  active: string | null
  /** Opens the window of a remark to a place just picked. */
  start(block: BesideBlock): void
  /** A press on a mark: the same as on its block. */
  open(id: string): void
  point(id: string | null): void
  /** A phone has no blocks: a place is words in the field, its picture a file. `over` — a line of plain words above the quote. */
  quote(text: string, over?: string): void
  attach(files: File[]): void
}

/** Where a mark is on the screen; no `box` — its page went or its place is gone. */
export interface MarkSpot {
  box: DOMRect | null
  /** The lines of a text inside `box`: the window stands at the first or under the last. */
  rects?: DOMRect[]
  /** False while it is scrolled out of the page's view. */
  seen: boolean
  /** The address of the page the tab shows; a picture or a file has none. */
  url?: string
  /** It has no `box` only now: its picture is not loaded, another one is on view, or another moment of the video. */
  away?: boolean
}

/** What the tab on view gives the field: a page of the browser, or a picture or a video. */
export interface PlacesTab {
  ref: string
  /** Its pictures by their `ref`: a remark to one is at home in any tab that shows it. */
  pictures?(): readonly string[]
  /** It has nothing to show: its marks are nowhere. */
  over(): boolean
  /** `undefined` — not known yet. */
  where(id: string): MarkSpot | undefined
  /** The part of the screen its page is seen in. */
  view(): DOMRect
  show(id: string): void
}

/** What the tab on view gives of the text of its file, a page of the browser with one too. */
export interface PlacesFile {
  /** The file's own `ref`. */
  ref: string
  /** The page of the tab went from the file. */
  over(): boolean
  /** `undefined` — the file is still being read; `away` — its other look is on view. */
  where(block: FileBlock): MarkSpot | undefined
  view(): DOMRect
  /** Goes to the look the text was selected in, and scrolls to it. */
  show(block: FileBlock): void
}

/** The tab on view, asked about one block. */
interface Home {
  over(): boolean
  where(): MarkSpot | undefined
  view(): DOMRect
  show(): void
}

/** How long a remark waits for its place to come into view before it opens over the field. */
const ARRIVE_MS = 1_500

/**
 * The message field and the tab beside it in one chat's window, which know of each other only through this (BTN-2222): they
 * stand in two parts of the window, and neither renders the other.
 */
export class ChatPlaces {
  field: PlacesField | null = null
  tab: PlacesTab | null = null
  /** Beside `tab`: a page of the browser has both. */
  file: PlacesFile | null = null
  /** On a phone the panel covers the chat: takes it away. */
  uncover = (): void => {}
  /** The tab the person has beside the chat now; `null` — the panel is shut. */
  onView = (): ChatTab | null => null
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  fieldNow = (): PlacesField | null => this.field

  setField(next: PlacesField): () => void {
    this.field = next
    this.moved()
    return () => {
      if (this.field !== next) return
      this.field = null
      this.moved()
    }
  }
  setTab(next: PlacesTab): () => void {
    this.tab = next
    this.moved()
    return () => {
      if (this.tab !== next) return
      this.tab = null
      this.moved()
    }
  }
  setFile(next: PlacesFile): () => void {
    this.file = next
    this.moved()
    return () => {
      if (this.file !== next) return
      this.file = null
      this.moved()
    }
  }
  /** Something of it is not where it was. */
  moved = (): void => {
    for (const listener of [...this.listeners]) listener()
  }

  /** The tab on view, when the block's place is in it. */
  tabOf(block: BesideBlock): Home | null {
    const { tab, file } = this
    if (block.kind === 'file') return file === null || file.ref !== block.on.ref ? null : { over: file.over, where: () => file.where(block), view: file.view, show: () => file.show(block) }
    if (tab === null || (tab.ref !== block.tab.ref && (block.kind !== 'media' || tab.pictures?.().includes(block.on.ref) !== true))) return null
    return { over: tab.over, where: () => tab.where(block.id), view: tab.view, show: () => tab.show(block.id) }
  }

  whereIs(block: BesideBlock): MarkSpot | undefined {
    return this.tabOf(block)?.where()
  }

  /** Brings the block's place into view: resolves once it is there, or it is clear that it will not be. */
  arrive(block: BesideBlock): Promise<void> {
    return new Promise((resolve) => {
      let asked = false
      const done = () => {
        clearTimeout(timer)
        off()
        resolve()
      }
      const look = () => {
        const tab = this.tabOf(block)
        if (tab === null) return
        const at = tab.where()
        if (tab.over() || (at?.box === null && at.away !== true) || at?.seen === true) return done()
        if (at === undefined || asked) return
        asked = true
        tab.show()
      }
      const timer = setTimeout(done, ARRIVE_MS)
      const off = this.subscribe(look)
      look()
    })
  }
}

/** `null` — a field with no tabs beside it. */
export const ChatPlacesLink = createContext<ChatPlaces | null>(null)

const never = () => () => {}
const nothing = () => null

/** The field of the chat; `null` — none on view now, as under a question's card. */
export function usePlacesField(): PlacesField | null {
  const places = useContext(ChatPlacesLink)
  return useSyncExternalStore(places?.subscribe ?? never, places?.fieldNow ?? nothing)
}
