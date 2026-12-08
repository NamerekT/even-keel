import { useState } from 'react'
import type { PostponedRow } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { formatDay, localDay } from '../stats/period.js'
import { Card } from '../ui/blocks.js'

const dayOf = (iso: string) => formatDay(localDay(new Date(iso)), false)

/** The items of "Connected but barely used" postponed for a week (BTN-2032): the nearest return day, each folded. */
export function PostponedCard({ postponed }: { postponed: readonly PostponedRow[] }) {
  const [open, setOpen] = useState(false)
  if (postponed.length === 0) return null
  const sorted = [...postponed].sort((a, b) => a.until.localeCompare(b.until))
  const names = sorted.map((row) => row.name)
  return (
    <Card className="leaks-page__section">
      <div className="leaks-row leaks-row--summary">
        <div className="leaks-row__figure">
          <span className="leaks-row__value leaks-row__value--none">{postponed.length}</span>
          <span className="leaks-row__caption">{t.leaks.postponed.caption(dayOf(sorted[0]!.until))}</span>
        </div>
        <div className="leaks-row__text">
          <span className="leaks-row__title">{t.leaks.postponed.title}</span>
          <span className="leaks-row__line">
            {names.map((name, index) => (
              <span key={name}>
                {index > 0 && ', '}
                <code className="leaks-row__code">{name}</code>
              </span>
            ))}
            {t.leaks.postponed.line(names.length)}
          </span>
        </div>
        <button type="button" className="button leaks-row__fix" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.leaks.hide : t.leaks.show}
        </button>
      </div>
      {open &&
        sorted.map((row) => (
          <div key={`${row.kind}\n${row.name}`} className="leaks-row">
            <div className="leaks-row__figure">
              <span className="leaks-row__value leaks-row__value--none">{dayOf(row.until)}</span>
              <span className="leaks-row__caption">{t.leaks.postponed.row(dayOf(row.at))}</span>
            </div>
            <div className="leaks-row__text">
              <span className="leaks-row__title">
                {row.name}
                <span className="tag leaks-postponed__kind">{t.leaks.unused.kinds[row.kind]}</span>
              </span>
            </div>
          </div>
        ))}
    </Card>
  )
}
