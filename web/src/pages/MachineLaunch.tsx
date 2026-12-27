import type { ReactNode } from 'react'
import { linkedNames } from '../../../src/agent/model-links.js'
import { profileOf } from '../../../src/sessions/profiles.js'
import { isEmptyLevel, type RunLevel } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { folderLabel } from '../accountName.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { useOptimistic } from '../live/useOptimistic.js'
import { NoticeFixButton } from './FixButtons.js'
import { LaunchPick, waitLine } from './LaunchPick.js'
import { launchAccounts } from './launchAccounts.js'
import { launchMarks, launchSettings, launchSources, waitOf, type LaunchChoice, type LaunchMark } from './launchChoice.js'
import { Inherit, LevelChip } from './settingsParts.js'

const NONE: RunLevel = { profile: null, account: null }
const sameLevel = (a: RunLevel, b: RunLevel) => JSON.stringify([a.profile, a.account?.provider, a.account?.key]) === JSON.stringify([b.profile, b.account?.provider, b.account?.key])

/**
 * A launch level of a machine elsewhere (BTN-2106): its own (`project` null) or of a project there. Saved at once, as the
 * machine's switch beside it. `marks` go beside the field's name: the level each half comes from, or "own" that takes it
 * back; `control` is the pick with why the machine takes no task under it.
 */
export function useMachineLaunch(state: EvenKeelState, machine: string, project: string | null, id?: string): { marks: ReactNode; control: ReactNode } {
  const { send, failure } = useCommand()
  const levels = state.runLevels?.[machine]
  const saved = (project === null ? levels?.own : levels?.projects[project]) ?? NONE
  const key = `${machine}/${project ?? ''}`
  const held = useOptimistic<RunLevel>({ [key]: saved }, (_, level) => send('machines/run', { machine, ...(project !== null && { project }), ...level }), sameLevel)
  const choice = held.shown(key, saved)
  const set = (level: LaunchChoice) => held.set(key, { profile: level.profile, account: level.account })

  const { profiles, shared, projects } = state.config
  const own = project === null ? undefined : projects[project]
  const machineLevel = project === null || levels?.own === undefined ? {} : { machine: levels.own }
  const above = launchSettings(profiles, shared, own, machineLevel)
  const here = project === null ? launchSettings(profiles, shared, undefined, { machine: choice }) : launchSettings(profiles, shared, own, { ...machineLevel, project: choice })
  const sources = launchSources(shared, own, machineLevel.machine)
  const text = t.launch.level
  const words = { shared: t.launch.asShared, project: t.launch.asProject, machine: t.launch.asMachine }
  // The level may name an account only this machine has (BTN-2617).
  const { view } = launchAccounts(state, [machine])
  const aboveName = `${above.chosen === null ? t.launch.noProfile : (profileOf(profiles, above.chosen)?.name ?? t.launch.gone)}, ${folderLabel(view, above.accounts[above.provider] ?? '')}`
  const chipOf = ({ from, part }: LaunchMark) =>
    from === 'own' ? null : <LevelChip key={part ?? ''} text={part === null ? text.mark[from] : text.part[part](text.mark[from])} tip={text.tip[from]} />

  // What the machine itself answered comes first: only it knows its accounts. Until it does, what the page can tell.
  const block = project === null ? undefined : state.runBlocks?.[machine]?.[project]
  const now = new Date()
  const line = failure !== null
    ? { tone: 'error' as const, text: say(failure) }
    : block !== undefined
      ? { tone: 'warn' as const, text: say(block) }
      : waitLine(waitOf(undefined, here, view, now, linkedNames(state.modelNames, state.modelLacks)), view, now)
  return {
    marks: (
      <span className="machine-launch__marks">
        {!isEmptyLevel(choice) && <Inherit own shared={aboveName} back={text.toAbove(aboveName)} onReset={() => set(NONE)} />}
        {launchMarks(choice, sources).map(chipOf)}
      </span>
    ),
    control: (
      <div className="machine-launch">
        <LaunchPick
          id={id}
          className="settings__text"
          above={above}
          machines={[machine]}
          inheritLabel={sources.profile === sources.account ? words[sources.profile] : t.launch.asAbove}
          choice={choice}
          onPick={set}
          line={line}
        />
        {block !== undefined && <NoticeFixButton project={project} notice={block} here="project" />}
      </div>
    ),
  }
}
