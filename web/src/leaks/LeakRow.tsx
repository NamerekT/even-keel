import { t } from '../i18n/index.js'
import type { FindingRow, Part } from './findings.js'
import { TaskLink } from './TaskCell.js'

function PartView({ part, project }: { part: Part; project: string }) {
  if (typeof part === 'string') return <>{part}</>
  if ('code' in part) return <code className="leaks-row__code">{part.code}</code>
  if ('task' in part) return <TaskLink task={part.task} project={project} className="leaks-row__task" />
  return (
    <span className="leaks-row__accent" title={part.tip}>
      {part.accent}
    </span>
  )
}

/**
 * One finding: its figure and caption, its name and what stands behind it, and "How to fix" while it is over the norm.
 * `section` — the title of the card it stands in: a name that repeats it is left out. `project` — the project's id.
 */
export function LeakRow({ row, project, section, onFix }: { row: FindingRow; project: string; section?: string; onFix?: () => void }) {
  const tone = row.noData ? 'none' : row.over ? 'over' : 'fine'
  const title = t.leaks[row.id].title
  return (
    <div className="leaks-row">
      <div className="leaks-row__figure">
        <span className={`leaks-row__value leaks-row__value--${tone}`} title={row.tip}>
          {row.noData ? '—' : row.value}
        </span>
        <span className="leaks-row__caption">{row.noData ? t.leaks.noData : row.caption}</span>
      </div>
      <div className="leaks-row__text">
        {title !== section && <span className="leaks-row__title">{title}</span>}
        <span className="leaks-row__line">
          {row.line.map((part, index) => (
            <PartView key={index} part={part} project={project} />
          ))}
        </span>
      </div>
      {onFix !== undefined && (
        <button type="button" className="button leaks-row__fix" onClick={onFix}>
          {t.leaks.fix}
        </button>
      )}
    </div>
  )
}
