import { useSyncExternalStore } from 'react'
import { profileOf } from '../../../src/sessions/profiles.js'
import { folderLabel } from '../accountName.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { taskProject } from '../state.js'
import { FoldSlot } from '../ui/Fold.js'
import { CheckIcon } from '../ui/icons.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { Tipped } from '../ui/Tipped.js'
import { CardError } from './CardError.js'
import { LaunchPick } from './LaunchPick.js'
import { runChange, withMachine } from './runPick.js'
import type { RunSaver } from './runSaver.js'
import { runUnderWay } from './runUnderWay.js'
import { Inherit } from './settingsParts.js'
import { runAbove, runWait } from './useTaskRun.js'

interface Props {
  task: string
  launch: RunSaver
}

/**
 * What the task's sessions run on: a launch profile and an account, each the project's until the task has its own
 * (BTN-2104), and the machines of the pool it is pinned to (BTN-1623): Even Keel keeps it, the tracker does not.
 * A pick saves by itself (`RunSaver`, BTN-2511).
 */
export function TaskRunPick({ task, launch }: Props) {
  const { state } = useLive()
  const { saved, failure } = useSyncExternalStore(launch.subscribe, launch.view)
  const project = taskProject(state, task)
  const run = state?.runs?.[project]?.[task]
  const draft = launch.shown()
  if (state === null) return null

  // The machines it may be pinned to (BTN-1623): the project's, turned on or off (BTN-2424), and a pinned one gone from
  // it so it can be unticked.
  const pinned = run?.machines ?? []
  const picked = draft.machines ?? []
  const pool = state.pools?.[project] ?? []
  const listed = state.projectMachines?.[project] ?? pool
  const choices = [...listed, ...pinned.filter((id) => !listed.includes(id))]
  const names = state.machineNames ?? {}

  const { profiles } = state.config
  const above = runAbove(state, project)
  const own = runChange(undefined, { ...draft, machines: [] }) !== null
  const aboveName = `${above.chosen === null ? t.launch.noProfile : (profileOf(profiles, above.chosen)?.name ?? t.launch.gone)}, ${folderLabel(state.account, above.accounts[above.provider] ?? '')}`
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
          inheritLabel={t.launch.asProject}
          choice={draft}
          fields={draft}
          onPick={(choice) => launch.pick({ launch: choice })}
          onOwn={(fields, account) => launch.pick({ launch: { profile: null, account, fields } })}
          line={runWait(state, draft, above)}
        />
        {(choices.length > 1 || pinned.length > 0) && (
          <fieldset className="task-card__run-part task-card__machines">
            <legend className="task-card__run-label">{t.card.run.machines}</legend>
            {/* '' is "any machine of the pool": ticking it clears the list. */}
            {['', ...choices].map((id) => (
              <label key={id} className="task-card__machine">
                <input type="checkbox" checked={id === '' ? picked.length === 0 : picked.includes(id)} onChange={() => launch.pick({ machines: withMachine(launch.shown(), id === '' ? null : id).machines ?? [] })} />
                {id !== '' && <MachineMark id={id} />}
                <span className="task-card__machine-name">{id === '' ? t.card.run.anyMachine : (names[id] ?? id)}</span>
                {id !== '' && !pool.includes(id) && (
                  <Tipped tip={listed.includes(id) ? t.card.run.turnedOffTip : t.card.run.offPoolTip} inline>
                    <span className="tag">{listed.includes(id) ? t.card.run.turnedOff : t.card.run.offPool}</span>
                  </Tipped>
                )}
              </label>
            ))}
          </fieldset>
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
