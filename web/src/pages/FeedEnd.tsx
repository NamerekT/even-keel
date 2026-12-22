import { useLayoutEffect, useRef, type MouseEvent, type PointerEvent } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import { DownIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import './feedEnd.css'

/** A click this soon after the finger lifted is that same tap, ms. */
const CLICK_AFTER_MS = 500

/** What the session says to the user: its text or its question. A call alone is its work, not news. */
const isSaid = (line: FeedLine) => line.ask !== undefined || line.kind === 'text'

/** Whether the session said something since the feed was last at its end (BTN-2147). */
export function useFeedNews(lines: FeedLine[] | null | undefined, away: boolean): boolean {
  const said = lines?.filter(isSaid).length ?? 0
  const seen = useRef(said)
  useLayoutEffect(() => {
    if (!away) seen.current = said
  }, [away, said])
  return away && said > seen.current
}

/**
 * The round button back to the feed's end, over the feed's bottom edge while the feed is off it (`shown`). It stays on
 * the page hidden, so it fades both ways and turns back midway. Its line has no height: the feed stays still.
 */
export function FeedEnd({ shown, news, onPress }: { shown: boolean; news: boolean; onPress: () => void }) {
  const label = news ? t.session.chat.toEnd.news : t.session.chat.toEnd.label
  // A tap over a feed that still flies stops it, and Chrome on Android gives no click for that tap.
  const liftedAt = useRef(-Infinity)
  const lift = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType !== 'touch' || !event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) return
    liftedAt.current = event.timeStamp
    onPress()
  }
  const click = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.timeStamp - liftedAt.current > CLICK_AFTER_MS) onPress()
  }
  return (
    <div className={shown ? 'feed-end feed-end--shown' : 'feed-end'}>
      <div className="feed-end__column">
        <Tipped inline acts className="feed-end__place" tip={label}>
          {/* The focus stays in the field: losing it would fold a phone's keyboard. */}
          <button type="button" className="icon-button feed-end__button" aria-label={label} onMouseDown={(event) => event.preventDefault()} onPointerUp={lift} onClick={click}>
            <DownIcon />
            {news && <span className="feed-end__mark" />}
          </button>
        </Tipped>
      </div>
    </div>
  )
}
