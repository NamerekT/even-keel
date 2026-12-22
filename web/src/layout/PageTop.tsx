import { useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'
import { startAtTop } from '../search/jump.js'

/**
 * A page opened by a link starts at its top; Back and Forward keep the place the browser restores. It stands before the
 * pages in the tree: its effect runs first, so a page that lands somewhere itself (a setting, a chat) still does.
 */
export function PageTop() {
  const { pathname } = useLocation()
  const how = useNavigationType()
  const shown = useRef(pathname)
  useLayoutEffect(() => {
    if (shown.current === pathname) return
    shown.current = pathname
    if (how === 'PUSH') startAtTop()
  }, [pathname, how])
  return null
}
