import { useId, useSyncExternalStore } from 'react'
import { profileOf } from '../../../src/sessions/profiles.js'
import { folderLabel } from '../accountName.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { listedMachines, taskPlace } from '../machineChoice.js'
import { taskProject } from '../state.js'
import { FoldSlot } from '../ui/Fold.js'
import { CheckIcon } from '../ui/icons.js'
import { CardError } from './CardError.js'
import { launchAccounts, projectMachinesOf } from './launchAccounts.js'
import { LaunchPick } from './LaunchPick.js'
import { MachinePicker } from './MachinePicker.js'
import { machinesPick, ownLaunch } from './runPick.js'
import type { RunSaver } from './runSaver.js'
import { runUnderWay } from './runUnderWay.js'
import { Inherit, LevelChip } from './settingsParts.js'
import { runAbove, runWait } from './useTaskRun.js'

interface Props {
  task: string
  launch: RunSaver
}

/**
 * What the task's sessions run on: a launch profile and an account, each the project's until the task has its own
 * (BTN-2104), and the machines it is pinned to (BTN-1623), its component's until the task has its own (BTN-2512): Even
 * Keel keeps it, the tracker does not.
 * A pick saves by itself (`RunSaver`, BTN-2511).
 */
export function TaskRunPick({ task, launch }: Props) {
  const { state } = useLive()
  const { saved, failure } = useSyncExternalStore(launch.subscribe, launch.view)
  const project = taskProject(state, task)
  const run = state?.runs?.[project]?.[task]
  const draft = launch.shown()
  const machinesId = useId()
  if (state === null) return null

  const inherited = taskPlace({ tasks: state.tasks }, project, task)
  const { from } = inherited
  const place = draft.machines === undefined ? inherited : { choice: draft.machines, own: true }
  // A machine of the saved choice gone from the project stays in the list (BTN-1623), so it can be unticked and back.
  const before = run?.machines ?? inherited.choice
  const machines = listedMachines(state, project).length
  const words = t.machines.choice

  const { profiles } = state.config
  const above = runAbove(state, project)
  const own = ownLaunch(draft)
  // The task may run on a machine of the project's list, on an account only that one has (BTN-2617).
  const there = projectMachinesOf(state, project)
  const aboveName = `${above.chosen === null ? t.launch.noProfile : (profileOf(profiles, above.chosen)?.name ?? t.launch.gone)}, ${folderLabel(launchAccounts(state, there).view, above.accounts[above.provider] ?? '')}`
  const under = runUnderWay(state, project, task, draft)

  return (
    <div className="task-card__prop task-card__prop--wide">
      <dt className="task-card__prop-head">
        <span className="task-card__run-title">
          {t.launch.title}
          {own && <Inherit own shared={aboveName} back={t.launch.toProject(aboveName)} onReset={() => launch.pick({ launch: { profile: null, account: null } })} />}
        </span>
        <span className="task-card__run-saved" role="status" data-on={saved || undefined}>
          <CheckIcon />
          {t.card.run.saved}
        </span>
      </dt>
      <dd className="task-card__run">
        <LaunchPick
          className="task-card__field"
          above={above}
          machines={there}
          inheritLabel={t.launch.asProject}
          choice={draft}
          fields={draft}
          onPick={(choice) => launch.pick({ launch: choice })}
          onOwn={(fields, account) => launch.pick({ launch: { profile: null, account, fields } })}
          line={runWait(state, project, draft, above)}
        />
        {(machines > 1 || place.own || before.length > 0) && (
          <div className="task-card__run-part" role="group" aria-labelledby={machinesId}>
            <span className="task-card__run-title">
              <span id={machinesId} className="task-card__run-label">
                {t.card.run.machines}
              </span>
              {place.own ? (
                <Inherit own shared={from ?? ''} back={from === null ? words.toAny : words.toComponent(from)} onReset={() => launch.pick({ machines: null })} />
              ) : (
                from !== null && <LevelChip text={words.from(from)} tip={words.fromTip(from)} />
              )}
            </span>
            <MachinePicker
              key={task}
              project={project}
              choice={place.choice}
              before={before}
              inherited={from !== null && !place.own}
              missing={words.missing}
              onPick={(choice) => launch.pick({ machines: machinesPick(choice, inherited.choice) })}
            />
          </div>
        )}
        <FoldSlot>
          {failure === null && under.launch !== null && <p className="task-card__run-state">{t.card.run.live(under.launch.now, under.launch.next)}</p>}
        </FoldSlot>
        <FoldSlot>
          {failure === null && under.machine !== null && <p className="task-card__run-state">{t.card.run.liveMachine(under.machine)}</p>}
        </FoldSlot>
        <RunNotSaved launch={launch} />
      </dd>
    </div>
  )
}

/** Why the picks on the card are not saved, with the button that sends them again. */
export function RunNotSaved({ launch, className = '' }: { launch: RunSaver; className?: string }) {
  const { failure, sending } = useSyncExternalStore(launch.subscribe, launch.view)
  return (
    <CardError error={failure} className={`run-not-saved ${className}`} lead={t.card.run.notSaved}>
      <button type="button" className="button button--small" disabled={sending} aria-busy={sending || undefined} onClick={() => launch.flush()}>
        {t.card.run.retry}
      </button>
    </CardError>
  )
}
