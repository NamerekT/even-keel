import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { isChatName } from '../../../src/chats/model.js'

/** The address hash that opens the chats panel; a task id never equals it. */
export const CHATS_HASH = 'chats'

export interface ChatAddress {
  /** The chat the address names (`#<id>`, BTN-2056): its window is open. */
  linked: string | null
  /** Opens chat `id`'s window, `null` — the list, as a new step of the browser's history unless `replace` (BTN-2071). */
  show: (id: string | null, replace?: boolean) => void
  /**
   * The step back of a phone's gesture that the open window took from the browser (BTN-2117): to the chat or the list
   * this chat was opened from; the list in its place when the page was opened on the chat itself.
   */
  back: () => void
}

/** Marks a step of the history that opened a chat: the step before it is this page's too. */
export const CHAT_STEP = { chatStep: true }

/**
 * The open chat as the address names it (BTN-2071): every window opened is a step of the history, so the browser's,
 * the mouse's and the phone's "back" go to the chat before, then the list, then close the panel.
 */
export function useChatAddress(hash: string): ChatAddress {
  const navigate = useNavigate()
  const { search, state } = useLocation()
  const stepped = (state as Partial<typeof CHAT_STEP> | null)?.chatStep === true
  const show = useCallback((id: string | null, replace = false) => navigate({ search, hash: id ?? CHATS_HASH }, replace ? { replace } : { state: CHAT_STEP }), [navigate, search])
  const back = useCallback(() => (stepped ? navigate(-1) : show(null, true)), [navigate, show, stepped])
  return { linked: isChatName(hash) ? hash : null, show, back }
}
