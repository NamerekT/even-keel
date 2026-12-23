import { createContext, useContext, useSyncExternalStore } from 'react'
import type { PlaceAnchor } from '../../../src/browser/place.js'
import type { PlaceBlock } from './replyBlocks.js'

/** A remark's place as its mark on the page shows it. */
export interface FieldMark {
  id: string
  /** The tab it is on. */
  ref: string
  anchor: PlaceAnchor
  n: number
  words: string
}

/** What the message field gives the tab beside it. */
export interface PlacesField {
  marks: readonly FieldMark[]
  /** The mark written about or pointed at. */
  active: string | null
  /** Opens the window of a remark to a place just picked. */
  start(block: PlaceBlock): void
  /** A press on a mark: the same as on its block. */
  open(id: string): void
  point(id: string | null): void
  /** A phone has no blocks: a place is words in the field, its picture a file. */
  quote(text: string): void
  attach(files: File[]): void
}

/** Where a mark is on the screen; no `box` — its page went or its place is gone. */
export interface MarkSpot {
  box: DOMRect | null
  /** False while it is scrolled out of the page's view. */
  seen: boolean
}

/** What the live tab on view gives the field. */
export interface PlacesTab {
  ref: string
  /** It has no page to show: its marks are nowhere. */
  over(): boolean
  /** `undefined` — not known yet. */
  where(id: string): MarkSpot | undefined
  /** The part of the screen its page is seen in. */
  view(): DOMRect
  show(id: string): void
}

/** How long a remark waits for its place to come into view before it opens over the field. */
const ARRIVE_MS = 1_500

/**
 * The message field and the live tab of one chat's window, which know of each other only through this (BTN-2222): they
 * stand in two parts of the window, and neither renders the other.
 */
export class ChatPlaces {
  field: PlacesField | null = null
  tab: PlacesTab | null = null
  /** On a phone the panel covers the chat: takes it away. */
  uncover = (): void => {}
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
  /** Something of it is not where it was. */
  moved = (): void => {
    for (const listener of [...this.listeners]) listener()
  }

  whereIs(block: PlaceBlock): MarkSpot | undefined {
    return this.tab?.ref === block.tab.ref ? this.tab.where(block.id) : undefined
  }

  /** Brings the block's place into view: resolves once it is there, or it is clear that it will not be. */
  arrive(block: PlaceBlock): Promise<void> {
    return new Promise((resolve) => {
      let asked = false
      const done = () => {
        clearTimeout(timer)
        off()
        resolve()
      }
      const look = () => {
        if (this.tab?.ref !== block.tab.ref) return
        const at = this.tab.where(block.id)
        if (this.tab.over() || at?.box === null || at?.seen === true) return done()
        if (at === undefined || asked) return
        asked = true
        this.tab.show(block.id)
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
