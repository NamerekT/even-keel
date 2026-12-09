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
 * and not a long press, which is the system's (BTN-1896). On a pointer the menu stands over the selection's first line, as in
 * Claude desktop (BTN-2049); on a finger under the selection's end, past the handles, since the system's own callout
 * stands above the selection and a page cannot add an item to it.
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

/**
 * Where the menu stands; hidden while the feed scrolled the selection away. A pointer puts it over the selection's first
 * line, centred on that line's selected part whichever way the selection was dragged, and under the end when the feed
 * has no room above. A finger puts it under the end and over the start when the window has no room below.
 */
function placeAt(element: HTMLElement, range: Range, root: HTMLElement | null) {
  const rects = textRects(range)
  const first = rects[0]
  const last = rects.at(-1)
  const view = root?.getBoundingClientRect()
  if (first === undefined || last === undefined || (view !== undefined && (last.bottom < view.top || first.top > view.bottom))) {
    element.style.visibility = 'hidden'
    return
  }
  element.style.visibility = ''
  const width = element.offsetWidth
  const height = element.offsetHeight
  const spot = window.matchMedia('(pointer: coarse)').matches ? underEnd(first, last, height) : overStart(first, last, height, view)
  element.style.left = `${Math.min(Math.max(EDGE, spot.x - width / 2), window.innerWidth - width - EDGE)}px`
  element.style.top = `${spot.top}px`
}

const POINTER_GAP = 6
/** A finger's selection has handles hanging under its end. */
const FINGER_GAP = 28

/**
 * The selected parts of the range's text, line by line. Not `range.getClientRects()` alone: a wholly selected element
 * gives its whole box there, before its lines, and a paragraph's box is no first line.
 */
function textRects(range: Range): DOMRect[] {
  const rects: DOMRect[] = []
  const take = (part: Range) => rects.push(...[...part.getClientRects()].filter((rect) => rect.width > 0 || rect.height > 0))
  const scope = range.commonAncestorContainer
  if (scope.nodeType === Node.TEXT_NODE) {
    take(range)
    return rects
  }
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
  const part = document.createRange()
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) {
      if (rects.length > 0) break
      continue
    }
    part.selectNodeContents(node)
    if (node === range.startContainer) part.setStart(node, range.startOffset)
    if (node === range.endContainer) part.setEnd(node, range.endOffset)
    take(part)
  }
  return rects
}

function overStart(first: DOMRect, last: DOMRect, height: number, view: DOMRect | undefined) {
  const above = first.top - POINTER_GAP - height
  if (above >= Math.max(EDGE, view?.top ?? 0)) return { x: first.left + first.width / 2, top: above }
  return { x: last.right, top: Math.min(last.bottom + POINTER_GAP, window.innerHeight - EDGE - height) }
}

function underEnd(first: DOMRect, last: DOMRect, height: number) {
  const below = last.bottom + FINGER_GAP
  const top = below + height <= window.innerHeight - EDGE ? below : Math.max(EDGE, first.top - FINGER_GAP - height)
  return { x: last.right, top }
}
