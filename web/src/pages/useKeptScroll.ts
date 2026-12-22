import { useLayoutEffect, useRef } from 'react'

/**
 * Keeps the page's scroll through a commit that makes the chain shorter. The hooks of the chain's motion read the layout
 * with the new rows in it before their animations hold the old height; at the bottom of the page the browser takes the
 * difference off the scroll right then, and the whole page jumps. Call it after every hook that moves the rows.
 */
export function useKeptScroll(view: string): void {
  const committed = useRef(view)
  // Read in the render: in the commit a reading would already be the shortened one.
  const before = document.scrollingElement?.scrollTop ?? 0

  useLayoutEffect(() => {
    const same = committed.current === view
    committed.current = view
    const page = document.scrollingElement
    if (same && page !== null && page.scrollTop < before) page.scrollTop = before
  })
}
