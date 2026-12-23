import { useEffect, useRef, type KeyboardEvent, type RefObject, type SyntheticEvent } from 'react'
import type { SecretRequestCard } from '../../../src/secret-requests/requests.js'
import type { Ask } from '../../../src/sessions/ask.js'
import { t } from '../i18n/index.js'
import { ChatIcon, FoldDownIcon, LockIcon, QuestionIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { useCornerDrag, useUnseen } from './cornerDrag.js'
import type { ChatPanelState } from './useChatPanel.js'

/** More new messages than this are "99+". */
const MOST = 99

/** What the bubble tells of the chat folded into it. */
export interface ChatNews {
  /** The session's messages in the feed; `undefined` while it is being read. */
  said: number | undefined
  waits: ChatWaits | null
}

/** What stands over the chat's field until the person answers. */
export type ChatWaits = keyof typeof t.session.chat.beside.waits

export const NO_NEWS: ChatNews = { said: undefined, waits: null }

type Caller = Pick<SecretRequestCard, 'project' | 'task' | 'chat'>

/** The key (`useChatPanel`) of the chat a card of the service belongs to. */
export const ownerKey = (card: Caller): string => (card.chat === null ? `${card.project}/${card.task}` : `chat:${card.chat}`)

/** What waits for the person in the chat of this key: its session's own question, or a card of the service. */
export function waitsIn(key: string, ask: Ask | null | undefined, cards: { secretRequests?: Caller[]; browserConsents?: Caller[] } | null): ChatWaits | null {
  const own = (card: Caller) => key === ownerKey(card)
  if (ask != null) return ask.permission === undefined ? 'question' : 'permission'
  if (cards?.secretRequests?.some(own)) return 'secret'
  return cards?.browserConsents?.some(own) ? 'consent' : null
}

/** The small chat folded into a circle in its corner (BTN-2220): a press opens it, a drag takes it to another corner. */
export function ChatBubble({ panel, news }: { panel: ChatPanelState; news: ChatNews }) {
  const { full, folded, place, setPlace } = panel
  const count = useUnseen(news.said, folded)
  const drag = useCornerDrag(folded, place.corner, (corner) => setPlace({ ...place, corner }))
  if (!full || !folded) return null

  const text = t.session.chat.beside
  const { waits } = news
  const lines = [text.unfold, ...(count > 0 ? [text.news(count)] : []), ...(waits === null ? [] : [text.waits[waits]])]
  return (
    <div className="chat-bubble" data-waits={waits ?? undefined} {...drag}>
      <Tipped inline acts align={place.corner.endsWith('left') ? 'start' : 'end'} tip={lines.map((line) => <span key={line} className="transcript__tip-line">{line}</span>)}>
        <button type="button" className="chat-bubble__button" aria-label={lines.join('. ')} onClick={() => panel.fold(false)}>
          <ChatIcon />
          {count > 0 && <span className="count-badge chat-bubble__count">{count > MOST ? `${MOST}+` : count}</span>}
          {waits !== null && <span className="chat-bubble__waits">{waits === 'question' ? <QuestionIcon /> : <LockIcon />}</span>}
        </button>
      </Tipped>
    </div>
  )
}

/** The small chat's own way out of sight, where the window's close button is otherwise. */
export function FoldChat({ panel }: { panel: ChatPanelState }) {
  const label = t.session.chat.beside.fold
  return (
    <Tipped inline acts tip={label}>
      <button type="button" className="icon-button chat__fold" aria-label={label} onClick={() => panel.fold(true)}>
        <FoldDownIcon />
      </button>
    </Tipped>
  )
}

/** The focus goes along with the small chat: into its bubble, back to its field, and to the panel's button once it is gone. */
export function useMiniFocus(frame: RefObject<HTMLElement | null>, { full, folded }: Pick<ChatPanelState, 'full' | 'folded'>) {
  const was = useRef(folded)
  useEffect(() => {
    if (was.current === folded) return
    was.current = folded
    const find = (selector: string) => frame.current?.querySelector<HTMLElement>(selector)
    // A touch screen would bring its keyboard up with the field.
    const field = window.matchMedia('(pointer: coarse)').matches ? null : find('.transcript__chat .chat__row textarea')
    const next = folded ? find('.chat-bubble__button') : full ? (field ?? find('.chat__fold')) : find('.side-panel__full')
    next?.focus({ preventScroll: true })
  }, [folded])
}

/**
 * Escape takes the panel back beside the chat before it closes the window: `keydown` where the focus is in the window,
 * the window's own `cancel` where the browser asks to close it otherwise. What is open over the chat takes its Escape first.
 */
export function escapeFull(event: KeyboardEvent<HTMLElement> | SyntheticEvent<HTMLElement>, panel: ChatPanelState): void {
  if (!panel.full || event.defaultPrevented) return
  if ('key' in event && (event.key !== 'Escape' || event.nativeEvent.isComposing)) return
  // Both come up React's tree from a window opened over this one too.
  if (!(event.target instanceof Element) || event.target.closest('dialog') !== event.currentTarget) return
  event.preventDefault()
  panel.expand(false)
}

/** Escape with the focus nowhere, as after a press on an empty place: Chromium does not always let `cancel` be prevented. */
export function useStrayEscape({ full, expand }: Pick<ChatPanelState, 'full' | 'expand'>) {
  const back = useRef(expand)
  back.current = expand
  useEffect(() => {
    if (!full) return
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target !== document.body) return
      if (document.querySelectorAll('dialog[open]').length > 1) return
      event.preventDefault()
      back.current(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [full])
}
