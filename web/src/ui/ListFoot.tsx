import { useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react'
import { t } from '../i18n/index.js'
import { holdPage } from './holdPage.js'
import { viewOf } from './unfold.js'
import { useSteady } from './useSteady.js'
import './listFoot.css'

/** A press that brought nothing (a read that failed): the scroll anchoring comes back after so long. */
const GIVE_UP_MS = 500

interface Props {
  /** The rows shown now: as it changes after a press, the page may follow its content again. */
  shown: number
  /** How many rows the next press adds; `null` — more, of an unknown number; 0 — none left. */
  next: number | null
  collapsible: boolean
  /** The rows of the pressed portion are on their way. */
  busy?: boolean
  /** Said on pointing at "Show more". */
  tip?: string
  /** A digest that holds the room of the block even with nothing to press. */
  keepRoom?: boolean
  className?: string
  onMore: (button: HTMLElement) => void
  onCollapse: () => void
}

/**
 * The block under a long list (BTN-2795): "Collapse" always at the left, "Show more" always at the right, the one with
 * nothing to do greyed in its place, so quick presses never land on the other. A list of one portion has none.
 * "Show more" leaves the screen where it is, the new rows standing where the list grows; "Collapse" leaves the button
 * where it was pressed.
 */
export function ListFoot({ shown, next, collapsible, busy = false, tip, keepRoom = false, className, onMore, onCollapse }: Props) {
  const steady = useSteady()
  /** The scroller whose anchoring is off for a press: the browser would follow what stands under the new rows. */
  const held = useRef<{ scroller: HTMLElement; shown: number } | null>(null)
  const release = () => {
    if (held.current !== null) held.current.scroller.style.overflowAnchor = ''
    held.current = null
  }

  useLayoutEffect(() => {
    if (held.current === null || held.current.shown === shown) return
    const { scroller } = held.current
    held.current = null
    holdPage(scroller)
  })
  useEffect(() => {
    if (busy || held.current === null) return
    const timer = setTimeout(release, GIVE_UP_MS)
    return () => clearTimeout(timer)
  }, [busy, shown])
  useEffect(() => release, [])

  const more = next === null || next > 0
  if (!more && !collapsible) {
    return keepRoom ? (
      <div className={classes('list-foot list-foot--blank', className)} aria-hidden="true">
        <span className="button button--small">&nbsp;</span>
      </div>
    ) : null
  }

  const pressMore = (event: MouseEvent<HTMLButtonElement>) => {
    if (!more || busy) return
    const scroller = viewOf(event.currentTarget).scroller as HTMLElement
    held.current = { scroller, shown }
    scroller.style.overflowAnchor = 'none'
    onMore(event.currentTarget)
  }
  const collapse = (event: MouseEvent<HTMLButtonElement>) => {
    if (!collapsible) return
    release()
    steady(event.currentTarget)
    onCollapse()
  }

  return (
    <div className={classes('list-foot turn-strip', className)}>
      <button type="button" className="button button--small list-foot__collapse" aria-disabled={!collapsible || undefined} onClick={collapse}>
        {t.listFoot.collapse}
      </button>
      <button
        type="button"
        className="button button--small list-foot__more"
        aria-disabled={!more || undefined}
        aria-busy={busy || undefined}
        title={more ? tip : undefined}
        onClick={pressMore}
      >
        {t.listFoot.more(more ? next : null)}
      </button>
    </div>
  )
}

const classes = (base: string, extra: string | undefined) => (extra === undefined ? base : `${base} ${extra}`)
