import { useContext } from 'react'
import { withOpenTab } from '../../../src/sessions/quote-note.js'
import { ChatPlacesLink } from './chatPlaces.js'
import { isAppTab, tabId, type ChatTab } from './chatTabs.js'
import { isAgents } from './openedFiles.js'

/**
 * The line of a message on the tab the person has open beside the chat (BTN-2385), so the agent knows what is on view.
 * It goes only when the tab is not the one told of last, and only the agent sees it.
 */

const KEY = 'even-keel.chat.openTab'
/** The chats whose last told tab is remembered, the last changed first. */
const KEPT = 50
/** Of a group of pictures the line names these. */
const NAMED = 3

type Kept = Pick<Storage, 'getItem' | 'setItem'>
type Told = [reader: string, tab: string]

const browserStore = (): Kept | null => {
  try {
    return localStorage
  } catch {
    return null
  }
}

function toldOf(store: Kept | null): Told[] {
  try {
    const kept: unknown = JSON.parse(store?.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((each): each is Told => Array.isArray(each) && each.length === 2 && each.every((part) => typeof part === 'string')) : []
  } catch {
    return []
  }
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/** The tab as the agent knows it. Of the person's own page in the desktop app it gets the title and the site, not the address. */
export function openTabWords({ kind, ref, title, url = '', path, file, media = [] }: ChatTab): string {
  if (kind === 'file' || file !== undefined) return `the file ${file?.path ?? path ?? title}`
  if (kind === 'media') {
    const names = media.slice(0, NAMED).map(({ name }) => name).join(', ')
    return media.length === 1 ? `the ${media[0]!.kind === 'video' ? 'video' : 'picture'} ${names}` : `${media.length} pictures: ${names}${media.length > NAMED ? '…' : ''}`
  }
  const named = title === '' ? 'a page' : `the page "${title}"`
  const at = isAppTab(ref) ? hostOf(url) : url
  return `${named}${at === '' ? '' : `, ${at}`}, ${isAppTab(ref) ? "the person's own tab" : `tab ${ref} of your browser`}`
}

export interface OpenTabNote {
  /** The message with the line, when it has one. */
  line: (text: string) => string
  /** The message went out: the tab is told of. `to` — the new chat that took it, in place of the reader. */
  told: (to?: string) => void
}

/**
 * What a message to `reader` says of the tab on view; `null` — none. `anew` — a new session takes the message and has
 * been told nothing. A command goes as it was typed, and a message of files alone gets no words the person did not write.
 */
export function openTabNote(reader: string, tab: ChatTab | null, anew = false, store: Kept | null = browserStore()): OpenTabNote {
  const id = tab === null ? null : tabId(tab)
  const known = !anew && toldOf(store).some(([to, last]) => to === reader && last === id)
  const says = (text: string) => tab !== null && !known && text.trim() !== '' && !text.trimStart().startsWith('/')
  let said = false
  return {
    line: (text) => {
      said = says(text)
      return said ? withOpenTab(text, openTabWords(tab!)) : text
    },
    told: (to = reader) => {
      if (!said) return
      try {
        store?.setItem(KEY, JSON.stringify([[to, id], ...toldOf(store).filter(([each]) => each !== to)].slice(0, KEPT)))
      } catch {
        // Told once more with the next message.
      }
    },
  }
}

/** The tab beside the chat of the field, read as a message with `files` goes; `null` — none, or a file the agent has not got. */
export function useTabOnView(): (files: readonly File[]) => ChatTab | null {
  const places = useContext(ChatPlacesLink)
  return (files) => {
    const tab = places?.onView() ?? null
    return tab !== null && isAgents(tab, files) ? tab : null
  }
}
