import { failedLaunches, startsSession, type FailedLaunch } from '../chain/relaunch.js'
import type { LaunchEntry } from '../chain/model.js'
import { runSettings } from '../config.js'
import { onlyCopilot, copilotOff } from '../opencode/support.js'
import type { ServiceContext } from '../service.js'
import { launchSignature } from '../sessions/launch.js'
import { levelsOn } from '../sessions/runs.js'
import { runOf } from './demo.js'

type FailedLaunchContext = Pick<ServiceContext, 'account' | 'configStore' | 'demo' | 'launches' | 'machineLink' | 'runOfTask'>

/** The hub's side of a failed launch (BTN-2734): the sessions it sees, its launch log and its settings. */
export interface HubLaunches {
  of(project: string, task: string, sessionId: string): FailedLaunch | undefined
  /** The launch log entry with what its session was launched on, where it starts one. */
  stamped(entry: LaunchEntry): LaunchEntry
}

export function hubLaunches(ctx: FailedLaunchContext): HubLaunches {
  // The level of the machine the task is bound to stands between the task's run and the settings (BTN-2106).
  const settingsOf = (project: string, task: string) => {
    const { assignments, runLevels } = ctx.machineLink
    const machine = assignments.machineOf(project, task)
    const levels = machine === undefined || machine === '' || machine === ctx.machineLink.own() ? undefined : runLevels.all()[machine]
    return levels === undefined || ctx.demo.owns(project) ? runOf(ctx, project) : runSettings(ctx.configStore.current, project, levelsOn(levels, project))
  }
  const signature = (project: string, task: string): string => launchSignature(ctx.runOfTask(project, task), settingsOf(project, task))
  const of = failedLaunches({
    view: (task, sessionId) => ctx.machineLink.sessions.sessions().find((view) => view.sessionId === sessionId && view.task === task),
    entries: () => ctx.launches,
    signature,
    answers: (project, task) => {
      const settings = settingsOf(project, task)
      const run = ctx.runOfTask(project, task)
      const key = run?.account?.key ?? settings.accounts[settings.provider]
      const entry = ctx.account.view.accounts.find((each) => each.key === key)
      return entry !== undefined && onlyCopilot(entry) && !copilotOff(entry)
    },
  })
  return {
    of,
    stamped: (entry) => (startsSession(entry) ? { ...entry, run: signature(entry.project, entry.task) } : entry),
  }
}
