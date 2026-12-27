import { Link, Navigate } from 'react-router'
import type { EvenKeelState } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useMachineFilter } from '../layout/MachineFilter.js'
import { useNarrow } from '../layout/useNarrow.js'
import { machineProjects } from '../machineView.js'
import { RailPage } from '../rail/Rail.js'
import { ownProjects } from '../state.js'
import { PlusIcon } from '../ui/icons.js'
import { stillMotion } from '../ui/landing.js'
import { Tipped } from '../ui/Tipped.js'
import { useDemoStart } from './Demo.js'
import { memeSet } from './memeSet.js'
import { Sea } from './Sea.js'
import { ADD_PROJECT, unfinishedStep } from './SetupAsk.js'
import { stepPath } from './setupSteps.js'
import { useMonthCosts } from './StatsStrip.js'

/** The screen with no project picked: the boat at sea with its lines; a phone, which has no rail, has the list here. */
export function Home({ state }: { state: EvenKeelState }) {
  const narrow = useNarrow()
  // The stats alone are asked about once there are projects of the person's own: until then nothing is collected
  // (BTN-247), and the demo is none of them.
  if (state.tally === null && state.configError === null && ownProjects(state).length > 0) return <Navigate to={stepPath('stats')} replace />
  if (narrow && state.projects.length > 0) {
    return (
      <section className="page">
        <RailPage />
      </section>
    )
  }
  return <Harbor state={state} />
}

function Harbor({ state }: { state: EvenKeelState }) {
  const monthCost = useMonthCosts()
  const machines = useMachineFilter()
  const picked = machines.selected
  // A machine's view tells of the projects of its pool (BTN-1279).
  const projects = picked === null ? state.projects : machineProjects(machines.cards, state.projects, picked.id)
  const isTest = (id: string) => state.config.projects[id]?.testProject === true
  const told = projects.filter((id) => !isTest(id) || id === state.demo?.project || state.showTests.home)
  const read = () => memeSet(state, told, (id) => monthCost(state.projectKeys[id] ?? id))
  // With reduced motion a line stays until it is pressed, so it has to go when it stops being true.
  const cue = stillMotion() ? read().projects.map((each) => each.moments.join()).join(' ') : undefined
  // A config that does not parse has its projects unknown, not none: the banner speaks, nothing is offered.
  const none = state.configError === null && state.projects.length === 0
  return (
    <Sea read={read} cue={cue}>
      {none && <FirstProject state={state} />}
    </Sea>
  )
}

/** With no project at all: one's own or the demo (BTN-776); while the setup is not done, the first goes to the step it stopped at. */
function FirstProject({ state }: { state: EvenKeelState }) {
  const { start, sending, failure } = useDemoStart(state)
  const step = unfinishedStep(state)
  return (
    <>
      <Link to={step === null ? ADD_PROJECT : stepPath(step)} className="button button--primary">
        <PlusIcon />
        {t.home.addFirst}
      </Link>
      <Tipped tip={t.demo.watchDesc} inline>
        <button type="button" className="button" disabled={sending} onClick={() => void start(false)}>
          {t.demo.watch}
        </button>
      </Tipped>
      {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
    </>
  )
}
