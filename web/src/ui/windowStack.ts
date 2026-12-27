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
  return () => {
    observer.disconnect()
    mark(windows.splice(0))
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
