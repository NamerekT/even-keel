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
}

/**
 * The open chat as the address names it (BTN-2071): every window opened is a step of the history, so the browser's,
 * the mouse's and the phone's "back" go to the chat before, then the list, then close the panel.
 */
export function useChatAddress(hash: string): ChatAddress {
  const navigate = useNavigate()
  const { search } = useLocation()
  const show = useCallback((id: string | null, replace = false) => navigate({ search, hash: id ?? CHATS_HASH }, { replace }), [navigate, search])
  return { linked: isChatName(hash) ? hash : null, show }
}
