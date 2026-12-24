import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { Box } from '../../../src/browser/place.js'
import type { AppTabs } from './bridge.js'
import { boxOf, coverFrom, holePath, thingsOver } from './cover.js'

/** How long the page is looked at after the last thing that could move a tab or cover it: longer than any motion of ours. */
const LOOK_MS = 400
const HOLE = '--app-tab-hole'

const cross = (a: Box, b: Box): Box => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]
  return { x, y, width: Math.max(Math.min(a.x + a.width, b.x + b.width) - x, 0), height: Math.max(Math.min(a.y + a.height, b.y + b.height) - y, 0) }
}

function setHole(element: HTMLElement | null, path: string | null): void {
  if (element === null || element.style.getPropertyValue(HOLE) === (path ?? '')) return
  if (path === null) element.style.removeProperty(HOLE)
  else element.style.setProperty(HOLE, path)
}

interface Options {
  tabs: AppTabs
  id: string
  place: RefObject<HTMLElement | null>
  /** The tab has something to show. */
  on: boolean
  /** A place of the site is being pointed at. */
  pointing: boolean
  onMoved: () => void
}

/** Keeps a tab of the desktop app at its place on the page, and what of the page stands over it on top of it (docs/desktop/tabs.md). */
export function usePlacedTab({ tabs, id, place, on, pointing, onMoved }: Options): void {
  const now = useRef({ pointing, onMoved })
  now.current = { pointing, onMoved }
  const again = useRef<() => void>(() => {})
  // In braces: what `look` answers is no cleanup of an effect.
  useLayoutEffect(() => {
    again.current()
  }, [pointing])

  useLayoutEffect(() => {
    if (!on) return
    const element = place.current!
    const panel = element.closest('.side-panel')
    const home = element.closest('dialog')
    const chat = element.closest('.transcript__frame')?.querySelector<HTMLElement>(':scope > .transcript__chat') ?? null
    const page = document.getElementById('root')
    const { dataset } = document.documentElement
    dataset.appTab = ''
    let [placed, covered] = ['', '']
    let until = 0
    let frame = 0

    const look = () => {
      // Opening and closing, the panel cuts what does not fit; a view of the app is cut by nobody.
      const box = panel === null ? boxOf(element) : cross(boxOf(element), boxOf(panel))
      const there = box.width >= 1 && box.height >= 1 ? box : null
      const where = JSON.stringify(there)
      const moved = where !== placed
      if (moved) {
        placed = where
        tabs.place(id, there)
        now.current.onMoved()
      }
      const cover = there === null ? null : coverFrom(there, thingsOver(element, home), now.current.pointing)
      const over = JSON.stringify(cover)
      if (over !== covered) {
        covered = over
        tabs.cover(cover)
      }
      setHole(page, there === null || page === null ? null : holePath(there, boxOf(page)))
      setHole(home, there === null ? null : holePath(there, { x: 0, y: 0 }))
      // On a narrow window the panel lies over the chat, which the hole would show.
      const under = chat === null || there === null || chat.parentElement!.classList.contains('transcript__frame--full') || cross(boxOf(chat), there).width === 0
      setHole(chat, under ? 'none' : holePath(there, boxOf(chat)))
      return moved
    }
    const step = () => {
      frame = 0
      if (look()) until = performance.now() + LOOK_MS
      if (performance.now() < until) frame = requestAnimationFrame(step)
    }
    const kick = () => {
      until = performance.now() + LOOK_MS
      if (frame === 0) frame = requestAnimationFrame(step)
    }
    /** Another window of the app may have taken the tab, or the zoom has changed with the box the same. */
    const anew = () => {
      placed = ''
      kick()
    }
    again.current = look
    look()
    kick()

    const changes = new MutationObserver(kick)
    changes.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'open', 'data-side', 'data-corner', 'data-dragging', 'data-moving'] })
    const sizes = new ResizeObserver(kick)
    for (const each of [element, panel, chat]) if (each !== null) sizes.observe(each)
    const motions = ['beforetoggle', 'toggle', 'transitionrun', 'animationstart', 'scroll'] as const
    for (const each of motions) document.addEventListener(each, kick, true)
    window.addEventListener('resize', anew)
    window.addEventListener('focus', anew)
    return () => {
      again.current = () => {}
      cancelAnimationFrame(frame)
      changes.disconnect()
      sizes.disconnect()
      for (const each of motions) document.removeEventListener(each, kick, true)
      window.removeEventListener('resize', anew)
      window.removeEventListener('focus', anew)
      delete dataset.appTab
      for (const each of [page, home, chat]) setHole(each, null)
      tabs.cover(null)
      tabs.place(id, null)
    }
  }, [tabs, id, on])
}
