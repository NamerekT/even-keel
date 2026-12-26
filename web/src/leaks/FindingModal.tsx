import type { LeaksInventory, LeaksQuery, LoadKind, StatsLeaks } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { adviceOf } from './advice.js'
import { normText, NORM_OF, type FindingRow } from './findings.js'
import { FindingWindow } from './FindingWindow.js'
import { itemsOf, totalOf, type Names } from './items.js'
import { promptOf } from './prompt.js'

/**
 * A finding Even Keel can only show and advise on: the files are the person's. `leaks` — Tally's findings, `null` while
 * it is off; `inventory` — what the machines tell; `names` — the machines' names by id; `project` — the project's label;
 * `period` — the page's, as it names it.
 */
export function FindingModal({
  row,
  query,
  leaks,
  inventory,
  project,
  projectId,
  period,
  names,
  onUnused,
  onNorm,
  onClose,
}: {
  row: FindingRow
  /** The page's own: what is inside a row is read with it. */
  query: LeaksQuery
  leaks: StatsLeaks | null
  inventory: LeaksInventory | null
  project: string
  projectId: string
  period: string
  names: Names
  /** Opens "Connected but barely used" at its first server or skill. */
  onUnused: (load: LoadKind) => void
  onNorm: () => void
  onClose: () => void
}) {
  const { id } = row
  const advice = adviceOf(id, leaks, inventory, row, period)
  const items = itemsOf(id, leaks, inventory, names)
  const total = totalOf(id, leaks, inventory, items.length)
  const norm = normText(NORM_OF[id], (leaks?.norms ?? inventory!.norms)[NORM_OF[id]])
  return (
    <FindingWindow
      title={t.leaks[id].title}
      label={project}
      project={projectId}
      sub={advice.sub}
      why={advice.why}
      todo={advice.do}
      own={t.leaks.advice.ownFiles}
      items={items}
      query={query}
      total={total}
      prompt={promptOf({ id, project, sub: advice.sub, norm, items, total })}
      taskTip={id === 'bigModel' ? t.leaks.window.openLaunch : undefined}
      onUnused={onUnused}
      onNorm={onNorm}
      onClose={onClose}
    />
  )
}
