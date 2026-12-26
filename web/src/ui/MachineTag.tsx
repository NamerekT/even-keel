import { Fragment } from 'react'
import { Link } from 'react-router'
import { t } from '../i18n/index.js'
import type { TaskMachine } from '../lanes.js'
import { machinePath } from '../machineColor.js'
import { MachineMark, SystemMark, useMachineWords } from './MachineIcon.js'

/** Why a pinned task waits that its machines' tag shows (`PinWait`): busy, off the link, or turned off in the project. */
export type TagWait = 'busy' | 'offline' | 'off'

/**
 * The machines a task ran on (BTN-993, `taskMachines`): `Workstation → Home server`, the whole of it in the tip. Each
 * name has its machine's icon before it (BTN-1595) and opens the machine's page (BTN-1272); a click does not open the
 * task. Inside a button (a chat card, BTN-1614) `title` replaces the chain's tip and the names are no links. A pinned
 * task waiting for its machines (`wait`, BTN-1807) has the reason on the tip's second line; machines off the link
 * or turned off dim the tag. "Any Windows" (BTN-2512) has the system's sign and no page to open; the tip of a choice of
 * the task's component (`from`) names the component.
 */
export function MachineTag({ machines, pinned = false, from, wait, title }: { machines: TaskMachine[]; pinned?: boolean; from?: string | undefined; wait?: TagWait | undefined; title?: string }) {
  const words = useMachineWords()
  // The machines a task is pinned to (BTN-1623) are a choice, not a path: a comma between them, not an arrow.
  const between = pinned ? ', ' : ' → '
  const text = machines.map((machine) => (machine.system === undefined ? `${machine.name} (${words(machine.id)})` : machine.name)).join(between)
  const why = `${from === undefined ? '' : `\n${t.chain.machinesFrom(from)}`}${wait === undefined ? '' : `\n${t.chain.pinWait[wait]}`}`
  return (
    <span
      className={wait === 'offline' || wait === 'off' ? 'machine-tag machine-tag--offline block__machine' : 'machine-tag block__machine'}
      title={title ?? `${pinned ? t.chain.machinesPinned : t.chain.machinesTitle}: ${text}${why}`}
    >
      {machines.map((machine, index) => {
        const body = <>
          {machine.system === undefined ? <MachineMark id={machine.id} color={machine.color} /> : <SystemMark system={machine.system} />}
          <span className="machine-tag__name">{machine.name}</span>
        </>
        return (
          <Fragment key={`${machine.id}-${index}`}>
            {index > 0 && <span className={pinned ? 'machine-tag__between machine-tag__between--comma' : 'machine-tag__between'}>{between}</span>}
            {title !== undefined || machine.system !== undefined ? <span className="machine-tag__link">{body}</span> : (
              <Link to={machinePath(machine.id)} className="machine-tag__link" onClick={(event) => event.stopPropagation()}>
                {body}
              </Link>
            )}
          </Fragment>
        )
      })}
    </span>
  )
}
