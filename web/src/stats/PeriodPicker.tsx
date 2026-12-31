import { useEffect, useRef, useState, type FormEvent } from 'react'
import { t } from '../i18n/index.js'
import { usePopover } from '../layout/usePopover.js'
import { NextIcon, PrevIcon } from '../ui/icons.js'
import { Calendar } from './Calendar.js'
import { PRESETS, formatRange, shiftRange, type DayRange, type PeriodChoice } from './period.js'
import './period.css'

export function PeriodPicker({
  choice,
  range,
  today,
  firstDay,
  heat,
  onChange,
  unbounded = false,
}: {
  choice: PeriodChoice
  range: DayRange
  today: string
  firstDay: string | null
  heat: Map<string, number>
  onChange: (choice: PeriodChoice) => void
  /** "All time" without its first day: `range` is a stand-in, so the choice is named and there is nothing to step by. */
  unbounded?: boolean
}) {
  const { open, setOpen, rootRef, mounted, leaving } = usePopover()
  const button = useRef<HTMLButtonElement>(null)
  const [from, setFrom] = useState(range.from)
  const [to, setTo] = useState(range.to)

  useEffect(() => {
    setFrom(range.from)
    setTo(range.to)
  }, [range.from, range.to, open])

  const apply = (next: PeriodChoice) => {
    onChange(next)
    if (rootRef.current?.contains(document.activeElement)) button.current?.focus({ preventScroll: true })
    setOpen(false)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (from === '' || to === '') return
    const ends = [from, to > today ? today : to].sort()
    apply({ from: ends[0]!, to: ends[1]! })
  }

  return (
    <div className="period" ref={rootRef}>
      <div className="period__strip turn-strip">
        <button type="button" className="period__shift" aria-label={t.stats.period.previous} disabled={unbounded} onClick={() => onChange(shiftRange(range, -1, today))}>
          <PrevIcon />
        </button>
        <button ref={button} type="button" className="period__button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
          {unbounded ? t.stats.period.presets.all : formatRange(range)} <span aria-hidden="true">▾</span>
        </button>
        <button
          type="button"
          className="period__shift"
          aria-label={t.stats.period.next}
          disabled={range.to >= today}
          onClick={() => onChange(shiftRange(range, 1, today))}
        >
          <NextIcon />
        </button>
      </div>
      {mounted && (
        <div className={leaving ? 'period__panel panel-leaving' : 'period__panel'} inert={leaving} role="dialog" aria-label={t.stats.period.dialog}>
          <ul className="period__presets">
            {PRESETS.map((preset) => (
              <li key={preset}>
                <button
                  type="button"
                  className={'preset' in choice && choice.preset === preset ? 'period__preset period__preset--on' : 'period__preset'}
                  onClick={() => apply({ preset })}
                >
                  {t.stats.period.presets[preset]}
                </button>
              </li>
            ))}
          </ul>
          <div className="period__main">
            <Calendar range={range} today={today} firstDay={firstDay} heat={heat} onPick={apply} />
            <form className="period__inputs" onSubmit={submit}>
              <label>
                {t.stats.period.from}
                <input type="date" value={from} max={today} onChange={(event) => setFrom(event.target.value)} />
              </label>
              <label>
                {t.stats.period.to}
                <input type="date" value={to} max={today} onChange={(event) => setTo(event.target.value)} />
              </label>
              <button type="submit" className="button button--primary">
                {t.common.apply}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
