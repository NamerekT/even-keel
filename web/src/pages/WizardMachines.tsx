import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { EvenKeelState, MachineCard } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { AgentIcon } from '../layout/accountParts.js'
import { useMachines } from '../layout/AddMachineDialog.js'
import { spanOf } from '../layout/MachinePanel.js'
import { useNow } from '../layout/useNow.js'
import { every } from '../live/background.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { useOpenSignIn } from '../signin/open.js'
import { machineAccounts, osLabel } from '../machineAdd.js'
import { Band } from '../ui/blocks.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { AddOnButton } from './FixButtons.js'
import type { WizardFields } from './projectWizard.js'
import { FieldHead } from './settingsParts.js'
import { alsoMachines, machineFolder, NEW_PICK, pickedMachines, rowState, wizardMachines, type MachinePick, type WizardMachine } from './machinePicks.js'
import { MachineFolderField, useFolderAnswers, type FolderAnswers, type FolderAsk } from './MachineFolderField.js'
import './wizardMachines.css'

const REREAD_MS = 15_000

/** The hub's machines for the block "Machines" (BTN-1297): the header's cards with each machine's report, read again as machines come and go. */
export function useWizardMachines(state: EvenKeelState): WizardMachine[] {
  const { read, onMachines } = useLive()
  const views = useMachines()
  const [cards, setCards] = useState<MachineCard[]>([])
  useEffect(() => {
    let live = true
    const load = () => void read<MachineCard[]>('machines/cards', {}).then((next) => live && setCards(next), () => {})
    load()
    const off = onMachines(load)
    const stop = every(load, REREAD_MS)
    return () => {
      live = false
      off()
      stop()
    }
    // `useLive` gives new functions each render; the source behind them is one.
  }, [])
  return useMemo(() => wizardMachines(cards, views ?? [], state.platform), [cards, views, state.platform])
}

/** What each ticked machine's folder is now (BTN-1297), by machine; a machine absent from the answers is being asked. */
export function useFolderProbes(fields: WizardFields, machines: WizardMachine[], remote: string | null, hubName: string): FolderAnswers {
  const asks = pickedMachines(fields, machines, remote).flatMap((machine): FolderAsk[] => {
    const folder = machineFolder(fields.machines[machine.id]!, machine, hubName)
    return folder === null || remote === null ? [] : [{ id: machine.id, machine: machine.id, folder, remote }]
  })
  return useFolderAnswers(asks)
}

export interface MachinesBlockProps {
  state: EvenKeelState
  fields: WizardFields
  set: (change: Partial<WizardFields>) => void
  machines: WizardMachine[]
  /** The project's main machine as it stands (`mainOf`): the one picked, or the hub. */
  main: WizardMachine
  remote: string | null
  /** The main machine's folder name, a machine's folder name while its own is blank. */
  hubName: string
  probes: FolderAnswers
  /** Said under a ticked machine's full path left blank, once "Add" was pressed. */
  lack?: string
}

const agentName = (agent: string): string => t.account.agents[agent as keyof typeof t.account.agents] ?? agent

/** The system's name alone, as a label: "Linux", not its release. */
const systemOf = (os: string): string => osLabel(os.split(' ')[0] ?? os)

/** A machine's head in either list: its mark and name, its system, whether it is online, its agents; `control` before them. */
function MachineHead({ machine, control, why, now }: { machine: WizardMachine; control: ReactNode; why: ReactNode; now: Date }) {
  const words = t.pool.wizard
  return (
    <label className="wizard-machines__head">
      {control}
      <MachineMark id={machine.id} color={machine.color} />
      <span className="wizard-machines__name">{machine.name}</span>
      {machine.own && <span className="tag">{words.own}</span>}
      {machine.os !== null && <span className="tag">{systemOf(machine.os)}</span>}
      {machine.online ? (
        <span className="chip wizard-machines__online">{words.online}</span>
      ) : (
        <span className="wizard-machines__muted">
          {machine.offlineSince === null ? t.machinePanel.offlineUnknown : t.machinePanel.offline(spanOf(now.getTime() - machine.offlineSince))}
        </span>
      )}
      {machine.online && machine.agents.map((agent) => <span key={agent} className="tag">{agentName(agent)}</span>)}
      {machine.online && machine.agents.length === 0 && <span className="chip chip--paused">{words.noAgent}</span>}
      {why !== null && <span className="wizard-machines__why">{why}</span>}
    </label>
  )
}

const rowClass = (open: boolean): string => `wizard-machines__machine${open ? '' : ' wizard-machines__machine--off'}`

/**
 * The wizard's block "Machine" (BTN-2092), over the field of the folder or address: the project's main machine, one of
 * the hub's machines by a radio, the hub by default. The field is read there; a machine offline or without a folder of
 * projects cannot be picked. The view does not change with what the field holds.
 */
export function MainMachineBlock({ state, fields, set, machines, main }: Pick<MachinesBlockProps, 'state' | 'fields' | 'set' | 'machines' | 'main'>) {
  const words = t.pool.wizard
  const now = useNow(60_000)
  return (
    <div className="settings__field wizard-machines" role="radiogroup" aria-label={words.mainTitle}>
      <FieldHead label={words.mainTitle} hint={words.mainHint} />
      <ul className="wizard-machines__list">
        {machines.map((machine) => {
          const why = rowState(machine)
          const picked = machine.id === main.id
          const radio = (
            <input
              type="radio"
              name="wizard-main"
              checked={picked}
              disabled={why !== 'open'}
              aria-label={words.mainPick(machine.name)}
              onChange={() => set({ main: machine.own ? '' : machine.id, mainRoot: '' })}
            />
          )
          return (
            <li key={machine.id} className={rowClass(why === 'open')}>
              <MachineHead machine={machine} control={radio} why={why === 'noRoot' ? words.noRoot : null} now={now} />
              {picked && !machine.own && machine.agents.length === 0 && (
                <div className="wizard-machines__body">
                  <SignInBand state={state} machine={machine} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * The wizard's block "Also on machines" (BTN-1297, BTN-2092), under the field: every machine but the main one with a
 * box, the ticked ones open with their folder and what is there now; the hub among them while the main machine is
 * elsewhere, with no folder to type — it clones its own copy. Shown once the folder is read, with or without an
 * address on a git server (the block "Git server" asks for one, BTN-2728); hidden, its ticks are kept. A machine off
 * the link is connected later in the project's "Machines" tab.
 */
export function AlsoMachinesBlock({ state, fields, set, machines, hubName, probes, lack }: Omit<MachinesBlockProps, 'main' | 'remote'>) {
  const words = t.pool.wizard
  const now = useNow(60_000)
  const pickOf = (id: string): MachinePick => fields.machines[id] ?? NEW_PICK
  const change = (id: string, patch: Partial<MachinePick>) => set({ machines: { ...fields.machines, [id]: { ...pickOf(id), ...patch } } })
  return (
    <div className="settings__field wizard-machines">
      <FieldHead label={words.title} hint={words.hint} />
      <ul className="wizard-machines__list">
        {alsoMachines(fields, machines).map((machine) => {
          const why = rowState(machine)
          const pick = pickOf(machine.id)
          const on = pick.on && why === 'open'
          const box = (
            <input
              type="checkbox"
              checked={on}
              disabled={why !== 'open'}
              aria-label={words.tick(machine.name)}
              onChange={(event) => change(machine.id, { on: event.target.checked })}
            />
          )
          return (
            <li key={machine.id} data-machine={machine.id} className={rowClass(why === 'open')}>
              <MachineHead machine={machine} control={box} why={why === 'open' ? null : why === 'offline' ? words.offlineNote : words.noRoot} now={now} />
              {on && !machine.own && (
                <div className="wizard-machines__body">
                  <MachineFolderField
                    labels={{ folder: words.folderOf(machine.name), path: words.pathOf(machine.name) }}
                    place={machine}
                    pick={pick}
                    hubName={hubName}
                    probe={probes.answers[machine.id]}
                    lack={lack}
                    onChange={(patch) => change(machine.id, patch)}
                    onRecheck={() => probes.again(machine.id)}
                  />
                  {machine.agents.length === 0 && <SignInBand state={state} machine={machine} />}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** An account in the pick of "Sign in on X": its agent's icon, named for a screen reader, before its e-mail (BTN-1380). */
export function AccountPickLabel({ agent, name }: { agent: string; name: string }) {
  return (
    <>
      <span className="wizard-machines__agent" role="img" aria-label={agentName(agent)}>
        <AgentIcon agent={agent} />
      </span>
      {name}
    </>
  )
}

/**
 * A machine with no agent signed in (BTN-1297): the project connects, its tasks wait. "Sign in on X" signs a hub
 * account in there as its row on the accounts page does (the sign-in window); several
 * accounts — a pick first; none to carry — "Add account" with the machine picked.
 */
function SignInBand({ state, machine }: { state: EvenKeelState; machine: WizardMachine }) {
  const words = t.pool.wizard
  const { send, sending } = useCommand()
  const open = useOpenSignIn()
  const [picking, setPicking] = useState(false)
  const signIn = state.machineSignIns?.find((each) => each.machine === machine.id)
  const rows = signIn === undefined ? [] : machineAccounts(state.account.accounts, signIn).flatMap((row) => (row.gap === null ? [] : [{ ...row, gap: row.gap }]))
  const busy = sending || (signIn !== undefined && signIn.login !== null)
  // A CLI folder already signed in as the account is added as it is (BTN-1568), else the sign-in window runs there.
  const login = ({ entry, gap }: (typeof rows)[number]) => {
    if (gap.global !== undefined) return void send('machines/useGlobal', { machine: gap.machine, agent: entry.agent })
    open({ on: gap.machine, agent: entry.agent, account: entry.status?.email ?? entry.key, ...(gap.account !== undefined && { folder: gap.account }) })
  }
  const label = words.signIn(machine.name)
  const action =
    rows.length === 0 ? (
      <AddOnButton machine={machine.id} className="button button--small" label={label} disabled={busy} />
    ) : (
      <button type="button" className="button button--small" disabled={busy} aria-expanded={rows.length > 1 ? picking : undefined} onClick={() => (rows.length === 1 ? login(rows[0]!) : setPicking(!picking))}>
        {label}
      </button>
    )
  return (
    <Band tone="warn" action={action} className="wizard-machines__band">
      {words.noAgentNote(machine.name)}
      {picking && rows.length > 1 && (
        <span className="wizard-machines__accounts" role="group" aria-label={words.pickAccount}>
          {rows.map((row) => (
            <button key={`${row.entry.agent} ${row.entry.key}`} type="button" className="button button--small wizard-machines__account" disabled={busy} onClick={() => login(row)}>
              <AccountPickLabel agent={row.entry.agent} name={row.entry.status?.email ?? row.entry.key} />
            </button>
          ))}
        </span>
      )}
    </Band>
  )
}
