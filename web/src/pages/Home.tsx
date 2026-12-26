import { type ReactNode, useRef, useState } from 'react'
import { Navigate } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { localized, say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { useNarrow } from '../layout/useNarrow.js'
import { machineProjects } from '../machineView.js'
import { openQuestions, ownProjects, projectSlots, questionPath } from '../state.js'
import { EmptyState, PageHead } from '../ui/blocks.js'
import { ClonesIcon, ColumnsIcon, FlaskIcon, GridIcon, NestedIcon, RowsIcon } from '../ui/icons.js'
import { emptyTurns, type HarborMeme, harborMemes } from '../ui/memes.js'
import { Tipped } from '../ui/Tipped.js'
import { Typed, Typists } from '../ui/Typed.js'
import { type BlockLayout, GROUPINGS, type Grouping, homeBlocks, laidOut, zoneOf } from './homeGroups.js'
import { LaunchChart, localDate } from './LaunchChart.js'
import { testLaunches } from './testLaunches.js'
import { emptyKind, ProjectCard } from './ProjectCard.js'
import { DemoWelcome } from './Demo.js'
import { AddProjectLink } from './SetupAsk.js'
import { stepPath } from './setupSteps.js'
import { homeTests } from './homeTests.js'
import { useGrouping } from './useGrouping.js'
import { usePlaceGlide } from './usePlaceGlide.js'
import { HOME_VIEWS, type HomeView, useHomeView } from './useHomeView.js'
import { HomeTable } from './HomeTable.js'
import './home.css'

const PEAK_DAY = localized((language) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long' }))
const HOME_PACE = { charMs: 45, pauseMs: 3000 }

export function Home({ state }: { state: EvenKeelState }) {
  // One draw per visit; the line follows the numbers as they change.
  const [draw] = useState(Math.random)
  const memes = harborMemes({
    projects: state.projects,
    labels: state.projectLabels,
    launches: state.launches,
    questions: openQuestions(state.tasks),
    fiveHour: state.limits?.fiveHour?.usedPercentage ?? null,
  })
  const meme = memes[Math.floor(draw * memes.length)]!
  const [grouping, setGrouping] = useGrouping()
  const [view, setView] = useHomeView()
  // A machine's view shows the projects of its pool (BTN-1279).
  const machines = useMachineFilter()
  // Elsewhere the rail's Test fold is this switch.
  const narrow = useNarrow()
  const picked = machines.selected
  const projects = picked === null ? state.projects : machineProjects(machines.cards, state.projects, picked.id)
  const tests = homeTests(state, projects)
  const showTests = useCommand()
  const setShowTests = (on: boolean) => void showTests.send('view/tests', { page: 'home', on })
  const blocks = homeBlocks(grouping, tests.visible, state).map((block) => laidOut(block, (key) => zoneOf(state, key)))
  // Panels only when there is a group to set apart; a lone untitled block is the plain grid.
  const framed = blocks.some((block) => block.title !== null)
  // The punchlines go by the cards' order on the page.
  const order = blocks.flatMap((block) => block.sections.flatMap(({ cards }) => cards))
  const turns = emptyTurns(order.map((key) => emptyKind(state, key)))
  const turnOf = new Map(order.map((key, index) => [key, turns[index]!]))
  // What the user switches on the page: its renders move no card (`usePlaceGlide`).
  const glideView = [grouping, state.showTests.home, picked?.id ?? ''].join(' ')

  // A config that does not parse has its projects unknown, not none: the banner speaks, the wizard waits.
  // With no project at all the page offers the demo or one's own (BTN-776); the first run's setup is the second way.
  // The stats alone are asked about once there are projects of the person's own: until then nothing is collected
  // (BTN-247), and the demo is none of them.
  if (state.configError === null && state.projects.length === 0) return <DemoWelcome state={state} />
  if (state.tally === null && state.configError === null && ownProjects(state).length > 0) return <Navigate to={stepPath('stats')} replace />

  return (
    <section className="page">
      <PageHead
        title={t.home.title}
        className="home__head"
        actions={
          <>
            {narrow && tests.tests.length > 0 && <TestsSwitch hidden={tests.hidden} shown={state.showTests.home} onChange={setShowTests} />}
            {state.projects.length > 1 && <ViewSwitch value={view} onChange={setView} />}
            {state.projects.length > 1 && <GroupingSwitch value={grouping} onChange={setGrouping} />}
            <AddProjectLink state={state} className="button button--small">
              + {t.home.add}
            </AddProjectLink>
          </>
        }
      />
      {showTests.failure !== null && <p className="notice notice--error">{say(showTests.failure)}</p>}
      {/* The lines type the way the chains run: as many at once as `parallel` allows, in page order. */}
      <Typists count={state.chain.parallel}>
        <Typed
          key={meme.kind}
          parts={harborText(meme)}
          pace={HOME_PACE}
          className="page__meme"
          to={meme.kind === 'questions' ? questionPath(state, state.projects) : null}
        />
        {state.projects.length === 0 ? (
          <EmptyState
            action={
              <AddProjectLink state={state} className="button button--small">
                + {t.home.add}
              </AddProjectLink>
            }
          >
            {t.home.empty}
          </EmptyState>
        ) : picked !== null && projects.length === 0 ? (
          <EmptyState
            action={
              <button type="button" className="button button--small" onClick={() => machines.select(null)}>
                {t.machinePanel.view.homeAll}
              </button>
            }
          >
            {t.machinePanel.view.homeEmpty(picked.name)}
          </EmptyState>
        ) : tests.visible.length === 0 ? (
          <EmptyState
            action={
              <button type="button" className="button button--small" onClick={() => setShowTests(true)}>
                {t.home.tests.showAll}
              </button>
            }
          >
            {t.home.tests.allHidden(tests.hidden)}
          </EmptyState>
        ) : (
          view === 'table' ? (
            <HomeTable state={state} blocks={blocks} framed={framed} turnOf={turnOf} view={glideView} />
          ) : (
          <CardGroups view={glideView}>
            {blocks.map((block, index) => {
              const body = <BlockBody block={block} state={state} turnOf={turnOf} />
              if (!framed) return <div key={`all-${index}`} className="home__flat">{body}</div>
              const title = block.title ?? t.home.other
              return (
                <section key={block.title ?? `other-${index}`} className="home__group" aria-label={title}>
                  <h2 className="home__group-title">
                    {title}
                    <span className="home__group-count">{t.home.projects(block.count)}</span>
                  </h2>
                  {body}
                </section>
              )
            })}
          </CardGroups>
          )
        )}
      </Typists>
      {/* The table's rows carry the launches themselves. */}
      {view === 'cards' && <LaunchChart {...testLaunches(state.launches, projectSlots(state), state.projects.filter(id => state.config.projects[id]?.testProject || !projects.includes(id)))} />}
    </section>
  )
}

/** The cards' container on its own, since the page returns early without it: the hook lives as long as the cards. */
function CardGroups({ view, children }: { view: string; children: ReactNode }) {
  const groups = useRef<HTMLDivElement>(null)
  usePlaceGlide(groups, view)
  return (
    <div ref={groups} className="home__groups">
      {children}
    </div>
  )
}

function BlockBody({ block, state, turnOf }: { block: BlockLayout; state: EvenKeelState; turnOf: Map<string, number> }) {
  return (
    <>
      {block.sections.map(({ title, cards }, at) => (
        <div key={title ?? `all-${at}`} className="home__section">
          {title !== null && <h3 className="home__section-title">{title}</h3>}
          <div className="cards">
            {cards.map((key) => (
              <ProjectCard key={key} state={state} project={key} turn={turnOf.get(key)!} />
            ))}
          </div>
        </div>
      ))}
    </>
  )
}

/** "Test projects" (BTN-1364): pressed while they are shown; while hidden, their number stands by the flask. */
function TestsSwitch({ hidden, shown, onChange }: { hidden: number; shown: boolean; onChange: (on: boolean) => void }) {
  const tip = shown ? t.home.tests.hide : t.home.tests.show(hidden)
  return (
    <div className="segmented home__grouping" role="group" aria-label={t.home.tests.label}>
      <Tipped tip={tip} inline>
        <button
          type="button"
          className={shown ? 'segmented__item segmented__item--on' : 'segmented__item'}
          aria-label={tip}
          aria-pressed={shown}
          onClick={() => onChange(!shown)}
        >
          <FlaskIcon />
          {!shown && <span className="home__tests-count">{hidden}</span>}
        </button>
      </Tipped>
    </div>
  )
}

const VIEW_ICONS: Record<HomeView, () => ReactNode> = { cards: GridIcon, table: RowsIcon }

function ViewSwitch({ value, onChange }: { value: HomeView; onChange: (view: HomeView) => void }) {
  return (
    <div className="segmented home__grouping" role="group" aria-label={t.home.view}>
      {HOME_VIEWS.map((view) => {
        const Icon = VIEW_ICONS[view]
        return (
          <Tipped key={view} tip={t.home.views[view]} inline>
            <button
              type="button"
              className={view === value ? 'segmented__item segmented__item--on' : 'segmented__item'}
              aria-label={t.home.views[view]}
              aria-pressed={view === value}
              onClick={() => onChange(view)}
            >
              <Icon />
            </button>
          </Tipped>
        )
      })}
    </div>
  )
}

const GROUPING_ICONS: Record<Grouping, () => ReactNode> = { none: GridIcon, remote: ClonesIcon, tracker: ColumnsIcon, both: NestedIcon }

function GroupingSwitch({ value, onChange }: { value: Grouping; onChange: (grouping: Grouping) => void }) {
  return (
    <div className="segmented home__grouping" role="group" aria-label={t.home.grouping}>
      {GROUPINGS.map((grouping) => {
        const Icon = GROUPING_ICONS[grouping]
        return (
          <Tipped key={grouping} tip={t.home.groupings[grouping]} inline>
            <button
              type="button"
              className={grouping === value ? 'segmented__item segmented__item--on' : 'segmented__item'}
              aria-label={t.home.groupings[grouping]}
              aria-pressed={grouping === value}
              onClick={() => onChange(grouping)}
            >
              <Icon />
            </button>
          </Tipped>
        )
      })}
    </div>
  )
}

function harborText(meme: HarborMeme): string[] {
  const { memes } = t.home
  switch (meme.kind) {
    case 'self':
      return memes.self
    case 'peak':
      return memes.peak(PEAK_DAY().format(localDate(meme.day)), meme.count)
    case 'favorite':
      return memes.favorite(meme.label, meme.count, meme.total)
    case 'questions':
      return memes.questions(meme.count)
    case 'limit':
      return memes.limit(meme.percent)
  }
}
