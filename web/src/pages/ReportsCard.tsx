import type { ReportList, ReportSettings } from '../../../src/reports/model.js'
import { nextArrival } from '../../../src/reports/schedule.js'
import type { EvenKeelState } from '../../../src/state.js'
import { say } from '../i18n/index.js'
import { reportTexts } from '../i18n/report-texts.js'
import { useSharedNow } from '../layout/useNow.js'
import { useCommand } from '../live/useCommand.js'
import { Band, Card, EmptyState } from '../ui/blocks.js'
import { Glide } from '../ui/Glide.js'
import { SlidersIcon } from '../ui/icons.js'
import { Loading } from '../ui/Loader.js'
import { Tipped } from '../ui/Tipped.js'
import type { ReportAddress } from './reportAddress.js'
import { reportSettings, withSchedule } from './reportLook.js'
import { ReportRows } from './ReportRows.js'
import { ReadFailure } from './ReadFailure.js'
import { HelpTip } from './settingsParts.js'
import { browserZone } from './TimeField.js'
import { useReportRead } from './useReportRead.js'

/** For the page's whole life, so a project opened again shows its reports at once. */
const REPORTS_MEMORY = new Map<string, ReportList>()

/**
 * The project's last reports under its stats strip (BTN-2430), read apart from it: neither waits for the other. The card
 * never gets lower while it reads (BTN-2474): what is known without the read stands first, and the rest grows under it.
 */
export function ReportsCard({ state, project, address }: { state: EvenKeelState; project: string; address: ReportAddress }) {
  const text = reportTexts()
  const { data, error, retry } = useReportRead<ReportList>('reports/list', { project }, REPORTS_MEMORY)
  const { send, sending, failure } = useCommand()
  const settings = reportSettings(state, project)
  const turnOn = () => void send('reports/settings', { project, settings: withSchedule(settings, { on: true }, browserZone()) })
  return (
    <Card
      className="reports-card"
      title={text.title}
      beside={
        <>
          <HelpTip text={text.help} />
          <span className="tag">{text.preview}</span>
        </>
      }
      actions={
        <Tipped tip={text.settings} inline>
          <button type="button" className="icon-button" aria-label={text.settings} onClick={() => address.showSettings(project)}>
            <SlidersIcon />
          </button>
        </Tipped>
      }
    >
      <Glide className="reports-card__body">
        {/* Reports that are off are known from the state: nothing to wait for, their line stands from the first frame. */}
        <Loading busy={settings.on && data === null && error === null} label={text.reading} fit="line">
          {!settings.on && (
            <EmptyState
              action={
                <button type="button" className="button button--primary" aria-busy={sending || undefined} disabled={sending} onClick={turnOn}>
                  {text.turnOn}
                </button>
              }
            >
              {text.off}
            </EmptyState>
          )}
          {failure !== null && <Band tone="error">{say(failure)}</Band>}
          {error !== null && <ReadFailure error={error} onRetry={retry} />}
          {data !== null && data.rows.length > 0 && <ReportRows rows={data.rows} onOpen={address.open} />}
          {data !== null && data.total > data.rows.length && (
            <button type="button" className="button reports-card__all" onClick={() => address.showAll(project)}>
              {text.showAll}
              <span className="count-badge">{text.count(data.total)}</span>
            </button>
          )}
          {data !== null && settings.on && data.total === 0 && <FirstReport settings={settings} onSettings={() => address.showSettings(project)} />}
        </Loading>
      </Glide>
    </Card>
  )
}

/** When the first report comes, or that none will. */
function FirstReport({ settings, onSettings }: { settings: ReportSettings; onSettings: () => void }) {
  const text = reportTexts()
  const now = useSharedNow().getTime()
  const at = nextArrival(settings, now)
  if (at === null || settings.zone === null) {
    return (
      <EmptyState
        action={
          <button type="button" className="button" onClick={onSettings}>
            {text.settings}
          </button>
        }
      >
        {text.nothingOn}
      </EmptyState>
    )
  }
  const { date, time, back } = arrivalWords(at, now, settings.zone)
  return <EmptyState>{text.firstAt(back, date, time)}</EmptyState>
}

function arrivalWords(at: number, now: number, zone: string): { date: string; time: string; back: 0 | 1 | null } {
  const text = reportTexts()
  const dayOf = (moment: number) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(moment)
  const day = dayOf(at)
  return {
    date: text.date(at, zone),
    time: new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(at),
    back: day === dayOf(now) ? 0 : day === dayOf(now + 24 * 60 * 60_000) ? 1 : null,
  }
}
