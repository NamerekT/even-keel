import { useLayoutEffect, type RefObject } from 'react'
import { holdPan } from './holdPan.js'

/** A field that brings up a phone's keyboard; `transcript.css` hides the page under the chat for the same fields. */
export const TYPING = 'textarea:focus, input:focus, [contenteditable]:focus'
/** iOS animates the keyboard and may send no event with the final numbers: read them again until it has surely settled. */
export const KEYBOARD_SETTLE_MS = [50, 150, 300, 500, 800]

/**
 * A mobile keyboard can pan and shrink the visible part of the page while the layout viewport stays full height.
 * The window follows the visual viewport only while a field has the focus; without one it is full screen, since iOS
 * may leave the last numbers mid-animation, and the page scroll Safari moved to show the field is put back.
 * Over the keyboard a finger moves only what scrolls in the window, never the window itself (`holdPan`).
 */
export function useChatViewport(ref: RefObject<HTMLDialogElement | null>, narrow: boolean) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const dialog = ref.current
    if (!narrow || !viewport || !dialog) return
    let covered = false
    let scrollBefore: number | null = null
    let timers: ReturnType<typeof setTimeout>[] = []
    const keyboardUp = () => window.innerHeight - viewport.height > 1
    const clear = () => {
      dialog.style.removeProperty('--chat-visible-height')
      dialog.style.removeProperty('--chat-visible-top')
    }
    const sync = () => {
      const typing = dialog.querySelector(TYPING) !== null
      if (!typing && scrollBefore !== null && window.scrollY !== scrollBefore) window.scrollTo(0, scrollBefore)
      if (viewport.scale !== 1 || !typing) return clear()
      dialog.style.setProperty('--chat-visible-height', `${viewport.height}px`)
      dialog.style.setProperty('--chat-visible-top', `${viewport.offsetTop}px`)
      // Android's Back can dismiss the keyboard while leaving the field focused.
      if (dialog.querySelector('textarea:focus')) {
        if (keyboardUp()) {
          covered = true
          delete dialog.dataset.keyboardClosed
        } else if (covered) {
          covered = false
          dialog.dataset.keyboardClosed = ''
        }
      }
    }
    const settle = () => {
      timers.forEach(clearTimeout)
      timers = KEYBOARD_SETTLE_MS.map((ms, i) =>
        setTimeout(() => {
          sync()
          if (i === KEYBOARD_SETTLE_MS.length - 1 && dialog.querySelector(TYPING) === null) scrollBefore = null
        }, ms),
      )
    }
    const focusIn = () => {
      if (scrollBefore === null && !keyboardUp()) scrollBefore = window.scrollY
      covered = false
      delete dialog.dataset.keyboardClosed
      sync()
      settle()
    }
    // The focus has not moved yet while focusout runs: read it on the next turn.
    const focusOut = () => {
      timers.forEach(clearTimeout)
      timers = [setTimeout(() => (sync(), settle()), 0)]
    }
    // A phone that slept with the chat open may wake with other numbers and no event.
    const wake = () => {
      if (document.visibilityState === 'hidden') return
      sync()
      settle()
    }
    const releasePan = holdPan(() => keyboardUp() && viewport.scale === 1 && dialog.querySelector(TYPING) !== null)
    sync()
    document.addEventListener('visibilitychange', wake)
    dialog.addEventListener('focusin', focusIn)
    dialog.addEventListener('focusout', focusOut)
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    window.addEventListener('scroll', sync)
    return () => {
      timers.forEach(clearTimeout)
      releasePan()
      document.removeEventListener('visibilitychange', wake)
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      window.removeEventListener('scroll', sync)
      dialog.removeEventListener('focusin', focusIn)
      dialog.removeEventListener('focusout', focusOut)
      clear()
      delete dialog.dataset.keyboardClosed
    }
  }, [ref, narrow])
}
