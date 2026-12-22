import { flushSync } from 'react-dom'

/** Calls `done` two frames from now: the first lays the change out whole, by the second its sizes are recorded (BTN-1935). */
export function afterLayout(done: () => void): () => void {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(done)
  })
  return () => cancelAnimationFrame(frame)
}

/**
 * Makes a change that gives a block of the chat's feed another height with the read lines held (EKR-250): the feed has
 * no scroll anchoring of its own. A block above the middle of the view grows upward, so the lines under it stay; a lower
 * one grows downward.
 */
export function growInPlace(block: HTMLElement | null, change: () => void): void {
  const list = block?.closest<HTMLElement>('.transcript__scroll')
  if (block === null || list == null) return change()
  const end = block.getBoundingClientRect().bottom
  flushSync(change)
  if (end >= list.getBoundingClientRect().top + list.clientHeight / 2) return
  const grown = block.getBoundingClientRect().bottom - end
  if (grown !== 0) list.scrollTop += grown
}
