import { useId } from 'react'
import type { EvenKeelState, MachineCard } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { AccountGroups } from '../layout/accountRows.js'
import { useSpend, useTokens } from '../layout/accountParts.js'
import { useOpenSignIn } from '../signin/open.js'
import { machineAccountsNone, useMachineRows } from '../layout/MachineAccounts.js'
import { useNow } from '../layout/useNow.js'
import { MachineLabel } from '../ui/MachineLabel.js'
import { Tipped } from '../ui/Tipped.js'
import { EmptyState, PageHead } from '../ui/blocks.js'
import { FoldSlot } from '../ui/Fold.js'
import { useMachineLaunch } from './MachineLaunch.js'
import { HelpTip } from './settingsParts.js'
import './accounts.css'
import './projectMachines.css'

/** What sessions on the machine run on in place of the shared settings (BTN-2106). */
function MachineLevel({ state, machine }: { state: EvenKeelState; machine: string }) {
  const id = useId()
  const { marks, control } = useMachineLaunch(state, machine, null, id)
  return (
    <section className="ui-card machine-level">
      <header className="machine-level__head">
        <h2 className="ui-card__title">
          <label htmlFor={id}>{t.launch.level.machine}</label>
        </h2>
        <HelpTip text={t.launch.level.machineHint} />
        {marks}
      </header>
      {control}
    </section>
  )
}

/**
 * A machine elsewhere's view of the accounts page (BTN-1279, BTN-1570): the hub's table over its accounts and the limits
 * it read, no "Machines" column; a row it is not signed in to — its own folder signed out or a hub subscription not
 * there — with "Sign in" there. "Add account" opens the pick of the place on that machine.
 */
export function MachineAccountsPage({ card }: { card: MachineCard }) {
  const now = useNow(60_000)
  const { state } = useLive()
  const openSignIn = useOpenSignIn()
  const rows = useMachineRows(card)
  const spend = useSpend(rows?.view, rows)
  const tokens = useTokens(rows?.view, rows)
  if (rows === null) return null
  const add = rows.online ? (
    <button type="button" className="button" disabled={rows.addOff} onClick={() => openSignIn({ on: card.id })}>
      + {t.account.add}
    </button>
  ) : (
    <Tipped tip={t.machinePanel.view.addOffline(card.name)} align="end">
      <button type="button" className="button" aria-disabled="true">
        + {t.account.add}
      </button>
    </Tipped>
  )
  const empty = rows.view.accounts.length === 0
  return (
    <div className="page accounts-page">
      {/* As on the own accounts page, an empty list carries "Add account" in its empty state rather than in the head. */}
      <PageHead title={<>{t.account.title} <MachineLabel id={card.id} name={card.name} color={card.color} /></>} actions={empty ? undefined : add} />
      <FoldSlot>{rows.failure !== null && <p className="notice notice--error">{say(rows.failure)}</p>}</FoldSlot>
      {state !== null && !empty && <MachineLevel state={state} machine={card.id} />}
      {empty ? <EmptyState action={add}>{machineAccountsNone(card, state?.machineSignIns)}</EmptyState>
        : <AccountGroups view={rows.view} now={now} spend={spend} tokens={tokens} sending={rows.busy} send={async () => false} machine={rows} page />}
    </div>
  )
}
