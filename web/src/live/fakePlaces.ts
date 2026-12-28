import type { MachineKind } from '../../../src/state.js'
import { machineColors } from '../../../src/link/colors.js'
import { machineSystems } from '../../../src/machine/choice.js'
import { notice } from '../../../src/notice/notice.js'
import { taskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { isOpen } from '../../../src/tracker/model.js'
import { taskPlace, missingSystems } from '../machineChoice.js'
import { fakeComponentMachines } from './fakeComponents.js'

const PC = 'pc'
const POOL: Record<string, [name: string, kind: MachineKind]> = {
  [PC]: ['Workstation', { platform: 'win32' }],
  srv: ['home-server', { platform: 'linux' }],
  lap: ['Example laptop', { platform: 'darwin' }],
  ...Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`node-${index + 1}`, [`build-node-${index + 1}`, { platform: 'linux' }]])),
}
const LONG_MACHINE = 'example-build-server-in-the-basement-of-the-office'
const LONG_COMPONENT = 'Desktop app for Windows, Linux and macOS'

/**
 * `?chain=systems` (BTN-2512): the project ABC has a machine of each system, the component Server runs on any Windows and
 * UI on the laptop and any Linux; of Server's tasks ABC-9 has "any" of its own and ABC-13 no choice, UI's ABC-14 has the
 * home server.
 * `systemsMany` — twelve machines, `systemsOne` — the hub's alone, `systemsNoWindows` — no Windows machine, so Server's
 * tasks wait, `systemsNoMac` — no macOS machine, `systemsLong` — long names, `systemsStays` — the current task's session
 * asked for macOS and stays, with work in its folder (BTN-2513). `false` — another mode.
 */
export function fakePlaces(state: EvenKeelState, mode: string): boolean {
  if (!/^systems(Many|One|NoWindows|NoMac|Long|Stays)?$/.test(mode)) return false
  const ids = Object.keys(POOL)
  const pool = mode === 'systemsMany' ? ids : mode === 'systemsOne' ? [PC] : mode === 'systemsNoWindows' ? ids.slice(1, 3) : ids.slice(0, mode === 'systemsNoMac' ? 2 : 3)
  const hub = mode === 'systemsNoWindows' ? 'srv' : PC
  state.machineNames = Object.fromEntries(pool.map((id) => [id, mode === 'systemsLong' && id === PC ? LONG_MACHINE : POOL[id]![0]]))
  state.machineColors = machineColors(pool.map((id) => ({ id })))
  state.machineKinds = Object.fromEntries(pool.map((id) => [id, POOL[id]![1]]))
  state.ownMachine = hub
  state.liveMachines = pool
  state.pools = { ABC: pool }
  state.projectMachines = { ABC: pool }
  // The components live until the page reloads: what another mode gave them is taken back.
  if (mode === 'systemsOne') {
    fakeComponentMachines(state, 'ABC', { Server: { machines: [] }, UI: { machines: [] } })
    return true
  }
  fakeComponentMachines(state, 'ABC', { Server: { machines: ['os:windows'], ...(mode === 'systemsLong' && { name: LONG_COMPONENT }) }, UI: { machines: mode === 'systemsNoMac' ? ['os:linux'] : ['lap', 'os:linux'] } })
  state.runs = { ...state.runs, ABC: { ...state.runs['ABC'], 'ABC-9': taskRun({ machines: [] }), 'ABC-14': taskRun({ machines: ['srv'] }) } }
  const systems = machineSystems(state.machineKinds)
  // A task already launched stays where it is and waits for nothing.
  const waiting = state.tasks.filter((task) => task.project === 'ABC' && isOpen(task.status) && (state.taskSessions[task.id] ?? []).length === 0 && missingSystems(taskPlace(state, 'ABC', task.id).choice, pool, systems) !== null)
  state.pinWaits = { ABC: Object.fromEntries(waiting.map((task) => [task.id, 'none' as const])) }
  if (mode === 'systemsStays') askElsewhere(state)
  return true
}

function askElsewhere(state: EvenKeelState): void {
  const current = state.chain.active.find((lane) => lane.project === 'ABC')?.current
  if (current == null) return
  const { task } = current
  state.sessions = state.sessions.map((each) => (each.task === task ? { ...each, lamp: 'waiting' as const, asking: false, ask: null, waitingFor: null, marked: true as const } : each))
  current.stays = { at: null, why: notice('chain.staysWork', { task, to: 'macOS' }), choice: null }
}
