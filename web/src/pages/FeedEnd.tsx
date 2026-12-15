import { useLayoutEffect, useRef } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { t } from '../i18n/index.js'
import { DownIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import './feedEnd.css'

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
 * The round button back to the feed's end, over the feed's bottom edge while the feed is off it. Its line has no height,
 * so the feed stays still as the button comes and goes.
 */
export function FeedEnd({ news, onPress }: { news: boolean; onPress: () => void }) {
  const label = news ? t.session.chat.toEnd.news : t.session.chat.toEnd.label
  return (
    <div className="feed-end">
      <div className="feed-end__column">
        <Tipped inline className="feed-end__place" tip={label}>
          {/* The focus stays in the field: losing it would fold a phone's keyboard. */}
          <button type="button" className="icon-button feed-end__button" aria-label={label} onMouseDown={(event) => event.preventDefault()} onClick={onPress}>
            <DownIcon />
            {news && <span className="feed-end__mark" />}
          </button>
        </Tipped>
      </div>
    </div>
  )
}
