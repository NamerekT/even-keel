import { t } from '../i18n/index.js'
import { Lamp } from '../ui/Lamp.js'
import type { RailRow } from './railRows.js'

/** The state of a project in one sign; a queued one shows its place in the queue. */
export function RailLamp({ row }: { row: RailRow }) {
  const { lamp, line } = row
  if (lamp === 'queued') {
    return (
      <span className="rail-place" role="img" aria-label={t.rail.lamp.queued} title={t.rail.lamp.queued}>
        {line.kind === 'queued' && line.place}
      </span>
    )
  }
  if (lamp === 'ready' || lamp === 'none' || lamp === 'awaiting') return <span className={`lamp rail-lamp--${lamp}`} role="img" aria-label={t.rail.lamp[lamp]} title={t.rail.lamp[lamp]} />
  return <Lamp lamp={lamp} />
}
