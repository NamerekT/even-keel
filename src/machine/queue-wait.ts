import { laneMachine } from '../chain/lanes.js'
import type { ChainMachines, ChainState } from '../chain/model.js'
import { notice, type Notice } from '../notice/notice.js'
import type { StrandedTask } from '../state.js'

/**
 * Why a queued project waits while a machine of its pool has a free place (BTN-1975), by project: its tasks are held by
 * machines off the link, which `placeFor` gives no other machine. A project with no free place only waits its turn and
 * is not here.
 */
export function queueWaits(
  state: Pick<ChainState, 'queue' | 'active'>,
  machines: ChainMachines,
  stranded: Record<string, Record<string, StrandedTask>>,
  names: Record<string, string>,
): Record<string, Notice> {
  const waits: Record<string, Notice> = {}
  for (const project of state.queue) {
    const held = Object.entries(stranded[project] ?? {})
    if (held.length === 0) continue
    const free = machines.list().some(({ id, capacity }) => machines.serves(project, id) && state.active.filter((chain) => laneMachine(chain, machines) === id).length < capacity)
    if (!free) continue
    const holders = [...new Set(held.map(([, task]) => task.machine))]
    waits[project] = notice('chain.queueHeldAway', {
      name: holders.map((id) => names[id] ?? id).join(', '),
      machine: holders[0]!,
      tasks: held.map(([task]) => task),
    })
  }
  return waits
}
