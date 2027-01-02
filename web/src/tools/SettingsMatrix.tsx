import { Fold } from '../ui/Fold.js'
import type { CSSProperties, ReactNode } from 'react'
import type { SettingKind, SettingRow, ToolScope, ToolsView } from '../../../src/tools/model.js'
import { t } from '../i18n/index.js'
import { useProjectLabel } from '../ui/ProjectLabel.js'
import { factsLine, useDataTable, type DataColumn } from '../ui/DataTable.js'
import { HIDDEN, filterRows, localDeny, scopeMarks, settingMatrix, tone, usedScopes, type MatrixRow, type Tone } from './matrix.js'

type Section = 'claude' | 'plugin' | 'skill' | 'permission' | 'codex'

const SECTIONS: [Section, SettingKind[]][] = [
  ['claude', ['sync', 'mode']],
  ['plugin', ['plugin']],
  ['skill', ['skill']],
  ['permission', ['permission']],
  ['codex', ['codex']],
]

export function SettingsMatrix({ views, query, onlyDiff }: { views: ToolsView[]; query: string; onlyDiff: boolean }) {
  // Of every section: a project's column is then as wide in each table.
  const every = settingMatrix(views, SECTIONS.flatMap(([, kinds]) => kinds))
  const scopes = usedScopes(every)
  const chip = Math.max(0, ...every.flatMap((row) => row.cells.map((cell) => (cell === null ? 0 : cellText(cell).length))))

  return (
    <>
      <p className="tools__muted">{t.tools.legend}</p>
      {SECTIONS.map(([section, kinds]) => {
        const all = settingMatrix(views, kinds)
        if (all.length === 0) return null
        const rows = filterRows(all, { query, onlyDiff })
        return (
          <MatrixSection key={section} title={t.tools.section[section]} note={section === 'codex' ? t.tools.codexNote : undefined} shown={rows.length} total={all.length}>
            <MatrixTable rows={rows} views={views} scopes={scopes} chip={chip} />
          </MatrixSection>
        )
      })}
    </>
  )
}

interface TableProps {
  rows: MatrixRow<SettingRow>[]
  views: ToolsView[]
  scopes: ToolScope[]
  /** The longest value of the section in characters: every row keeps that much room for its chip. */
  chip: number
}

/** A section's settings by the projects, a column each; the search is the page's filter above. */
function MatrixTable({ rows, views, scopes, chip }: TableProps) {
  const label = useProjectLabel()
  const columns: DataColumn<MatrixRow<SettingRow>>[] = [
    {
      key: 'setting',
      label: t.tools.settingName,
      name: true,
      value: (row) => row.name,
      cell: (row) => <code className="tools__setting">{row.name}</code>,
    },
    ...views.map((view, index): DataColumn<MatrixRow<SettingRow>> => ({
      key: view.project,
      label: label(view.project),
      lead: true,
      value: (row) => {
        const cell = row.cells[index]
        return cell ? cellText(cell) : null
      },
      cell: (row) => {
        const cell = row.cells[index]
        return cell ? <SettingCell row={cell} scopes={scopes} readsLocal={view.plain === true} /> : <Missing />
      },
    })),
  ]
  const { table } = useDataTable({
    rows,
    columns,
    rowKey: (row) => row.key,
    initial: { column: 'setting', down: false },
    line: columns.length > 4 ? factsLine(columns) : undefined,
  })
  return <div style={{ '--chip': chip } as CSSProperties}>{table}</div>
}

interface SectionProps {
  title: string
  /** A line under the title, for a section whose scopes mean something else than the legend says. */
  note?: string
  shown: number
  total: number
  children: ReactNode
}

function MatrixSection({ title, note, shown, total, children }: SectionProps) {
  return (
    <Fold className="tools__section" defaultOpen summaryClassName="tools__summary" summary={<>
      {title} <span className="tools__count">{t.tools.shown(shown, total)}</span>
    </>}>
      {() => (
        <>
          {note !== undefined && <p className="tools__muted">{note}</p>}
          {shown === 0 ? <p className="tools__muted">{t.tools.nothingShown}</p> : children}
        </>
      )}
    </Fold>
  )
}

export function valueText(value: string | null): string {
  if (value === null) return t.tools.notInSession
  return value === HIDDEN ? t.tools.hidden : value
}

export function Chip({ tone, title, children }: { tone: Tone; title?: string; children: ReactNode }) {
  return (
    <span className={`tools__chip tools__chip--${tone}`} title={title}>
      {children}
    </span>
  )
}

/** A deny or an ask only `settings.local.json` has names itself: "not reached" alone hides that the session runs unguarded. */
function cellText(row: SettingRow): string {
  return localDeny(row) ? t.tools.localDenied(row.values.local!) : valueText(row.session)
}

function SettingCell({ row, scopes, readsLocal }: { row: SettingRow; scopes: ToolScope[]; readsLocal: boolean }) {
  const marks = scopeMarks(row, readsLocal)
  return (
    <span className="tools__cell">
      <span className="tools__value">
        <Chip tone={tone(row.session)} title={localDeny(row) ? t.tools.localDenyTip : undefined}>
          {cellText(row)}
        </Chip>
      </span>
      <span className="tools__scopes">
        {scopes.map((scope) => {
          const mark = marks.find((each) => each.scope === scope)
          return mark === undefined ? (
            <span key={scope} className="tools__scope" aria-hidden="true" />
          ) : (
            <span
              key={scope}
              className={`tools__scope tools__scope--${mark.effect}`}
              title={`${t.tools.scopeName[scope]}: ${valueText(mark.value)} — ${t.tools.effect[mark.effect]}`}
            >
              {t.tools.scopeShort[scope]}
            </span>
          )
        })}
      </span>
    </span>
  )
}

function Missing() {
  return (
    <span className="tools__missing" title={t.tools.missing}>
      —
    </span>
  )
}
