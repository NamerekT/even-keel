import { useId, useState, type FormEvent, type ReactNode } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import type { MachineSignIn } from '../../../src/state.js'
import type { Sign } from '../accountAdd.js'
import { say, t } from '../i18n/index.js'
import { HelpTip } from '../pages/settingsParts.js'
import { useCommand } from '../live/useCommand.js'
import { sharedTokens, tokenAccounts } from '../machineAdd.js'
import { CommandBlock } from '../ui/blocks.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { KeyIcon } from '../ui/icons.js'
import { secretInput } from '../ui/secret.js'
import { Select } from '../ui/Select.js'
import { SignWays } from './SignFields.js'
import './machineAccounts.css'

interface Props {
  /** Over the choice: the way cards of Claude (`MachineWays`). */
  head?: ReactNode
  machine: MachineSignIn
  /** The hub's accounts: a long token there is offered as it is, a new one is tied to one of them. */
  accounts: AccountEntry[]
  busy: boolean
  /** The full sign-in's refusal, sent by the window. */
  failure: string | null
  /** Absent — the first step of its window. */
  back?: () => void
  onFull: () => void
  /** The machine took a long token: the account is there. */
  onAdded: () => void
  /** The hub account the sign-in is already for (BTN-2560): a long token is of it, shown with no pick. */
  of?: string
}

/**
 * How Claude signs in on a machine elsewhere (BTN-1501): the hub's two cards, a full sign-in through the CLI there or
 * a long token. The token is first one the hub runs on, sent by its folder alone (`machines/sharedToken`), then a new
 * one of `claude setup-token` tied to a hub subscription not signed in there (`machines/token`, BTN-1002).
 */
export function MachineClaudeSign({ head, machine, accounts, busy, failure, back, onFull, onAdded, of }: Props) {
  const words = t.addAccount.onMachine
  const [sign, setSign] = useState<Sign>('full')
  const shared = sharedTokens(accounts, machine, Date.now(), of)
  const tied = tokenAccounts(accounts, machine, of)
  const [account, setAccount] = useState(tied[0]?.account ?? '')
  const [token, setToken] = useState('')
  const tokenId = useId()
  const [via, setVia] = useState<'shared' | 'paste' | null>(null)
  const { send, sending, failure: refused } = useCommand()
  const working = busy || sending
  const who = tied.find((each) => each.account === account)?.who ?? ''
  const pasting = sign === 'token' && tied.length > 0

  const share = async (from: string) => {
    setVia('shared')
    if (await send('machines/sharedToken', { machine: machine.machine, from })) onAdded()
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (working) return
    if (sign === 'full') return onFull()
    if (!pasting || token.trim() === '') return
    setVia('paste')
    if (await send('machines/token', { machine: machine.machine, account, token })) onAdded()
  }
  const band = sign === 'full' ? failure : via === 'shared' && refused !== null ? say(refused) : null

  return (
    <form className="add-package__form" onSubmit={(event) => void submit(event)}>
      <div className="add-package__body">
        {head}
        <SignWays sign={sign} tied={tied.length > 0} onSign={setSign} />
        {sign === 'token' && shared.length > 0 && (
          <div className="add-package__field">
            <span className="add-package__label-row">
              <span className="add-package__label">{words.shared}</span>
              <HelpTip text={words.sharedNote} align="start" />
            </span>
            <div className="machine-sign__shared">
              {shared.map((each) => (
                <button key={each.from} type="button" className="button machine-sign__same" disabled={working} onClick={() => void share(each.from)}>
                  <KeyIcon />
                  <span>{words.same(each.who)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {sign === 'token' && !pasting && <p className="machine-sign__empty">{t.addAccount.place.tokenNone(machine.name)}</p>}
        {pasting && (
          <>
            {shared.length > 0 && <span className="add-package__label">{words.fresh}</span>}
            {(tied.length > 1 || of !== undefined) && (
              <div className="add-package__field">
                <span className="add-package__label">{t.account.machineTokenOf}</span>
                {of !== undefined ? <span className="account-add__identity">{who}</span> : (
                  <Select
                    className="add-package__input"
                    label={t.account.machineTokenOf}
                    value={account}
                    options={tied.map((each) => ({ value: each.account, label: each.who }))}
                    onChange={setAccount}
                  />
                )}
              </div>
            )}
            <CommandBlock command="claude setup-token" />
            <div className="add-package__field">
              <span className="add-package__label-row">
                <label className="add-package__label" htmlFor={tokenId}>
                  {t.account.newKey.longToken}
                </label>
                <HelpTip text={`${t.account.machineTokenLead(who)} ${t.account.machineTokenLacks}`} align="start" />
              </span>
              <FieldStrip line={via === 'paste' && refused !== null ? { tone: 'error', text: say(refused) } : null} fold wide>
                <input
                  className="add-package__input add-package__input--mono"
                  {...secretInput()}
                  id={tokenId}
                  value={token}
                  aria-invalid={via === 'paste' && refused !== null}
                  onChange={(event) => setToken(event.target.value)}
                />
              </FieldStrip>
            </div>
          </>
        )}
      </div>
      <DialogFailure>{band}</DialogFailure>
      <footer className="add-package__foot">
        {back !== undefined && (
          <button type="button" className="button" disabled={working} onClick={back}>
            ← {t.account.back}
          </button>
        )}
        <span className="add-package__spacer" />
        {sign === 'full' && (
          <button type="submit" className="button button--primary" disabled={working}>
            {words.signIn}
          </button>
        )}
        {pasting && (
          <button type="submit" className="button button--primary" disabled={working || token.trim() === ''}>
            {t.account.machineTokenAdd}
          </button>
        )}
      </footer>
    </form>
  )
}
