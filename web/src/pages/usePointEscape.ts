import { useEffect, useRef } from 'react'
import { fromLayerAbove } from '../ui/layers.js'

/** What has an Escape of its own while a mode is on: the window of a remark, the fields of the panel, the commands' menu. */
const OWN_ESCAPE = '.reply-editor, .live-tools__address, .panel-tab__field, .chat:has(.chat__commands-list)'

/** Escape puts out the mode of pointing at a place before it closes anything (BTN-2222). `element` — the tab's picture. */
export function usePointEscape(on: boolean, element: () => Element | null, leave: () => void): void {
  const now = useRef({ element, leave })
  now.current = { element, leave }
  useEffect(() => {
    if (!on) return
    const key = (event: KeyboardEvent) => {
      const { target } = event
      if (event.key !== 'Escape' || event.isComposing || (target instanceof Element && target.closest(OWN_ESCAPE) !== null)) return
      if (fromLayerAbove(now.current.element(), target)) return
      // The chat's window would close by the same key.
      event.preventDefault()
      event.stopPropagation()
      now.current.leave()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [on])
}
