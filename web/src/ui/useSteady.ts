import { useLayoutEffect, useRef } from 'react'
import { holdPage } from './holdPage.js'
import { viewOf } from './unfold.js'

/**
 * What was pressed or typed into stays where it is on the screen while the content above it changes its height
 * (BTN-2790): `hold` it right before the change, and its scroller moves by the difference before the paint. Where there
 * is nothing left to scroll, it moves with the content.
 */
export function useSteady(): (node: HTMLElement | null) => void {
  const held = useRef<{ node: HTMLElement; top: number } | null>(null)
  useLayoutEffect(() => {
    if (held.current === null) return
    const { node, top } = held.current
    held.current = null
    if (node.isConnected) viewOf(node).scroller.scrollBy({ top: node.getBoundingClientRect().top - top, behavior: 'instant' })
  })
  return (node) => {
    held.current = node === null ? null : { node, top: node.getBoundingClientRect().top }
    // The browser's own anchoring would move the scroll for the same change.
    if (node !== null) holdPage(viewOf(node).scroller as HTMLElement)
  }
}
