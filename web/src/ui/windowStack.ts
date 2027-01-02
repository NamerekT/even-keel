import { closeUnheard } from './windowExit.js'

/**
 * Endless animations stand under a modal window (EKR-254). One blinking lamp under the task card's blur makes every
 * frame of its scroll recalculate styles, paint and draw the whole page anew. `data-endless` on `<html>` and on every
 * open window sets `--endless` (styles.css), the play state each endless animation takes; the window on top runs its own.
 *
 * The order comes from the `open` attributes as they appear: CSS cannot tell which of two sibling dialogs is on top.
 */
const windows: HTMLDialogElement[] = []
const listeners = new Set<() => void>()

/** Follows the modal windows of the page from now on; called once, before the first render. */
export function watchWindows(): () => void {
  const observer = new MutationObserver((records) => {
    const before = [...windows]
    for (const { type, target } of records) {
      if (type !== 'attributes' || !(target instanceof HTMLDialogElement)) continue
      drop(target)
      if (target.open) windows.push(target)
    }
    // React takes a window out of the page without closing it.
    for (const each of [...windows]) if (!each.isConnected) drop(each)
    if (before.length === windows.length && before.every((each, index) => each === windows[index])) return
    mark(before)
    // Removals matter only while a window is open: the page's own changes are not looked at otherwise.
    if ((before.length === 0) !== (windows.length === 0)) follow()
    for (const listener of listeners) listener()
  })
  const follow = () => {
    observer.disconnect()
    observer.observe(document, { subtree: true, attributeFilter: ['open'], childList: windows.length > 0 })
  }
  follow()
  const release = oneWindowPerRequest()
  return () => {
    release()
    observer.disconnect()
    mark(windows.splice(0))
  }
}

/**
 * Chrome groups windows shown without a press (a link, a reload): one Escape or "Back" goes on from the top one to those
 * under it (BTN-2792). A `cancel` below the top is stopped before the window hears it, and a window the browser closes
 * all the same is shown again.
 */
function oneWindowPerRequest(): () => void {
  const closing = new Set<EventTarget>()
  // The window this request is for: the browser asks it first, and the whole group within one task.
  let asked: EventTarget | null = null
  const cancel = (event: Event) => {
    const { target } = event
    if (!(target instanceof HTMLDialogElement)) return
    if (asked === null) {
      asked = target
      setTimeout(() => (asked = null))
    }
    if (asked === target) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.cancelable) closing.add(target)
  }
  const close = (event: Event) => {
    const { target } = event
    if (!(target instanceof HTMLDialogElement) || !closing.delete(target)) return
    event.stopImmediatePropagation()
    if (target.isConnected && !target.open) target.showModal()
  }
  document.addEventListener('cancel', cancel, true)
  document.addEventListener('close', close, true)
  return () => {
    document.removeEventListener('cancel', cancel, true)
    document.removeEventListener('close', close, true)
  }
}

/** Whether the element lies under an open modal window: for a drawing by frames, which `--endless` does not stop. */
export function underWindow(element: Element): boolean {
  return element.closest<HTMLElement>('[data-endless]')?.dataset.endless === 'paused'
}

/** The topmost modal window opened over this one; `null` — it is on top itself. */
export function windowOver(dialog: HTMLDialogElement): HTMLDialogElement | null {
  const at = windows.indexOf(dialog)
  return at < 0 || at === windows.length - 1 ? null : windows.at(-1)!
}

/** The modal window on top of the page; `null` — none is open. */
export function topWindow(): HTMLDialogElement | null {
  return windows.at(-1) ?? null
}

/**
 * Shows again the open windows that lie out of the order of `bottomUp`, so a window of a later selector is over one of an
 * earlier (BTN-2792). Windows of one selector keep their order, and those named by none are left where they are. A window
 * shown again stands at once, as one uncovered; `arriving` names the one that was asked for, which comes in as it opens.
 */
export function stackWindows(bottomUp: readonly string[], arriving?: string): void {
  const lying = windows.filter((each) => each.open)
  const wanted = bottomUp.flatMap((selector) => lying.filter((each) => each.matches(selector)))
  let under = -1
  for (const dialog of wanted) {
    const at = lying.indexOf(dialog)
    if (at > under) {
      under = at
      continue
    }
    showAgain(dialog)
    if (arriving === undefined || !dialog.matches(arriving)) finishEntrance(dialog)
    under = lying.push(dialog) - 1
  }
}

/** The top layer takes a window by the order it was shown in: closed unheard and shown again, it is the last one. */
function showAgain(dialog: HTMLDialogElement): void {
  const focused = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
  closeUnheard(dialog)
  dialog.showModal()
  focused?.focus({ preventScroll: true })
}

function finishEntrance(dialog: HTMLDialogElement): void {
  for (const animation of dialog.getAnimations?.({ subtree: true }) ?? []) {
    if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish()
  }
}

/** Calls back when a modal window opens or closes, `underWindow` already telling the new order. */
export function onWindowsChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function drop(dialog: HTMLDialogElement): void {
  const at = windows.indexOf(dialog)
  if (at >= 0) windows.splice(at, 1)
}

function mark(before: HTMLDialogElement[]): void {
  for (const each of before) if (!windows.includes(each)) delete each.dataset.endless
  windows.forEach((each, index) => (each.dataset.endless = index === windows.length - 1 ? 'running' : 'paused'))
  if (windows.length > 0) document.documentElement.dataset.endless = 'paused'
  else delete document.documentElement.dataset.endless
}
