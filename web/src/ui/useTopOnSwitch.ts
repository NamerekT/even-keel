import { useLayoutEffect, useRef, type RefObject } from 'react'
import { viewOf } from './Fold.js'

/**
 * What a switch opens (a group of settings, a tab) is read from its start: when `key` changes while the scroller stands
 * further down the old content, it goes back to its top before the paint. Content whose head is on screen moves nothing.
 */
export function useTopOnSwitch(ref: RefObject<HTMLElement | null>, key: unknown): void {
  const last = useRef(key)
  useLayoutEffect(() => {
    if (last.current === key) return
    last.current = key
    const element = ref.current
    if (element === null) return
    const view = viewOf(element)
    if (element.getBoundingClientRect().top < view.top) view.scroller.scrollTo({ top: 0, behavior: 'instant' })
  }, [key])
}
