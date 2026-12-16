import { useLayoutEffect, type RefObject } from 'react'
import { holdPan } from './holdPan.js'

/** A field that brings up a phone's keyboard; `transcript.css` hides the page under the chat for the same fields. */
export const TYPING = 'textarea:focus, input:focus, [contenteditable]:focus'
/** iOS animates the keyboard and may send no event with the final numbers: read them again until it has surely settled. */
const SETTLE_MS = [50, 150, 300, 500, 800]
/** Less of the screen than this hidden is the browser's bars coming and going, not a keyboard. */
const KEYBOARD_MIN = 150

/**
 * A mobile keyboard can pan and shrink the visible part of the page while the layout viewport stays full height.
 * The window follows the visual viewport only while a field has the focus; without one it is full screen, since iOS
 * may leave the last numbers mid-animation, and the page scroll Safari moved to show the field is put back.
 * iOS 26 shrinks the layout viewport with the keyboard and scrolls the page by its height; closing it may leave the
 * page scrolled past its end, where taps miss what is drawn (EKR-226): once the keyboard is gone the scroll is held
 * to the end, focus or not. Over the keyboard a finger moves only what scrolls in the window (`holdPan`).
 */
export function useChatViewport(ref: RefObject<HTMLDialogElement | null>, narrow: boolean) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const dialog = ref.current
    if (!narrow || !viewport || !dialog) return
    let covered = false
    let scrollBefore: number | null = null
    let timers: ReturnType<typeof setTimeout>[] = []
    // The layout viewport's height without a keyboard, which iOS 26 takes away from innerHeight while it is up.
    let width = window.innerWidth
    let tallest = window.innerHeight
    const measure = () => {
      if (window.innerWidth !== width) {
        width = window.innerWidth
        tallest = 0
      }
      tallest = Math.max(tallest, window.innerHeight)
    }
    const keyboardUp = () => window.innerHeight - viewport.height > 1
    const keyboardGone = () => viewport.scale === 1 && tallest - viewport.height < KEYBOARD_MIN
    const pageEnd = () => Math.max(0, document.documentElement.scrollHeight - tallest)
    const unstick = () => {
      measure()
      if (!keyboardGone()) return
      const end = pageEnd()
      if (window.scrollY > end + 1) window.scrollTo(0, end)
    }
    const clear = () => {
      dialog.style.removeProperty('--chat-visible-height')
      dialog.style.removeProperty('--chat-visible-top')
    }
    const sync = () => {
      measure()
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
    // `unstick` stays off the page's own scroll events: a finger may be dragging the page, and scrollTo would fight it.
    const resettle = () => {
      sync()
      unstick()
    }
    const settle = () => {
      timers.forEach(clearTimeout)
      timers = SETTLE_MS.map((ms, i) =>
        setTimeout(() => {
          resettle()
          if (i === SETTLE_MS.length - 1 && dialog.querySelector(TYPING) === null) scrollBefore = null
        }, ms),
      )
    }
    const focusIn = () => {
      measure()
      // With iOS 26's keyboard up keyboardUp() is false, and the scroll is the keyboard's, not the page's.
      if (scrollBefore === null && !keyboardUp() && keyboardGone()) scrollBefore = Math.min(window.scrollY, pageEnd())
      covered = false
      delete dialog.dataset.keyboardClosed
      resettle()
      settle()
    }
    // The focus has not moved yet while focusout runs: read it on the next turn.
    const focusOut = () => {
      timers.forEach(clearTimeout)
      timers = [setTimeout(() => (resettle(), settle()), 0)]
    }
    // A phone that slept with the chat open may wake with other numbers and no event.
    const wake = () => {
      if (document.visibilityState === 'hidden') return
      resettle()
      settle()
    }
    const releasePan = holdPan(() => keyboardUp() && viewport.scale === 1 && dialog.querySelector(TYPING) !== null)
    resettle()
    document.addEventListener('visibilitychange', wake)
    dialog.addEventListener('focusin', focusIn)
    dialog.addEventListener('focusout', focusOut)
    viewport.addEventListener('resize', resettle)
    viewport.addEventListener('scroll', sync)
    window.addEventListener('scroll', sync)
    return () => {
      timers.forEach(clearTimeout)
      releasePan()
      document.removeEventListener('visibilitychange', wake)
      viewport.removeEventListener('resize', resettle)
      viewport.removeEventListener('scroll', sync)
      window.removeEventListener('scroll', sync)
      dialog.removeEventListener('focusin', focusIn)
      dialog.removeEventListener('focusout', focusOut)
      clear()
      delete dialog.dataset.keyboardClosed
    }
  }, [ref, narrow])
}
