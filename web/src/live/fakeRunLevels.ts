import { notice } from '../../../src/notice/notice.js'
import { isEmptyLevel, type MachineLevels, type RunLevel } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'

const LAPTOP = 'machine-1'
const DESKTOP = 'machine-2'

/**
 * `?machineLaunch=levels|refused` (BTN-2106), with a `?machines=pooled…` mode: the laptop has a profile of its own and
 * ABC an account on it, the desktop inherits everything. `refused` — neither takes ABC's tasks: the laptop has no such
 * account, the desktop's profile and ABC's account on it are of different agents.
 */
export function withRunLevels(state: EvenKeelState, mode: string | null): EvenKeelState {
  if (mode !== 'levels' && mode !== 'refused') return state
  const account = { provider: 'claude', key: 'jane.roe' }
  const laptop: MachineLevels = { own: { profile: 'quick', account: null }, projects: { ABC: { profile: null, account } } }
  if (mode === 'levels') return { ...state, runLevels: { [LAPTOP]: laptop } }
  const email = 'jane.roe@example.com'
  return {
    ...state,
    runLevels: { [LAPTOP]: laptop, [DESKTOP]: { own: { profile: 'sol', account: null }, projects: { ABC: { profile: null, account } } } },
    runBlocks: {
      [LAPTOP]: { ABC: notice('machines.accountAbsent', { account: email, machine: LAPTOP, name: 'Example laptop' }) },
      [DESKTOP]: {
        ABC: notice('machines.profileAgent', { task: state.config.projects.ABC?.name ?? 'ABC', agent: 'Codex', account: email, accountAgent: 'Claude', machine: DESKTOP, name: 'Example desktop' }),
      },
    },
  }
}

/** `machines/run`: the level saved or, with both halves `null`, dropped; the machine's reasons go, as its next facts bring new ones. */
export function fakeRunLevelCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'machines/run') return null
  const machine = String(body.machine)
  const level: RunLevel = { profile: (body.profile ?? null) as string | null, account: (body.account ?? null) as RunLevel['account'] }
  const before = state.runLevels?.[machine] ?? { projects: {} }
  const project = body.project === undefined ? null : String(body.project)
  const own = project === null ? level : before.own
  const projects = { ...before.projects, ...(project !== null && { [project]: level }) }
  const next: MachineLevels = {
    ...(own !== undefined && !isEmptyLevel(own) && { own }),
    projects: Object.fromEntries(Object.entries(projects).filter(([, each]) => !isEmptyLevel(each))),
  }
  const { [machine]: _, ...blocks } = state.runBlocks ?? {}
  return { ...state, runLevels: { ...state.runLevels, [machine]: next }, runBlocks: blocks }
}

/** The machines' levels after a profile is removed: `change` on each. */
export function changedRunLevels(levels: Record<string, MachineLevels>, change: (level: RunLevel) => RunLevel): Record<string, MachineLevels> {
  const changed = ({ own, projects }: MachineLevels): MachineLevels => ({
    ...(own !== undefined && { own: change(own) }),
    projects: Object.fromEntries(Object.entries(projects).map(([id, level]) => [id, change(level)])),
  })
  return Object.fromEntries(Object.entries(levels).map(([machine, each]) => [machine, changed(each)]))
}
