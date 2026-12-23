import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { language, t } from '../i18n/index.js'
import { whilePressed } from '../live/press.js'
import type { ChainBlock } from '../state.js'
import { ClockIcon, CloseIcon, PlusIcon, StopIcon } from '../ui/icons.js'
import type { Rail } from '../ui/look.js'
import type { Point } from '../ui/reorder.js'
import { Select } from '../ui/Select.js'
import { clock, daysBetween, FIRST_WHEN, leftOf, shortDate, STOP_DAYS, typedClock, untilOf, whenOf, type StopWhen } from '../ui/stopTime.js'
import { untilForms } from '../ui/waitStrip.js'
import type { RunLine } from './RunStrip.js'
import './chainStop.css'

/** The time of a stop as its row and the chain's strip say it: "09:00" today, "tomorrow, 09:00", else with the date. */
export function stopWhenLabel(until: string, now: Date): string {
  const moment = new Date(until)
  const days = daysBetween(now, moment)
  const time = clock(moment)
  return days === 0 ? time : days === 1 ? t.chain.stops.tomorrowAt(time) : `${shortDate(moment, language)}, ${time}`
}

/** The strip under the chain's buttons while the chain stands at a timed stop: the clock alone within a day, else with the date. */
export function stopStrip(until: string): RunLine {
  const now = new Date()
  const when = Date.parse(until) - now.getTime() < 86_400_000 ? clock(new Date(until)) : stopWhenLabel(until, now)
  const stands = t.chain.stops.stands(when)
  const tip = (
    <>
      <span>{stands}</span>
      <span>{t.chain.stops.standsTip}</span>
    </>
  )
  return { kind: 'waiting', texts: [stands, ...untilForms(until, now)], count: null, tip }
}

/** A clock that ticks once a minute while `on`, for the countdown of a stop the chain stands at. */
function useMinute(on: boolean): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, [on])
  return now
}

/** The families whose lines run on through the row. */
function Rails({ rails }: { rails: Rail[] }) {
  return rails.map((rail) => (
    <span
      key={rail.family}
      className={`block__rail block__rail--${rail.part}`}
      aria-hidden="true"
      style={{ '--lane': rail.lane, '--family': `var(--family-${rail.hue})` } as CSSProperties}
    />
  ))
}

interface RowProps {
  block: ChainBlock
  rails: Rail[]
  movable: boolean
  dragged: boolean
  dropped: boolean
  offset: Point | undefined
  /** Opens its time for an edit; none while a command is on its way. */
  onTime?: () => void
  onRemove?: () => void
}

/**
 * A stop block in the chain (BTN-980): a wire across the list with a small label, never a card — no number, lamp or key.
 * Neutral, yellow when the chain stands at it, with the time left. The × slides out as "To the backlog" does.
 */
export function StopRow({ block, rails, movable, dragged, dropped, offset, onTime, onRemove }: RowProps) {
  const stop = block.stop!
  const now = useMinute(stop.held)
  const classes = ['act', 'act--placed']
  if (stop.held) classes.push('act--held')
  if (movable) classes.push('act--movable')
  if (dragged) classes.push('act--dragged')
  if (dropped) classes.push('act--dropped')
  const style = (offset === undefined ? {} : { transform: `translate(${offset.x}px, ${offset.y}px)` }) as CSSProperties
  return (
    <li className={classes.join(' ')} style={style} data-block={block.id} data-movable={movable || undefined}>
      <Rails rails={rails} />
      <div className="act__box">
        <span className="act__name">
          {stop.until === null ? <StopIcon /> : <ClockIcon />}
          <span>{stop.held ? t.chain.stops.held : t.chain.stops.stop}</span>
        </span>
        {stop.until !== null && (
          <button type="button" className="act__part act__time" title={t.chain.stops.editTime} disabled={onTime === undefined} draggable={false} onClick={onTime}>
            {t.chain.stops.until(stopWhenLabel(stop.until, now))}
          </button>
        )}
        {stop.held && stop.until !== null && <span className="act__part act__left">{t.chain.stops.left(leftOf(stop.until, now))}</span>}
      </div>
      <span className="act__spring" />
      <button
        type="button"
        className="act__remove"
        aria-label={t.chain.stops.remove}
        title={t.chain.stops.remove}
        disabled={onRemove === undefined}
        draggable={false}
        onClick={onRemove}
      >
        <CloseIcon />
      </button>
    </li>
  )
}

interface ChooserProps {
  /** The row whose place it takes: the list's drag measures every row of the chain. */
  row?: string
  rails: Rail[]
  /** The time of the stop edited; absent — a new stop, to be picked. */
  until?: string | null
  /** Sends the stop; the refusal to show under the field, `null` — it is put. */
  onPut: (until: string | null) => Promise<string | null>
  onCancel: () => void
}

/**
 * The inline choice of an action, in the place it goes (BTN-980): "Stop the chain" is put in one press, "Stop until…"
 * opens the day and the time, tomorrow 09:00 at first. Enter or the button puts it, Escape or × cancels.
 */
export function StopChooser({ row, rails, until, onPut, onCancel }: ChooserProps) {
  const now = new Date()
  const [when, setWhen] = useState<StopWhen | null>(() => (until === undefined || until === null ? null : whenOf(until, now)))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const time = useRef<HTMLInputElement>(null)
  const timed = when !== null
  useEffect(() => {
    // On a touch screen the focus would only raise the keyboard or light up a choice nobody made.
    if (matchMedia('(hover: none)').matches) return
    first.current?.focus({ preventScroll: true })
    time.current?.focus({ preventScroll: true })
    time.current?.select()
  }, [timed])

  const put = async (moment: Date | null) => {
    if (busy) return
    setBusy(true)
    const refused = await whilePressed(() => onPut(moment === null ? null : moment.toISOString()))
    setBusy(false)
    setError(refused)
  }
  const putTimed = () => {
    const moment = untilOf(when!, new Date())
    if (moment === null) return setError(t.chain.stops.timeFormat)
    if (moment.getTime() <= Date.now()) return setError(t.chain.stops.past)
    void put(moment)
  }
  const keys = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onCancel()
  }
  const days = Array.from({ length: STOP_DAYS }, (_, day) => {
    const moment = new Date(now)
    moment.setDate(moment.getDate() + day)
    const label = day === 0 ? t.chain.stops.today : day === 1 ? t.chain.stops.tomorrow : shortDate(moment, language)
    return { value: String(day), label, ...(day < 2 && { aside: <small className="act__date">{shortDate(moment, language)}</small> }) }
  })

  return (
    <li className="act act--open" data-block={row} onKeyDown={keys}>
      <Rails rails={rails} />
      <div className="act__box">
        {when === null ? (
          <>
            <button ref={first} type="button" className="act__pick" disabled={busy} onClick={() => void put(null)}>
              <StopIcon />
              {t.chain.stops.stop}
            </button>
            <button type="button" className="act__pick" disabled={busy} onClick={() => setWhen(FIRST_WHEN)}>
              <ClockIcon />
              {t.chain.stops.stopUntil}
            </button>
          </>
        ) : (
          <div className="act__form">
            <span className="act__name">
              <ClockIcon />
              <span>{t.chain.stops.stopUntilField}</span>
            </span>
            <Select
              className="act__field act__day"
              label={t.chain.stops.day}
              value={String(when.day)}
              options={days}
              onChange={(day) => {
                setError(null)
                setWhen({ ...when, day: Number(day) })
              }}
            />
            <input
              ref={time}
              className="act__field act__clock"
              inputMode="numeric"
              maxLength={5}
              aria-label={t.chain.stops.time}
              aria-invalid={error !== null || undefined}
              value={when.time}
              onChange={(event) => {
                setError(null)
                setWhen({ ...when, time: typedClock(event.target.value) })
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                putTimed()
              }}
            />
            <button type="button" className="button button--primary button--small" disabled={busy} onClick={putTimed}>
              {until === undefined ? t.chain.stops.put : t.chain.stops.save}
            </button>
          </div>
        )}
        {error !== null && (
          <span className="act__error" role="alert">
            {error}
          </span>
        )}
      </div>
      <span className="act__spring" />
      <button type="button" className="act__remove" aria-label={t.chain.stops.cancel} title={t.chain.stops.cancel} onClick={onCancel}>
        <CloseIcon />
      </button>
    </li>
  )
}

/** The gap above a row: the pointer resting in it draws the wire a press would put there, rows move only on the press. */
export function StopGap({ onOpen }: { onOpen: () => void }) {
  return (
    <li className="stop-gap">
      <button type="button" className="stop-gap__button" aria-label={t.chain.stops.gapLabel} onClick={onOpen}>
        <span className="stop-gap__label">
          <PlusIcon />
          {t.chain.stops.gap}
        </span>
      </button>
    </li>
  )
}

/** "Add action" of a milestone's bottom row: the stop goes at the end of the milestone; on a phone the only way in. */
export function AddAction({ alone, onOpen }: { alone: boolean; onOpen: () => void }) {
  return (
    <button type="button" className={alone ? 'add-ghost add-ghost--action add-ghost--alone' : 'add-ghost add-ghost--action'} onClick={onOpen}>
      <PlusIcon />
      <span className="add-ghost__label add-ghost__label--long">{t.chain.stops.add}</span>
      <span className="add-ghost__label add-ghost__label--short">{t.chain.stops.addShort}</span>
    </button>
  )
}
