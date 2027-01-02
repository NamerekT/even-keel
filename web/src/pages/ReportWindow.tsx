import { useState } from 'react'
import { Link } from 'react-router'
import { projectOfReport, type Report, type ReportSettings } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { reportTexts } from '../i18n/report-texts.js'
import { projectLabel, projectPath } from '../state.js'
import { formatDuration } from '../stats/format.js'
import { Band, Card, EmptyState, Tile, TileGrid } from '../ui/blocks.js'
import { Loading } from '../ui/Loader.js'
import { BACKLOG_HASH } from './BacklogPanel.js'
import { DoneBlock, LimitsBlock, LinesBlock, RedBlock, WaitsBlock } from './ReportBlocks.js'
import { CostBlock } from './ReportCost.js'
import type { ReportAddress } from './reportAddress.js'
import { ReportDialog } from './ReportDialog.js'
import { ReadFailure } from './ReadFailure.js'
import { useReportRead } from './useReportRead.js'

interface Props {
  state: EvenKeelState
  address: ReportAddress
  settingsOf: (project: string) => ReportSettings
  /** Opens a task's card over the report. */
  onTask: (task: string) => void
}

/** The reports the address names, one at a time: several projects' reports of one moment are tabs. */
export function ReportWindow({ state, address, settingsOf, onTask }: Props) {
  const text = reportTexts()
  const [picked, setPicked] = useState<string | null>(null)
  const id = address.reports.find((each) => each === picked) ?? address.reports[0]!
  const project = projectOfReport(id)
  const { data: report, error, retry } = useReportRead<Report>('reports/get', { project, report: id })
  const several = address.reports.length > 1
  const step = (by: number) => {
    const next = address.reports[(address.reports.indexOf(id) + by + address.reports.length) % address.reports.length]!
    setPicked(next)
    document.getElementById(tabId(next))?.focus()
  }
  return (
    <ReportDialog
      title={report === null ? text.title : several ? text.label(report) : text.reportOf(projectLabel(state, project), text.label(report))}
      strip={
        several && (
          <div
            className="report-tabs"
            role="tablist"
            aria-label={text.projects}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
              event.preventDefault()
              step(event.key === 'ArrowRight' ? 1 : -1)
            }}
          >
            {address.reports.map((each) => (
              <button key={each} id={tabId(each)} type="button" role="tab" className="report-tab" aria-selected={each === id} tabIndex={each === id ? 0 : -1} onClick={() => setPicked(each)}>
                {projectLabel(state, projectOfReport(each))}
              </button>
            ))}
          </div>
        )
      }
      foot={
        <>
          <button type="button" className="button" onClick={() => address.showSettings(project)}>
            {text.what}
          </button>
          <span className="add-package__spacer" />
          <button type="button" className="button" onClick={() => address.showAll(project)}>
            {text.all}
          </button>
        </>
      }
      onClose={address.close}
    >
      {error !== null && <ReadFailure error={error} onRetry={retry} />}
      <Loading key={id} busy={report === null && error === null} label={text.readingOne} fit="fill">
        {report !== null && <Blocks state={state} report={report} settings={settingsOf(project)} onTask={onTask} />}
      </Loading>
    </ReportDialog>
  )
}

const tabId = (report: string) => `report-tab-${report}`

function Blocks({ state, report, settings: { blocks }, onTask }: { state: EvenKeelState; report: Report; settings: ReportSettings; onTask: (task: string) => void }) {
  const text = reportTexts()
  const { done, waits, workedMs, ranOut, accounts, missing } = report.data
  const machines = missing.flatMap((gap) => (gap.kind === 'machine' ? [gap.name] : []))
  return (
    <>
      <TileGrid className="report-tiles">
        <Tile label={text.tiles.done} value={text.count(done.length)} />
        <Tile
          label={text.tiles.waits}
          value={waits === null ? '—' : <span className={waits.length > 0 ? 'report-waits' : undefined}>{text.count(waits.length)}</span>}
          note={waits === null ? text.tiles.waitsUnknown : undefined}
        />
        <Tile label={text.tiles.worked} value={formatDuration(Math.round(workedMs / 1000))} note={report.kind === 'week' ? text.tiles.week : text.tiles.since(text.moment(report.from, report.zone))} />
        <Tile label={text.tiles.ranOut} value={text.count(ranOut.times)} note={ranOut.waitedMs > 0 ? text.tiles.waited(formatDuration(Math.round(ranOut.waitedMs / 1000))) : undefined} />
      </TileGrid>
      {machines.length > 0 && <Band tone="warn">{text.missingMachine(machines)}</Band>}
      {blocks.waits && waits !== null && waits.length > 0 && <WaitsBlock state={state} project={report.project} waits={waits} onTask={onTask} />}
      {blocks.limits && accounts.length > 0 && <LimitsBlock accounts={accounts} />}
      {blocks.done &&
        (done.length > 0 ? (
          <DoneBlock done={done} lines={blocks.code} onTask={onTask} />
        ) : (
          <Card title={text.done}>
            <EmptyState
              action={
                <Link className="button" to={{ pathname: projectPath(report.project), hash: BACKLOG_HASH }}>
                  {text.backlog}
                </Link>
              }
            >
              {text.noTask}
            </EmptyState>
          </Card>
        ))}
      {blocks.code && <LinesBlock done={done} onTask={onTask} />}
      {blocks.red && <RedBlock red={report.data.red} zone={report.zone} />}
      {blocks.cost && <CostBlock cost={report.data.cost} silent={missing.some((gap) => gap.kind === 'stats')} onTask={onTask} />}
    </>
  )
}
