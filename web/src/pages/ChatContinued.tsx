import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { ChatCard } from '../../../src/chats/model.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { ContinuedIcon } from '../ui/icons.js'

/** The pointer rests on the tab this long before the pill slides out, so one passing on to the head moves nothing. */
export const PEEK_SHOW_MS = 150
/** The pill stays out this long after the pointer leaves. */
export const PEEK_HIDE_MS = 300

interface Props {
  /** The id of the chat this one goes on from. */
  previous: string
  onOpen: (chat: ChatCard) => void
}

/**
 * "Continued from …" at the start of the feed (BTN-1956, BTN-2078): one button that opens the chat this one goes on from,
 * its title read once. It stands whole while the feed is at its start; scrolled, it tucks under the feed's top edge with
 * only a tab of its fill showing, on a touch screen with the icon in it (BTN-2243), and slides out under the pointer, the
 * keyboard's focus or a first tap on the tab or in the reach around it.
 */
export function ChatContinued({ previous, onOpen }: Props) {
  const { query } = useLive()
  const [found, setFound] = useState<ChatCard | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const tucked = useTucked(ref)
  const [out, setOut] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    let alive = true
    query<ChatCard>('chats/chat', { id: previous }).then(
      (card) => alive && setFound(card),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [previous])
  const settle = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  const later = (value: boolean, ms: number) => {
    settle()
    timer.current = setTimeout(() => {
      timer.current = null
      setOut(value)
    }, ms)
  }
  const now = (value: boolean) => {
    settle()
    setOut(value)
  }
  useEffect(() => settle, [])
  // Out by a tap, the pill tucks back on a tap anywhere else: a touch screen has no pointer leaving it.
  useEffect(() => {
    if (!out) return
    const away = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) now(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [out])
  const hovers = (event: PointerEvent) => event.pointerType !== 'touch'
  const hidden = tucked && !out
  return (
    <div
      ref={ref}
      className={['chat-continued', tucked && 'chat-continued--tucked', out && 'chat-continued--out'].filter(Boolean).join(' ')}
      onPointerEnter={(event) => hovers(event) && later(true, PEEK_SHOW_MS)}
      onPointerLeave={(event) => hovers(event) && later(false, PEEK_HIDE_MS)}
      onClick={(event) => event.target === event.currentTarget && hidden && now(true)}
    >
      <button
        type="button"
        className="chat-continued__pill"
        disabled={found === null}
        onFocus={(event) => focusVisible(event.currentTarget) && now(true)}
        onBlur={() => later(false, PEEK_HIDE_MS)}
        onClick={() => {
          if (hidden) now(true)
          else if (found !== null) onOpen(found)
        }}
      >
        <ContinuedIcon />
        <span className="chat-continued__words">{t.chats.renew.continued}</span>
        <span className="chat-continued__title">{found?.title ?? t.chats.renew.previous}</span>
        <span className="chat-continued__mark" aria-hidden="true">
          <ContinuedIcon />
        </span>
      </button>
    </div>
  )
}

/** Whether the feed the pill stands in has scrolled off its start. */
function useTucked(ref: RefObject<HTMLElement | null>): boolean {
  const [tucked, setTucked] = useState(false)
  useEffect(() => {
    const feed = ref.current?.parentElement
    if (!feed) return
    const read = () => setTucked(feed.scrollTop > 1)
    read()
    feed.addEventListener('scroll', read, { passive: true })
    return () => feed.removeEventListener('scroll', read)
  }, [])
  return tucked
}

function focusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible')
  } catch {
    return false
  }
}
