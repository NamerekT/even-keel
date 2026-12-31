import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router'
import { BUILTIN } from '../../../src/builtin/model.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, ProjectCheck, ProjectDraft } from '../../../src/state.js'
import { say, sayAtField, t } from '../i18n/index.js'
import { requestCli } from '../layout/CliCopies.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { ownProjects, projectPath } from '../state.js'
import { Segmented } from '../stats/common.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { Glide } from '../ui/Glide.js'
import { revealElement } from '../ui/landing.js'
import { Select } from '../ui/Select.js'
import { agentCheck, AgentReady } from './AgentReady.js'
import { JobWindow } from './JobWindow.js'
import {
  draftOfFields,
  entryField,
  keyOfTyped,
  keyTyped,
  readyToAdd,
  repoBlank,
  shapeOf,
  stepChecks,
  suggestOfRepo,
  trackerBasis,
  typedIn,
  WIZARD_STEPS,
  type TrackerShape,
  type WizardFields,
  type WizardStepId,
} from './projectWizard.js'
import { gapsOf, type Spot } from './projectGaps.js'
import { fieldOf, jumpTo } from './projectJump.js'
import { firstFields, keepFields } from './projectWizardDraft.js'
import { ProjectSummary } from './ProjectSummary.js'
import { FieldHead, Row, Section, SwitchField } from './settingsParts.js'
import { ruleChoicesOf } from './settingsRows.js'
import { providerOptions } from './settingsRun.js'
import { TagList } from './TagList.js'
import { tagsOf } from './tagRows.js'
import type { Draft } from './settingsDraft.js'
import { TableDraft, tablesValid } from './settingsTableDraft.js'
import { setupLine } from './Setup.js'
import { lastSetupStep, SetupGate } from './SetupAsk.js'
import { stepPath } from './setupSteps.js'
import { Status } from './TrackerFields.js'
import { checkMarks } from './wizard.js'
import { StepDot, WizardFoot, WizardFrame } from './WizardFrame.js'
import { RepoStep } from './WizardRepo.js'
import { useFolderProbes, useWizardMachines } from './WizardMachines.js'
import { useWizardGitServer } from './wizardGitServer.js'
import { blockedMachine, blockShown, machinesDraft, mainId, mainOf, mainRootOf, probingMachines, remoteOf } from './machinePicks.js'
import { stepOf } from '../../../src/jobs/model.js'
import { TrackerStep } from './WizardTracker.js'
import { AddRefusal, WizardRefusal } from './WizardRefusal.js'
import './settings.css'
import './projectAdd.css'
import './folderField.css'

const CHECK_DELAY_MS = 600

/** The draft's fields the folder's lines depend on: they hold while another field is checked again. */
const repoFieldsOf = (draft: ProjectDraft) => JSON.stringify([draft.repo, draft.branch, draft.git, draft.target, draft.folder, draft.main, draft.mainRoot])

/** The fields typed, kept while the page is left and come back to (BTN-310); a project added clears them. */
let kept: Partial<WizardFields> = {}
let keptTables: Draft = { base: {}, edit: {} }

interface Checked {
  draft: ProjectDraft
  result: ProjectCheck
  /** The round of checks it answers: a press of "Add" may want a later one. */
  round: number
}

/** The tracker's last answer and the `trackerBasis` it was asked for. */
interface HeldTracker {
  basis: string
  answer: NonNullable<ProjectCheck['tracker']>
}

/**
 * Adding a project: the agent, the repository, the tracker's profile and project, the key and the name where the
 * tracker leaves them free, and the tasks' folders, each a card whose dot says what the service's check of it answered
 * as it is typed; "Add" writes the project once the repository, the entry and the tracker pass, and else takes the
 * person to the first field that holds it, asking a failed check anew first (BTN-2727). Without a project yet it is the
 * first run's last step, under the first run's line (BTN-344).
 */
export function ProjectAddPage({ state }: { state: EvenKeelState }) {
  const { checkProject } = useLive()
  const navigate = useNavigate()
  const { send, sending, failure } = useCommand()
  const [fields, setFields] = useState<WizardFields>(() => firstFields(state, kept))
  const [tableDraft, setTableDraft] = useState<Draft>(() => keptTables)
  const [checked, setChecked] = useState<Checked | null>(null)
  const [heldTracker, setHeldTracker] = useState<HeldTracker | null>(null)
  const [checkFailure, setCheckFailure] = useState<Notice | null>(null)
  const [checking, setChecking] = useState(false)
  const [round, setRound] = useState(0)
  // "Add" was pressed: blank fields say so from now on. `waiting` — that press waits for the fields to be asked again.
  const [pressed, setPressed] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [asked, setAsked] = useState(0)
  const steps = useRef<HTMLDivElement>(null)
  const [branchOpen, setBranchOpen] = useState(false)
  const [milestonesOpen, setMilestonesOpen] = useState(false)
  // The demo goes once the person's own project is in (BTN-776): on by default, never by itself.
  const [dropDemo, setDropDemo] = useState(true)
  const choice = state.config.trackers.find((each) => each.name === fields.tracker)
  const shape = shapeOf(choice)
  const profile = state.profiles.profiles.find((each) => each.id === fields.profile)
  // The machines the project runs on (BTN-1297): the main one reads the field (BTN-2092), the others take it through its remote.
  const machines = useWizardMachines(state)
  const main = mainOf(fields, machines)
  const onMain = { main: mainId(fields, machines), mainRoot: mainRootOf(fields, machines) }
  const draft = draftOfFields({ ...fields, ...onMain, milestones: tableDraft.adding?.milestones?.value ?? fields.milestones }, profile?.isDefault === true)
  const draftText = JSON.stringify(draft ?? null)
  const fresh = checked !== null && checked.round >= asked && JSON.stringify(checked.draft) === draftText
  // The tracker's answer depends on its own fields only (`trackerBasis`, BTN-737): it holds while the key or the name is
  // typed, and the service is not sent to the tracker for it again.
  const basis = draft === undefined ? null : trackerBasis(draft, shape)
  const tracker = heldTracker !== null && heldTracker.basis === basis ? heldTracker.answer : null
  const check = fresh ? { ...checked.result, tracker } : null
  // The folder's lines depend on the folder and the branch only: they hold while another field is checked again.
  const repoCheck = checked !== null && draft !== undefined && repoFieldsOf(checked.draft) === repoFieldsOf(draft) ? checked.result : null
  // A failed check is not waited for until it is asked again.
  const repoPending = repoCheck === null && draft !== undefined && !repoBlank(fields) && (checking || checkFailure === null)
  const changeFields = (change: (before: WizardFields) => WizardFields) => setFields((before) => {
    const after = change(before)
    kept = keepFields(kept, before, after)
    return after
  })
  const set = (change: Partial<WizardFields>) => {
    kept = { ...kept, ...change }
    setFields((before) => ({ ...before, ...change }))
  }
  // After a fix or a refusal of Add the tracker's answer holds: a check refused before the tracker would leave its dot waiting.
  const recheck = () => setRound((count) => count + 1)
  const shared = state.config.shared.provider
  const agent = fields.provider || shared

  useEffect(() => {
    keptTables = tableDraft
  }, [tableDraft])

  useEffect(() => {
    if (draft === undefined || repoBlank(fields) || basis === null) return
    const askTracker = tracker === null
    let live = true
    const timer = setTimeout(() => {
      setChecking(true)
      checkProject(draft, askTracker).then(
        (result) => {
          if (!live) return
          setChecked({ draft, result, round })
          // Not asked when a step before it fails: nothing to hold then.
          if (askTracker) setHeldTracker(result.tracker === null ? null : { basis, answer: result.tracker })
          setCheckFailure(null)
        },
        (error: unknown) => live && setCheckFailure(noticeOf(error)),
      ).finally(() => live && setChecking(false))
    }, waiting ? 0 : CHECK_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
      // A check dropped here never ends it, and no later one may start: "Add" would stay closed.
      setChecking(false)
    }
    // The draft's text stands for the draft: a new object of the same fields asks nothing again.
  }, [draftText, round])

  // Back from the terminal where the trust was given: ask again, once per return and not on a timer (the check reaches the tracker too, unless its answer is held).
  const untrusted = repoCheck?.trusted === false
  useEffect(() => {
    if (!untrusted) return
    const back = () => {
      if (document.visibilityState === 'visible') setRound((count) => count + 1)
    }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [untrusted])

  // A repository found: its current branch, and what its remotes and its name suggest for the fields still blank.
  const repo = checked?.result.repo
  const root = repo?.root ?? null
  const current = repo?.current ?? null
  const suggested = repo?.suggested ?? null
  useEffect(() => {
    setFields((before) => suggestOfRepo(before, shape, { root, current, suggested }))
  }, [root, current, suggested, shape])

  // A bad branch name, or one that moves the checkout, opens the field, and it stays open while the branch is typed again (BTN-754).
  const branches = repo?.branches ?? null
  const badBranch = repoCheck?.repo.notice?.code === 'wizard.branchName'
  const moves = fields.git && branches !== null && fields.branch.trim() !== '' && fields.branch.trim() !== current
  useEffect(() => {
    if (badBranch || moves) setBranchOpen(true)
  }, [badBranch, moves])

  // A tracker project another project has opens the milestones, and they stay open while they are typed (BTN-306).
  const trackerShared = check?.entry?.code === 'wizard.trackerShared'
  // The key is red only with its reason under it: an empty key waits for a press of "Add".
  const keyRefused = entryField(fields, shape, check?.entry ?? null) === 'key'
  useEffect(() => {
    if (trackerShared) setMilestonesOpen(true)
  }, [trackerShared])

  // The machines elsewhere take the project from a git server, into a folder of their own named as the main one's.
  const remote = remoteOf(fields, repoCheck?.repo.read ?? null)
  const hubName = lastPart(repoCheck?.repo.root ?? '')
  const probes = useFolderProbes(fields, machines, remote, hubName)
  const block = blockShown(fields, machines) && main !== undefined ? { machines, main, remote, hubName, probes } : null

  const git = useWizardGitServer(fields, machines, repoCheck?.repo ?? null)
  const blocked = blockedMachine(fields, machines, remote, probes.answers)
  const gaps = gapsOf(fields, shape, check, blocked, git.gap)
  const ready = gaps.length === 0 && readyToAdd(check)
  // A check of what is typed is due or running: "Add" waits for its answer.
  const pending =
    (draft !== undefined && !repoBlank(fields) && checkFailure === null && (check === null || (check.tracker === null && check.entry === null && check.repo.notice === null))) ||
    probingMachines(fields, machines, remote, hubName, probes.answers) ||
    git.pending
  const busy = checking || pending || waiting
  // "Add" starts the service's job (BTN-1048): its window shows the steps, and opens the project once it is made.
  const job = state.jobs?.find((each) => each.kind === 'project')
  /** Creates the project, or takes the person to what holds it. */
  const addOrShow = () => {
    const first = gaps[0]
    if (first === undefined && ready && draft !== undefined) {
      void send('project/add', { ...draft, ...machinesDraft(fields, machines, remote, hubName), ...git.send })
      return
    }
    const field = first === undefined ? null : fieldOf(steps.current!, first.spot, blocked?.id ?? null)
    if (field !== null) return jumpTo(field)
    // Only a check that failed again is left: it says so above the foot.
    const failed = document.querySelector('.project-add .notice--error')
    if (failed !== null) revealElement(failed)
  }
  const press = () => {
    if (!tablesValid(steps.current!)) return
    // Drawn at once, so the focus follows the press itself: a phone opens its keyboard for no later one.
    flushSync(() => setPressed(true))
    const first = gaps[0]
    if (checkFailure === null && first?.own !== false) return addOrShow()
    // What the check refused may have been fixed outside the page: everything is asked again, the tracker too.
    if (first?.spot === 'machine' && blocked !== null) probes.again(blocked.id)
    if (first?.spot === 'server') git.server.recheck()
    setHeldTracker(null)
    setCheckFailure(null)
    setAsked(round + 1)
    setRound(round + 1)
    setWaiting(true)
  }
  useEffect(() => {
    if (!waiting || checking || pending) return
    setWaiting(false)
    addOrShow()
  }, [waiting, checking, pending])
  // A field touched meanwhile takes the press back: nothing is created under the person's hands.
  const takeBack = () => setWaiting(false)
  const open = (made: string | undefined) => {
    if (dropDemo && state.demo !== null) void send('demo/remove')
    kept = {}
    keptTables = { base: {}, edit: {} }
    // A kept job not done yet is dropped by Cancel, which takes nothing back then.
    if (job !== undefined) void send(job.done ? 'job/close' : 'job/cancel', { id: job.id })
    if (made !== undefined) void navigate(projectPath(made))
  }

  const lacks: Partial<Record<Spot, string>> = pressed ? Object.fromEntries(gaps.filter((gap) => gap.own).map((gap) => [gap.spot, lackText(gap.spot, fields, shape, state)])) : {}
  const keyLine = keyRefused ? sayAtField(check!.entry!) : lacks.key
  const branchShown = fields.git && (branchOpen || badBranch || moves || (root !== null && current === null))
  const checks = stepChecks(fields, shape, check, repoCheck, agentCheck(state, agent), tracker)
  const marks = checkMarks(WIZARD_STEPS.map((step) => checks[step]))
  const dot = (step: WizardStepId) => {
    const mark = marks[WIZARD_STEPS.indexOf(step)]!
    return <StepDot mark={mark} label={t.wizard.marks[mark]} />
  }
  const first = ownProjects(state).length === 0

  return (
    <div className="page project-add">
      <SetupGate state={state} />
      <TableDraft value={{ draft: tableDraft, setDraft: setTableDraft }}>
      <WizardFrame
        title={first ? t.setup.title : t.wizard.title}
        lead={first ? t.setup.lead : t.wizard.hint}
        steps={first ? { label: t.setup.stepsLabel, list: setupLine(state), current: 'project' } : undefined}
        className="project-add__frame"
      >
        {first && <p className="project-add__lead">{t.wizard.hint}</p>}
        <div ref={steps} className="settings__form project-add__steps" onPointerDownCapture={takeBack} onKeyDownCapture={takeBack}>
          <Section title={t.wizard.stepAgent} mark={dot('agent')} className="project-add__step">
            <Row
              className="settings__field"
              label={t.wizard.agent}
              hint={t.wizard.agentHint}
              htmlFor="wizard-agent"
              control={
                <Select
                  id="wizard-agent"
                  className="settings__text"
                  value={agent}
                  options={providerOptions().map((option) => (option.value === shared ? { ...option, label: t.wizard.sharedAgent(option.label) } : option))}
                  onChange={(value) => {
                    set({ provider: value === shared ? '' : value })
                    const copy = state.cliCopies?.[value]
                    if (copy !== undefined && copy.source !== 'system' && copy.status !== 'ready') requestCli(value)
                  }}
                />
              }
            >
              <Glide>
                <AgentReady state={state} provider={agent} />
              </Glide>
            </Row>
          </Section>
          <Section title={fields.git ? t.wizard.stepRepo : t.wizard.stepFolder} mark={dot('repo')} className="project-add__step">
            <RepoStep
              state={state}
              fields={fields}
              set={set}
              repoCheck={repoCheck}
              repoPending={repoPending}
              current={current}
              branches={branches}
              branchShown={branchShown}
              badBranch={badBranch}
              onBranchOpen={() => setBranchOpen(true)}
              onRecheck={() => setRound((count) => count + 1)}
              block={block}
              lacks={lacks}
              server={git.shown && main !== undefined ? { server: git.server, from: main.name } : null}
            />
          </Section>
          <Section title={t.wizard.stepTracker} mark={dot('tracker')} className="project-add__step">
            <TrackerStep state={state} fields={fields} shape={shape} check={check} tracker={tracker} onChange={changeFields} lacks={lacks} />
          </Section>
          <Section title={t.wizard.stepProject} mark={dot('project')} className="project-add__step">
            <Glide className="glide--wide">
              {keyTyped(shape) && (
                <Row
                  className="settings__field"
                  label={shape === 'place' ? t.wizard.prefix : t.wizard.ownKey}
                  hint={shape === 'place' ? t.wizard.prefixHint : t.wizard.ownKeyHint}
                  htmlFor="wizard-key"
                  control={
                    <FieldStrip line={keyLine === undefined ? null : { tone: 'error', text: keyLine }} fold>
                      <input
                        id="wizard-key"
                        className="settings__text settings__text--mono project-add__key"
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={5}
                        value={fields.key}
                        placeholder="ABC"
                        aria-invalid={keyLine !== undefined || undefined}
                        onChange={(event) => changeFields((before) => typedIn(before, 'key', keyOfTyped(event.target.value)))}
                      />
                    </FieldStrip>
                  }
                />
              )}
            </Glide>
            <div className="settings__field">
              <FieldHead label={t.wizard.name} hint={t.wizard.nameHint} htmlFor="wizard-name" />
              <input
                id="wizard-name"
                className="settings__text"
                autoComplete="off"
                value={fields.name}
                placeholder={fields.key || t.wizard.namePlaceholder}
                onChange={(event) => changeFields((before) => typedIn(before, 'name', event.target.value))}
              />
            </div>
            <Glide className="glide--wide">
              {(milestonesOpen || trackerShared || fields.milestones.trim() !== '' || tableDraft.adding?.milestones !== undefined) && (
                <div id="wizard-milestones" className="settings__field">
                  <FieldHead label={t.settings.rule.requiredMilestones} hint={t.wizard.milestonesHint} count={tagsOf(fields.milestones).length} />
                  <TagList
                    field="milestones"
                    label={t.settings.rule.requiredMilestones}
                    value={fields.milestones}
                    add={t.settings.ruleAdd.requiredMilestones}
                    empty={t.settings.rulePlaceholder.requiredMilestones}
                    suggest={ruleChoicesOf(state.tasks).milestones}
                    onChange={(milestones) => set({ milestones })}
                  />
                  {trackerShared && <Status>{say(check.entry!)}</Status>}
                  {check !== null && check.yields.length > 0 && <Status ok>{t.wizard.yields(check.yields.join(', '))}</Status>}
                </div>
              )}
            </Glide>
          </Section>
          <Section title={t.wizard.stepPlace} mark={dot('place')} className="project-add__step">
            {!fields.git && (
              <Row className="settings__field project-add__pick" label={t.wizard.place} hint={t.wizard.placePlain} control={<span className="project-add__fixed">{t.wizard.placePlainNow}</span>} />
            )}
            {fields.git && (
              <Row
                className="settings__field project-add__pick"
                label={t.wizard.place}
                hint={t.wizard.placeHints[fields.place]}
                control={
                  <Segmented
                    label={t.wizard.place}
                    options={[
                      ['worktree', t.wizard.placeWorktree],
                      ['slots', t.wizard.placeSlots],
                    ]}
                    value={fields.place}
                    onChange={(place) => set({ place })}
                  />
                }
              />
            )}
            <Glide className="glide--wide">
              {fields.git && fields.place === 'slots' && (
                <Row
                  className="settings__field"
                  label={t.wizard.placeCount}
                  htmlFor="wizard-slots"
                  control={
                    <FieldStrip line={lacks.slots === undefined ? null : { tone: 'error', text: lacks.slots }} fold>
                      <input
                        id="wizard-slots"
                        className="settings__text"
                        autoComplete="off"
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={fields.slots}
                        aria-invalid={lacks.slots !== undefined || (draft === undefined && fields.slots.trim() !== '') || undefined}
                        onChange={(event) => set({ slots: event.target.value })}
                      />
                    </FieldStrip>
                  }
                />
              )}
            </Glide>
            {state.demo !== null && (
              <SwitchField className="settings__field" label={t.demo.wizardRemove} hint={t.demo.wizardRemoveHint} checked={dropDemo} onChange={setDropDemo} />
            )}
          </Section>
        </div>
        <ProjectSummary state={state} fields={fields} shape={shape} draft={draft} root={root} current={current} block={block} />
        <WizardRefusal notice={checkFailure} onFixed={recheck} />
        <AddRefusal notice={failure} onRecheck={recheck} />
        <WizardFoot
          back={first ? { to: stepPath(lastSetupStep(state)), label: t.setup.back } : { to: '/', label: t.wizard.back }}
          next={{ label: t.wizard.add, onNext: press, disabled: sending || job !== undefined || busy }}
          note={busy && <span className="project-add__checking">{t.wizard.checking}</span>}
        />
      </WizardFrame>
      </TableDraft>
      {job !== undefined && (
        <JobWindow
          job={job}
          title={t.creation.window.title}
          stepLabel={(id) => t.creation.window.steps[stepOf(id).step] ?? id}
          groupOf={(id) => {
            const machine = stepOf(id).project
            return machine === undefined ? undefined : (state.machineNames?.[machine] ?? machine)
          }}
          done={{ label: t.creation.window.open, onDone: () => open(job.result) }}
        />
      )}
    </div>
  )
}

const lastPart = (path: string): string => path.split(/[\\/]/).filter((part) => part !== '').pop() ?? ''

/** What a field the page finds blank or wrong says under itself. */
function lackText(spot: Spot, fields: WizardFields, shape: TrackerShape, state: EvenKeelState): string {
  const words = t.wizard.missing
  if (spot === 'team') return words.field(t.wizard.team)
  if (spot === 'key') return words.field(shape === 'place' ? t.wizard.prefix : t.wizard.ownKey)
  if (spot === 'project') {
    if (fields.tracker === BUILTIN) return words.field(t.wizard.ownKey)
    const title = state.config.trackers.find((each) => each.name === fields.tracker)?.title ?? fields.tracker
    return words.field(t.settings.trackerProject(fields.tracker, title))
  }
  if (spot === 'folder') return words.repo
  if (spot === 'machine') return words.machinePath
  if (spot === 'server') return t.pool.source.blank
  // A branch and the milestones are never the page's own to say.
  return words[spot as 'target' | 'profile' | 'slots']
}
