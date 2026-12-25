import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ConsentCard } from '../../../src/browser/consents.js'
import { useLive } from '../live/context.js'
import { ownerKey } from './ChatMini.js'
import type { ChatPanelState } from './useChatPanel.js'

/** Where a question of the browser is shown: one place at a time (BTN-2448, `docs/browser/consent.md`). */
interface ConsentPlace {
  /** The chat's field is on view, and the card over it. */
  chatSeen: boolean
  /** The browser's tab on view beside the chat or over it. */
  page: string | null
  /** A field that shows cards is there, until what it gives is called. */
  hold: () => () => void
}

/** Without a chat around it a tab shows the cards itself. */
export const ConsentPlaces = createContext<ConsentPlace>({ chatSeen: false, page: null, hold: () => () => {} })

/** Where the panel lies over the chat, as in `chatPanel.css`. */
const OVER_CHAT = '(min-width: 761px) and (max-width: 802px)'

function subscribe(onChange: () => void) {
  const query = window.matchMedia(OVER_CHAT)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useConsentPlace({ shown, full, folded, active }: Pick<ChatPanelState, 'shown' | 'full' | 'folded' | 'active'>, narrow: boolean): ConsentPlace {
  const over = useSyncExternalStore(subscribe, () => window.matchMedia(OVER_CHAT).matches)
  const [fields, setFields] = useState(0)
  const covered = folded || (shown && (narrow || (over && !full)))
  const chatSeen = fields > 0 && !covered
  const page = shown && active?.kind === 'page' ? active.ref : null
  return useMemo(() => ({
    chatSeen,
    page,
    hold: () => {
      setFields((now) => now + 1)
      return () => setFields((now) => now - 1)
    },
  }), [chatSeen, page])
}

/** What stays in the card's place after "Don't ask… On <site>", until the next card or until the chat is closed. */
export interface ConsentNote {
  project: string
  site: string
  tab: string
  /** The card it was pressed on. */
  card: string
  /** The hub has taken it; until then the card itself stands. */
  done: boolean
}

const notes = new Map<string, ConsentNote>()
const listeners = new Set<() => void>()

export function setConsentNote(owner: string, note: ConsentNote | null): void {
  if (note !== null) notes.set(owner, note)
  else if (!notes.delete(owner)) return
  for (const each of listeners) each()
}

function subscribeNotes(onChange: () => void) {
  listeners.add(onChange)
  return () => void listeners.delete(onChange)
}

export interface ConsentShown {
  card?: ConsentCard
  note?: ConsentNote
  /** The tab the card is about stands beside the chat. */
  beside: boolean
}

/** What stands over the field of the chat `owner`, or with `tab` over that tab of its browser: a card, the note after it, or nothing. */
export function useConsentShown(owner: string, tab?: string): ConsentShown | null {
  const { state } = useLive()
  const { chatSeen, page, hold } = useContext(ConsentPlaces)
  const kept = useSyncExternalStore(subscribeNotes, () => notes.get(owner))
  const inChat = tab === undefined
  // Before the first paint, or a tab beside the chat would show the card for a frame.
  useLayoutEffect(() => (inChat ? hold() : undefined), [inChat])
  useEffect(() => (inChat ? () => setConsentNote(owner, null) : undefined), [inChat, owner])

  const own = (state?.browserConsents ?? []).filter((card) => ownerKey(card) === owner)
  // The state may lose the card before the hub's answer is here.
  const note = kept !== undefined && (kept.done || !own.some((card) => card.id === kept.card)) ? kept : undefined
  // The site's other cards have their yes from the hub in a moment: they are no news.
  const asks = note === undefined ? own : own.filter((card) => card.kind === 'secret' || card.site !== note.site)

  const listed = note !== undefined && state?.config.projects[note.project]?.browser?.own.includes(note.site) === true
  const [seen, setSeen] = useState<ConsentNote>()
  // A newer question takes its place, and so does the site taken off the project's own elsewhere.
  const over = note !== undefined && (asks.length > 0 || (seen === note && !listed))
  useEffect(() => {
    if (listed) setSeen(note)
  }, [note, listed])
  useEffect(() => {
    if (over) setConsentNote(owner, null)
  }, [over, owner])

  // The chat keeps under a tab what the tab does not show.
  const isHere = (at: string) => (inChat ? chatSeen || at !== page : !chatSeen && at === tab)
  const card = inChat ? asks[0] : asks.find((each) => each.tab === tab)
  if (card !== undefined) return isHere(card.tab) ? { card, beside: inChat && card.tab === page } : null
  return note !== undefined && !over && isHere(note.tab) ? { note, beside: false } : null
}

/** The agent waits for a person's yes in this tab, wherever its card is. */
export function useTabAsks(owner: string, tab: string): boolean {
  const { state } = useLive()
  return state?.browserConsents?.some((card) => card.tab === tab && ownerKey(card) === owner) === true
}
