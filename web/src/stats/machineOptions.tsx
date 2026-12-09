import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { Select, type SelectOption } from '../ui/Select.js'
import { formatDay, localDay } from './period.js'

type Machines = Pick<EvenKeelState, 'machineNames' | 'liveMachines' | 'machineRevoked'>

/**
 * The machines of the Machine filter on Leaks and /stats (BTN-2047): the live ones first, as the machines panel orders
 * them; then a gone one only with sessions in the period (`inPeriod`), the latest revoked first and marked by the day;
 * the address's `picked` stays shown either way. `machineNames` keeps every machine ever joined, so it alone would list
 * one name per rejoin.
 */
export function machineOptions(state: Machines, inPeriod: readonly string[] | undefined, picked: string | undefined, now = new Date()): SelectOption[] {
  const names = state.machineNames ?? {}
  const revoked = state.machineRevoked ?? {}
  const live = state.liveMachines ?? Object.keys(names)
  const gone = (inPeriod ?? []).filter((id) => !live.includes(id) && names[id] !== undefined).sort((a, b) => (revoked[b] ?? 0) - (revoked[a] ?? 0))
  const ids = [...live, ...gone]
  if (picked !== undefined && !ids.includes(picked)) ids.push(picked)
  return ids.map((id) => {
    const at = revoked[id]
    if (at === undefined) return { value: id, label: names[id] ?? id }
    const day = localDay(new Date(at))
    const mark = t.stats.machineRevoked(formatDay(day, day.slice(0, 4) !== localDay(now).slice(0, 4)))
    return { value: id, label: names[id] ?? id, aside: <span className="select__aside">{mark}</span>, keywords: mark }
  })
}

/** The Machine filter of Leaks and /stats; nothing while there is only one machine to pick and none is picked. */
export function MachineSelect(props: {
  state: Machines
  inPeriod: readonly string[] | undefined
  value: string | undefined
  onChange: (machine: string | undefined) => void
  className: string
}) {
  const options = machineOptions(props.state, props.inPeriod, props.value)
  if (options.length < 2 && props.value === undefined) return null
  return (
    <label className={props.className}>
      {t.stats.machine}
      <Select value={props.value ?? ''} options={[{ value: '', label: t.stats.all }, ...options]} onChange={(machine) => props.onChange(machine || undefined)} />
    </label>
  )
}
