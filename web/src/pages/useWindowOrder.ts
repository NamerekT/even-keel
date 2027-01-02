import { useEffect } from 'react'
import { onWindowsChange, stackWindows } from '../ui/windowStack.js'

const REPORTS = '.report-dialog'
const CARD = '.task-card'
const CHAT = '.transcript'

/**
 * Lays the page's windows as they were opened, not as their chunks came in or their markup stands (BTN-2792): the reports
 * at the bottom, then the task's card and the chat, the card on top when the step of the history opened it.
 */
export function useWindowOrder(cardOnTop: boolean): void {
  useEffect(() => {
    const restack = () => (cardOnTop ? stackWindows([REPORTS, CHAT, CARD], CARD) : stackWindows([REPORTS, CARD, CHAT]))
    // A step back closes one window and changes the order in one go: the order is read once the closed one is gone.
    const settled = setTimeout(restack)
    const stop = onWindowsChange(restack)
    return () => {
      clearTimeout(settled)
      stop()
    }
  }, [cardOnTop])
}
