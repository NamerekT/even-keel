import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { stillMotion } from '../ui/landing.js'
import { fromLayerAbove } from '../ui/layers.js'
import { FAST_MS } from '../ui/motion.js'

/**
 * A header panel's open state: a press outside, Escape and a change of page close it. `mounted` — render the panel;
 * `leaving` — it is closed and fades out for `--motion-fast` (BTN-2234): it gets `inert` and `panel-leaving`.
 */
export function usePopover() {
  const [open, setOpen] = useState(false)
  const [kept, setKept] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()

  if (open && !kept) setKept(true)
  useLayoutEffect(() => {
    if (open || !kept) return
    if (stillMotion()) {
      setKept(false)
      return
    }
    const timer = setTimeout(() => setKept(false), FAST_MS)
    return () => clearTimeout(timer)
  }, [open, kept])

  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    if (!open) return
    // A dialog opened over the popover closes alone, by its own backdrop or Escape (BTN-2027).
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !fromLayerAbove(rootRef.current, event.target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || fromLayerAbove(rootRef.current, event.target)) return
      // The focus inside goes back to the button, else it is lost with the popover.
      const root = rootRef.current
      if (root?.contains(document.activeElement)) root.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus({ preventScroll: true })
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return { open, setOpen, rootRef, mounted: open || kept, leaving: !open && kept }
}

/**
 * The room a popover standing by its anchor's right edge has to grow left (BTN-1730): `--room` on the panel, from the
 * window's left gutter to the anchor's right edge, so a CSS width of `min(<width>, var(--room))` never leaves the window.
 */
export function usePopoverRoom<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const panel = ref.current
    const anchor = panel?.offsetParent
    if (panel == null || !(anchor instanceof HTMLElement)) return
    const fit = () => {
      const gutter = parseFloat(getComputedStyle(panel).getPropertyValue('--gutter')) || 0
      panel.style.setProperty('--room', `${Math.round(anchor.getBoundingClientRect().right - gutter)}px`)
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  return ref
}
