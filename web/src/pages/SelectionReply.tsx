import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { quoteBlock } from './chatQuote.js'
import '../ui/moreMenu.css'

const EDGE = 8
/** How long a selection stands still before its menu shows: a finger drags the handles with no pointer events. */
const SETTLE_MS = 250

interface Selected {
  block: string
  range: Range
}

interface Props {
  /** The feed: only a selection that starts and ends inside it gets the menu. */
  root: RefObject<HTMLElement | null>
  /** What takes the quote, read when a selection settles; `undefined` — no field to put it in, no menu. */
  target: () => ((block: string) => void) | undefined
}

/**
 * The small menu at text selected in the chat's feed (BTN-2028), for now with "Reply" alone: the selection goes into the
 * message field as a Markdown quote. Not the right click, which keeps the browser's menu over a selection (BTN-1363),
 * and not a long press, which is the system's (BTN-1896). On a pointer the menu stands under the selection's end, on a
 * finger lower, past the handles, since the system's own callout stands above the selection.
 */
export function SelectionReply({ root, target }: Props) {
  const [shown, setShown] = useState<Selected | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  // A tap on the menu may clear the selection before its click lands: the menu stays for that click.
  const pressing = useRef(false)
  const targetRef = useRef(target)
  targetRef.current = target

  useEffect(() => {
    let mouseDown = false
    let timer: number | undefined
    const read = () => {
      timer = undefined
      const found = selectedIn(root.current)
      setShown(found !== null && targetRef.current() !== undefined ? found : null)
    }
    const later = (ms: number) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(read, ms)
    }
    const changed = () => {
      if (pressing.current) return
      const selection = document.getSelection()
      if (selection === null || selection.isCollapsed) {
        window.clearTimeout(timer)
        setShown(null)
      } else if (!mouseDown) later(SETTLE_MS)
    }
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && !(event.target instanceof Node && menu.current?.contains(event.target))) mouseDown = true
    }
    const up = () => {
      if (!mouseDown) return
      mouseDown = false
      later(0)
    }
    document.addEventListener('selectionchange', changed)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointerup', up, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', changed)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointerup', up, true)
    }
  }, [root])

  useLayoutEffect(() => {
    const element = menu.current
    if (shown === null || element === null) return
    element.showPopover()
    const place = () => placeAt(element, shown.range, root.current)
    place()
    const moved = () => requestAnimationFrame(place)
    document.addEventListener('scroll', moved, true)
    window.addEventListener('resize', moved)
    return () => {
      document.removeEventListener('scroll', moved, true)
      window.removeEventListener('resize', moved)
      if (element.matches(':popover-open')) element.hidePopover()
    }
  }, [shown, root])

  const reply = () => {
    pressing.current = false
    if (shown === null) return
    // The selection goes before the field takes the focus: clearing it after would take the field's caret too.
    document.getSelection()?.removeAllRanges()
    setShown(null)
    targetRef.current()?.(shown.block)
  }

  return (
    <div ref={menu} popover="manual" role="menu" aria-label={t.session.chat.selection.menu} className="more-menu__list selection-reply">
      {shown !== null && (
        <button
          type="button"
          role="menuitem"
          className="more-menu__item"
          onPointerDown={(event) => {
            // Keeps the selection and the focus where they are on a pointer.
            event.preventDefault()
            pressing.current = true
          }}
          onPointerCancel={() => {
            pressing.current = false
          }}
          onClick={reply}
        >
          <span className="more-menu__label">{t.session.chat.selection.reply}</span>
        </button>
      )}
    </div>
  )
}

/** The selection, when both its ends are inside `root` and it holds more than blanks. */
function selectedIn(root: HTMLElement | null): Selected | null {
  const selection = document.getSelection()
  if (root === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return null
  if (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null
  const block = quoteBlock(selection.toString())
  return block === null ? null : { block, range: selection.getRangeAt(0).cloneRange() }
}

/** Under the selection's end, or over its start where the window has no room below; hidden while the feed scrolled it away. */
function placeAt(element: HTMLElement, range: Range, root: HTMLElement | null) {
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 || rect.height > 0)
  const first = rects[0]
  const last = rects.at(-1)
  const view = root?.getBoundingClientRect()
  if (first === undefined || last === undefined || (view !== undefined && (last.bottom < view.top || first.top > view.bottom))) {
    element.style.visibility = 'hidden'
    return
  }
  element.style.visibility = ''
  // A finger's selection has handles hanging under its end.
  const gap = window.matchMedia('(pointer: coarse)').matches ? 28 : 6
  const width = element.offsetWidth
  const height = element.offsetHeight
  const left = Math.min(Math.max(EDGE, last.right - width / 2), window.innerWidth - width - EDGE)
  const below = last.bottom + gap
  const top = below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, first.top - gap - height)
  element.style.left = `${left}px`
  element.style.top = `${top}px`
}
