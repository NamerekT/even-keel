import { useEffect, useRef, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import type { MachineSignIn } from '../../../src/state.js'
import { WAYS, type Sign, type Way } from '../accountAdd.js'
import type { Provider } from '../accounts.js'
import { t } from '../i18n/index.js'
import { machineWayAct } from '../machineAdd.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { WayCards, wayText } from '../layout/wayCards.js'
import { MachineClaudeSign } from './MachineClaudeSign.js'
import { MachineKeyForm } from './MachineKey.js'
import '../layout/machineAccounts.css'

interface Props {
  machine: MachineSignIn
  provider: Provider
  /** The card picked, kept in the address so a reload keeps it. */
  way: Way
  onWay: (way: Way) => void
  /** The hub's accounts: Claude's long token is tied to one of them. */
  accounts: AccountEntry[]
  busy: boolean
  /** The sign-in's refusal, sent by the window. */
  failure: string | null
  /** Absent — the first step of its window. */
  back?: () => void
  /** A sign-in through the machine's CLI, or a folder placed at once (`machines/login` with the way's method). */
  onSign: (method: string | undefined) => void
  /** The machine took a key or a long token: the account is there. */
  onAdded: () => void
  /** The ways offered; absent — every one of the provider. */
  ways?: readonly Way[]
  /** The machine's folder signed in again (BTN-2560): a key goes into it. */
  folder?: string
  /** The hub account the sign-in is already for (`MachineClaudeSign`). */
  of?: string
  preset?: Sign
  /** One more button of the key's step (the folder's removal). */
  extra?: ReactNode
}

/**
 * How a provider's account signs in on a machine elsewhere (BTN-1999): the hub's cards of every way of the provider,
 * one that cannot work there greyed with why (`machineWayAct`), and under them the picked way's own step — Claude's
 * full sign-in or long token, the machine's key form, or the sign-in's one action.
 */
export function MachineWays({ machine, provider, way, onWay, accounts, busy, failure, back, onSign, onAdded, ways, folder, of, preset, extra }: Props) {
  const act = machineWayAct(provider, way)
  const text = wayText(provider, way)
  const help = [act.act === 'key' ? '' : text.next, text.rule].filter((line) => line !== '').join(' ')
  const off = (each: Way): string | null => (machineWayAct(provider, each).act === 'off' ? t.addAccount.place.offCloud(machine.name) : null)
  const cards = (shown: string) => <WayCards provider={provider} ways={ways ?? WAYS[provider]} picked={way} onPick={onWay} help={shown} off={off} />

  // Another way's step is another form: the picked card is focused again where the old one took the focus away.
  const shown = useRef(way.id)
  useEffect(() => {
    if (shown.current === way.id) return
    shown.current = way.id
    if (document.activeElement === null || document.activeElement === document.body) {
      document.querySelector<HTMLInputElement>('.account-add .account-add__way input:checked')?.focus()
    }
  }, [way.id])

  if (act.act === 'claude') {
    return <MachineClaudeSign head={cards('')} machine={machine} accounts={accounts} busy={busy} failure={failure} {...(back !== undefined && { back })} {...(of !== undefined && { of })} {...(preset !== undefined && { preset })} onFull={() => onSign(undefined)} onAdded={onAdded} />
  }
  if (act.act === 'key') {
    return (
      <MachineKeyForm
        key={way.id}
        head={cards('')}
        machine={{ id: machine.machine, name: machine.name }}
        agents={[provider]}
        {...(act.provider !== undefined && { provider: act.provider })}
        label={t.addAccount.key[way.id === 'token' ? 'token' : 'key']}
        help={[help, t.machinePanel.view.keyLead(machine.name)].filter((line) => line !== '').join(' ')}
        action={text.action}
        busy={busy}
        onAdded={onAdded}
        extra={extra}
        {...(back !== undefined && { back })}
        {...(folder !== undefined && { folder })}
      />
    )
  }
  return <SignStep cards={cards(help)} action={text.action} busy={busy} failure={failure} {...(back !== undefined && { back })} onSign={() => act.act === 'sign' && onSign(act.method)} />
}

/** A way with no field: a sign-in through the machine's CLI or a folder placed at once, by its one action. */
function SignStep({ cards, action, busy, failure, back, onSign }: { cards: ReactNode; action: string; busy: boolean; failure: string | null; back?: () => void; onSign: () => void }) {
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy) onSign()
  }
  // Enter on a picked card does the step's action, as on the hub.
  const enter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'radio') return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }
  return (
    <form className="add-package__form" onSubmit={submit} onKeyDown={enter}>
      <div className="add-package__body">{cards}</div>
      <DialogFailure>{failure}</DialogFailure>
      <footer className="add-package__foot">
        {back !== undefined && (
          <button type="button" className="button machine-ways__back" disabled={busy} onClick={back}>
            ← {t.account.back}
          </button>
        )}
        <span className="add-package__spacer" />
        <button type="submit" className="button button--primary" disabled={busy}>
          {action}
        </button>
      </footer>
    </form>
  )
}
