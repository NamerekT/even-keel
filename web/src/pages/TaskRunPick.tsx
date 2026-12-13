import { useEffect, useState } from 'react'
import { linkedNames } from '../../../src/agent/model-links.js'
import { profileOf } from '../../../src/sessions/profiles.js'
import type { TaskRun } from '../../../src/sessions/runs.js'
import { folderLabel } from '../accountName.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { taskProject } from '../state.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { Tipped } from '../ui/Tipped.js'
import { LaunchPick, waitLine } from './LaunchPick.js'
import { launchSettings, variedLevels, waitOf } from './launchChoice.js'
import { runChange, runDraftOf, withLaunch, withMachine } from './runPick.js'
import { Inherit } from './settingsParts.js'

interface Props {
  task: string
  live: boolean
  onChanged: () => void
}

/**
 * What the task's sessions run on: a launch profile and an account, each the project's until the task has its own
 * (BTN-2104), and the machines of the pool it is pinned to (BTN-1623): Even Keel keeps it, the tracker does not.
 */
export function TaskRunPick({ task, live, onChanged }: Props) {
  const { state } = useLive()
  const { send, sending, failure } = useCommand()
  const project = taskProject(state, task)
  const run = state?.runs?.[project]?.[task]
  const [draft, setDraft] = useState<TaskRun>(() => runDraftOf(run))
  useEffect(() => setDraft(runDraftOf(run)), [JSON.stringify(run)])
  if (state === null) return null

  // The machines it may be pinned to (BTN-1623): the project's pool, and a pinned one gone from it so it can be unticked.
  const pinned = run?.machines ?? []
  const picked = draft.machines ?? []
  const pool = state.pools?.[project] ?? []
  const choices = [...pool, ...pinned.filter((id) => !pool.includes(id))]
  const names = state.machineNames ?? {}

  const { profiles, shared } = state.config
  const above = { ...launchSettings(profiles, shared, state.config.projects[project]), ...variedLevels(state.runLevels, project) }
  const own = runChange(undefined, { ...draft, machines: [] }) !== null
  const aboveName = `${above.chosen === null ? t.launch.noProfile : (profileOf(profiles, above.chosen)?.name ?? t.launch.gone)}, ${folderLabel(state.account, above.accounts[above.provider] ?? '')}`
  const change = runChange(run, draft)
  const now = new Date()
  const save = () => {
    if (change === null || sending) return
    void send('task/run', { task, ...change }).then((ok) => ok && onChanged())
  }

  // A property group of the card's side: Save stands in the label's row, so it moves nothing when it shows up.
  return (
    <div className="task-card__prop task-card__prop--wide">
      <dt className="task-card__prop-head">
        <span className="task-card__run-title">
          {t.launch.title}
          {own && <Inherit own shared={aboveName} back={t.launch.toProject(aboveName)} disabled={sending} onReset={() => setDraft(withLaunch(draft, { profile: null, account: null }))} />}
        </span>
        {change !== null && (
          <button type="button" className="button button--small task-card__run-save" disabled={sending} onClick={save}>
            {t.card.run.save}
          </button>
        )}
      </dt>
      <dd className="task-card__run">
        <LaunchPick
          className="task-card__field"
          above={above}
          inheritLabel={t.launch.asProject}
          choice={draft}
          fields={draft}
          onPick={(choice) => setDraft(withLaunch(draft, choice))}
          onOwn={(fields, account) => setDraft(withLaunch(draft, { profile: null, account, fields }))}
          line={waitLine(waitOf(draft, above, state.account, now, linkedNames(state.modelNames, state.modelLacks)), state.account, now)}
          disabled={sending}
        />
        {(choices.length > 1 || pinned.length > 0) && (
          <fieldset className="task-card__run-part task-card__machines" disabled={sending}>
            <legend className="task-card__run-label">{t.card.run.machines}</legend>
            {/* '' is "any machine of the pool": ticking it clears the list. */}
            {['', ...choices].map((id) => (
              <label key={id} className="task-card__machine">
                <input type="checkbox" checked={id === '' ? picked.length === 0 : picked.includes(id)} onChange={() => setDraft(withMachine(draft, id === '' ? null : id))} />
                {id !== '' && <MachineMark id={id} />}
                <span className="task-card__machine-name">{id === '' ? t.card.run.anyMachine : (names[id] ?? id)}</span>
                {id !== '' && !pool.includes(id) && (
                  <Tipped tip={t.card.run.offPoolTip} inline>
                    <span className="tag">{t.card.run.offPool}</span>
                  </Tipped>
                )}
              </label>
            ))}
          </fieldset>
        )}
        {live && change !== null && <p className="task-card__run-state">{t.card.run.live}</p>}
        {failure !== null && <p className="notice notice--error">{say(failure)}</p>}
      </dd>
    </div>
  )
}
