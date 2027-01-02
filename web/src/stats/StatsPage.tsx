import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import type { PeriodQuery, StatsFilter, StatsScope } from '../../../src/stats/model.js'
import type { RulesQuery } from '../../../src/stats/rules.js'
import type { EvenKeelState } from '../../../src/state.js'
import { folderAccount, folderLabel, tallyPlace } from '../accountName.js'
import { formatMoment } from '../format.js'
import { ChatTable } from './ChatTable.js'
import { formatUsd } from './format.js'
import { t } from '../i18n/index.js'
import { Basement } from '../layout/Basement.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { keySlots } from '../state.js'
import { AnswerNotice, Segmented, isStale, loadedData, useStatsAnswer, type FoldControl } from './common.js'
import { useFolds, type Fold } from './folds.js'
import { chartData, dayCosts, firstDay, projectColors, projectTotals, type Metric } from './history.js'
import { MachineSelect } from './machineOptions.js'
import { markPlaces, pickMark } from './marks.js'
import { autoStep, dayCount, localDay, resolvePeriod, type DayRange, type PeriodChoice } from './period.js'
import { PeriodPicker } from './PeriodPicker.js'
import { PageHead } from '../ui/blocks.js'
import { ProjectList } from '../ui/ProjectList.js'
import { Select, type SelectOption } from '../ui/Select.js'
import { Switch } from '../pages/settingsParts.js'
import { RulesSection } from './RulesSection.js'
import { EstimateSection } from './EstimateSection.js'
import { parseView, testsShown, viewSearch, type StatsView } from './search.js'
import { SpendChart } from './SpendChart.js'
import { StepsSection } from './StepsSection.js'
import { StuckSection } from './StuckSection.js'
import { Checkpoints, Limits, Sources, Tiles } from './Summary.js'
import { TaskTable } from './TaskTable.js'
import { zoomInto, zoomedFrom, type Zoom } from './zoom.js'
import './stats.css'

const SCOPES: StatsScope[] = ['all', 'chain']

/** An account of a machine elsewhere has its machine's name as a tag beside it. */
function accountOption(state: EvenKeelState, account: string): SelectOption {
  const place = tallyPlace(state, account)
  if (place === undefined) return { value: account, label: folderLabel(state.account, account) }
  return { value: account, label: folderAccount(state, place).name, aside: <span className="tag">{state.machineNames![place.machine]}</span> }
}

export function StatsPage({ state }: { state: EvenKeelState }) {
  const [params, setParams] = useSearchParams()
  const view = parseView(params)
  const { statsHistory, statsPeriod, statsSteps, statsCheckpoints, statsRules } = useLive()
  const [metric, setMetric] = useState<Metric>('cost')
  const [zooms, setZooms] = useState<Zoom[]>([])
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, [])
  const today = localDay(new Date())
  const slots = keySlots(state)
  const slotsKey = JSON.stringify(slots)

  const tests = state.projects.filter(id => state.config.projects[id]?.testProject).map(id => state.projectKeys[id]!)
  // The switch is kept in the database (BTN-1364); the press holds until the service sends the stored value back.
  const testsCommand = useCommand()
  const [pressed, setPressed] = useState<boolean | null>(null)
  useEffect(() => setPressed(null), [state.showTests.stats])
  const includeTests = testsShown(view, state.showTests.stats, pressed)
  const switchTests = (on: boolean) => {
    setPressed(on)
    setView({ includeTests: undefined })
    void testsCommand.send('view/tests', { page: 'stats', on }).then((sent) => sent || setPressed(null))
  }
  const filter: StatsFilter = {
    scope: view.scope, account: view.account, tz, ...(includeTests ? { includeTests: true } : {}), ...(view.machine === undefined ? {} : { machine: view.machine }),
  }
  const visibilityKey = JSON.stringify(tests)
  const historyKey = JSON.stringify(filter) + visibilityKey
  const historyLoaded = useStatsAnswer(historyKey, () => statsHistory(filter))
  const history = loadedData(historyLoaded)
  const range = resolvePeriod(view.period, today, history === null ? null : firstDay(history))
  const waitsHistory = 'preset' in view.period && view.period.preset === 'all' && history === null
  const query: PeriodQuery = { ...filter, ...range, projects: view.projects }
  const periodKey = waitsHistory ? null : JSON.stringify(query) + visibilityKey
  const periodLoaded = useStatsAnswer(periodKey, () => statsPeriod(query))
  // "All time" starts on the history's first day: without the history, a period read before is no answer to it.
  const period = waitsHistory ? null : loadedData(periodLoaded)
  // The top of the page has the database to itself; the sections below are read after it (BTN-2432).
  const topRead = historyLoaded !== null && periodLoaded !== null
  const stepsLoaded = useStatsAnswer(topRead && !isStale(periodLoaded, periodKey) ? periodKey : null, () => statsSteps(query))
  const checkpoints = loadedData(useStatsAnswer(topRead ? 'checkpoints' : null, statsCheckpoints))
  const step = view.step ?? autoStep(range)
  const [picked, setPicked] = useState<string[]>([])
  const rulesQuery: RulesQuery = { ...filter, projects: view.projects, kinds: view.kinds, purposes: view.purposes, places: view.places }
  const rulesKey = JSON.stringify(rulesQuery) + visibilityKey
  const rulesLoaded = useStatsAnswer(topRead ? rulesKey : null, () => statsRules(rulesQuery))
  const folds = useFolds()
  const fold = (id: Fold): FoldControl => ({ open: folds.open.includes(id), onToggle: (on) => folds.setFold(id, on) })
  const rules = loadedData(rulesLoaded)
  const marks = useMemo(
    () =>
      (rules?.marks ?? [])
        .filter((mark) => {
          const day = localDay(new Date(mark.toAt))
          return day >= range.from && day <= range.to
        })
        .sort((a, b) => Date.parse(b.toAt) - Date.parse(a.toAt)),
    [rules, range.from, range.to],
  )
  const places = useMemo(() => markPlaces(marks, range, step), [marks, step])
  const pick = (key: string, extend: boolean) => {
    setPicked(pickMark(picked, key, extend))
    folds.setFold('rules', true)
  }

  const derived = useMemo(() => {
    if (history === null) return null
    const colors = projectColors(history, slots)
    return {
      colors,
      totals: projectTotals(history, range),
      heat: dayCosts(history, view.projects),
      chart: chartData(history, range, step, metric, view.projects, colors),
    }
  }, [history, range.from, range.to, step, metric, view.projects?.join(','), slotsKey])
  const colors = derived?.colors ?? new Map(Object.entries(slots))
  // Without the history the list has the names the period and the address know, and no amounts: the period holds the
  // spend of its tasks and chats alone, not all of a project's.
  const named = period === null ? [] : [...new Set([...period.tasks, ...(period.chats ?? [])].map((each) => each.project).concat(view.projects ?? []))].sort()

  const setView = (next: Partial<StatsView>) => setParams(viewSearch({ ...view, ...next }))
  const choose = (period: PeriodChoice) => {
    setZooms([])
    setView({ period })
  }
  const zoom = (next: DayRange) => {
    if (next.from === range.from && next.to === range.to) return
    setZooms(zoomInto(zooms, view.period, next))
    setView({ period: next, step: null })
  }
  const outer = zoomedFrom(zooms, view.period)
  const zoomOut = () => {
    if (outer !== null) setView({ period: outer, step: null })
  }
  const shorter = periodKey === null || dayCount(range) > 7 ? () => choose({ preset: '7d' }) : undefined
  // With neither read there is one notice, and it is the period's: a shorter period gets the page back.
  const unread = historyLoaded === null ? null : periodKey === null ? historyLoaded : periodLoaded

  return (
    <div className="page stats-page">
      <PageHead title={t.stats.title}>
        <PeriodPicker
          choice={view.period}
          range={range}
          today={today}
          firstDay={history === null ? null : firstDay(history)}
          heat={derived?.heat ?? new Map()}
          onChange={choose}
          unbounded={waitsHistory}
        />
        <div className="stats-page__filters">
          <label className="stats-page__filter">
            {t.stats.includeTests}
            <Switch checked={includeTests} onChange={switchTests} label={t.stats.includeTests} />
          </label>
          <span className="stats-page__filter">
            {t.stats.sessions}
            <Segmented
              label={t.stats.sessions}
              options={SCOPES.map((scope) => [scope, t.stats.scopes[scope]])}
              value={view.scope}
              onChange={(scope) => setView({ scope })}
            />
          </span>
          <label className="stats-page__filter">
            {t.stats.account}
            <Select
              value={view.account ?? ''}
              options={[
                { value: '', label: t.stats.all },
                ...[...new Set([...(history?.accounts ?? period?.windows.map((each) => each.account) ?? []), ...(view.account === null ? [] : [view.account])])].map((account) => accountOption(state, account)),
              ]}
              onChange={(account) => setView({ account: account || null })}
            />
          </label>
          <MachineSelect className="stats-page__filter" state={state} inPeriod={period?.machines} value={view.machine} onChange={(machine) => setView({ machine })} />
        </div>
      </PageHead>

      {history === null && period === null ? (
        <AnswerNotice loaded={unread} shape="page" onShorter={shorter} />
      ) : (
        <div className="stats-page__body" aria-busy={history !== null && isStale(historyLoaded, historyKey)}>
          <ProjectList
            items={derived === null ? named.map((project) => ({ project })) : derived.totals.map(({ project, cost }) => ({ project, amount: cost, label: formatUsd(cost) }))}
            colors={colors}
            empty={derived === null ? t.stats.projects.unread : t.stats.projects.empty}
            selected={view.projects}
            onChange={(projects) => setView({ projects })}
          />
          <div className="stats-page__main" aria-busy={isStale(periodLoaded, periodKey)}>
            <div className="stats-page__group">
            {period === null ? <AnswerNotice loaded={periodLoaded} shape="tiles" onShorter={shorter} /> : <Tiles period={period} />}
            {history === null || derived === null ? (
              <AnswerNotice loaded={historyLoaded} />
            ) : (
              <SpendChart
                data={derived.chart}
                range={range}
                step={step}
                metric={metric}
                onStep={(next) => setView({ step: next === autoStep(range) ? null : next })}
                onMetric={setMetric}
                onZoom={zoom}
                zoomedFrom={outer === null ? null : resolvePeriod(outer, today, firstDay(history))}
                onZoomOut={zoomOut}
                marks={places}
                picked={picked}
                onPick={pick}
              />
            )}
            {period !== null && <><Sources period={period} /><Limits period={period} fold={fold('limits')} /></>}
            </div>
            <RulesSection
              fold={fold('rules')}
              busy={isStale(rulesLoaded, rulesKey)}
              loaded={rulesLoaded}
              marks={marks}
              kinds={view.kinds}
              purposes={view.purposes}
              places={view.places}
              onFilter={setView}
              picked={picked}
              onPick={pick}
              base={{ ...filter, projects: view.projects }}
              range={range}
              models={{ beforeModels: view.beforeModels, afterModels: view.afterModels }}
              onModels={setView}
              modelOptions={period?.models.map(each => each.key) ?? []}
              colors={colors}
              trackerUrls={state.trackerUrls}
            />
            {period !== null && (
              <>
                <div className="stats-page__group">
                <EstimateSection fold={fold('estimate')} tasks={period.tasks} />
                {checkpoints !== null && <Checkpoints fold={fold('checkpoints')} thresholds={checkpoints.filter(each => includeTests || !tests.includes(each.project))} projects={view.projects} />}
                </div>
                <div className="stats-page__group">
                <TaskTable fold={fold('tasks')} tasks={period.tasks} trackerUrls={state.trackerUrls} />
                <ChatTable fold={fold('chats')} chats={period.chats ?? []} />
                <StuckSection fold={fold('stuck')} weeks={period.weeks} stuck={period.stuck} trackerUrls={state.trackerUrls} />
                <StepsSection fold={fold('steps')} loaded={stepsLoaded} busy={isStale(stepsLoaded, periodKey)} />
                </div>
                <p className="stats-page__foot">{t.stats.read(formatMoment(period.at, new Date()))}</p>
              </>
            )}
          </div>
        </div>
      )}
      <Basement sign={t.basement.stats} ready={history !== null && period !== null && stepsLoaded !== null && rulesLoaded !== null} />
    </div>
  )
}
