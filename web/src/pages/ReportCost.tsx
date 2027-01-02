import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { ReportCost, ReportSpend } from '../../../src/reports/model.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { reportTexts } from '../i18n/report-texts.js'
import { projectPath } from '../state.js'
import { formatShare, formatUsd } from '../stats/format.js'
import { limitColumn } from '../stats/spendColumns.js'
import { limitMode } from '../stats/taskColumns.js'
import { Band, Card } from '../ui/blocks.js'
import { useDataTable, type DataColumn } from '../ui/DataTable.js'
import { ChatIcon } from '../ui/icons.js'
import { pressKey } from '../ui/press.js'
import { toneStyle } from '../ui/series.js'
import { TipFacts } from '../ui/TipFacts.js'
import { Tipped } from '../ui/Tipped.js'
import { CHAT_STEP } from './chatAddress.js'
import { openTab, SHARED_SCOPE } from './settingsStore.js'

/** The shades of the kinds of tokens, in `TokenKindCosts`' order. */
const KIND_TONES = [1, 3, 5, 6]
/** A kind under this share of the sum is not drawn. */
const SHOWN_SHARE = 0.01

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

/**
 * What the project's sessions cost in the period and what it went to (BTN-2793). `silent` — the stats did not answer
 * when the report was made; without it and without a cost they are off.
 */
export function CostBlock({ cost, silent, onTask }: { cost: ReportCost | null; silent: boolean; onTask: (task: string) => void }) {
  const text = reportTexts()
  if (cost === null) {
    return (
      <Card title={text.cost}>
        {silent ? (
          <Band tone="warn">{text.missingStats}</Band>
        ) : (
          <Band
            tone="note"
            action={
              <Link to="/settings" onClick={() => openTab(SHARED_SCOPE, 'stats')}>
                {text.costOpen}
              </Link>
            }
          >
            {text.costOff}
          </Band>
        )}
      </Card>
    )
  }
  const { usd, tokens, rows } = cost
  const took = (what: ReportSpend['what']) => sum((rows ?? []).filter((row) => row.what === what).map((row) => row.usd))
  const chats = took('chat')
  const tasks = took('task')
  return (
    <Card title={text.cost} actions={<span className="report-sum">{formatUsd(usd)}</span>}>
      <p className="report-text">
        {tokens === 0 ? text.costNothing : text.costLine(formatTokens(tokens))}
        {chats > 0 && tasks > 0 && ` ${text.costParts(formatUsd(chats), formatUsd(tasks))}`}
      </p>
      {/* A report kept before BTN-2793 has no rows: the sum is all there is of it. */}
      {rows !== undefined && rows.length > 0 && (
        <>
          <Kinds total={usd} rows={rows} />
          <Spent rows={rows} onTask={onTask} />
        </>
      )}
    </Card>
  )
}

/** The sum by the kinds of tokens: a bar and its legend. */
function Kinds({ total, rows }: { total: number; rows: readonly ReportSpend[] }) {
  const text = reportTexts()
  const kinds = KIND_TONES.map((tone, kind) => ({ kind, tone, usd: sum(rows.map((row) => row.kinds[kind]!)) })).filter(({ usd }) => usd > 0 && usd >= total * SHOWN_SHARE)
  if (kinds.length === 0) return null
  const share = (usd: number) => (usd / total) * 100
  return (
    <>
      <div className="report-kinds__bar" aria-hidden="true">
        {kinds.map(({ kind, tone, usd }) => (
          // In percent: flex gives out all the room only when the grows add up to one or more.
          <span key={kind} style={{ ...toneStyle(tone), flexGrow: share(usd) }} />
        ))}
      </div>
      <ul className="report-kinds">
        {kinds.map(({ kind, tone, usd }) => (
          <li key={kind} style={toneStyle(tone)}>
            <Tipped tip={text.tokenTips[kind]} align="start" inline focusable className="report-kinds__name">
              <span className="chart__swatch" aria-hidden="true" />
              {text.tokenKinds[kind]}
            </Tipped>
            <span className="report-kinds__sum">
              {formatUsd(usd)}
              <span className="report-quiet">{formatShare(share(usd))}</span>
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

const titleOf = (row: ReportSpend) => row.title || (row.what === 'chat' ? t.stats.chats.untitled : '')

/** A task opens its card, a chat its window where Even Keel keeps a record of it; the rest opens nothing. */
const opens = (row: ReportSpend) => row.what === 'task' || (row.what === 'chat' && row.project !== null)

/** What the money went to, a task or a chat a row. */
function Spent({ rows, onTask }: { rows: readonly ReportSpend[]; onTask: (task: string) => void }) {
  const text = reportTexts()
  const navigate = useNavigate()
  const { search } = useLocation()
  const open = (row: ReportSpend) => {
    if (row.what === 'task') return onTask(row.id)
    // As the chats panel opens a chat, over the report: the rest of the address stays.
    void navigate({ pathname: projectPath(row.project!), search, hash: row.id }, { state: CHAT_STEP })
  }
  const mode = limitMode(rows)
  const limit = mode === null ? null : limitColumn<ReportSpend>(mode)
  const mark = (row: ReportSpend) => row.open && <span className="tag">{text.notDone}</span>
  const cost = (row: ReportSpend) => (
    <Tipped tip={<SpentTip row={row} />} inline focusable>
      {formatUsd(row.usd)}
    </Tipped>
  )
  const columns: DataColumn<ReportSpend>[] = [
    {
      key: 'name',
      label: text.spentName,
      name: true,
      value: (row) => (row.what === 'task' ? row.id : titleOf(row)),
      cell: (row) => (
        <SpentName row={row} onOpen={() => open(row)}>
          {mark(row)}
        </SpentName>
      ),
    },
    ...(limit === null ? [] : [limit]),
    { key: 'cost', label: text.cost, numeric: true, value: (row) => row.usd, width: (row) => formatUsd(row.usd), cell: cost },
  ]
  const { search: find, table } = useDataTable({
    rows,
    columns,
    rowKey: (row) => `${row.what}-${row.id}`,
    initial: { column: 'cost', down: true },
    searchText: (row) => `${row.what === 'chat' ? text.chatRow : row.id} ${titleOf(row)}`,
    pinned: (row) => row.what === 'other',
    opens,
    line: (row) => (
      <span className="report-spent__line">
        <span className="report-spent__what">
          <SpentName row={row} onOpen={() => open(row)} />
          <span className="report-spent__under">
            {mark(row)}
            {limit?.cell(row)}
          </span>
        </span>
        <span className="report-spent__sum">{cost(row)}</span>
      </span>
    ),
  })
  return (
    <div className="report-spent">
      <div className="report-spent__head">
        <h3 className="report-spent__title cap-text">{text.spentTitle}</h3>
        <span className="count-badge">{text.count(rows.filter((row) => row.what !== 'other').length)}</span>
        {find}
      </div>
      {table}
    </div>
  )
}

function SpentName({ row, onOpen, children }: { row: ReportSpend; onOpen: () => void; children?: ReactNode }) {
  const text = reportTexts()
  if (row.what === 'other') return <span className="report-quiet">{text.otherRow}</span>
  const mark =
    row.what === 'task' ? (
      row.id
    ) : (
      <>
        <ChatIcon />
        {text.chatRow}
      </>
    )
  const look = row.what === 'chat' ? ' report-chat' : ''
  return (
    <span className="report-name">
      {opens(row) ? (
        <button {...pressKey} type="button" className={`report-key${look}`} onClick={onOpen}>
          {mark}
        </button>
      ) : (
        <span className={`report-quiet${look}`}>{mark}</span>
      )}
      <span className="report-title">{titleOf(row)}</span>
      {children}
    </span>
  )
}

function SpentTip({ row }: { row: ReportSpend }) {
  const text = reportTexts()
  const other = row.what === 'other'
  return (
    <TipFacts
      head={other ? text.otherRow : titleOf(row) || row.id}
      rows={[
        ...row.kinds.map((usd, kind) => (usd > 0 ? ([text.tokenKinds[kind]!, formatUsd(usd)] as const) : null)),
        [text.sessions, String(row.sessions)],
        row.all === null ? null : [text.allTime, formatUsd(row.all)],
      ]}
      notes={[other ? text.otherTip : null]}
    />
  )
}
