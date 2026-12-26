import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { LEAK_SECTIONS, type LeakId, type LeakNormKey, type LoadKind } from '../../../src/stats/leaks.js'
import { TALLY_UNCHOSEN } from '../../../src/stats/mode.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { GearIcon } from '../layout/Status.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { HelpTip, Switch } from '../pages/settingsParts.js'
import { openTab, SHARED_SCOPE } from '../pages/settingsStore.js'
import { stepPath } from '../pages/setupSteps.js'
import { projectLabel } from '../state.js'
import { AnswerNotice, isStale, loadedData, useStatsAnswer } from '../stats/common.js'
import { MachineSelect } from '../stats/machineOptions.js'
import { formatRange, localDay, resolvePeriod } from '../stats/period.js'
import { PeriodPicker } from '../stats/PeriodPicker.js'
import { parseView, testsShown, viewSearch, type StatsView } from '../stats/search.js'
import { Band, Card, EmptyState, PageHead } from '../ui/blocks.js'
import { Select } from '../ui/Select.js'
import { FindingModal } from './FindingModal.js'
import { findingRows, machinesText, NORM_OF, pickProject } from './findings.js'
import { LeakRow } from './LeakRow.js'
import { NormsModal } from './NormsModal.js'
import { PostponedCard } from './PostponedCard.js'
import { UnusedModal } from './UnusedModal.js'
import { leaksKey, leaksQuery, storeProject, testProjects, useStoredProject } from './useLeaks.js'
import './leaks.css'

/** "All time" without a history to start from: Tally keeps nothing older. */
const EARLIEST = '2024-01-01'

/** The Leaks page (BTN-2029): one project's findings over its norms in the period, and how to fix each. */
export function LeaksPage({ state }: { state: EvenKeelState }) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const view = parseView(params)
  const { statsLeaks, leaksInventory } = useLive()
  const today = localDay(new Date())

  const testsCommand = useCommand()
  const [pressed, setPressed] = useState<boolean | null>(null)
  useEffect(() => setPressed(null), [state.showTests.stats])
  const includeTests = testsShown(view, state.showTests.stats, pressed)
  const tests = testProjects(state)
  const shown = state.projects.filter((id) => includeTests || !tests.has(id))
  const stored = useStoredProject()
  const asked = params.get('project')
  const project = asked !== null && shown.includes(asked) ? asked : pickProject(state.projects, tests, includeTests, stored)

  const range = resolvePeriod(view.period, today, EARLIEST)
  const query = project === null ? null : leaksQuery(project, range, includeTests, view.machine)
  const key = query === null ? null : leaksKey(state, query)
  const loaded = useStatsAnswer(key, () => statsLeaks(query!))
  const leaks = loadedData(loaded)
  const inventory = loadedData(useStatsAnswer(key === null ? null : `inventory|${key}`, () => leaksInventory(query!)))

  /** The finding whose window is open; `load` — at the first server or skill of "Connected but barely used". */
  const [advice, setAdvice] = useState<{ id: LeakId; load?: LoadKind } | null>(null)
  const [norms, setNorms] = useState<{ focus?: LeakNormKey } | null>(null)
  const [inNormOpen, setInNormOpen] = useState(false)

  const go = (next: Partial<StatsView>, picked = project) => {
    const search = new URLSearchParams(viewSearch({ ...view, ...next }))
    if (picked !== null) search.set('project', picked)
    setParams(search)
  }
  const switchTests = (on: boolean) => {
    setPressed(on)
    go({ includeTests: undefined })
    void testsCommand.send('view/tests', { page: 'stats', on }).then((sent) => sent || setPressed(null))
  }
  const pick = (id: string) => {
    storeProject(id)
    go({}, id)
  }
  const machineNames = state.machineNames ?? {}

  const filters = (
    <div className="leaks-page__filters">
      <label className="leaks-page__filter">
        {t.stats.includeTests}
        <Switch checked={includeTests} onChange={switchTests} label={t.stats.includeTests} />
      </label>
      {project !== null && (
        <label className="leaks-page__filter">
          {t.leaks.project}
          <Select className="leaks-page__project" value={project} options={shown.map((id) => ({ value: id, label: projectLabel(state, id) }))} onChange={pick} />
        </label>
      )}
      <MachineSelect className="leaks-page__filter" state={state} inPeriod={leaks?.machines} value={view.machine} onChange={(machine) => go({ machine })} />
      {project !== null && (
        <button type="button" className="button leaks-page__norms" aria-label={t.leaks.norms} title={t.leaks.norms} onClick={() => setNorms({})}>
          <GearIcon />
        </button>
      )}
    </div>
  )

  const answer = loaded !== null && 'answer' in loaded ? loaded.answer : null
  // Stats off for any reason are one line and its button: the stats tab of Settings says what is missing.
  const off = answer?.state === 'off' ? answer.reason : null
  const turnOn = () => {
    if (off === TALLY_UNCHOSEN) return navigate(stepPath('stats'))
    openTab(SHARED_SCOPE, 'stats')
    return navigate('/settings')
  }

  const rows = findingRows(leaks, inventory, machineNames)
  const fine = rows.filter((row) => !row.over)
  const adviceRow = rows.find((row) => row.id === advice?.id)
  const openNorm = (id: LeakId) => {
    setAdvice(null)
    setNorms({ focus: NORM_OF[id] })
  }

  return (
    <div className="page leaks-page">
      <PageHead title={t.leaks.title} help={<HelpTip text={t.leaks.help} />}>
        <PeriodPicker choice={view.period} range={range} today={today} firstDay={null} heat={new Map()} onChange={(period) => go({ period })} />
        {filters}
      </PageHead>
      <p className="leaks-page__lead">{t.leaks.lead}</p>

      {project === null ? (
        <EmptyState
          action={
            <Link className="button button--primary" to="/projects/add">
              {t.leaks.addProject}
            </Link>
          }
        >
          {t.leaks.noProjects}
        </EmptyState>
      ) : (
        <>
          {off !== null && (
            <Band
              tone="note"
              action={
                <button type="button" className="button button--primary" onClick={() => void turnOn()}>
                  {t.leaks.offButton}
                </button>
              }
            >
              {t.leaks.off}
            </Band>
          )}
          {off === null && leaks === null ? (
            <AnswerNotice loaded={loaded} shape="lines" />
          ) : (
            rows.length > 0 && (
              <div className="leaks-page__body" aria-busy={isStale(loaded, key)}>
                {inventory !== null && inventory.missing.length > 0 && <Band tone="note">{t.leaks.missing(machinesText(inventory.missing, machineNames))}</Band>}
                {LEAK_SECTIONS.map((section) => {
                  const over = rows.filter((row) => row.over && section.leaks.includes(row.id))
                  return (
                    over.length > 0 && (
                      <Card key={section.id} className="leaks-page__section" title={t.leaks.sections[section.id]}>
                        {over.map((row) => (
                          <LeakRow key={row.id} row={row} project={project} section={t.leaks.sections[section.id]} onFix={() => setAdvice({ id: row.id })} />
                        ))}
                      </Card>
                    )
                  )
                })}
                {fine.length === rows.length && (
                  <Card className="leaks-page__section">
                    <p className="leaks-page__clear">{t.leaks.allClear}</p>
                  </Card>
                )}
                {leaks !== null && <PostponedCard postponed={leaks.unused.postponed} />}
                {fine.length > 0 && (
                  <Card className="leaks-page__section">
                    <div className="leaks-row leaks-row--summary">
                      <div className="leaks-row__figure">
                        <span className="leaks-row__value leaks-row__value--fine">{fine.length}</span>
                        <span className="leaks-row__caption">{t.leaks.inNormCaption(fine.length)}</span>
                      </div>
                      <div className="leaks-row__text">
                        <span className="leaks-row__title">{t.leaks.inNorm}</span>
                        <span className="leaks-row__line">{fine.map((row) => t.leaks[row.id].title).join(', ')}</span>
                      </div>
                      <button type="button" className="button leaks-row__fix" aria-expanded={inNormOpen} onClick={() => setInNormOpen(!inNormOpen)}>
                        {inNormOpen ? t.leaks.hide : t.leaks.show}
                      </button>
                    </div>
                    {inNormOpen && fine.map((row) => <LeakRow key={row.id} row={row} project={project} />)}
                  </Card>
                )}
              </div>
            )
          )}
        </>
      )}

      {adviceRow?.id === 'unused' && leaks !== null && project !== null && (
        <UnusedModal
          finding={adviceRow}
          leaks={leaks}
          inventory={inventory}
          project={project}
          label={projectLabel(state, project)}
          period={formatRange(range)}
          trim={state.trimTools}
          load={advice?.load}
          onNorm={() => openNorm(adviceRow.id)}
          onClose={() => setAdvice(null)}
        />
      )}
      {adviceRow !== undefined && adviceRow.id !== 'unused' && project !== null && query !== null && (
        <FindingModal
          key={adviceRow.id}
          query={query}
          row={adviceRow}
          leaks={leaks}
          inventory={inventory}
          project={projectLabel(state, project)}
          projectId={project}
          period={formatRange(range)}
          names={machineNames}
          onUnused={(load) => setAdvice({ id: 'unused', load })}
          onNorm={() => openNorm(adviceRow.id)}
          onClose={() => setAdvice(null)}
        />
      )}
      {norms !== null && project !== null && <NormsModal project={project} focus={norms.focus} onClose={() => setNorms(null)} />}
    </div>
  )
}
