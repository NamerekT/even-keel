import { Component, createElement, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'

/**
 * Keeps the page's scroll through a commit that makes the chain shorter. The hooks of the chain's motion read the layout
 * with the new rows in it before their animations hold the old height; at the bottom of the page the browser takes the
 * difference off the scroll right then, and the whole page jumps. Call it after every hook that moves the rows, and
 * render what it returns.
 *
 * The scroll is read as the commit begins, not in the render: a long render takes several frames, and a page scrolled up
 * in them, by a finger or by "Show" (BTN-2257), would be thrown back.
 *
 * A commit of "Collapse" (`collapses` counts them) is left as it is: there the page was scrolled up on purpose, to hold
 * the pressed button (`useSteady`, BTN-2795).
 */
export function useKeptScroll(view: string, collapses: number): ReactNode {
  const shows = `${view}#${collapses}`
  const committed = useRef(shows)
  const before = useRef(0)

  useLayoutEffect(() => {
    const same = committed.current === shows
    committed.current = shows
    const page = document.scrollingElement
    if (same && page !== null && page.scrollTop < before.current) page.scrollTop = before.current
  })

  return createElement(ScrollBefore, { into: before })
}

/** React gives the moment before a commit touches the page to classes only. */
class ScrollBefore extends Component<{ into: RefObject<number> }> {
  override getSnapshotBeforeUpdate(): null {
    this.props.into.current = document.scrollingElement?.scrollTop ?? 0
    return null
  }

  override componentDidUpdate(): void {}

  override render(): null {
    return null
  }
}
