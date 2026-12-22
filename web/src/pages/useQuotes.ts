import { useContext, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { ChatFeed } from './chatFeed.js'
import { findQuote } from './quotePlace.js'
import type { ReplyBlock } from './replyBlocks.js'

/** How often a changing feed is searched again for the quotes it did not show. */
const LOOK_MS = 200

const ALL = 'reply-quote'
const ACTIVE = 'reply-quote-active'

export interface Quotes {
  /** Where the block's quote stands in the feed now; `anywhere` — looked for in the whole feed, not only in its entry. */
  rangeOf: (block: ReplyBlock, anywhere?: boolean) => Range | null
  /** The place of a quote just selected. */
  put: (id: string, range: Range) => void
}

/**
 * The quotes of the reply blocks in the feed over the composer (BTN-2218): each one's range, found again after the feed
 * drew its entry anew, and marked there through the CSS highlights, which change no nodes of the feed. `active` — the
 * block being written or pointed at, marked brighter. `anchor` — an element of the window, to hear the feed from.
 */
export function useQuotes(anchor: RefObject<HTMLElement | null>, blocks: readonly ReplyBlock[], active: ReplyBlock | null): Quotes {
  const list = useContext(ChatFeed)?.list
  /** A range with the text it had; `null` — looked for and not there. */
  const known = useRef(new Map<string, { range: Range; text: string } | null>())
  const marks = useRef<Highlight[]>([])

  const put = (id: string, range: Range) => void known.current.set(id, { range, text: range.toString() })
  const rangeOf = (block: ReplyBlock, anywhere = false): Range | null => {
    const last = known.current.get(block.id)
    if (last != null && last.range.toString() === last.text) return last.range
    if (last === null && !anywhere) return null
    const feed = list?.current ?? null
    const found = feed === null ? null : findQuote(feed, block.quote, block.place, anywhere)
    if (found === null) known.current.set(block.id, null)
    else put(block.id, found)
    return found
  }

  const wipe = () => {
    if (!('highlights' in CSS)) return
    // Only its own: the window opened next may have put its marks already.
    for (const name of [ALL, ACTIVE]) {
      const now = CSS.highlights.get(name)
      if (now !== undefined && marks.current.includes(now)) CSS.highlights.delete(name)
    }
    marks.current = []
  }
  const paint = () => {
    if (!('highlights' in CSS)) return
    wipe()
    const lit = active === null ? null : rangeOf(active)
    const rest = blocks.filter((each) => each.id !== active?.id).flatMap((each) => rangeOf(each) ?? [])
    const put = (name: string, ranges: Range[]) => {
      if (ranges.length === 0) return
      const mark = new Highlight(...ranges)
      CSS.highlights.set(name, mark)
      marks.current.push(mark)
    }
    put(ALL, rest)
    put(ACTIVE, lit === null ? [] : [lit])
  }
  const paintRef = useRef(paint)
  paintRef.current = paint

  useLayoutEffect(() => {
    for (const id of known.current.keys()) if (id !== active?.id && !blocks.some((each) => each.id === id)) known.current.delete(id)
    paintRef.current()
  }, [blocks, active])
  useEffect(() => wipe, [])

  const needed = blocks.length > 0 || active !== null
  useEffect(() => {
    if (!needed || list === undefined || anchor.current === null) return
    let seen = list.current
    let timer: number | undefined
    const look = () => {
      timer = undefined
      for (const [id, found] of known.current) if (found === null) known.current.delete(id)
      paintRef.current()
    }
    const observer = new MutationObserver((records) => {
      const feed = list.current
      if (feed === null || timer !== undefined) return
      if (feed === seen && !records.some((each) => feed.contains(each.target))) return
      seen = feed
      timer = window.setTimeout(look, LOOK_MS)
    })
    observer.observe(anchor.current.closest('dialog') ?? document.body, { childList: true, characterData: true, subtree: true })
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [needed, list, anchor])

  return { rangeOf, put }
}
