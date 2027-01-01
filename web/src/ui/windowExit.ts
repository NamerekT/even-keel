import { useLayoutEffect, type RefObject } from 'react'
import { motionMs, stillMotion } from './landing.js'

/** Past the fade's own length: the window goes even without `animationend`, as in a hidden tab. */
const GUARD_MS = 200
const GONE = 'window-out'

/**
 * Fades a modal out when its component goes away (BTN-2231, `docs/design/blocks.md`, "Window"). React has taken the
 * `<dialog>` out of the page by then, so the same node is put back for the length of the fade, as a popover: closed as a
 * modal, inert and out of reach, so nothing waits for it. Also gives the focus back, which a `<dialog>` just removed does not.
 */
export function useWindowExit(dialog: RefObject<HTMLElement | null>, on = true): void {
  useLayoutEffect(() => {
    if (!on) return
    return () => {
      if (dialog.current instanceof HTMLDialogElement && dialog.current.open) leaveWindow(dialog.current)
    }
  }, [])
}

/** React passes `close` up its own tree, so a window opened from this one's parent window would close that one too. */
export function closeUnheard(dialog: HTMLDialogElement): void {
  dialog.addEventListener('close', (event) => event.stopImmediatePropagation(), { capture: true, once: true })
  dialog.close()
}

function leaveWindow(dialog: HTMLDialogElement): void {
  const { parentNode, nextSibling } = dialog
  if (stillMotion() || parentNode === null || typeof dialog.showPopover !== 'function') {
    closeUnheard(dialog)
    return
  }
  // Closed half-way through its entrance, the window goes from where it is.
  const { opacity, transform, display } = getComputedStyle(dialog)
  for (const animation of dialog.getAnimations?.() ?? []) animation.cancel()
  const { top, left, width, height } = dialog.getBoundingClientRect()
  const scrolled = [...dialog.querySelectorAll('*')]
    .filter((each) => each.scrollTop !== 0 || each.scrollLeft !== 0)
    .map((each) => ({ each, top: each.scrollTop, left: each.scrollLeft }))
  closeUnheard(dialog)

  // After this commit: React removes the node once the cleanups have run.
  queueMicrotask(() => {
    // Still in the page: StrictMode ran the cleanup, or the window goes away inside another one.
    if (dialog.isConnected) return
    const focused = document.activeElement
    dialog.setAttribute('popover', 'manual')
    dialog.setAttribute('aria-hidden', 'true')
    dialog.setAttribute('inert', '')
    dialog.dataset.windowLeaving = ''
    Object.assign(dialog.style, {
      position: 'fixed',
      inset: 'auto',
      top: `${top}px`,
      left: `${left}px`,
      boxSizing: 'border-box',
      width: `${width}px`,
      height: `${height}px`,
      maxWidth: 'none',
      maxHeight: 'none',
      margin: '0',
      display,
    })
    dialog.style.setProperty('--window-from', opacity === '' ? '1' : opacity)
    dialog.style.setProperty('--window-at', transform === '' ? 'none' : transform)
    if (parentNode.isConnected) parentNode.insertBefore(dialog, nextSibling?.parentNode === parentNode ? nextSibling : null)
    else document.body.append(dialog)

    const gone = () => {
      clearTimeout(guard)
      dialog.remove()
    }
    const guard = setTimeout(gone, motionMs(dialog, '--motion-fast', 150) + GUARD_MS)
    dialog.addEventListener('animationend', (event) => {
      if (event.target === dialog && (event.animationName === undefined || (event.animationName === GONE && event.pseudoElement === ''))) gone()
    })
    dialog.showPopover()
    for (const { each, top, left } of scrolled) each.scrollTo({ top, left, behavior: 'instant' })
    if (document.activeElement !== focused && focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    // What came in with an animation has done so already: put back, it would play it again.
    for (const animation of dialog.getAnimations?.({ subtree: true }) ?? []) {
      const effect = animation.effect as KeyframeEffect | null
      if (effect?.target !== dialog && effect?.getComputedTiming().endTime !== Infinity) animation.finish()
    }
  })
}
