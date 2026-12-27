import { useRef, useState } from 'react'
import { SYSTEM_NAMES, SYSTEMS, systemEntry, type MachineChoice } from '../../../src/machine/choice.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { anyForAll, listedMachines, MACHINES_SHOWN, pickerOf, systemsOf, withMachine, withSystem } from '../machineChoice.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { Tipped } from '../ui/Tipped.js'
import './machinePicker.css'

interface Props {
  project: string
  choice: MachineChoice
  /** What the choice was before the presses: a machine of it gone from the project stays, so it can be ticked back. */
  before: MachineChoice
  /** The choice is not the task's own: its ticks are paler. */
  inherited?: boolean
  disabled?: boolean
  /** Every system has its button, not only those of the project's machines and those picked. */
  everySystem?: boolean
  /** The line where no machine of the project has a system asked for. */
  missing: (systems: string) => string
  onPick: (choice: string[]) => void
}

/**
 * Where a task or the tasks of a component run (BTN-2512): "any" or systems in a row, the project's machines with ticks
 * under it. The first five and every ticked one are shown, the rest behind "N more"; a row once shown stays.
 */
export function MachinePicker({ project, choice: asked, before, inherited = false, disabled = false, everySystem = false, missing, onPick }: Props) {
  const { state } = useLive()
  const [all, setAll] = useState(false)
  const seen = useRef(new Set<string>())
  if (state === null) return null

  const pool = state.pools?.[project] ?? []
  const listed = listedMachines(state, project)
  const systems = systemsOf(state)
  const choice = anyForAll(asked)
  const picker = pickerOf(choice, listed, systems, before)
  const shown = picker.machines.filter(({ id, ticked }, index) => all || index < MACHINES_SHOWN || ticked || seen.current.has(id))
  for (const { id } of shown) seen.current.add(id)
  const hidden = picker.machines.length - shown.length
  const words = t.machines.choice

  const system = (key: string, name: string, on: boolean, next: () => string[]) => (
    <button key={key} type="button" className={on ? 'machine-picker__system machine-picker__system--on' : 'machine-picker__system'} aria-pressed={on} disabled={disabled} onClick={() => onPick(next())}>
      {name}
    </button>
  )
  return (
    <div className={inherited ? 'machine-picker machine-picker--inherited' : 'machine-picker'}>
      <div className="machine-picker__systems" role="group" aria-label={words.systems}>
        {system('any', words.any, choice.length === 0, () => [])}
        {(everySystem ? SYSTEMS : picker.systems).map((each) =>system(each, SYSTEM_NAMES[each], choice.includes(systemEntry(each)), () => withSystem(choice, each, systems)))}
      </div>
      {shown.map(({ id, ticked }) => (
        <label key={id} className="machine-picker__machine">
          <input type="checkbox" checked={ticked} disabled={disabled} onChange={() => onPick(withMachine(choice, id, listed, systems))} />
          <MachineMark id={id} />
          <span className="machine-picker__name" title={state.machineNames?.[id] ?? id}>
            {state.machineNames?.[id] ?? id}
          </span>
          {!pool.includes(id) && (
            <Tipped tip={listed.includes(id) ? t.card.run.turnedOffTip : t.card.run.offPoolTip} inline>
              <span className="tag">{listed.includes(id) ? t.card.run.turnedOff : t.card.run.offPool}</span>
            </Tipped>
          )}
        </label>
      ))}
      {hidden > 0 && (
        <button type="button" className="link-button machine-picker__more" onClick={() => setAll(true)}>
          {words.more(hidden)}
        </button>
      )}
      {picker.missing !== null && (
        <p className="machine-picker__missing" role="status">
          {missing(picker.missing)}
        </p>
      )}
    </div>
  )
}
