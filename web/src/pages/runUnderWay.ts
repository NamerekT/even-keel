import { latestFamily } from '../../../src/agent/models-dev.js'
import { linkedNames } from '../../../src/agent/model-links.js'
import { fits } from '../../../src/machine/choice.js'
import { runChoice } from '../../../src/sessions/launch.js'
import { isEmptyProfile, profileOf } from '../../../src/sessions/profiles.js'
import { levelsOn, type TaskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { accountName, agentLabel, shortAccountName } from '../accountName.js'
import { t } from '../i18n/index.js'
import { laneOfTask, lanesOf } from '../lanes.js'
import { systemsOf } from '../machineChoice.js'
import { modelTitle } from '../ui/modelLabel.js'
import { launchSettings } from './launchChoice.js'

export interface RunUnderWay {
  /** What the task's live session runs on and what the next one would, by name; `null` — the same, or not known. */
  launch: { now: string; next: string } | null
  /** The session's machine by name, where the task is pinned to others; `null` — it is not. */
  machine: string | null
}

const NOTHING: RunUnderWay = { launch: null, machine: null }

/** What stays as it is while the task's session goes on, though `run` says otherwise (BTN-2511). */
export function runUnderWay(state: EvenKeelState, project: string, task: string, run: TaskRun): RunUnderWay {
  const session = state.sessions.findLast((view) => view.task === task && view.lamp !== 'finished' && view.ended !== true)
  if (session === undefined) return NOTHING
  const machine =
    state.taskSessions[task]?.find((each) => each.sessionId === session.sessionId)?.machine ?? (laneOfTask(lanesOf(state.chain, project), task)?.machine || undefined) ?? state.ownMachine
  return {
    launch: launchUnderWay(state, project, session, machine, run),
    // The machines of its component move no started task (BTN-2512), so only its own choice is told.
    machine: machine === undefined || fits(run.machines ?? [], machine, systemsOf(state)) ? null : (state.machineNames?.[machine] ?? machine),
  }
}

function launchUnderWay(state: EvenKeelState, project: string, session: SessionView, machine: string | undefined, run: TaskRun): RunUnderWay['launch'] {
  const { config, account: view } = state
  const own = machine === undefined ? undefined : state.runLevels?.[machine]
  const above = launchSettings(config.profiles, config.shared, config.projects[project], own === undefined ? {} : levelsOn(own, project))
  const next = runChoice(run, above, () => true, linkedNames(state.modelNames, state.modelLacks))
  const entry = view.accounts.find((each) => each.agent === next.provider && each.key === next.account)
  const email = entry?.status?.email ?? entry?.lastEmail ?? null

  const otherAgent = session.agent !== next.provider
  const otherModel = !otherAgent && session.model !== null && next.model !== null && !sameLaunchModel(next.provider, session.model, next.model)
  const otherEffort = !otherModel && !otherAgent && session.effort !== null && next.effort !== null && session.effort !== next.effort
  const otherAccount = !otherAgent && session.account !== null && email !== null && session.account !== email
  if (!otherAgent && !otherModel && !otherEffort && !otherAccount) return null

  const ran = view.accounts.find((each) => each.agent === session.agent && each.status?.email === session.account)
  const named = (name: string, details: (string | null)[]) => {
    const said = details.filter((each) => each !== null)
    return said.length === 0 ? name : `${name} (${said.join(', ')})`
  }
  const details = (effort: string | null, account: string | null) => [otherEffort ? effort : null, otherAccount ? account : null]
  const agent = agentLabel(session.agent)
  const account = ran === undefined ? session.account : shortAccountName(ran, view.accounts)
  return {
    now: named(session.model === null ? agent : modelTitle(session.model), [otherAgent && session.model !== null ? agent : null, ...details(session.effort, account)]),
    next: named(launchName(config.profiles, run, above.chosen, next.model), [otherAgent ? agentLabel(next.provider) : null, ...details(next.effort, entry === undefined ? next.account : shortAccountName(entry, view.accounts))]),
  }
}

/** The profile and the account a new session of the task starts on, by name (BTN-2734). */
export function nextLaunch(state: EvenKeelState, project: string, task: string): { name: string; account: string } {
  const { config, account: view } = state
  const machine = laneOfTask(lanesOf(state.chain, project), task)?.machine || state.ownMachine
  const own = machine === undefined ? undefined : state.runLevels?.[machine]
  const above = launchSettings(config.profiles, config.shared, config.projects[project], own === undefined ? {} : levelsOn(own, project))
  const run = state.runs[project]?.[task]
  const next = runChoice(run, above, () => true, linkedNames(state.modelNames, state.modelLacks))
  const entry = view.accounts.find((each) => each.agent === next.provider && each.key === next.account)
  // The name stands inside a sentence: a setup with no profile goes by what it runs, not by the field's caption.
  const custom = run !== undefined && run.profile === null && !isEmptyProfile(run)
  const profile = custom ? null : (run?.profile ?? above.chosen)
  const name = profile === null ? (next.model === null ? agentLabel(next.provider) : modelTitle(next.model)) : launchName(config.profiles, run, above.chosen, next.model)
  return { name, account: entry === undefined ? next.account : accountName(entry, view.accounts) }
}

function launchName(profiles: EvenKeelState['config']['profiles'], run: TaskRun | undefined, above: string | null, model: string | null): string {
  if (run !== undefined && run.profile === null && !isEmptyProfile(run)) return t.launch.ownName
  const chosen = run?.profile ?? above
  if (chosen === null) return model === null ? t.launch.noProfile : modelTitle(model)
  return profileOf(profiles, chosen)?.name ?? t.launch.gone
}

/** A model's id as every agent writes it: no route, no window, no date, dashes for dots. */
const plain = (model: string): string => model.trim().toLowerCase().replace(/\[.*\]$/, '').replace(/:free$/, '').replace(/^.*\//, '').replace(/-20\d{6}$/, '').replaceAll('.', '-')

/**
 * Whether a session's model, as its transcript names it, is the one a launch asks for: an alias or the latest of a
 * family is any version of it, since the page does not know which one that was at the start.
 */
export function sameLaunchModel(provider: string, ran: string, wanted: string): boolean {
  const [one, other] = [plain(ran), plain(wanted)]
  if (one === other) return true
  const family = latestFamily({ provider, model: other }) ?? (/\d/.test(other) ? null : other)
  if (family === null) return false
  const words = one.split('-')
  return family.split('-').every((word) => words.includes(word))
}
