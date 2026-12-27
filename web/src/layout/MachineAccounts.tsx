import { useLocation } from 'react-router'
import type { MachineCard, MachineSignIn } from '../../../src/state.js'
import { accountOutOn, allMachinesLevels } from '../allMachinesHeader.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { machineAccountsEmpty } from '../machineAdd.js'
import { launchLevelsOn, machineAccountView, machineLevels, machineUses } from '../machineAccountView.js'
import type { MachineGap } from '../machineSignIn.js'
import type { Send } from './accountParts.js'
import { useOpenSignIn } from '../signin/open.js'
import { Tipped } from '../ui/Tipped.js'
import { AccountBlock } from './AccountBlock.js'
import { FolderSignIn } from './MachineFolderSignIn.js'
import { useMachineFilter } from './MachineFilter.js'
import { machineSend, machineSwitchOff, type MachineRows } from './machineRows.js'
import './machineAccounts.css'

/**
 * The header's accounts block in a machine's view: a machine elsewhere's is the hub's own block over its accounts
 * (BTN-1570); "All machines" the hub's block too (BTN-1805). The own machine's view keeps the hub's own block (`AccountBlock`).
 */
export function MachineAccountsBlock({ now, project }: { now: Date; project?: string }) {
  const { selected } = useMachineFilter()
  return selected === null ? <AllMachines now={now} project={project} /> : <MachineBlock card={selected} now={now} project={project} />
}

/** The hub's block over the machine's accounts: the hub's launch levels as the machine takes them, its accounts' drawer. */
function MachineBlock({ card, now, project }: { card: MachineCard; now: Date; project?: string }) {
  const rows = useMachineRows(card, project)
  const { state } = useLive()
  if (rows === null || state === null) return null
  const levels = machineLevels(project === undefined ? [{ account: rows.hub.active, source: 'shared' }] : launchLevelsOn(state, card.id, project), rows)
  return <AccountBlock account={rows.view} limits={null} now={now} levels={levels.length > 0 ? levels : [{ account: rows.view.active, source: 'shared' }]} machine={rows} />
}

/**
 * "All machines" (BTN-1805): the hub's block, its levels as the hub's view has them unless the machines run the project
 * on different accounts (`allMachinesLevels`), with a lamp where the shown account is signed out on a machine.
 */
function AllMachines({ now, project }: { now: Date; project?: string }) {
  const { cards } = useMachineFilter()
  const { state } = useLive()
  const focus = decodeURIComponent(useLocation().hash.slice(1))
  if (state === null) return null
  const levels = allMachinesLevels(state, project, focus)
  const out = accountOutOn(state, cards, project, levels?.[0]?.account ?? state.account.active)
  return <AccountBlock account={state.account} limits={state.limits} now={now} levels={levels} out={out} />
}

/** Why a machine lists no account: none yet before its first snapshot, else none at all. */
export function machineAccountsNone(card: MachineCard, signIns: MachineSignIn[] | undefined): string {
  const view = t.machinePanel.view
  return !card.own && machineAccountsEmpty(card.id, signIns) === 'waiting' ? view.accountsNone : view.accountsEmpty(card.name)
}

/**
 * A machine elsewhere's accounts for the hub's blocks (BTN-1570): its view (`machineAccountView`), where it takes each
 * account over `project` or, without one, over each project it is on, and its "Sign in" through `machines/login`; every
 * sign-in runs on the machine, followed by `MachineLoginDialog`.
 */
export function useMachineRows(card: MachineCard, project?: string): MachineRows | null {
  const { state } = useLive()
  const { cards } = useMachineFilter()
  const { send, sending, failure } = useCommand()
  if (state === null) return null
  const hub = state.account
  const signIns = state.machineSignIns
  const signIn = signIns?.find((each) => each.machine === card.id)
  const online = signIn?.online ?? card.online
  const busy = sending || signIn?.login != null
  const accounts = machineAccountView(hub, card, signIn, cards)
  const projects = project === undefined ? card.projects.filter((each) => each.enabled).map((each) => each.project) : [project]
  const levels = Object.fromEntries(projects.map((each) => [each, launchLevelsOn(state, card.id, each)]))
  return {
    ...accounts,
    card,
    hub,
    uses: machineUses(levels, accounts),
    busy,
    online,
    addOff: busy || !online,
    failure,
    send: machineSend(send, card.id, accounts.folders),
    route: (own) => machineSend(own, card.id, accounts.folders),
    switchOff: machineSwitchOff(accounts, card, hub.active),
    signIn: (away) => {
      if (away.global === undefined && away.why === 'out' && away.account !== undefined) {
        return <FolderSignIn machine={{ id: card.id, name: card.name, online }} agent={away.agent} folder={away.account} way={away.way} {...(away.onToken && { onToken: true })} busy={busy} />
      }
      const gap = { machine: card.id, name: card.name, online, noCli: away.noCli, ...(away.account !== undefined && { account: away.account }), ...(away.global !== undefined && { global: away.global }) }
      // A row the machine has no folder of stands for the hub's account, by its e-mail.
      const entry = accounts.view.accounts.find((each) => accounts.away.get(each.key) === away)
      return <GapSignIn agent={away.agent} gap={gap} account={entry?.status?.email ?? entry?.lastEmail ?? entry?.key ?? away.agent} busy={busy} send={send} />
    },
  }
}

/**
 * A hub account's "Sign in" on a machine it is not on, which opens the sign-in window, or "Use it", which adds the
 * machine's own signed-in CLI folder at once.
 */
export function GapSignIn({ agent, gap, account, busy, send }: { agent: string; gap: MachineGap; account: string; busy: boolean; send: Send }) {
  const open = useOpenSignIn()
  const press = () => {
    if (gap.global !== undefined) return void send('machines/useGlobal', { machine: gap.machine, agent })
    open({ on: gap.machine, agent, account, ...(gap.account !== undefined && { folder: gap.account }) })
  }
  return <SignIn name={gap.name} online={gap.online} busy={busy} global={gap.global !== undefined} onClick={press} />
}

/**
 * "Sign in" on the machine: greyed with why while it is off the link; without the agent's CLI there the window starts at
 * its install. `global` — "Use it": the machine's CLI folder already signed in as the account is added (BTN-1568).
 */
export function SignIn({ name, online, busy, global = false, onClick }: { name: string; online: boolean; busy: boolean; global?: boolean; onClick: () => void }) {
  const label = global ? t.machinePanel.view.useGlobal : t.account.login
  return (
    <span className="machine-accounts__end">
      {online ? (
        global ? (
          <Tipped tip={t.machinePanel.view.useGlobalTip(name)} align="end">
            <button type="button" className="button button--small" disabled={busy} onClick={onClick}>
              {label}
            </button>
          </Tipped>
        ) : (
          <button type="button" className="button button--small" disabled={busy} onClick={onClick}>
            {label}
          </button>
        )
      ) : (
        <Tipped tip={t.machines.offlineTip(name)} align="end">
          <button type="button" className="button button--small" aria-disabled="true">
            {label}
          </button>
        </Tipped>
      )}
    </span>
  )
}
