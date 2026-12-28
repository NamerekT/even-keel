import { memo, useLayoutEffect, useRef, useState } from 'react'
import { useMatch } from 'react-router'
import { say, t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useLivePart } from '../live/context.js'
import { AddProjectLink } from '../pages/SetupAsk.js'
import { SETUP } from '../pages/setupSteps.js'
import { LockIcon, LockOpenIcon, PlusIcon, SidebarIcon } from '../ui/icons.js'
import { useRailFold, useRailLock } from './railFold.js'
import { RailList } from './RailList.js'
import { readRail } from './railRead.js'
import { RAIL_FOLDED, RAIL_OPEN, setRailWidth } from './railRoom.js'
import { useRailSlide } from './railSlide.js'
import { useRailCommand } from './useRailOrder.js'
import './rail.css'
import './folders.css'

const SKELETONS = 8

/** The list of every project at the left of the page (`docs/web/rail.md`); a phone and the first run have none. */
export const Rail = memo(function Rail() {
  const narrow = useNarrow()
  const setup = useMatch(SETUP) !== null
  return narrow || setup ? null : <RailBody />
})

function RailBody() {
  const view = useLivePart(readRail)
  const [folded, fold] = useRailFold()
  const [chosen, hovers, choose] = useRailLock()
  // An empty list holds the only "Add project", so it never goes away.
  const lockable = hovers && view?.rows.length !== 0
  const locked = !lockable || chosen
  const zone = useRef<HTMLDivElement>(null)
  const { out, hold, focus } = useRailSlide(locked, zone)
  // An unlocked list lies over the page and takes none of its width.
  const width = folded ? RAIL_FOLDED : RAIL_OPEN
  useLayoutEffect(() => setRailWidth(locked ? width : 0), [locked, width])
  useLayoutEffect(() => () => setRailWidth(0), [])

  const { send, failure } = useRailCommand()
  const [over, setOver] = useState(false)
  const classes = ['rail', folded && 'rail--folded', !locked && 'rail--loose', !out && 'rail--away']
  return (
    <div ref={zone} className="rail-zone" {...focus}>
      {!locked && (
        <div className="rail-edge" aria-hidden="true">
          {!out && view?.rows.some((row) => row.calls) && <i className="rail-edge__mark" />}
        </div>
      )}
      <nav className={classes.filter(Boolean).join(' ')} style={{ width }} aria-label={t.rail.label} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
        {view === null ? <Skeleton /> : <RailList view={view} folded={folded} over={over && out} send={send} onHold={hold} />}
        {failure !== null && (
          <p className="notice notice--error rail__failure" role="alert">
            {say(failure)}
          </p>
        )}
        <div className="rail__foot">
          <AddProject />
          <span className="rail__keep">
            {lockable && (
              <button type="button" className="icon-button rail__lock" aria-pressed={locked} aria-label={t.rail.lock} title={locked ? t.rail.lockedTip : t.rail.looseTip} onClick={() => choose(!locked)}>
                {locked ? <LockIcon /> : <LockOpenIcon />}
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-expanded={!folded}
              aria-label={folded ? t.rail.unfold : t.rail.fold}
              title={folded ? t.rail.unfold : t.rail.fold}
              onClick={() => fold(!folded)}
            >
              <SidebarIcon />
            </button>
          </span>
        </div>
      </nav>
    </div>
  )
}

/** The same list as a page of its own: a phone's screen with no project picked. */
export function RailPage() {
  const view = useLivePart(readRail)
  const { send, failure } = useRailCommand()
  return (
    <nav className="rail rail--page" aria-label={t.rail.label}>
      {view === null ? <Skeleton /> : <RailList view={view} folded={false} phone over={false} send={send} />}
      {failure !== null && (
        <p className="notice notice--error rail__failure" role="alert">
          {say(failure)}
        </p>
      )}
      <div className="rail__foot">
        <AddProject />
      </div>
    </nav>
  )
}

function Skeleton() {
  return (
    <ul className="rail__list" aria-hidden="true">
      {Array.from({ length: SKELETONS }, (_, index) => (
        <li key={index} className="rail-skeleton" />
      ))}
    </ul>
  )
}

/** Apart from the rail: whether the setup is done is read off the whole state. */
function AddProject() {
  const state = useLivePart((each) => each)
  if (state === null) return <span />
  return (
    <AddProjectLink state={state} className="rail__add" label={t.rail.add}>
      <PlusIcon />
      <span className="rail__word">{t.rail.add}</span>
    </AddProjectLink>
  )
}
