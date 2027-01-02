import { Link } from 'react-router'
import type { StatsChatRow } from '../../../src/stats/model.js'
import { formatMoment } from '../format.js'
import { t } from '../i18n/index.js'
import { projectPath } from '../state.js'
import { Fact } from '../ui/blocks.js'
import { useDataTable, type DataColumn, type RowKey } from '../ui/DataTable.js'
import { ChatIcon } from '../ui/icons.js'
import { pressKey } from '../ui/press.js'
import { Section, type FoldControl } from './common.js'
import { formatShare, formatUsd } from './format.js'
import { SessionsDetail } from './SessionsDetail.js'
import { WeekFact, compactsColumn, compactsTip, costColumn, costTip, limitColumn, limitOf } from './spendColumns.js'
import { compacts, limitMode, type LimitMode } from './taskColumns.js'
import './taskList.css'

const titleOf = (row: StatsChatRow) => row.title || t.stats.chats.untitled
const lastTime = (row: StatsChatRow) => formatMoment(row.lastAt, new Date())

/** The chat's icon, which opens the chat itself; only an icon where Even Keel keeps no record of it. */
function ChatLink({ row }: { row: StatsChatRow }) {
  if (row.projectId === null)
    return (
      <span className="chats__icon">
        <ChatIcon />
      </span>
    )
  return (
    <Link
      className="icon-button icon-button--dense chats__icon"
      to={`${projectPath(row.projectId)}#${row.chat}`}
      aria-label={t.stats.chats.open}
      title={t.stats.chats.open}
      // The row around it unfolds at a press.
      onClick={(event) => event.stopPropagation()}
    >
      <ChatIcon />
    </Link>
  )
}

function dataColumns(rows: StatsChatRow[], mode: LimitMode | null): DataColumn<StatsChatRow>[] {
  const [chat, chatTip] = t.stats.chats.chat
  const [lastAt, lastAtTip] = t.stats.chats.lastAt
  const name: DataColumn<StatsChatRow> = {
    key: 'chat',
    label: chat,
    tip: chatTip,
    name: true,
    value: titleOf,
    cell: (row) => (
      <span className="chats__chat">
        <ChatLink row={row} />
        <span className="data-table__clamp" title={titleOf(row)}>
          {titleOf(row)}
        </span>
      </span>
    ),
  }
  const project: DataColumn<StatsChatRow> = {
    key: 'project',
    label: t.stats.tasks.columns.project![0],
    value: (row) => row.project,
    cell: (row) => row.project,
    cellClass: () => 'tasks__project',
  }
  const sessions: DataColumn<StatsChatRow> = {
    key: 'sessions',
    label: t.stats.tasks.columns.sessions![0],
    numeric: true,
    value: (row) => row.sessions,
    cell: (row) => String(row.sessions),
  }
  const last: DataColumn<StatsChatRow> = {
    key: 'lastAt',
    label: lastAt,
    tip: lastAtTip,
    numeric: true,
    value: (row) => Date.parse(row.lastAt),
    cell: lastTime,
  }
  return [
    name,
    ...(new Set(rows.map((row) => row.project)).size > 1 ? [project] : []),
    costColumn<StatsChatRow>(),
    ...(mode === null ? [] : [limitColumn<StatsChatRow>(mode)]),
    sessions,
    ...(rows.some((row) => compacts(row) > 0) ? [compactsColumn<StatsChatRow>(t.stats.chats.compactsTip)] : []),
    last,
  ]
}

/** The project chats of the period (BTN-2791), a row each: their sessions have no task, so none of this is in "Tasks". */
export function ChatTable({ chats, fold }: { chats: StatsChatRow[]; fold: FoldControl }) {
  const mode = limitMode(chats)
  const columns = dataColumns(chats, mode)
  const several = columns.some((column) => column.key === 'project')
  const { search, table } = useDataTable({
    rows: chats,
    columns,
    rowKey: (row) => row.chat,
    initial: { column: 'cost', down: true },
    searchText: (row) => `${titleOf(row)} ${row.project}`,
    detail: (row, narrow) => (
      <SessionsDetail
        id={row.chat}
        costNotes={narrow ? costTip(row) : null}
        facts={narrow ? <ChatFacts row={row} mode={mode} /> : null}
        empty={t.stats.chats.noSessions}
      />
    ),
    line: (row, key) => <ChatLine row={row} mode={mode} project={several} at={key} />,
    id: 'stats-chat',
  })

  return (
    <Section
      title={t.stats.chats.title}
      fold={fold}
      aside={
        <>
          <span className="stats-section__count">{chats.length}</span>
          {fold.open && search}
        </>
      }
    >
      {chats.length === 0 ? <p className="placeholder">{t.stats.chats.empty}</p> : table}
    </Section>
  )
}

/** A chat on a narrow screen: its name over the project, limit and cost; the other columns are in its expanded part. */
function ChatLine({ row, mode, project, at }: { row: StatsChatRow; mode: LimitMode | null; project: boolean; at: RowKey }) {
  const limit = mode === null ? null : limitOf(row, mode)
  return (
    <>
      <span className="chats__chat">
        <ChatLink row={row} />
        <button {...pressKey} type="button" className="task-list__key" aria-expanded={at.open} aria-controls={at.id} aria-label={titleOf(row)} onClick={at.toggle}>
          <span className="data-table__clamp">{titleOf(row)}</span>
        </button>
      </span>
      <span className="task-list__line">
        {project && <span className="tasks__project">{row.project}</span>}
        {limit !== null && <span className="task-list__figure">{formatShare(limit)}</span>}
        <span className="tasks__cost task-list__cost">{formatUsd(row.cost)}</span>
      </span>
    </>
  )
}

function ChatFacts({ row, mode }: { row: StatsChatRow; mode: LimitMode | null }) {
  return (
    <>
      <Fact label={t.stats.tasks.columns.sessions![0]}>
        <dd>{row.sessions}</dd>
      </Fact>
      {compacts(row) > 0 && (
        <Fact label={t.stats.tasks.columns.compacts![0]}>
          <dd title={compactsTip(row)}>{compacts(row)}</dd>
        </Fact>
      )}
      <Fact label={t.stats.chats.lastAt[0]}>
        <dd>{lastTime(row)}</dd>
      </Fact>
      <WeekFact row={row} mode={mode} />
    </>
  )
}
