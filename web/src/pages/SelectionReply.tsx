import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { t } from '../i18n/index.js'
import { isCoarsePointer } from '../layout/useCoarsePointer.js'
import { quoteBlock, quoteText } from './chatQuote.js'
import { sourceLine } from './QuoteFrom.js'
import { placeOf } from './quotePlace.js'
import { EDGE, POINTER_GAP, textRects } from './selectionSpot.js'
import '../ui/moreMenu.css'

/** How long a selection stands still before its menu shows: a finger drags the handles with no pointer events. */
const SETTLE_MS = 250

/** Text selected in the feed: as it is quoted, and where it stands. */
export interface Selected {
  text: string
  range: Range
}

interface Props {
  /** The feed, or the text of a file beside it (BTN-2385): only a selection that starts and ends inside it gets the menu. */
  root: RefObject<HTMLElement | null>
  /** What takes the reply, read when a selection settles; `undefined` — no field to put it in, no menu. */
  target: () => ((selected: Selected) => void) | undefined
}

/**
 * What "Reply" does in this composer: the reply's window on a computer, the quote in the field under a finger, with a
 * line over it on whose words they are (BTN-2385); none without a field. `list` — the feed.
 */
export function replyTarget({ quote, reply }: { quote?: (block: string) => void; reply?: (selected: Selected) => void }, list: HTMLElement | null = null) {
  if (reply !== undefined && !isCoarsePointer()) return reply
  return (
    quote &&
    (({ text, range }: Selected) => {
      const place = list === null ? undefined : placeOf(range, list)
      quote([...(place?.by === undefined ? [] : [sourceLine({ by: place.by, at: place.at })]), quoteBlock(text)!].join('\n'))
    })
  )
}

/**
 * The small menu at text selected in the chat's feed (BTN-2028), for now with "Reply" alone: on a pointer it opens the
 * reply's window (`ReplyEditor`), on a finger the selection goes into the message field as a Markdown quote. Not the
 * right click, which keeps the browser's menu over a selection (BTN-1363), and not a long press, which is the system's
 * (BTN-1896). On a pointer the menu stands over the selection's first line, as in Claude desktop (BTN-2049); on a finger
 * it keeps one place over the message field, away from the system's own callout, which iOS puts over the selection or
 * under it and no page can ask where (BTN-2125).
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
    // Once a selection: setting it again raises `selectionchange`, and one with no text at all would go round.
    let renewed = false
    const read = () => {
      timer = undefined
      if (!renewed) renewed = renewSilent(root.current)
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
        renewed = false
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
    // Selected text dragged with the mouse ends in this, with no `pointerup`.
    document.addEventListener('pointercancel', up, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', changed)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointerup', up, true)
      document.removeEventListener('pointercancel', up, true)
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
    // The keyboard folding and the field changing its height move the feed's end with no resize of the window.
    const observer = new ResizeObserver(place)
    if (root.current !== null) observer.observe(root.current)
    return () => {
      observer.disconnect()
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
    targetRef.current()?.(shown)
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

/**
 * Firefox 157 gives '' for a selection in a modal dialog made after a field of the dialog had the focus, which the
 * message field nearly always had; the same selection set again has its text. Whether it was set again.
 */
function renewSilent(root: HTMLElement | null): boolean {
  const selection = document.getSelection()
  if (root === null || selection === null || selection.isCollapsed || selection.toString() !== '') return false
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
  if (anchorNode === null || focusNode === null || !root.contains(anchorNode) || !root.contains(focusNode)) return false
  selection.removeAllRanges()
  selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
  return true
}

/** The selection, when both its ends are inside `root` and it holds more than blanks. */
function selectedIn(root: HTMLElement | null): Selected | null {
  const selection = document.getSelection()
  if (root === null || selection === null || selection.isCollapsed || selection.rangeCount === 0) return null
  if (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null
  const text = quoteText(selection.toString())
  return text === null ? null : { text, range: selection.getRangeAt(0).cloneRange() }
}

/**
 * Where the menu stands. A pointer puts it over the selection's first line, centred on that line's selected part
 * whichever way the selection was dragged, and under the end when the feed has no room above; it hides while the feed
 * scrolled the selection away. A finger's place hangs on the feed, not on the selection.
 */
function placeAt(element: HTMLElement, range: Range, root: HTMLElement | null) {
  const rects = textRects(range)
  const first = rects[0]
  const last = rects.at(-1)
  const view = root?.getBoundingClientRect()
  const finger = window.matchMedia('(pointer: coarse)').matches
  if (first === undefined || last === undefined || view === undefined || (!finger && (last.bottom < view.top || first.top > view.bottom))) {
    element.style.visibility = 'hidden'
    return
  }
  element.style.visibility = ''
  const width = element.offsetWidth
  const height = element.offsetHeight
  const spot = finger ? overField(last, height, view) : overStart(first, last, height, view)
  element.style.left = `${Math.min(Math.max(EDGE, spot.x - width / 2), window.innerWidth - width - EDGE)}px`
  element.style.top = `${spot.top}px`
}

/** Between a finger's menu and the edge of the feed it stands at. */
const FINGER_GAP = 12
/** How far under a selection the system's callout reaches: the handle, the gap and the callout itself, with some to spare. */
const CALLOUT_REACH = 96

function overStart(first: DOMRect, last: DOMRect, height: number, view: DOMRect) {
  const above = first.top - POINTER_GAP - height
  if (above >= Math.max(EDGE, view.top)) return { x: first.left + first.width / 2, top: above }
  return { x: last.right, top: Math.min(last.bottom + POINTER_GAP, window.innerHeight - EDGE - height) }
}

/** At the feed's end, over the field; under the header when the callout under the selection could reach it there. */
function overField(last: DOMRect, height: number, view: DOMRect) {
  const top = view.bottom - FINGER_GAP - height
  return { x: view.left + view.width / 2, top: last.bottom + CALLOUT_REACH > top ? view.top + FINGER_GAP : top }
}
