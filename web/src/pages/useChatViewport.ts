import { useLayoutEffect, type RefObject } from 'react'
import { isAppleTouch } from './dictation.js'
import { holdPan } from './holdPan.js'

/** A field that brings up a phone's keyboard; `transcript.css` hides the page under the chat for the same fields. */
export const TYPING = 'textarea:focus, input:focus, [contenteditable]:focus'
/** iOS animates the keyboard and may send no event with the final numbers: read them again until it has surely settled. */
export const KEYBOARD_SETTLE_MS = [50, 150, 300, 500, 800]
/** The keyboard stands and the window has taken its new height. */
const KEYBOARD_STANDS_MS = 500
/** Less than any phone keyboard and more than a browser's bars coming and going. */
const KEYBOARD_MIN = 120

/** Safari reads the field's place right after its `focusin`; the shift is gone before the next paint. */
function hideFromPan(field: EventTarget | null) {
  if (!(field instanceof HTMLElement) || !field.matches(TYPING) || !isAppleTouch(navigator)) return
  field.style.transform = 'translateY(-200vh)'
  requestAnimationFrame(() => field.style.removeProperty('transform'))
}

/**
 * A mobile keyboard can pan and shrink the visible part of the page while the layout viewport stays full height.
 * The window follows the visual viewport only while a field has the focus; without one it is full screen, since iOS
 * may leave the last numbers mid-animation, and the page scroll Safari moved to show the field is put back.
 * Over the keyboard a finger moves only what scrolls in the window, never the window itself (`holdPan`).
 *
 * Safari on iOS 26 shrinks the layout viewport with the keyboard too, so `innerHeight` alone does not tell the keyboard
 * is up: the height without it is kept from a moment no field had the focus. There `scrollY` is the visible part's
 * own offset and moves a few frames before `visualViewport` does, so the window goes by it (EKR-225). Closing the
 * keyboard may leave the page scrolled past its end, where taps miss what is drawn: once the keyboard is gone the
 * scroll is held to the end, focus or not (EKR-226).
 *
 * Safari pans the page to a field the keyboard would cover, and moves it with the keyboard while the window already
 * stands by the last numbers: the whole chat falls half a screen and climbs back. So the field is out of the
 * screen's top while Safari looks where it is (`hideFromPan`): the page stays, and `data-keyboard-moving` lets
 * the window's height go along with the keyboard.
 */
export function useChatViewport(ref: RefObject<HTMLDialogElement | null>, narrow: boolean) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const dialog = ref.current
    if (!narrow || !viewport || !dialog) return
    let covered = false
    let scrollBefore: number | null = null
    let timers: ReturnType<typeof setTimeout>[] = []
    let full = { width: window.innerWidth, height: window.innerHeight }
    const typing = () => dialog.querySelector(TYPING) !== null
    /** The layout viewport's height without a keyboard; once the screen turned, only the current one is known. */
    const fullHeight = () => (full.width === window.innerWidth ? full.height : window.innerHeight)
    const keyboardUp = () =>
      window.innerHeight - viewport.height > 1 || fullHeight() - viewport.height > KEYBOARD_MIN
    /**
     * The visible part's top in the window's terms. Where the layout viewport does not scroll with the page (iOS 26)
     * the page scroll is that top, fresher than `visualViewport`; elsewhere it gives 0, and only a field's keyboard
     * shifts the visible part.
     */
    const pageShift = () => window.scrollY - (viewport.pageTop - viewport.offsetTop)
    const visibleTop = (focused: boolean) =>
      !focused || fullHeight() - window.innerHeight > KEYBOARD_MIN ? pageShift() : viewport.offsetTop
    /** The page's last scroll position without a keyboard. */
    const pageEnd = () => Math.max(0, document.documentElement.scrollHeight - fullHeight())
    const unstick = () => {
      if (viewport.scale !== 1 || keyboardUp()) return
      const end = pageEnd()
      if (window.scrollY > end + 1) window.scrollTo(0, end)
    }
    const clear = () => {
      dialog.style.removeProperty('--chat-visible-height')
      dialog.style.removeProperty('--chat-visible-top')
    }
    const sync = () => {
      const focused = typing()
      // Unfocused the keyboard may still be going away, so a smaller height is not taken over a known one.
      if (!focused) full = { width: window.innerWidth, height: Math.max(window.innerHeight, fullHeight()) }
      if (!focused && scrollBefore !== null && window.scrollY !== scrollBefore) window.scrollTo(0, scrollBefore)
      if (viewport.scale !== 1) return clear()
      const top = visibleTop(focused)
      if (!focused) {
        // Full height, but on the visible part while Safari scrolls it back on its own after the keyboard.
        clear()
        if (Math.abs(top) > 1) dialog.style.setProperty('--chat-visible-top', `${top}px`)
        return
      }
      dialog.style.setProperty('--chat-visible-height', `${Math.min(viewport.height, window.innerHeight)}px`)
      dialog.style.setProperty('--chat-visible-top', `${top}px`)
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
      timers = KEYBOARD_SETTLE_MS.map((ms, i) =>
        setTimeout(() => {
          resettle()
          // Safari has not looked for the field, so one in a scroller of its own may be out of it.
          if (ms === KEYBOARD_STANDS_MS && keyboardUp()) dialog.querySelector(TYPING)?.scrollIntoView({ block: 'nearest' })
          if (i < KEYBOARD_SETTLE_MS.length - 1) return
          delete dialog.dataset.keyboardMoving
          if (!typing()) scrollBefore = null
        }, ms),
      )
    }
    const focusIn = (event: FocusEvent) => {
      hideFromPan(event.target)
      dialog.dataset.keyboardMoving = ''
      // With iOS 26's keyboard up the page is scrolled by the keyboard's height: never past the page's own end.
      if (scrollBefore === null && !keyboardUp()) scrollBefore = Math.min(window.scrollY, pageEnd())
      covered = false
      delete dialog.dataset.keyboardClosed
      resettle()
      settle()
    }
    // The focus has not moved yet while focusout runs: read it on the next turn.
    const focusOut = () => {
      timers.forEach(clearTimeout)
      dialog.dataset.keyboardMoving = ''
      timers = [setTimeout(() => (resettle(), settle()), 0)]
    }
    // A phone that slept with the chat open may wake with other numbers and no event.
    const wake = () => {
      if (document.visibilityState === 'hidden') return
      resettle()
      settle()
    }
    // Without the keyboard the page under the window must not move either: on iOS 26 the window goes with it. A viewport
    // iOS left shifted stays the finger's, to be panned back.
    const releasePan = holdPan(
      () =>
        viewport.scale === 1 &&
        (typing() ? keyboardUp() : Math.abs(viewport.offsetTop) <= 1 && Math.abs(pageShift()) <= 1),
    )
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
      delete dialog.dataset.keyboardMoving
    }
  }, [ref, narrow])
}
