import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { stillMotion } from '../ui/landing.js'

/** `--motion-fold` with a frame to spare: a jump to a call scrolls once the group's fold has opened. */
const FOLD_MS = 160

/** Where a chat opens instead of its end: at a call, by its tool id, or at its first line (BTN-2524). */
export type OpenAt = { call: string } | 'top'

/** What the jump asks of the feed's own scroll (`useFeedPin`). */
interface FeedScroll {
  /** Lets go of the feed's end. */
  release: () => void
  /** The next move is made at once. */
  hush: () => void
  reveal: (rect: () => DOMRect | null) => void
  /** Puts the feed at its end again and keeps it there. */
  holdEnd: () => void
}

interface Feed extends FeedScroll {
  /** The feed is drawn, its loader gone. */
  listed: boolean
  lines: readonly FeedLine[] | null
  openAt: OpenAt | undefined
  /** Loads the part of the chat above `lines` (BTN-1920): down to a call, or `all` of it. Resolves once it is drawn. */
  load: (cut: { call?: string; all?: true }) => Promise<void>
}

/**
 * Brings a call of the feed into view: from the checks (BTN-1304), or as the window opens (`openAt`). The call's group
 * opens by `focus` (`CallFocus`); once its fold has grown, the feed lets go of its end and brings the call to the
 * middle, marked for a moment. An opening feed stays `hidden` until it is at its place; `missed` — it has no such call,
 * and stands at its end.
 */
export function useFeedJump(ref: RefObject<HTMLElement | null>, { listed, lines, release, hush, reveal, holdEnd, openAt, load }: Feed) {
  const [focus, setFocus] = useState<{ tool: string; seq: number } | null>(null)
  const [opening, setOpening] = useState<OpenAt | null>(openAt ?? null)
  const [missed, setMissed] = useState(false)
  const loaded = useRef({ lines, load })
  loaded.current = { lines, load }
  const jump = useCallback((tool: string) => {
    const go = () => setFocus((now) => ({ tool, seq: (now?.seq ?? 0) + 1 }))
    if (loaded.current.lines?.some((line) => line.tool === tool)) go()
    else void loaded.current.load({ call: tool }).then(go)
  }, [])
  const miss = () => {
    setMissed(true)
    setOpening(null)
  }
  const placeAt = (node: Element) => {
    release()
    hush()
    reveal(() => node.getBoundingClientRect())
    setOpening(null)
  }

  useEffect(() => {
    if (!listed || opening === null) return
    if (opening !== 'top') {
      const has = () => loaded.current.lines?.some((line) => line.tool === opening.call)
      if (has()) jump(opening.call)
      else void load({ call: opening.call }).then(() => (has() ? jump(opening.call) : miss()))
      return
    }
    void load({ all: true }).then(() => {
      // Not the filling loader, which stands first until the feed is shown.
      const first = ref.current?.querySelector(':scope > :not(.feed-filling)')
      if (first != null) placeAt(first)
      else setOpening(null)
    })
  }, [listed])

  useEffect(() => {
    if (focus === null) return
    release()
    const timer = setTimeout(() => {
      const row = ref.current?.querySelector(`[data-call="${CSS.escape(focus.tool)}"]`)
      if (!(row instanceof HTMLElement)) {
        if (opening === null) return
        holdEnd()
        miss()
        return
      }
      if (opening === null) {
        release()
        row.scrollIntoView({ block: 'center', behavior: stillMotion() ? 'auto' : 'smooth' })
      } else placeAt(row)
      row.classList.remove('tools--focus')
      void row.offsetWidth
      row.classList.add('tools--focus')
    }, stillMotion() ? 0 : FOLD_MS)
    return () => clearTimeout(timer)
  }, [focus])

  return { focus, jump, hidden: opening !== null, missed }
}
