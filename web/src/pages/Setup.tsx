import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import type { PassableStep } from '../../../src/setup.js'
import type { EvenKeelState, SharedForm } from '../../../src/state.js'
import { readinessOf } from '../accounts.js'
import { accountName } from '../accountName.js'
import { language, say, t } from '../i18n/index.js'
import { whilePressed } from '../live/press.js'
import { useCommand } from '../live/useCommand.js'
import { ownProjects } from '../state.js'
import { Card } from '../ui/blocks.js'
import { Glide } from '../ui/Glide.js'
import { providerName } from './settingsRun.js'
import { AgentStep } from './SetupAgent.js'
import { Cards, type Save } from './SetupChoices.js'
import { GitStep } from './SetupGit.js'
import { ADD_PROJECT, FROM_SETUP, setupFacts } from './SetupAsk.js'
import { StartStep } from './SetupStart.js'
import {
  accountShortName,
  advancedPassed,
  gitStepReady,
  gitYesToKeep,
  OPTIONAL_STEPS,
  profileShortName,
  quickAsks,
  quickGit,
  quickPassed,
  SETUP_STEPS,
  setupMode,
  setupStep,
  setupSteps,
  stepAnswered,
  stepBeside,
  stepPath,
  type SetupMode,
  type SetupStep,
} from './setupSteps.js'
import { trackerProfiles, TrackerStep } from './SetupTracker.js'
import { StatsStep } from './StatsSetup.js'
import { WizardFoot, WizardFrame, type StepSummary, type WizardStep } from './WizardFrame.js'
import { AgentIcon } from '../layout/accountParts.js'
import { TrackerIcon } from '../ui/icons.js'
import '../stats/stats.css'
import './accounts.css'
import './settings.css'
import './projectAdd.css'
import './tally.css'
import './setup.css'

/**
 * The first run's setup (BTN-310, BTN-346, BTN-1885): Start picks the language and Quick or Advanced. Quick writes its
 * defaults and walks only the steps it could not close itself; Advanced walks git, the agent and its account, a tracker
 * profile, the update check and the stats, each written at once as the shared settings; the project wizard comes next,
 * the line's last dot.
 */
export function SetupPage({ state }: { state: EvenKeelState }) {
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const { send, sending, failure } = useCommand()
  const [picked, setPicked] = useState<SetupMode | null>(null)
  // "Change" on Quick's agent row: the CLI's sign-in it took is offered on the Agent step instead (BTN-1939).
  const [agentAsked, setAgentAsked] = useState(false)
  const step = setupStep(search)
  const shared = state.config.shared
  const save: Save = (change) => send('settings', { ...shared, ...change, base: shared } as unknown as Record<string, unknown>)
  const found = setupFacts(state)
  const facts = agentAsked && found.agentPick?.adopt === true ? { ...found, agentPick: null } : found
  // The CLI sign-ins of the machine, read once the setup opens, for Quick to take one and the Agent step to offer it.
  const { send: discover } = useCommand()
  useEffect(() => void discover('account/discoverAll'), [])
  const mode = picked ?? setupMode(shared.setupPassed) ?? 'quick'
  const line = setupSteps(facts, step === 'start' ? mode : null)
  // A step opened by its address off Quick's line walks Advanced's.
  const steps = line.includes(step) ? line : SETUP_STEPS
  const quickLine = steps !== SETUP_STEPS
  const previous = stepBeside(step, -1, steps)
  const next = stepBeside(step, 1, steps)
  const own = ownProjects(state).length
  const done = () => void navigate(own === 0 ? ADD_PROJECT : '/', { replace: true, state: FROM_SETUP })
  // A step gone past with no setting of its own is kept, so it is not offered again (BTN-1023).
  const pass = async (passable: PassableStep) => shared.setupPassed.includes(passable) || (await save({ setupPassed: [...shared.setupPassed, passable] }))

  // Start keeps its pick and the page's language shown, only a guess until written; Quick writes its defaults with them.
  // A CLI sign-in Quick took is added first, by the same command as "Use this sign-in" (BTN-1939).
  const start = async (agent = facts.agentPick) => {
    const languages = shared.language === null ? { language, promptLanguage: language } : {}
    if (mode === 'advanced') return save({ ...languages, setupPassed: advancedPassed(shared.setupPassed) })
    const change: Partial<SharedForm> = { ...languages, updates: { ...shared.updates, check: true }, setupPassed: quickPassed(shared.setupPassed, quickAsks({ ...facts, agentPick: agent })) }
    const git = quickGit(shared.defaultGit, state.git)
    if (git !== 'ask' && shared.defaultGit === null) change.defaultGit = git
    if (agent?.adopt === true && !(await send('account/global', { agent: agent.provider }))) return false
    if (agent !== null) Object.assign(change, { provider: agent.provider, accounts: { ...shared.accounts, [agent.provider]: agent.key } })
    if (!(await save(change))) return false
    return state.tally !== null || (await send('stats/tally', { mode: 'off' }))
  }

  // `picked`: a card on the step has already written its answer, which `shared` of this render does not hold yet.
  const onward = async (picked = false) => {
    if (step === 'start' && !(await start())) return
    if (step === 'git' && gitYesToKeep(shared.defaultGit, state.git, picked) && !(await save({ defaultGit: true }))) return
    if (step === 'updates' && !(await pass('updates'))) return
    if (next !== null) void navigate(stepPath(next))
    else done()
  }
  // "Change": Quick is kept with the agent left to the person, and the Agent step opens with the sign-in offered.
  const changeAgent = async () => {
    setAgentAsked(true)
    if (await start(null)) void navigate(stepPath('agent'))
  }
  const skipped = async () => {
    if (!(await pass(step as PassableStep))) return
    if (step === 'stats') done()
    else await onward()
  }

  // Nothing to go on with on the tracker step but a profile: without one, skipping is the way on.
  // The stats step goes on by its cards; skipped, it is asked again once there is a project, so with one it is not skipped.
  const ahead = (step === 'tracker' && trackerProfiles(state).length === 0) || step === 'stats' ? null : (next ?? 'project')
  const gitHeld = step === 'git' && !gitStepReady(shared.defaultGit, state.git)
  // Quick's Git step has its No instead: a skip would drop the step from Quick's line.
  const skippable = OPTIONAL_STEPS.includes(step) && (ahead === null || gitHeld) && !(step === 'stats' && own > 0) && !(step === 'git' && quickLine)
  const skip = !skippable ? undefined : () => void whilePressed(skipped)
  const held = gitHeld || (step === 'agent' && !facts.agentReady)
  // The Git and agent steps are parts of their own, each in its card with a dot, as in the project wizard (BTN-603).
  const parts = step === 'agent' || step === 'git'
  const body =
    step === 'start' ? (
      <StartStep state={state} mode={mode} asks={line.slice(1)} agentPick={facts.agentPick} save={save} sending={sending} onMode={setPicked} onChangeAgent={() => void whilePressed(changeAgent)} />
    ) : (
      <StepBody step={step} state={state} save={save} sending={sending} onDone={done} onPicked={() => void onward(true)} />
    )
  const foot = (
    <>
      <Glide className="glide--wide">{failure !== null && <p className="notice notice--error">{say(failure)}</p>}</Glide>
      <WizardFoot
        back={previous === null ? undefined : { to: stepPath(previous), label: t.setup.back }}
        skip={skip === undefined ? undefined : { label: t.setup.skip, onSkip: skip }}
        next={ahead === null ? undefined : { label: t.setup.nextTo(t.setup.steps[ahead]), onNext: () => void whilePressed(onward), disabled: sending || held }}
      />
    </>
  )

  return (
    <div className="page setup">
      <WizardFrame title={t.setup.title} lead={t.setup.lead} steps={{ label: t.setup.stepsLabel, list: setupLine(state, steps), current: step }} className={parts ? 'project-add__frame' : undefined}>
        {parts ? (
          <div className="settings__form project-add__steps">
            {body}
            {foot}
          </div>
        ) : (
          <Card title={t.setup.titles[step]} className="setup__card">
            {body}
            {foot}
          </Card>
        )}
      </WizardFrame>
    </div>
  )
}

/** The first run's line of steps, Quick's or Advanced's as kept; its last dot is the project wizard. */
export function setupLine(state: EvenKeelState, steps: readonly SetupStep[] = setupSteps(setupFacts(state))): WizardStep[] {
  const facts = setupFacts(state)
  return [
    ...steps.map((each) => ({ id: each, label: t.setup.steps[each], summary: summaryOf(each, state), done: stepAnswered(each, facts), to: stepPath(each) })),
    { id: 'project', label: t.setup.steps.project, summary: null, done: false, to: ADD_PROJECT, state: FROM_SETUP },
  ]
}

/**
 * What a step holds, under its dot once it is done (BTN-1380): Start's pick, git by its version with its name and
 * e-mail in the tip, the agent and the tracker as their icons before the account's or the profile's name.
 */
export function summaryOf(step: SetupStep, state: EvenKeelState): StepSummary | null {
  const shared = state.config.shared
  if (step === 'start') {
    const mode = setupMode(shared.setupPassed)
    return mode === null ? null : { text: t.setup.start.modes[mode] }
  }
  if (step === 'git') {
    const git = state.git
    if (shared.defaultGit === false) return { text: t.shared.defaultGitOff }
    if (git === undefined || git.version === null) return null
    const who = [git.name, git.email].filter((each): each is string => each !== null)
    return who.length === 0 ? { text: `Git ${git.version}` } : { text: `Git ${git.version}`, tip: who }
  }
  if (step === 'agent') {
    const ready = readinessOf(state.account, shared.provider, shared.accounts[shared.provider] ?? '')
    const agent = providerName(shared.provider)
    const icon = { node: <AgentIcon agent={shared.provider} />, label: agent }
    if (ready.state !== 'signIn' && ready.state !== 'ready') return { text: agent, icon }
    return { text: accountShortName(accountName(ready.entry, state.account.accounts)), icon }
  }
  if (step === 'tracker') {
    const profiles = trackerProfiles(state)
    const first = profiles[0]
    if (first === undefined) return null
    // A profile saved before BTN-1382 may still carry its tracker in front of its name: the summary drops it.
    const title = (kind: string) => state.profiles.kinds.find((each) => each.kind === kind)?.title ?? kind
    const name = (profile: (typeof profiles)[number]) => profileShortName(profile.name, title(profile.kind))
    const summary = { text: name(first), icon: { node: <TrackerIcon kind={first.kind} />, label: title(first.kind) } }
    if (profiles.length === 1) return summary
    return { ...summary, more: profiles.length - 1, tip: profiles.map((profile) => `${name(profile)} (${title(profile.kind)})`) }
  }
  if (step === 'updates') return { text: t.setup.updates[shared.updates.check ? 'on' : 'off'] }
  return state.tally === null ? null : { text: t.tally.modes[state.tally] }
}

interface BodyProps {
  step: Exclude<SetupStep, 'start'>
  state: EvenKeelState
  save: Save
  sending: boolean
  onDone: () => void
  /** A choice that is the whole step was made: the setup goes on. */
  onPicked: () => void
}

function StepBody({ step, state, save, sending, onDone, onPicked }: BodyProps) {
  const shared = state.config.shared
  if (step === 'git') return <GitStep state={state} save={save} sending={sending} onPicked={onPicked} />
  if (step === 'agent') return <AgentStep state={state} save={save} sending={sending} />
  if (step === 'tracker') return <TrackerStep state={state} />
  if (step === 'updates') {
    const pick = async (on: boolean) => {
      if (await save({ updates: { ...shared.updates, check: on } })) onPicked()
    }
    return (
      <>
        <p className="setup__lead">{t.setup.updatesLead}</p>
        <Cards
          items={(['on', 'off'] as const).map((each) => ({ id: each, title: t.setup.updates[each], hint: t.setup.updatesHints[each] }))}
          chosen={shared.updates.check ? 'on' : 'off'}
          disabled={sending}
          onPick={(value) => void pick(value === 'on')}
        />
      </>
    )
  }
  return <StatsStep state={state} onDone={onDone} />
}
